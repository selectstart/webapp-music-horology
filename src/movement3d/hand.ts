/**
 * A finger on the balance wheel, and what the watch does about it.
 *
 * Holding is friction: the song and the balance lose speed together until
 * both stand still. From then on the balance is wherever the finger puts
 * it, and the escapement works as it does on the bench: pushed far enough
 * past the middle, the balance unlocks one tooth, in either direction.
 * Let go, and the hairspring pulls it back. If that swing is wide enough
 * to unlock the escapement the watch starts; if not it settles, stopped.
 */
import { TEMPO, TOUCH } from '../mappings';
import type { BeatEvent, Escapement, Spring } from '../movement/physics';
import { LIFT_DEG } from './escapement';

/**
 * free: running by itself. drag: being braked. held: stopped under the
 * finger. loose: let go, but too gently to run. starting: flicked or
 * wound into life. recover: let go before it had stopped.
 */
export type HandState = 'free' | 'drag' | 'held' | 'loose' | 'starting' | 'recover';

/** Swing that reliably unlocks the escapement, deg. */
export const START_DEG = LIFT_DEG * 1.15;
/** Furthest a hand can turn the balance before the banking stops it. */
const TURN_LIMIT = 320;
/** While in the hand the pose is written as a point on a swing this wide. */
const CARRY_DEG = 340;
/** Share of its swing a loose balance loses per radian. */
const LOOSE_DAMPING = 0.07;

export class BalanceHand {
  state: HandState = 'free';
  /** Song speed, as a share of what the regulator is set to. */
  rate = 1;

  /** Balance angle and speed while in the hand, deg and deg/s. */
  private angle = 0;
  private speed = 0;
  /** Turned by the finger since the last frame, deg. */
  private turned = 0;
  /** The beat the escapement is waiting to complete. */
  private beat = 0;
  private braking = { amplitude: 0, rate: 1 };
  private beats: BeatEvent[] = [];

  /**
   * `onStart` is asked whenever the watch is about to run by itself. It
   * sets the music going and says whether there is anything to run on.
   */
  constructor(
    private escapement: Escapement,
    private amplitude: Spring,
    private onStart: () => boolean,
  ) {}

  /** The balance is not running: held, or standing still. */
  get stopped(): boolean {
    return this.state === 'held' || this.state === 'loose';
  }

  /** A finger lands on the rim. */
  grab(): void {
    if (this.state === 'drag' || this.state === 'held') return;
    if (this.state === 'loose') {
      this.state = 'held';
      this.speed = this.turned = 0;
      return;
    }
    if (this.state === 'free') this.rate = 1;
    this.braking = { amplitude: this.amplitude.value, rate: this.rate };
    this.state = 'drag';
  }

  /** Take hold of a watch that is not running, or only just running down. */
  grabStill(): void {
    if (!this.stopped) this.take();
    this.state = 'held';
    this.rate = 0;
  }

  /** The finger turns the rim. */
  turn(deg: number): void {
    if (this.state === 'held') this.turned += deg;
  }

  /** The finger lifts, still moving at this speed (deg/s). */
  release(speed: number, hz: number): void {
    if (this.state === 'drag') {
      this.state = 'recover';
    } else if (this.state === 'held') {
      this.turnTo(this.angle + this.turned);
      this.turned = 0;
      this.speed = speed;
      const swing = Math.hypot(this.angle, speed / (2 * Math.PI * hz));
      if (swing > START_DEG && this.onStart()) this.launch(Math.min(300, swing), hz);
      else this.state = 'loose';
      this.rate = 0;
    }
  }

  /** Set a stopped balance going without a finger: wound, or tapped. */
  start(hz: number): void {
    if (this.state !== 'free' && !this.stopped) return;
    if (this.state === 'free') this.take();
    if (!this.onStart()) {
      this.state = 'loose';
      return;
    }
    const forward = this.beat % 2 === 0 ? -1 : 1;
    this.speed = forward * START_DEG * 2 * Math.PI * hz;
    this.launch(Math.hypot(this.angle, START_DEG), hz);
    this.rate = 0;
  }

  /** Forget the hand: a new song, or a new source, takes over. */
  reset(): void {
    if (this.stopped) {
      const swing = Math.max(1, Math.abs(this.angle));
      this.escapement.phase = this.beat * Math.PI + Math.asin(this.passed / swing);
      this.amplitude.snapTo(swing);
    }
    this.state = 'free';
    this.rate = 1;
    this.turned = this.speed = 0;
  }

