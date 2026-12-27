/**
 * Hands on the 3D movement: finds which part is under the pointer, turns
 * a drag into a turn of that part, and labels the three that respond.
 * Anything else still belongs to the camera. In the exploded view a quick
 * press on any part asks what it is, so there a part is only taken hold
 * of once the press lasts or moves.
 */
import * as THREE from 'three';
import { TOUCH } from '../mappings';
import { BALANCE } from './escapement';
import { BALANCE_COCK, BALANCE_ROOT, PLATE_R, REGULATOR, REGULATOR_COIL, STEM, Z } from './layout';
import type { LayerName } from './layers';
import { add, angleOf, dist, inside, polar, RAD, rotate, type Pt } from './outline';

export type Part = 'balance' | 'crown' | 'regulator';

/** What the watch is doing, for the labels. */
export type WatchState = 'running' | 'stopped' | 'ended' | 'idle';

/** Where on the page a pointer is. */
export type Spot = Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>;

/** What the scene can say about its parts. */
export interface TouchScene {
  /** The parts have left their places. */
  isApart(): boolean;
  /** The part under the pointer, once they have. */
  find(at: Spot): LayerName | null;
  /** How far a layer is from its place in the assembled watch. */
  shift(name: LayerName): THREE.Vector3;
  /** Name whatever is under the pointer or in the hand. */
  tag(name: LayerName | null, doing: string, at: Spot | null): void;
}

export interface TouchHooks {
  /** A still click on the movement. */
  tap(at: Spot): void;
  /** Any part has been taken hold of. */
  press(part: Part): void;
  /** The balance under a finger: turned by deg, let go at deg/s. */
  turnBalance(deg: number): void;
  releaseBalance(speed: number): void;
  /** The crown, deg; positive winds. */
  turnCrown(deg: number): void;
  /** The regulator lever, deg from its true setting; positive is faster. */
  setRegulator(deg: number): void;
}

const BACK = angleOf(BALANCE, BALANCE_ROOT);
/** Drag, in caliber units, that takes the regulator end to end one way. */
const REGULATOR_TRAVEL = 130;
/** The lever rests at its true setting until pushed this far, deg. */
const DETENT = 0.5;

/** The plate's left edge at the height of a point: text reads best past it. */
const EDGE = ([, y]: Pt): number => -Math.sqrt(PLATE_R ** 2 - y ** 2);
const RIM_SPOT = add(BALANCE, polar(168, 160));
const RIM_FOOT = add(BALANCE, polar(168, -68));
const TAIL_SPOT = add(BALANCE, rotate([78, 0], BACK));
/** Each label's part, and how far out (in X) its text should clear. */
const LABELS: Record<Part, { name: string; at: [number, number, number]; clear: number; side: 'left' | 'right' }> = {
  balance: { name: 'Balance', at: [...RIM_SPOT, Z.rim[1]] as [number, number, number], clear: EDGE(RIM_SPOT), side: 'left' },
  crown: { name: 'Crown', at: [STEM.x + STEM.knobR, (STEM.knob[0] + STEM.knob[1]) / 2, STEM.z], clear: STEM.x + STEM.knobR, side: 'right' },
  regulator: { name: 'Regulator', at: [...TAIL_SPOT, Z.regulator[1]] as [number, number, number], clear: EDGE(TAIL_SPOT), side: 'left' },
};

/** The layers a hand can move, and which control each one is. */
const CONTROLS: Partial<Record<LayerName, Part>> = { balance: 'balance', hairspring: 'balance', crown: 'crown', regulator: 'regulator' };
/** How long a press lasts before it takes hold, ms: in the exploded view,
 *  where a quick one asks about the part, and of a finger, which may be
 *  the first of two that pinch. */
const TAKE_AFTER = { apart: 180, finger: 90 } as const;

/** Shortest line from a part to its label, px. */
const LEADER = 32;
/** Where the plate fills the width, as on a phone held upright, these two
 *  are named below it, one either side of the middle, with a line up. */
