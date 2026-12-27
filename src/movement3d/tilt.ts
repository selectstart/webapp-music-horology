/**
 * Tilting a phone moves the light. The lamp stays put in the room while
 * the watch turns under it, as it would in the hand.
 *
 * Only the direction of gravity is used. Unlike the compass heading it
 * does not drift, and it is steady in any position the phone is held in.
 */
import { RAD, rotate, type Pt } from './outline';

/** Up, as seen by the phone: x to its right, y to its top, z out of the
 *  screen. */
type Up = [number, number, number];

/** Lamp travel for a given tilt: about 20° takes it from side to side. */
const GAIN = 3;
/** The way the phone is held becomes the new middle over this long, s. */
const SETTLE = 9;

interface Asking {
  requestPermission?: () => Promise<'granted' | 'denied' | 'default'>;
}

export function upFrom(beta: number, gamma: number): Up {
  const [b, g] = [beta * RAD, gamma * RAD];
  return [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
}

/** How far a lamp straight overhead has moved across a screen turned by
 *  `screen` degrees, as the phone went from `rest` to `now`. */
export function lampShift(rest: Up, now: Up, screen: number): Pt {
  // The turn that takes one up to the other, applied to the screen's normal.
  const x = rest[2] * now[0] - rest[0] * now[2];
  const y = rest[2] * now[1] - rest[1] * now[2];
  return rotate([x * GAIN, y * GAIN], screen);
}

export class Tilt {
  private rest: Up | null = null;
  private last = 0;

  /** `move` gets the lamp's travel from its usual place, -1..1. */
  constructor(private move: (x: number, y: number) => void) {
    window.addEventListener('deviceorientation', (e) => this.read(e));
  }

  /** A handheld device that reports how it is held, which browsers only
   *  do for secure pages. */
  static get possible(): boolean {
    return window.isSecureContext && 'DeviceOrientationEvent' in window && window.matchMedia('(pointer: coarse)').matches;
  }

  /** The lamp is following the phone at the moment. */
  get live(): boolean {
    return performance.now() - this.last < 1000;
  }

  /** iPhones report nothing until the user has allowed it, and may only
   *  be asked in answer to a tap. */
  static get canAsk(): boolean {
    return typeof (DeviceOrientationEvent as Asking).requestPermission === 'function';
  }

  async ask(): Promise<boolean> {
    const answer = await (DeviceOrientationEvent as Asking).requestPermission!().catch(() => 'denied');
    return answer === 'granted';
  }

  private read({ beta, gamma }: DeviceOrientationEvent): void {
    // Computers send one empty reading.
    if (beta === null || gamma === null) return;
    const now = performance.now();
    const up = upFrom(beta, gamma);
    if (!this.rest) this.rest = up;
    const k = 1 - Math.exp(-Math.min(0.5, (now - this.last) / 1000) / SETTLE);
    this.rest = this.rest.map((v, i) => v + (up[i] - v) * k) as Up;
    this.last = now;
    const [x, y] = lampShift(this.rest, up, screen.orientation?.angle ?? 0);
    this.move(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
  }
}
