/**
 * The share loop: capture ~10 s of the living movement as a video.
 *
 * Whatever is recorded is a Shot: something that can paint its current
 * moment onto a canvas, whose captureStream() feeds a MediaRecorder. The
 * song (or mic) audio track is muxed in when available. Zero backend —
 * the blob goes straight to a download.
 *
 * The drawn movement is an SVG that mutates every frame, so each of its
 * frames is re-serialised and rasterised through an <img>. That costs
 * ~10–30 ms, so the recording runs at whatever rate the machine sustains;
 * captureStream timestamps frames as they arrive, which keeps the result
 * smooth even if capture dips below the display's frame rate. The 3D
 * movement is already pixels and is copied as each frame is finished.
 */
export interface Shot {
  width: number;
  height: number;
  /** It comes at an even rate already, so take every frame of it. */
  paced?: boolean;
  /** Paint the current moment, filling width × height. */
  paint(ctx: CanvasRenderingContext2D): Promise<void>;
}

export interface RecordOptions {
  seconds?: number;
  audioTrack?: MediaStreamTrack | null;
  /** Prefer MP4, which phones and chat apps can keep and play. */
  mp4?: boolean;
  onProgress?: (secondsLeft: number) => void;
}

/** The 3D picture, as far as a recording needs to know it. */
export interface LivePicture {
  /** Hand over the next finished frame. */
  photograph(use: (canvas: HTMLCanvasElement) => void): Promise<void>;
}

const BACKGROUND = '#060608';
/** Largest picture, px: full HD either way up. */
const LONG_SIDE = 1920;
const SHORT_SIDE = 1080;
/** Time between the frames of a live clip, ms, and how early one may
 *  come. Encoders cannot all keep up with a 60 Hz screen, and one that
 *  drops frames at random looks worse than a steady 30 a second. */
const INTERVAL = 1000 / 30;
const EARLY = 5;

const MP4 = ['video/mp4;codecs=avc1.64002A,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'];
const WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

function pickMime(mp4: boolean): string {
  return [...(mp4 ? MP4 : []), ...WEBM, 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The SVG as it stands, as an image of w × h pixels. */
async function rasterise(svg: SVGSVGElement, w: number, h: number): Promise<HTMLImageElement> {
  // Force explicit raster dimensions or the SVG decodes at its default
  // intrinsic size and scales up blurry.
  const str = new XMLSerializer().serializeToString(svg).replace('<svg ', `<svg width="${w}" height="${h}" `);
  const url = URL.createObjectURL(new Blob([str], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('svg rasterise failed'));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The drawn movement alone, square. */
export function drawnShot(svg: SVGSVGElement, size = 1080): Shot {
  return {
    width: size,
    height: size,
    async paint(ctx) {
      // Let the movement's own rAF keep animating between captures.
      await wait(0);
      const img = await rasterise(svg, size, size);
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
    },
  };
}

/**
 * Fill w × h with the picture. The window may change shape while a clip
 * is recorded, and the picture is then trimmed rather than stretched.
 */
function cover(ctx: CanvasRenderingContext2D, from: HTMLCanvasElement, w: number, h: number): void {
  const k = Math.max(w / from.width, h / from.height);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(from, (from.width - sw) / 2, (from.height - sh) / 2, sw, sh, 0, 0, w, h);
}

/** The next frame that is due, at an even rate. */
function steady(live: LivePicture): LivePicture {
  let last = -Infinity;
  return {
    async photograph(use) {
      for (let taken = false; !taken; ) {
        await live.photograph((canvas) => {
          const now = performance.now();
          taken = now - last > INTERVAL - EARLY;
          if (!taken) return;
          last = now;
          use(canvas);
        });
      }
    },
  };
}

/** Video sizes must be even. */
const even = (v: number): number => Math.max(2, Math.round(v / 2) * 2);

/**
 * The 3D movement as it is framed on the page, without the writing over
 * it. `host` is its place on the page; `beside` is the drawn movement and
 * its place, when both are showing.
 */
export function liveShot(picture: LivePicture, host: Element, beside?: { svg: SVGSVGElement; host: Element }): Shot {
  const live = steady(picture);
  const box = host.getBoundingClientRect();
  const other = beside?.host.getBoundingClientRect();
  const left = Math.min(box.left, other?.left ?? box.left);
  const top = Math.min(box.top, other?.top ?? box.top);
  const w = Math.max(box.right, other?.right ?? 0) - left;
  const h = Math.max(box.bottom, other?.bottom ?? 0) - top;
  const fit = Math.min(window.devicePixelRatio || 1, LONG_SIDE / Math.max(w, h), SHORT_SIDE / Math.min(w, h));
  const width = even(w * fit);
  const height = even(h * fit);
  const place = (r: DOMRect): [number, number, number, number] => [
    Math.round((r.left - left) * fit), Math.round((r.top - top) * fit), Math.round(r.width * fit), Math.round(r.height * fit),
  ];
  const at = place(box);
  if (!beside || !other) {
    return { width, height, paced: true, paint: (ctx) => live.photograph((canvas) => cover(ctx, canvas, width, height)) };
  }

  // Rasterising the drawing takes a moment, so the 3D frame that belongs
  // to it is kept until both can be painted together.
  const drawnAt = place(other);
  const held = document.createElement('canvas');
  held.width = at[2];
  held.height = at[3];
  const keep = held.getContext('2d')!;
  return {
    width,
    height,
    paced: true,
    async paint(ctx) {
      let drawing!: Promise<HTMLImageElement>;
      await live.photograph((canvas) => {
        cover(keep, canvas, held.width, held.height);
        drawing = rasterise(beside.svg, drawnAt[2], drawnAt[3]);
      });
      const img = await drawing;
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, ...drawnAt);
      ctx.drawImage(held, ...at);
    },
  };
}

export async function recordLoop(shot: Shot, opts: RecordOptions = {}): Promise<Blob> {
  const seconds = opts.seconds ?? 10;

  const canvas = document.createElement('canvas');
  canvas.width = shot.width;
  canvas.height = shot.height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, shot.width, shot.height);

  // The clip opens on the movement, not on an empty picture.
  await shot.paint(ctx);
  const stream = canvas.captureStream(shot.paced ? 60 : 30);
  const [picture] = stream.getVideoTracks();
  if (opts.audioTrack) stream.addTrack(opts.audioTrack);

  const mime = pickMime(opts.mp4 ?? false);
  const recorder = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: shot.paced ? 10_000_000 : 8_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  recorder.start();
  const t0 = performance.now();
  // A hidden page draws no frames, but the clip still has to end.
  const over = wait(seconds * 1000);
  try {
    let elapsed = 0;
    while (elapsed < seconds) {
      await Promise.race([shot.paint(ctx), over]);
      elapsed = (performance.now() - t0) / 1000;
      opts.onProgress?.(Math.max(0, seconds - elapsed));
    }
  } finally {
    recorder.stop();
    picture.stop();
  }
  await stopped;
  return new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
  a.click();
  // A phone asks first, and the clip has to be there until it is answered.
  setTimeout(() => URL.revokeObjectURL(a.href), 300_000);
}