const BELOW: Partial<Record<Part, [number, number, number]>> = {
  balance: [...RIM_FOOT, Z.rim[1]],
  regulator: [...TAIL_SPOT, Z.regulator[1]],
};
/** Lower edge of the plate's rim. */
const UNDERSIDE = -34;
/** Height over width from which there is no room beside the plate. The
 *  camera then stands further back, which leaves some below. */
export const UPRIGHT = 0.78;
/** Least height between two labels on the same side, px. */
const APART = 44;

const DOING: Record<WatchState, Record<'balance' | 'crown', string>> = {
  running: { balance: 'hold to stop the song', crown: 'drag right to wind' },
  stopped: { balance: 'flick to start', crown: 'wind to start' },
  ended: { balance: 'flick to play again', crown: 'wind to play again' },
  idle: { balance: 'turn it', crown: 'drag right to wind' },
};

export class Touch {
  /** The part in the hand. */
  held: Part | null = null;
  /** Off while the music is live: nothing can hurry a room. */
  canRegulate = true;

  private hovered: Part | null = null;
  /** Exploded view: the layer under the pointer, and a move to look at. */
  private over: LayerName | null = null;
  private moved: Spot | null = null;
  private at: Spot | null = null;
  /** A press on a part that has yet to become a hold or a tap. */
  private waiting: { part: Part; timer: number; press: PointerEvent } | null = null;
  private lever = 0;
  private last: Pt = [0, 0];
  private pressed = { x: 0, y: 0, time: 0, moved: false };
  private turns: Array<{ time: number; deg: number }> = [];
  private labels: Record<Part, { root: HTMLElement; text: HTMLElement; left: number }>;
  private state: WatchState = 'idle';
  private introduced = false;

