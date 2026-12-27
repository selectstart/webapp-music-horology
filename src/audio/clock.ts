/**
 * Where a song has got to when its speed keeps changing.
 *
 * Web Audio never reports a source's position, so this keeps the same
 * list of speed ramps the source is given and adds up the distance they
 * cover. Ramps are only ever appended, never cancelled, which is what
 * keeps the sum exact: the watch stays on the beat however often a hand
 * stops the song.
 */
export interface Ramp {
  start: number;
  from: number;
  end: number;
  to: number;
}

/** How far ahead of now a change lands, s: longer than a slow frame. */
const AHEAD = 0.04;

export class RateClock {
  private ramps: Array<Ramp & { position: number }>;

  constructor(now: number, rate: number) {
    this.ramps = [{ start: now, from: rate, end: now, to: rate, position: 0 }];
  }

  /** Speed once every ramp so far has finished. */
  get rate(): number {
    return this.ramps[this.ramps.length - 1].to;
  }

  /** Add a change of speed. Null when there is nothing to change. */
  ramp(now: number, to: number): Ramp | null {
    const last = this.ramps[this.ramps.length - 1];
    if (Math.abs(to - last.to) < 1e-5) return null;
    const start = Math.max(last.end, now);
    const end = Math.max(start + 0.002, now + AHEAD);
    const next = { start, from: last.to, end, to, position: this.at(start) };
    this.ramps.push(next);
    while (this.ramps.length > 2 && this.ramps[1].start < now - 1) this.ramps.shift();
    return next;
  }

  /** Song position, s, at a time on the audio clock. */
  at(time: number): number {
    let i = this.ramps.length - 1;
    while (i > 0 && this.ramps[i].start > time) i--;
    const r = this.ramps[i];
    const t = Math.max(0, time - r.start);
    const length = r.end - r.start;
    const inside = Math.min(t, length);
    const ramped = length > 0 ? r.from * inside + ((r.to - r.from) * inside * inside) / (2 * length) : 0;
    return r.position + ramped + r.to * (t - inside);
  }
}