  /**
   * Advance one frame. `hz` is the balance's rate at the regulator's
   * setting, `target` the swing the music asks for, `grid` the phase that
   * puts beats on the song's beats. Returns the beats that went by.
   */
  step(dt: number, hz: number, target: number, grid: number | null): BeatEvent[] {
    const e = this.escapement;
    this.beats = [];
    switch (this.state) {
      case 'drag': {
        this.rate = Math.max(0, this.rate - dt / TOUCH.DRAG_S);
        const { amplitude, rate } = this.braking;
        const left = rate > 0 ? this.rate / rate : 0;
        // It ends within the lift angle, so that let go, it stays put.
        const end = Math.min(amplitude, LIFT_DEG);
        this.amplitude.snapTo(end + (amplitude - end) * left);
        this.beats = this.run(dt, hz * this.rate, grid);
        if (this.rate === 0) {
          this.take();
          this.state = 'held';
        }
        break;
      }
      case 'recover':
        this.rate = Math.min(1, this.rate + dt / TOUCH.RECOVER_S);
        this.amplitude.step(target, dt);
        this.beats = this.run(dt, hz * this.rate, grid);
        if (this.rate === 1) this.state = 'free';
        break;
      case 'starting':
        // The balance is up to speed at once; the song catches up.
        this.beats = this.run(dt, this.meet(hz, grid), null);
        this.rate = Math.min(1, this.rate + dt / TOUCH.START_S);
        this.amplitude.step(target, dt);
        if (this.rate === 1) this.state = 'free';
        break;
      case 'held': {
        const speed = dt > 0 ? this.turned / dt : 0;
        this.turnTo(this.angle + this.turned);
        this.turned = 0;
        this.speed += (speed - this.speed) * (1 - Math.exp(-dt / 0.04));
        // Turning the balance by hand moves the song on, like a record.
        this.rate = Math.min(1, Math.abs(this.speed) / (4 * TOUCH.HAND_SWING_DEG * hz));
        if (this.rate < 0.01) this.rate = 0;
        this.write();
        break;
      }
      case 'loose': {
        this.rate = 0;
        const w = 2 * Math.PI * hz;
        const n = Math.max(1, Math.ceil(dt / 0.002));
        for (let i = 0; i < n; i++) {
          this.speed -= (w * w * this.angle + 2 * LOOSE_DAMPING * w * this.speed) * (dt / n);
          this.turnTo(this.angle + (this.speed * dt) / n);
        }
        if (Math.abs(this.angle) < 0.02 && Math.abs(this.speed) < 0.5) this.angle = this.speed = 0;
        this.write();
        break;
      }
    }
    if (!this.stopped) e.targetFreq = e.freq;
    return this.beats;
  }

  /**
   * The rate that brings the balance onto a beat just as the song reaches
   * full speed: a little fast or slow, whichever beat is nearer.
   */
  private meet(hz: number, grid: number | null): number {
    if (grid === null) return hz;
    const left = (1 - this.rate) * TOUCH.START_S;
    // While it speeds up the song covers less ground than the balance.
    const gap = this.escapement.phase - grid + Math.PI * hz * left * (1 - this.rate);
    const off = gap - Math.PI * Math.round(gap / Math.PI);
    const freq = hz - off / (2 * Math.PI * Math.max(left, 0.05));
    return Math.max(hz * 0.7, Math.min(hz * 1.3, freq));
  }

  private run(dt: number, freq: number, grid: number | null): BeatEvent[] {
    this.escapement.freq = this.escapement.targetFreq = freq;
    return this.escapement.step(dt, grid, TEMPO.FREQ_GLIDE_TAU);
  }

  /** How far through the current beat the balance is: 0 at the middle. */
  private get passed(): number {
    return this.beat % 2 === 0 ? -this.angle : this.angle;
  }

  /** Read the balance's place from the running escapement. */
  private take(): void {
    const { phase } = this.escapement;
    this.beat = Math.round(phase / Math.PI);
    this.angle = -this.amplitude.value * Math.sin(phase);
    this.speed = this.turned = 0;
    this.turnTo(this.angle);
  }

  private turnTo(angle: number): void {
    this.angle = Math.max(-TURN_LIMIT, Math.min(TURN_LIMIT, angle));
    // Past the lift angle the tooth has dropped and the fork has flipped,
    // so the way back is already the next beat.
    if (this.passed > LIFT_DEG + 0.5) {
      this.beat++;
      this.beats.push({ count: this.beat, side: this.beat % 2 === 0 ? 1 : -1 });
    }
  }

  /** Put the balance where the hand has it, in the escapement's terms. */
  private write(): void {
    const e = this.escapement;
    const at = Math.asin(this.passed / CARRY_DEG);
    e.phase = this.beat * Math.PI + at;
    e.beatCount = Math.floor(e.phase / Math.PI);
    // Its real speed, so the lens blurs it by the right amount.
    e.freq = Math.abs(this.speed) / (2 * Math.PI * CARRY_DEG * Math.cos(at));
    e.targetFreq = 0;
    this.amplitude.snapTo(CARRY_DEG);
  }

  /** Let it swing by itself from its present angle and speed. */
  private launch(swing: number, hz: number): void {
    const { passed } = this;
    const towards = this.beat % 2 === 0 ? -this.speed : this.speed;
    let at = Math.asin(Math.max(-1, Math.min(1, passed / swing)));
    // Still on its way out: finish that swing first. Inside the lift angle
    // the tooth is half released, so there it may only go on.
    if (towards < 0 && passed < -LIFT_DEG) at = -Math.PI - at;
    const e = this.escapement;
    e.phase = this.beat * Math.PI + at;
    e.beatCount = Math.floor(e.phase / Math.PI);
    e.freq = e.targetFreq = hz;
    this.amplitude.snapTo(swing);
    this.state = 'starting';
  }
}
