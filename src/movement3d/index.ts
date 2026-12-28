/**
 * The whole movement in real 3D. Driven by the same frame data as the
 * SVG renderer, so both can run side by side on the same song.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AMPLITUDE, BARREL as WINDING_RATE, ESCAPEMENT, MATERIAL } from '../mappings';
import { BigDate, Chronograph, CLUTCH_AT, couplingAt, MoonDisc } from './cadrature';
import { LINE_DEG, poseAt, STEP_DEG } from './escapement';
import { shared, tint } from './finish';
import { Guide } from './guide';
import { layer, LAYER_NAMES, TOP, type LayerName } from './layers';
import { clicksAt, CROWN_TO_RATCHET, STEM, stemAt, trainPose } from './layout';
import { Lens } from './lens';
import { RAD } from './outline';
import { buildMovement, TIMING_R, TIMING_WIDTH, type MovementParts } from './parts';
import { buildStudio, KEY_DIR } from './studio';
import { Touch, UPRIGHT, type Part, type Spot, type WatchState } from './touch';

export { BalanceHand } from './hand';

/** What a hand on the movement does to the rest of the app. */
export interface Movement3DHooks {
  tap(): void;
  /** A part has been taken hold of. */
  press(part: Part): void;
  turnBalance(deg: number): void;
  releaseBalance(speed: number): void;
  /** The crown has wound the spring on by this many clicks. */
  wind(clicks: number): void;
  /** The crown is being turned the way that does nothing. */
  slip(): void;
  /** The regulator now asks for this share of the song's own speed. */
  regulate(speed: number): void;
}

/** The rest of the picture that the exploded view must keep clear of, px. */
interface Margins { left: number; right: number; top: number; bottom: number }

export interface Movement3DFrame {
  /** Escapement phase (rad, one oscillation = 2π) and its rate. */
  phase: number;
  freqHz: number;
  amplitudeDeg: number;
  /** Bass 0..1: how hard the mainspring is being wound. */
  bass01: number;
  /** 0..1, how freely the watch is running: a stopped one is not wound. */
  running01: number;
  state: WatchState;
  /** False while the music is live and cannot be sped up. */
  canRegulate: boolean;
  /** Power reserve gauge, 0 = empty, 1 = full. */
  reserve01: number;
  /** Material temperature 0 = rose gold, 1 = rhodium. */
  temp01: number;
  /** A chorus is playing, or a quiet part, and how many parts the song
   *  has had so far. */
  chrono: boolean;
  moon: boolean;
  date: number;
  dt: number;
}

/** Middle of the movement, at the height kept in focus. */
const HOME = new THREE.Vector3(0, 0, 58);
/** Field of view, as the span that fits across at a given distance. */
const SPAN = 440;
const DISTANCE = 1350;
/** Zoom range, and how far out a close-up may reach: the plate's edge. */
const NEAREST = 420;
const FARTHEST = 3350;
const REACH = 540;
/** Lens opening at DISTANCE, in caliber units, and its widest setting. */
const APERTURE = 13;
const MAX_APERTURE = 20;
/** Shutter time per exposure, s, and the furthest the rim may travel
 *  between two exposures (caliber units). Past that they would print as
 *  separate copies, so fast songs shorten the shutter instead. */
const SHUTTER = 1 / 2200;
const MAX_STEP = 2;

const VIEWS = {
  /** Three-quarter view, low enough to see how the parts stack. It looks
   *  below the middle, where perspective makes the plate widest. */
  solo: { tilt: 36, turn: 11, distance: 2990, lower: 22 },
  /** Nearly overhead, matching the flat drawing. */
  compare: { tilt: 8, turn: 6, distance: 3240, lower: -26 },
} as const;
export type Movement3DView = keyof typeof VIEWS;

/** The exploded view. */
const APART = {
  /** Seconds to come apart, and for the camera to get there. */
  SECONDS: 2.6,
  GLIDE: 2.1,
  /** Where to look from: degrees round from 12-to-6, and down from
   *  overhead. A wide window lays the stack out along its width, a tall
   *  one stands it up. */
  wide: { turn: 43, tilt: 15 },
  tall: { turn: 14, tilt: 58 },
  /** Closest zoom, so nothing in front of a part is cut open. */
  NEAREST: 640,
  /** Share of its light that a part keeps while another is read about. */
  DIM: 0.3,
  /** Share of the camera's swing that the studio lights follow. */
  FOLLOW: 0.6,
  /** How far the pointer still moves the lamp: pointing at one part should
   *  not turn the others black. */
  LAMP: 0.35,
} as const;
/** Seconds for which a card shows that the song has moved to a new part. */
const NEW_PART = 2.4;
/** How far the camera may swing: azimuth, and polar up and down, rad. */
const SWING = { together: [0.65, 0.6, 0.9], apart: [1.25, 0.7, 1.15] } as const;

const MAX_PIXELS = 2.3e6;
/** Exposures per frame and share of full resolution, cheapest first. */
const QUALITY = [[4, 0.5], [4, 0.65], [4, 0.8], [4, 1], [6, 1], [8, 1], [10, 1], [12, 1]] as const;
const START_QUALITY = 5;
/** Phones start lower and work their way up. */
const START_QUALITY_HANDHELD = 2;