  constructor(
    private host: HTMLElement,
    private canvas: HTMLCanvasElement,
    private camera: THREE.PerspectiveCamera,
    private scene: TouchScene,
    private hooks: TouchHooks,
  ) {
    const label = (part: Part): { root: HTMLElement; text: HTMLElement; left: number } => {
      const root = document.createElement('div');
      root.className = `part-label ${LABELS[part].side}`;
      root.setAttribute('aria-hidden', 'true');
      const name = document.createElement('b');
      name.textContent = LABELS[part].name;
      const text = document.createElement('span');
      root.append(name, text);
      host.appendChild(root);
      return { root, text, left: 0 };
    };
    this.labels = { balance: label('balance'), crown: label('crown'), regulator: label('regulator') };

    // Listening on the way down lets a part claim the press before the
    // camera controls see it.
    host.addEventListener('pointerdown', (e) => this.down(e), { capture: true });
    host.addEventListener('pointermove', (e) => this.move(e), { capture: true });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      host.addEventListener(end, (e) => this.up(e), { capture: true });
    }
    host.addEventListener('pointerleave', () => {
      this.hover(null);
      this.over = this.moved = null;
    });
  }

  /** Put the lever back to its true setting. */
  resetRegulator(): void {
    this.lever = 0;
    this.hooks.setRegulator(0);
  }

  /* ── Finding the part ─────────────────────────────────────────────── */

  /** Where the pointer meets the level plane at height z. */
  private meet(e: Spot, z: number): Pt | null {
    const box = this.canvas.getBoundingClientRect();
    const at = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(at, this.camera);
    const { origin, direction } = ray.ray;
    const t = (z - origin.z) / direction.z;
    return t > 0 && Number.isFinite(t) ? [origin.x + direction.x * t, origin.y + direction.y * t] : null;
  }

  private pick(e: Spot): Part | null {
    // Fingers are blunter than pointers: give them a margin.
    const unit = (2 * this.camera.position.z * Math.tan((this.camera.fov / 2) * RAD)) / (this.canvas.clientHeight || 1);
    const slack = (e.pointerType === 'mouse' ? 3 : 14) * unit;

    const knob = this.meet(e, STEM.z + STEM.knobR * 0.7);
    if (knob && Math.abs(knob[0] - STEM.x) < STEM.knobR + slack && knob[1] > STEM.knob[0] - slack && knob[1] < STEM.knob[1] + 8 + slack) return 'crown';

    const top = this.meet(e, Z.regulator[1]);
    if (top && this.canRegulate) {
      const [x, y] = rotate([top[0] - BALANCE[0], top[1] - BALANCE[1]], -BACK);
      if (x > -30 && x < 116 && Math.abs(y) < 30 + slack * 0.4) return 'regulator';
      // The arm that carries the curb pins.
      const [ax, ay] = rotate([top[0] - BALANCE[0], top[1] - BALANCE[1]], -REGULATOR.pins);
      if (ax > 0 && ax < REGULATOR_COIL.pins[1] + 6 && Math.abs(ay) < 7 + slack * 0.4) return 'regulator';
    }

    const cock = this.meet(e, Z.balanceCock[1]);
    if (cock && inside(cock, BALANCE_COCK)) return null;
    const rim = this.meet(e, Z.rim[1]);
    return rim && dist(rim, BALANCE) < 170 + slack * 0.5 ? 'balance' : null;
  }

  /* ── Pointer ──────────────────────────────────────────────────────── */

  private down(e: PointerEvent): void {
    // A press this has already let go of, on its way to the camera.
    if (!e.isTrusted) return;
    this.at = e;
    if (this.waiting && e.pointerType === 'touch' && !this.held) {
      // Two fingers at once are a pinch: the camera gets them both.
      const { press, timer } = this.waiting;
      window.clearTimeout(timer);
      this.waiting = null;
      this.canvas.dispatchEvent(new PointerEvent('pointerdown', press));
      return;
    }
    if (this.held || this.waiting) {
      // One part at a time; a second finger waits.
      e.stopPropagation();
      return;
    }
    if (e.button !== 0 || !e.isPrimary) return;
    const apart = this.scene.isApart();
    const found = apart ? this.scene.find(e) : null;
    const part = apart ? (found && CONTROLS[found]) ?? null : this.pick(e);
    if (!part || (part === 'regulator' && !this.canRegulate)) return;
    e.stopPropagation();
    this.canvas.setPointerCapture(e.pointerId);
    this.pressed = { x: e.clientX, y: e.clientY, time: e.timeStamp, moved: false };
    const wait = apart ? TAKE_AFTER.apart : e.pointerType === 'touch' ? TAKE_AFTER.finger : 0;
    if (wait) this.waiting = { part, press: e, timer: window.setTimeout(() => this.take(part, e), wait) };
    else this.take(part, e);
  }

  /** Close the hand on a part, where it was pressed. */
  private take(part: Part, pressedAt: Spot): void {
    if (this.waiting) window.clearTimeout(this.waiting.timer);
    this.waiting = null;
    this.held = part;
    this.last = this.grip(pressedAt) ?? [0, 0];
    this.turns = [];
    this.host.classList.add('holding');
    this.hooks.press(part);
  }

  /** The pointer on the plane the held part moves in, as if assembled. */
  private grip(e: Spot): Pt | null {
    if (!this.held) return null;
    const { x, y, z } = this.scene.shift(this.held);
    const at = this.meet(e, z + (this.held === 'crown' ? STEM.z + STEM.knobR : this.held === 'regulator' ? Z.regulator[1] : Z.rim[1]));
    return at && [at[0] - x, at[1] - y];
  }

  private move(e: PointerEvent): void {
    this.at = e;
    if (this.waiting && e.isPrimary && Math.hypot(e.clientX - this.pressed.x, e.clientY - this.pressed.y) > 5) {
      this.take(this.waiting.part, { clientX: this.pressed.x, clientY: this.pressed.y, pointerType: e.pointerType });
    }
    if (!this.held) {
      if (e.pointerType !== 'mouse' || this.waiting) return;
      // Finding a loose part costs more, so that waits for the next frame.
      if (this.scene.isApart()) {
        this.moved = e.buttons ? null : e;
        if (e.buttons) this.over = null;
      } else this.hover(e.buttons ? null : this.pick(e));
      return;
    }
    if (!e.isPrimary) return;
    const at = this.grip(e);
    if (!at) return;
    const from = this.last;
    this.last = at;
    if (Math.hypot(e.clientX - this.pressed.x, e.clientY - this.pressed.y) > 5) this.pressed.moved = true;

    if (this.held === 'crown') {
      // The top of the knob follows the finger.
      this.hooks.turnCrown((at[0] - from[0]) / STEM.knobR / RAD);
    } else if (this.held === 'regulator') {
      // Sideways across the tail: right and down the screen is faster.
      const [, across] = rotate([at[0] - from[0], at[1] - from[1]], -BACK);
      const limit = REGULATOR.range + DETENT;
      this.lever = Math.max(-limit, Math.min(limit, this.lever + (across / REGULATOR_TRAVEL) * REGULATOR.range));
      this.hooks.setRegulator(Math.sign(this.lever) * Math.max(0, Math.abs(this.lever) - DETENT));
    } else {
      // Too close to the staff, the angle means nothing.
      if (dist(at, BALANCE) < 16 || dist(from, BALANCE) < 16) return;
      const deg = ((angleOf(BALANCE, at) - angleOf(BALANCE, from) + 540) % 360) - 180;
      this.turns.push({ time: e.timeStamp, deg });
      this.hooks.turnBalance(deg);
    }
  }

  private up(e: PointerEvent): void {
    if (this.waiting && e.isPrimary) {
      const { part, timer } = this.waiting;
      window.clearTimeout(timer);
      this.waiting = null;
      if (e.type === 'pointerup' && (part === 'balance' || this.scene.isApart())) this.hooks.tap(e);
      return;
    }
    if (!this.held || !e.isPrimary) return;
    const part = this.held;
    this.held = null;
    this.host.classList.remove('holding');
    if (part === 'balance') this.hooks.releaseBalance(this.flick(e.timeStamp));
    // A quick press on the balance is still a tap on the movement.
    const apart = this.scene.isApart();
    const quick = !apart && e.timeStamp - this.pressed.time < 250 && !this.pressed.moved;
    if (e.type === 'pointerup' && part === 'balance' && quick) this.hooks.tap(e);
    if (e.type === 'pointerup' && e.pointerType === 'mouse' && !apart) this.hover(this.pick(e));
  }

  /** How fast the rim was turning as the finger left it, deg/s. */
  private flick(now: number): number {
    const recent = this.turns.filter((t) => now - t.time < 90);
    if (recent.length < 2 || now - recent[recent.length - 1].time > 50) return 0;
    const span = now - recent[0].time;
    const turned = recent.slice(1).reduce((sum, t) => sum + t.deg, 0);
    return Math.max(-4000, Math.min(4000, (turned / Math.max(8, span)) * 1000));
  }

  private hover(part: Part | null): void {
    this.hovered = part;
    this.host.classList.toggle('on-part', part !== null);
  }

  /* ── Labels ───────────────────────────────────────────────────────── */

  /** `speed` is the song's speed at the regulator's setting. */
  update(dt: number, state: WatchState, speed: number): void {
    if (state !== this.state) {
      const { balance, crown, regulator } = this.labels;
      if (state === 'running') {
        balance.left = crown.left = 0;
        // Point the parts out once, the first time the watch runs.
        if (!this.introduced) balance.left = crown.left = regulator.left = 9;
        this.introduced = true;
      } else if (state !== 'idle') {
        balance.left = state === 'stopped' ? 6 : 0;
        crown.left = 6;
      }
      this.state = state;
    }
    const apart = this.scene.isApart();
    if (apart) this.tagLoose(state, speed);
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const upright = h > w * UPRIGHT;
    const project = (x: number, y: number, z: number): [number, number] => {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      return [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h];
    };
    // Seen small, the two on the left would run into each other.
    const [first, second] = [LABELS.balance.at, LABELS.regulator.at].map((at) => project(...at)[1]);
    const nudge = Math.max(0, APART - (second - first)) / 2;
    for (const part of Object.keys(this.labels) as Part[]) {
      const label = this.labels[part];
      if (this.held) label.left = 0;
      label.left = Math.max(0, label.left - dt);
      const { at, clear, side } = LABELS[part];
      const spot = new THREE.Vector3(...at).project(this.camera);
      // Zoomed in elsewhere, a label would point at nothing.
      const inShot = Math.abs(spot.x) < 0.97 && Math.abs(spot.y) < 0.97;
      const on = !apart && (this.held ? this.held === part : inShot && (this.hovered === part || label.left > 0));
      label.root.classList.toggle('on', on && !(part === 'regulator' && !this.canRegulate));
      if (!on) continue;
      const text = this.doing(part, state, speed);
      if (label.text.textContent !== text) label.text.textContent = text;
      const width = label.root.offsetWidth;
      const foot = upright && BELOW[part];
      label.root.classList.toggle('below', !!foot);
      label.root.classList.toggle('right', foot ? part === 'balance' : side === 'right');
      label.root.classList.toggle('left', foot ? part !== 'balance' : side === 'left');
      if (foot) {
        const [x, y] = project(...foot);
        // Seen at an angle, the plate's lowest point is not in its middle.
        const under = Math.max(...[-110, -100, -90, -80, -70].map((a) => project(...polar(PLATE_R, a), UNDERSIDE)[1])) + 6;
        const inX = Math.max(8, Math.min(w - width - 8, part === 'balance' ? x - 1 : x + 1 - width));
        const inY = Math.min(h - 60, Math.max(y + LEADER, under));
        label.root.style.transform = `translate(${inX.toFixed(1)}px, ${inY.toFixed(1)}px)`;
        label.root.style.setProperty('--lead', `${(inY - y - 6).toFixed(1)}px`);
        label.root.style.setProperty('--at', `${(x - inX).toFixed(1)}px`);
        continue;
      }
      const onScreen = (x: number): [number, number] => project(x, at[1], at[2]);
      const [x, spotY] = onScreen(at[0]);
      const y = spotY + (part === 'balance' ? -nudge : part === 'regulator' ? nudge : 0);
      // The text stands clear of the part if there is room, and a line
      // leads back to it.
      const out = Math.max(LEADER, Math.abs(onScreen(clear)[0] - x) + LEADER);
      const room = side === 'left' ? x - width - 8 : w - x - width - 8;
      const lead = Math.max(LEADER, Math.min(out, room));
      const left = side === 'left' ? x - lead - width : x + lead;
      const inX = Math.max(8, Math.min(w - width - 8, left));
      const inY = Math.max(20, Math.min(h - 20, y));
      label.root.style.transform = `translate(${inX.toFixed(1)}px, ${inY.toFixed(1)}px) translateY(-50%)`;
      label.root.style.setProperty('--lead', `${Math.max(0, lead - 8).toFixed(1)}px`);
    }
  }

  /** What a hand can do with a part, or is doing. */
  private doing(part: Part, state: WatchState, speed: number): string {
    if (part === 'regulator') {
      if (!this.canRegulate) return 'off with the microphone';
      const percent = Math.round((speed - 1) * 100);
      if (percent === 0) return this.held === part ? 'true speed' : 'drag to set speed';
      return `${percent > 0 ? '+' : '−'}${Math.abs(percent)}% ${percent > 0 ? 'faster' : 'slower'}`;
    }
    if (part === 'balance' && state === 'running' && !this.canRegulate) return 'hold to stop the watch';
    return DOING[state][part];
  }

  /** Exploded view: one tag by the pointer instead of the fixed labels. */
  private tagLoose(state: WatchState, speed: number): void {
    this.hovered = null;
    if (this.moved) {
      this.over = this.scene.find(this.moved);
      this.moved = null;
    }
    this.host.classList.toggle('on-part', this.over !== null);
    const name = this.held ?? this.over;
    const part = name && CONTROLS[name];
    this.scene.tag(name, part ? this.doing(part, state, speed) : '', this.at);
  }

  /** Full speed range the lever covers. */
  static speedAt(deg: number): number {
    return Math.pow(TOUCH.FASTEST, deg / REGULATOR.range);
  }
}