export class Movement3D {
  readonly canvas: HTMLCanvasElement;
  /** Set to hold exposures per frame constant instead of adapting. */
  fixedSamples: number | null = null;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(20, 1, 200, 8000);
  private controls: OrbitControls;
  private lens: Lens;
  private parts: MovementParts;
  private key = new THREE.DirectionalLight('#fff2e0', 2.2);
  private lampDir = KEY_DIR.clone();
  private lampGoal = KEY_DIR.clone();
  private relief!: { target: THREE.WebGLRenderTarget; camera: THREE.OrthographicCamera; swaps: Array<[THREE.Mesh, THREE.Material, THREE.ShaderMaterial]> };
  private environment: THREE.WebGLRenderTarget;
  private resizer: ResizeObserver;
  private pixelScale = 1;
  private pace = { level: window.matchMedia('(pointer: coarse)').matches ? START_QUALITY_HANDHELD : START_QUALITY, slow: 0, fast: 0, settle: 1.5, wait: 3, last: 0, late: 0 };
  /** The point the current view looks at when zoomed right out. */
  private home = HOME.clone();
  private homeDistance: number = VIEWS.solo.distance;
  private glide: { from: THREE.Spherical; to: THREE.Spherical; target: THREE.Vector3; t: number; seconds: number } | null = null;
  private view: Movement3DView = 'solo';
  /** The window was taller than wide when last measured. */
  private tall: boolean | null = null;
  /** The exploded view: how far apart the movement is, 0..1. */
  private apart = { at: 0, goal: 0 };
  /** How much of the wider camera swing is allowed, 0..1. */
  private room = 0;
  /** The part being read about, and the spot on it that was tapped. */
  private reading: { name: LayerName; spot: THREE.Vector3 } | null = null;
  private guide: Guide;
  /** How far focus is pulled from the middle of the view to that part. */
  private focusPull = 0;
  /** What a zoom closes in on, once parts are at different depths. */
  private aim: THREE.Vector3 | null = null;
  /** The user has moved the camera since it last settled on a view. */
  private strayed = false;
  /** The same before the press now going on, which may be only a tap. */
  private strayedBefore = false;
  /** Where the pointer is over the picture, -1..1, for zooming to it. */
  private pointer = new THREE.Vector2();
  /** Distance to the target in the last frame, to notice a zoom. */
  private zoomed = 0;
  /** Ratchet turned so far, by bass and by hand, deg. */
  private wound = 0;
  /** How far the crown has been turned backwards, which winds nothing. */
  private slipped = 0;
  /** Ratchet speed under a hand, deg/s, for the drawn movement beside. */
  handWinding = 0;
  private woundByHand = 0;
  /** Regulator lever, deg: where it is, and where the finger wants it. */
  private lever = { at: 0, goal: 0 };
  private touch: Touch;
  /** Escape wheel angle last frame, deg, and what to add to the
   *  escapement's own count so that it never jumps back. */
  private escape = { last: null as number | null, carry: 0 };
  /** The hand's angle, deg, and the stepping wheel it glides after. */
  private hand = { angle: 0, goal: 0, stepped: null as number | null };

  private chronograph = new Chronograph();
  private moonDisc = new MoonDisc();
  private bigDate = new BigDate();
  /** Who is waiting for the next finished frame. */
  private onFrame: (() => void) | null = null;
  /** What the song last called for, and seconds since that changed. */
  private part = { called: '', since: Infinity };

  constructor(private host: HTMLElement, private hooks: Movement3DHooks) {
    // Without a graphics chip this would run at a crawl: better to fail
    // and leave the drawn movement in charge.
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
    const r = this.renderer;
    r.autoClear = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.canvas = r.domElement;
    host.appendChild(this.canvas);

    this.environment = buildStudio(r);
    this.scene.environment = this.environment.texture;
    this.scene.background = new THREE.Color('#060608');

    this.parts = buildMovement();
    this.scene.add(this.parts.root);

    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.near = 100;
    this.key.shadow.camera.far = 1700;
    this.key.shadow.normalBias = 0.7;
    this.key.shadow.radius = 1.5;
    // Light bouncing between the plate and bridges fills the rest.
    this.key.shadow.intensity = 0.66;
    this.scene.add(this.key, this.key.target);

    this.relief = this.buildRelief();
    this.lens = new Lens(r);
    [this.lens.samples, this.pixelScale] = QUALITY[this.pace.level];

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.home.copy(this.lookAt('solo'));
    this.controls.target.copy(this.home);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.32;
    this.controls.enablePan = false;
    this.controls.minDistance = NEAREST;
    this.controls.maxDistance = FARTHEST;
    // Stay well above the plate: edge-on there is little to see, and
    // nothing is modelled underneath.
    this.limitSwing();
    this.controls.addEventListener('start', () => {
      this.glide = null;
      this.strayedBefore = this.strayed;
      this.strayed = true;
    });
    this.camera.position.copy(this.eye('solo'));
    this.controls.update();
    this.zoomed = this.camera.position.distanceTo(this.home);

    // Two fingers point at the spot between them.
    const fingers = new Map<number, Spot>();
    const between = (): Spot => {
      const all = [...fingers.values()];
      const mean = (v: 'clientX' | 'clientY'): number => all.reduce((sum, p) => sum + p[v], 0) / all.length;
      return { clientX: mean('clientX'), clientY: mean('clientY'), pointerType: 'touch' };
    };
    const track = (e: Pick<MouseEvent, 'clientX' | 'clientY'>): void => {
      const box = this.canvas.getBoundingClientRect();
      this.pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    };
    this.canvas.addEventListener('pointermove', (e) => {
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
      track(fingers.size > 1 ? between() : e);
    });
    this.canvas.addEventListener('wheel', (e) => {
      track(e);
      if (this.apart.goal) this.aim = this.find({ clientX: e.clientX, clientY: e.clientY, pointerType: 'mouse' })?.point ?? null;
    }, { passive: true });

    this.guide = new Guide(host);
    this.touch = new Touch(host, this.canvas, this.camera, {
      isApart: () => this.apart.goal === 1,
      find: (at) => this.find(at)?.name ?? null,
      shift: (name) => this.parts.layers[name].group.position,
      tag: (name, doing, at) => {
        const box = this.canvas.getBoundingClientRect();
        // The card already names the part it is about.
        if (name && at && (doing || name !== this.reading?.name)) this.guide.tag(layer(name).name, doing, at.clientX - box.left, at.clientY - box.top, at.pointerType !== 'mouse');
        else this.guide.tag(null);
      },
    }, {
      tap: (at) => this.tapped(at),
      press: (part) => {
        this.glide = null;
        hooks.press(part);
      },
      turnBalance: (deg) => hooks.turnBalance(deg),
      releaseBalance: (speed) => hooks.releaseBalance(speed),
      turnCrown: (deg) => this.turnCrown(deg),
      setRegulator: (deg) => {
        this.lever.goal = deg;
        hooks.regulate(Touch.speedAt(deg));
      },
    });

    // A drag looks around; only a still click counts as a tap, and only
    // of one finger, which is never quite as still as a mouse.
    let down: { x: number; y: number } | null = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') fingers.set(e.pointerId, e);
      down = fingers.size > 1 ? null : { x: e.clientX, y: e.clientY };
      if (fingers.size !== 2) return;
      track(between());
      if (this.apart.goal) this.aim = this.find(between())?.point ?? null;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < (e.pointerType === 'touch' ? 10 : 5)) {
        this.strayed = this.strayedBefore;
        this.tapped(e);
      }
      down = null;
    });
    for (const end of ['pointerup', 'pointercancel'] as const) this.canvas.addEventListener(end, (e) => fingers.delete(e.pointerId));

    // Phones may take the graphics memory back while the page is hidden.
    // Three.js sends everything again but this, which was made only once.
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.environment.dispose();
      this.environment = buildStudio(this.renderer);
      this.scene.environment = this.environment.texture;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.read(null);
    });

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
  }

  /** Wait for this before the first update, or that freezes the page for
   *  seconds on a first visit. */
  prepare(): Promise<void> {
    return this.lens.prepare(this.scene, this.camera);
  }

  private lookAt(view: Movement3DView): THREE.Vector3 {
    return HOME.clone().setY(HOME.y - VIEWS[view].lower);
  }

  private eye(view: Movement3DView): THREE.Vector3 {
    const { tilt, turn } = VIEWS[view];
    // Without room beside the plate for the labels, step back a little.
    const tall = this.host.clientHeight > this.host.clientWidth * UPRIGHT;
    const distance = tall ? 3290 : VIEWS[view].distance;
    const flat = Math.sin(tilt * RAD) * distance;
    return new THREE.Vector3(Math.sin(turn * RAD) * flat, -Math.cos(turn * RAD) * flat, Math.cos(tilt * RAD) * distance).add(this.lookAt(view));
  }

  /** Ease the camera to a preset; any drag takes over. */
  setView(view: Movement3DView): void {
    this.view = view;
    this.resize();
    this.settle(1.1);
  }

  /** Pull the movement apart into its layers, or put it back together. */
  setApart(on: boolean): void {
    this.apart.goal = on ? 1 : 0;
    this.read(null);
    this.guide.show(on);
    this.settle(APART.GLIDE);
  }

  /** Glide to where the current view is best seen from. */
  private settle(seconds: number): void {
    const target = this.controls.target.clone();
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
    const { eye, home } = this.standpoint();
    this.home.copy(home);
    this.homeDistance = this.apart.goal ? eye.distanceTo(home) : VIEWS.solo.distance;
    const to = new THREE.Spherical().setFromVector3(eye.sub(home));
    this.glide = { from, to, target, t: 0, seconds };
    this.strayed = false;
  }

  private standpoint(): { eye: THREE.Vector3; home: THREE.Vector3 } {
    return this.apart.goal ? this.overview() : { eye: this.eye(this.view), home: this.lookAt(this.view) };
  }

  /** Room the page's own controls and the card take from the picture. */
  private margins(): Margins {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    return this.wide ? { left: Math.min(330, w * 0.3), right: 20, top: 56, bottom: 76 } : { left: 14, right: 14, top: 70, bottom: Math.min(w > 520 ? 245 : 270, h * 0.36) };
  }

  private get wide(): boolean {
    return this.host.clientWidth > this.host.clientHeight * 1.12;
  }

  /** Stand where every layer fits in what the margins leave free. */
  private overview(): { eye: THREE.Vector3; home: THREE.Vector3 } {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const m = this.margins();
    const { turn, tilt } = this.wide ? APART.wide : APART.tall;
    const back = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 + tilt * RAD, turn * RAD);
    const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    const tan = Math.tan((this.camera.fov / 2) * RAD);
    const home = new THREE.Vector3(0, 0, TOP / 2);
    let distance = 3000;
    for (let i = 0; i < 12; i++) {
      const seen = new THREE.Box2();
      for (const p of this.parts.corners) {
        const v = p.clone().sub(home);
        const depth = distance - v.dot(back);
        seen.expandByPoint(new THREE.Vector2(v.dot(right) / depth / tan / (w / h), v.dot(up) / depth / tan));
      }
      const size = seen.getSize(new THREE.Vector2());
      const middle = seen.getCenter(new THREE.Vector2());
      home.addScaledVector(right, middle.x * distance * tan * (w / h)).addScaledVector(up, middle.y * distance * tan);
      distance *= Math.max(size.x / ((2 * (w - m.left - m.right)) / w), size.y / ((2 * (h - m.top - m.bottom)) / h));
    }
    return { eye: home.clone().addScaledVector(back, distance), home };
  }

  /** Slide the picture over, so the free part of it is its middle. */
  private makeRoom(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const m = this.margins();
    const k = this.apart.at * this.apart.at * (3 - 2 * this.apart.at);
    if (k === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, (k * (m.right - m.left)) / 2, (k * (m.bottom - m.top)) / 2, w, h);
  }

  private limitSwing(): void {
    const [az, up, down] = SWING.together.map((v, i) => v + (SWING.apart[i] - v) * this.room);
    this.controls.minAzimuthAngle = -az;
    this.controls.maxAzimuthAngle = az;
    this.controls.minPolarAngle = Math.PI / 2 - up;
    this.controls.maxPolarAngle = Math.PI / 2 + down;
  }

  /* ── Reading about a part ─────────────────────────────────────────── */

  /**
   * The part under the pointer, and where on it. Small parts are hard to
   * hit, so a miss, or a hit on the big plate behind them, looks close by.
   */
  private find({ clientX, clientY, pointerType }: Spot): { name: LayerName; point: THREE.Vector3 } | null {
    const box = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    const probe = (dx: number, dy: number): { name: LayerName; point: THREE.Vector3 } | null => {
      ray.setFromCamera(new THREE.Vector2(((clientX + dx - box.left) / box.width) * 2 - 1, 1 - ((clientY + dy - box.top) / box.height) * 2), this.camera);
      const hit = ray.intersectObjects(this.parts.targets, false)[0];
      return hit ? { name: hit.object.userData.layer as LayerName, point: hit.point } : null;
    };
    const hit = probe(0, 0);
    if (hit && hit.name !== 'plate') return hit;
    const reach = pointerType === 'mouse' ? 4 : 13;
    for (let i = 0; i < 6; i++) {
      const near = probe(reach * Math.cos((i * Math.PI) / 3), reach * Math.sin((i * Math.PI) / 3));
      if (near && near.name !== 'plate') return near;
    }
    return hit;
  }

  /** A still click: on a loose part it asks about it, else it is a tap. */
  private tapped(at: Spot): void {
    const found = this.apart.goal ? this.find(at) : null;
    if (found && found.name !== this.reading?.name) this.read(found);
    else if (this.reading) this.read(null);
    else this.hooks.tap();
  }

  private read(part: { name: LayerName; point: THREE.Vector3 } | null): void {
    this.reading = part && { name: part.name, spot: part.point.clone().sub(this.parts.layers[part.name].group.position) };
    this.guide.read(part?.name ?? null);
  }

  /** The tapped spot, wherever its part is now. */
  private readingAt(): THREE.Vector3 | null {
    return this.reading && this.reading.spot.clone().add(this.parts.layers[this.reading.name].group.position);
  }

  /** Move the layers on, and what changes with them. */
  private moveLayers(f: Movement3DFrame): void {
    const a = this.apart;
    if (a.at !== a.goal) {
      const step = f.dt / APART.SECONDS;
      a.at = a.goal > a.at ? Math.min(1, a.at + step) : Math.max(0, a.at - step);
      this.parts.setApart(a.at);
      this.makeRoom();
      // Parts in the open have no close neighbours to reflect.
      shared.uClose.value = 1 - THREE.MathUtils.smoothstep(a.at, 0, 0.2);
    }
    const goal = this.glide ? 1 : a.goal;
    this.room += (goal - this.room) * (this.glide ? 1 : 1 - Math.exp(-f.dt / 0.3));
    this.limitSwing();
    this.controls.minDistance = a.goal ? APART.NEAREST : NEAREST;
    this.controls.maxDistance = this.glide ? Infinity : a.goal ? this.homeDistance * 1.12 : Math.max(FARTHEST, FARTHEST + (this.homeDistance - FARTHEST) * a.at);
    for (const name of LAYER_NAMES) {
      const { dim } = this.parts.layers[name];
      const rest = 1 + ((layer(name).light ?? 1) - 1) * a.at;
      const light = !this.reading ? rest : this.reading.name === name ? Math.max(1, rest) : rest * APART.DIM;
      dim.value += (light - dim.value) * (1 - Math.exp(-f.dt / 0.12));
    }
    (this.parts.engraving.mesh.material as THREE.MeshPhysicalMaterial).color.setScalar(this.parts.layers.barrelBridge.dim.value);
  }

  /** Keep the card's line on its part, and its meters on the music. */
  private annotate(f: Movement3DFrame): void {
    this.guide.zoomed(!this.glide && this.zoomed < this.homeDistance * 0.8);
    if (!this.reading) return;
    const at = this.readingAt()!.project(this.camera);
    const running = f.running01 > 0 ? 1 : 0;
    this.guide.update(
      { x: ((at.x + 1) / 2) * this.host.clientWidth, y: ((1 - at.y) / 2) * this.host.clientHeight },
      {
        // The balance passes its middle, one way, on each beat of the song.
        tempo: running * Math.pow(0.5 + 0.5 * Math.cos(f.phase), 5),
        loudness: Math.max(0, Math.min(1, (f.amplitudeDeg - AMPLITUDE.MIN_DEG) / (AMPLITUDE.MAX_DEG - AMPLITUDE.MIN_DEG))),
        bass: f.bass01 * running,
        brightness: f.temp01,
        section: Math.max(0, 1 - this.part.since / NEW_PART),
      },
    );
  }

  /** Forward winds, a click for every tooth; backwards the stem slips. */
  private turnCrown(deg: number): void {
    if (deg > 0) {
      const before = clicksAt(this.wound);
      this.wound += deg * CROWN_TO_RATCHET;
      this.woundByHand += deg * CROWN_TO_RATCHET;
      const clicks = clicksAt(this.wound) - before;
      if (clicks > 0) this.hooks.wind(clicks);
    } else {
      const pitch = 360 / STEM.teeth;
      const before = Math.floor(this.slipped / pitch);
      this.slipped += deg;
      if (Math.floor(this.slipped / pitch) !== before) this.hooks.slip();
    }
  }

  /** Engrave the caliber plate. */
  setPlate(cal: string, jewels: number, vph: string, reserve: string): void {
    this.parts.engraving.set(`CAL. ${cal} · ${jewels} J`, `${vph} VPH · ${reserve}`);
  }

  /**
   * Zooming closes in on whatever is under the pointer, and drifts back
   * to the centre on the way out, so the movement never leaves the frame.
   */
  private zoomToPointer(): void {
    const { target } = this.controls;
    const after = this.camera.position.distanceTo(target);
    const k = after / this.zoomed;
    this.zoomed = after;
    if (Math.abs(k - 1) < 1e-5) return;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.pointer, this.camera);
    const { origin, direction } = ray.ray;
    const next = target.clone();
    const free = Math.max(0, 1 - after / this.homeDistance);
    if (this.apart.goal) {
      // Parts are at all depths now: close in on the one pointed at, or
      // failing that on the point level with what is in view.
      const facing = target.clone().sub(this.camera.position).normalize();
      const level = origin.clone().addScaledVector(direction, after / direction.dot(facing));
      next.lerp(this.aim ?? level, 1 / k - 1);
      next.sub(this.home).clampLength(0, (REACH + TOP / 2) * free).add(this.home);
    } else {
      const t = (target.z - origin.z) / direction.z;
      // The pointer's spot on the plane of focus stays where it is.
      if (direction.z < -0.05 && t > 0) next.lerp(origin.clone().addScaledVector(direction, t), 1 / k - 1);
      const off = new THREE.Vector2(next.x - this.home.x, next.y - this.home.y).clampLength(0, REACH * free);
      next.set(this.home.x + off.x, this.home.y + off.y, HOME.z);
    }
    this.camera.position.add(next.clone().sub(target));
    target.copy(next);
  }

  /**
   * Hand over the next finished frame. It must be used at once: the
   * picture is gone from the canvas when the page is next shown.
   */
  photograph(use: (canvas: HTMLCanvasElement) => void): Promise<void> {
    return new Promise((resolve) => {
      this.onFrame = () => {
        use(this.canvas);
        resolve();
      };
    });
  }

  /** Move the bench lamp. x and y run -1..1 across the view, y up. */
  setLamp(x: number, y: number): void {
    this.lampGoal.set(x * 0.42, 0.14 + y * 0.42, 0.76).normalize();
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    const cap = Math.sqrt(MAX_PIXELS / (w * h));
    const ratio = Math.min(window.devicePixelRatio || 1, cap) * this.pixelScale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.lens.setSize(Math.round(w * ratio), Math.round(h * ratio));
    this.camera.aspect = w / h;
    // The same span fits the shorter side, so both views frame alike.
    const short = 2 * Math.atan(SPAN / 2 / DISTANCE);
    this.camera.fov = (w >= h ? short : 2 * Math.atan(Math.tan(short / 2) / this.camera.aspect)) / RAD;
    this.camera.updateProjectionMatrix();
    this.makeRoom();
    // Turned on its side, a phone needs another distance.
    const tall = h > w * UPRIGHT;
    if (this.tall !== null && tall !== this.tall && !this.apart.goal && !this.strayed) this.settle(0.5);
    this.tall = tall;
    // The layers are laid out to fit the window, so fit them again.
    if (this.apart.goal && !this.strayed && !this.glide) this.settle(0.5);
  }

  /** Top-down colour and height of every part, for close reflections. */
  private buildRelief(): Movement3D['relief'] {
    const target = new THREE.WebGLRenderTarget(1024, 1024, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);
    const swaps: Movement3D['relief']['swaps'] = [];
    const skip = new Set<THREE.Object3D>();
    for (const o of this.parts.unmapped) o.traverse((child) => skip.add(child));
    this.parts.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || skip.has(o) || !o.visible) return;
      const source = o.material as THREE.MeshPhysicalMaterial;
      swaps.push([
        o,
        source,
        new THREE.ShaderMaterial({
          uniforms: { uColor: { value: source.color } },
          vertexShader: `varying float vZ; varying vec3 vN; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vZ = w.z; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
          fragmentShader: `varying float vZ; varying vec3 vN; uniform vec3 uColor; void main() { gl_FragColor = vec4( uColor * ( 0.05 + 0.2 * max( vN.z, 0.0 ) ), vZ ); }`,
          blending: THREE.NoBlending,
          toneMapped: false,
        }),
      ]);
    });
    shared.uRelief.value = target.texture;
    return { target, camera, swaps };
  }

  private drawRelief(): void {
    const { target, camera, swaps } = this.relief;
    const r = this.renderer;
    for (const [mesh, , flat] of swaps) mesh.material = flat;
    // The map keeps one height per point. Fine coils and the tall hand
    // would stand in it as walls, so they are left out.
    for (const o of this.parts.unmapped) o.visible = false;
    const background = this.scene.background;
    this.scene.background = null;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(target);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, camera);
    r.shadowMap.autoUpdate = true;
    this.scene.background = background;
    for (const [mesh, metal] of swaps) mesh.material = metal;
    for (const o of this.parts.unmapped) o.visible = true;
  }

  private pose(phase: number, amplitude: number): void {
    const p = poseAt(phase, amplitude);
    const { moving, springAngle } = this.parts;
    moving.balance.rotation.z = p.balance * RAD;
    springAngle.value = p.balance * RAD;
    moving.fork.rotation.z = (LINE_DEG + p.fork) * RAD;
    const escape = p.wheel + this.escape.carry;
    moving.escape.rotation.z = escape * RAD;
    moving.ratchet.rotation.z = this.wound * RAD;
    moving.hand.rotation.z = this.hand.angle * RAD;
    const train = trainPose(escape, this.wound, this.hand.angle);
    for (const name of Object.keys(train) as Array<keyof typeof train>) moving[name].rotation.z = train[name] * RAD;
    const c = this.chronograph.pose(train.relay);
    moving.clutch.rotation.z = c.clutch * RAD;
    const [x, y] = couplingAt(c.clutch);
    moving.coupling.position.set(x, y, 0);
    moving.coupling.rotation.z = c.coupling * RAD;
    moving.counter.rotation.z = moving.counterHand.rotation.z = c.counter * RAD;
    moving.column.rotation.z = (CLUTCH_AT + c.column) * RAD;
    moving.hammer.rotation.z = -c.hammer * RAD;
    moving.mainspring.rotation.z = moving.drum.rotation.z;
    moving.needle.rotation.z = moving.hand.rotation.z;
    const { knob, stemPinion } = this.parts.controls;
    const stem = stemAt(train.setting);
    stemPinion.rotation.y = stem * RAD;
    knob.rotation.y = (stem + this.slipped) * RAD;
  }

  /**
   * A new song restarts the escapement's count. Carry the wheel over by
   * whole teeth, so it still rests on its stone but the train goes on
   * from where it stands.
   */
  private carryOver(f: Movement3DFrame): void {
    const e = this.escape;
    const wheel = poseAt(f.phase, f.amplitudeDeg).wheel;
    const tooth = 2 * STEP_DEG;
    const jump = wheel + e.carry - (e.last ?? wheel);
    if (Math.abs(jump) > tooth) e.carry -= Math.round(jump / tooth) * tooth;
    e.last = wheel + e.carry;
  }

  /** The hand is sprung to the stepping seconds wheel, so it glides. */
  private glideHand(f: Movement3DFrame): void {
    const h = this.hand;
    const stepped = trainPose(this.escape.last ?? 0, 0, 0).seconds;
    h.goal += stepped - (h.stepped ?? stepped);
    h.stepped = stepped;
    h.angle += (h.goal - h.angle) * (1 - Math.exp(-f.dt / ESCAPEMENT.GLIDE_TAU));
  }

  /** The song's parts set the complications off; the train moves them. */
  private moveWorks(f: Movement3DFrame): void {
    const called = `${f.chrono} ${f.moon} ${f.date}`;
    this.part.since = called === this.part.called ? this.part.since + f.dt : 0;
    this.part.called = called;
    const train = trainPose(this.escape.last ?? 0, 0, 0);
    this.chronograph.step(f.dt, f.chrono, train.relay);
    this.moonDisc.step(f.dt, f.moon, train.moonDrive);
    this.bigDate.step(f.dt, f.date);
    const { moon, moonPinion, units, tens, unitsSpring, tensSpring } = this.parts.moving;
    moon.rotation.z = this.moonDisc.angle * RAD;
    moonPinion.rotation.z = this.moonDisc.pinion * RAD;
    units.rotation.z = this.bigDate.units.angle * RAD;
    tens.rotation.z = this.bigDate.tens.angle * RAD;
    unitsSpring.rotation.z = this.bigDate.units.jumper * RAD;
    tensSpring.rotation.z = this.bigDate.tens.jumper * RAD;
  }

  private moveLever(f: Movement3DFrame): void {
    if (!f.canRegulate && this.touch.canRegulate) this.touch.resetRegulator();
    this.touch.canRegulate = f.canRegulate;
    const l = this.lever;
    if (l.at === l.goal) return;
    l.at += (l.goal - l.at) * (1 - Math.exp(-f.dt / 0.05));
    if (Math.abs(l.goal - l.at) < 0.002) l.at = l.goal;
    this.parts.controls.setRegulator(l.at);
  }

  /** Aim the shadow and reflection maps at what the camera can see. */
  private frameMaps(focus: number): void {
    const { target } = this.controls;
    const across = focus * Math.tan((this.camera.fov / 2) * RAD) * Math.max(1, this.camera.aspect);
    // Beyond this the whole movement is in view, so cover exactly that.
    const height = TOP * this.apart.at;
    const all = 540 + height * 0.36;
    const wide = across * 1.55 > all;
    const half = wide ? all : Math.max(190, across * 1.55);
    const centre = wide ? HOME : target;
    this.key.target.position.set(centre.x, centre.y, wide || !height ? HOME.z + height / 2 : centre.z);
    const { shadow } = this.key;
    const sc = shadow.camera;
    const far = 1700 + height * 2.2;
    if (sc.right !== half || sc.far !== far) {
      sc.left = sc.bottom = -half;
      sc.right = sc.top = half;
      sc.far = far;
      // The bias is a share of the depth covered: keep it one unit.
      shadow.bias = -0.96 / (far - sc.near);
      sc.updateProjectionMatrix();
    }
    const { camera } = this.relief;
    camera.left = camera.bottom = -half;
    camera.right = camera.top = half;
    camera.position.set(centre.x, centre.y, 400);
    camera.lookAt(centre.x, centre.y, 0);
    camera.updateProjectionMatrix();
    shared.uReliefRect.value.set(centre.x, centre.y, half);
  }

  update(f: Movement3DFrame): void {
    if (!this.host.clientWidth) return;
    this.adapt(f.dt);
    this.moveLayers(f);

    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + f.dt / g.seconds);
      const k = g.t * g.t * (3 - 2 * g.t);
      const s = new THREE.Spherical(
        g.from.radius + (g.to.radius - g.from.radius) * k,
        g.from.phi + (g.to.phi - g.from.phi) * k,
        g.from.theta + (g.to.theta - g.from.theta) * k,
      );
      this.controls.target.lerpVectors(g.target, this.home, k);
      this.camera.position.setFromSpherical(s).add(this.controls.target);
      if (g.t === 1) this.glide = null;
    }
    this.controls.update();
    if (this.glide) this.zoomed = this.camera.position.distanceTo(this.controls.target);
    else this.zoomToPointer();
    this.camera.updateMatrixWorld();
    this.touch.update(f.dt, f.state, Touch.speedAt(this.lever.goal));
    this.annotate(f);

    // The lamp has mass: it eases after the pointer.
    this.lampDir.lerp(this.lampGoal, 1 - Math.exp(-f.dt / 0.28)).normalize();
    // Shadows follow the lamp in full, the studio only half way: swung
    // further, polished metal would lose the light tent and go black.
    const lamp = KEY_DIR.clone().lerp(this.lampDir, 1 + (APART.LAMP - 1) * this.apart.at).normalize();
    const swing = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(KEY_DIR, lamp), 0.5);
    // Pulled apart, the movement is seen from further round. Lamp and
    // studio come along, so flat metal still mirrors the main softbox.
    if (this.apart.at > 0) {
      const mirrored = this.camera.position.clone().sub(this.controls.target).normalize();
      mirrored.set(-mirrored.x, -mirrored.y, mirrored.z);
      const follow = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(KEY_DIR, mirrored), APART.FOLLOW * this.apart.at);
      swing.premultiply(follow);
      lamp.applyQuaternion(follow);
    }
    this.scene.environmentRotation.setFromQuaternion(swing);

    const face = new THREE.Color(MATERIAL.WARM_LIGHT).lerp(new THREE.Color(MATERIAL.COOL_LIGHT), f.temp01);
    for (const m of this.parts.gilded) tint(m, face, face.clone().lerp(new THREE.Color('#ffffff'), 0.25));

    // Bass winds the mainspring, unless the watch or the crown is held.
    if (this.touch.held !== 'crown') this.wound += f.running01 * (WINDING_RATE.BASE_DPS + WINDING_RATE.BASS_DPS * f.bass01) * f.dt;
    if (f.dt > 0) this.handWinding += (this.woundByHand / f.dt - this.handWinding) * (1 - Math.exp(-f.dt / 0.08));
    this.woundByHand = 0;
    this.moveLever(f);
    this.carryOver(f);
    this.glideHand(f);
    this.moveWorks(f);
    // Same fan as the drawing: empty at 140°, full at 40°, 0 straight up.
    this.parts.moving.reserve.rotation.z = (50 - 100 * f.reserve01) * RAD;

    const focus = this.camera.position.distanceTo(this.controls.target);
    this.frameMaps(focus);
    this.pose(f.phase, f.amplitudeDeg);
    if (shared.uClose.value > 0) this.drawRelief();

    // Focus is pulled to the part being read about.
    const read = this.readingAt();
    const facing = this.controls.target.clone().sub(this.camera.position).normalize();
    const pull = read ? read.sub(this.camera.position).dot(facing) - focus : 0;
    this.focusPull += (pull - this.focusPull) * (1 - Math.exp(-f.dt / 0.18));

    const side = new THREE.Vector3(0, 0, 1).cross(lamp).normalize();
    const over = lamp.clone().cross(side);
    const peak = 2 * Math.PI * f.freqHz * f.amplitudeDeg * RAD * TIMING_R;
    const shutter = Math.min(SHUTTER, peak > 0 ? MAX_STEP / peak : SHUTTER);
    const open = 2 * Math.PI * f.freqHz * shutter * Math.min(8, this.lens.samples);
    // Close the lens as it moves in, or nothing would stay sharp.
    this.lens.aperture = Math.min(MAX_APERTURE, APERTURE * Math.pow(focus / DISTANCE, 1.8)) * (1 - 0.55 * this.apart.at);
    // How far the balance turns while the shutter is open, rad.
    const swept = open * f.amplitudeDeg * RAD * Math.abs(Math.cos(f.phase));
    const step = swept / this.lens.samples;
    this.parts.balanceSpeed.value = Math.min(1, (swept * TIMING_R) / 9);
    this.parts.slots.visible = swept * TIMING_R < 5;
    this.parts.timingStretch.value =
      step > 1e-6 ? Math.min(1.6, (Math.max(1, Math.round(TIMING_WIDTH / step)) * step) / TIMING_WIDTH) : 1;
    const lampAt = 900 + TOP * 1.1 * this.apart.at;
    this.lens.shoot(this.scene, this.camera, focus + this.focusPull, this.apart.at === this.apart.goal, (e) => {
      this.pose(f.phase - (1 - e.time) * open, f.amplitudeDeg);
      this.key.position
        .copy(lamp)
        .addScaledVector(side, (e.lamp[0] - 0.5) * 0.42)
        .addScaledVector(over, (e.lamp[1] - 0.5) * 0.3)
        .multiplyScalar(lampAt)
        .add(this.key.target.position);
      shared.uSeed.value.copy(e.seed);
    });

    const done = this.onFrame;
    this.onFrame = null;
    done?.();
  }

  /**
   * Hold the display's frame rate: step the quality down when frames run
   * late, and back up when there has been room for a while. A step up
   * that fails doubles the wait before the next try, so it settles. Now
   * and then a long gap says nothing about speed, and a hidden tab draws
   * only a few frames a second; but gap after gap means a slow device.
   */
  private adapt(dt: number): void {
    if (this.fixedSamples !== null) {
      this.lens.samples = this.fixedSamples;
      return;
    }
    const p = this.pace;
    const now = performance.now();
    const gap = now - p.last;
    p.last = now;
    p.late = gap > 60 && gap < 250 ? p.late + 1 : 0;
    if (p.late > 5 && p.level > 0) {
      p.wait = Math.min(60, p.wait * 2);
      this.setQuality(Math.max(0, p.level - 2));
      return;
    }
    if (dt > 0.06) p.settle = 0.5;
    if (p.settle > 0 || dt <= 0) {
      p.settle -= dt;
      p.slow = p.fast = 0;
      return;
    }
    p.slow = dt > 0.0205 ? p.slow + 1 : Math.max(0, p.slow - 0.25);
    p.fast = dt < 0.0175 ? p.fast + dt : Math.max(0, p.fast - dt * 4);
    if (p.slow > 10 && p.level > 0) {
      p.wait = Math.min(60, p.wait * 2);
      this.setQuality(p.level - 1);
    } else if (p.fast > p.wait && p.level < QUALITY.length - 1) {
      this.setQuality(p.level + 1);
    }
  }

  private setQuality(level: number): void {
    Object.assign(this.pace, { level, slow: 0, fast: 0, late: 0, settle: 0.2 });
    const [samples, scale] = QUALITY[level];
    this.lens.samples = samples;
    if (scale !== this.pixelScale) {
      this.pixelScale = scale;
      this.resize();
    }
  }

  /** Current load, for tuning. */
  get stats(): { samples: number; pixels: string; triangles: number } {
    let triangles = 0;
    this.parts.root.traverse((o) => {
      if (o instanceof THREE.Mesh) triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    });
    return { samples: this.lens.samples, pixels: `${this.canvas.width}×${this.canvas.height}`, triangles };
  }
}
