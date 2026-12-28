/**
 * The complications' own works: the chronograph's clutch, column wheel
 * and flyback, the moon disc and the two discs of the big date. Outlines
 * and motion only, no Three.js, so scripts/mechanics-test.ts can check
 * them like the rest.
 *
 * The song decides when each one acts; how it then moves is up to the
 * parts. The chronograph runs off the watch itself, so holding the balance
 * stops its hand too.
 */
import { COMPLICATIONS as C } from '../mappings';
import { Spring } from '../movement/physics';
import { CARRIER, COUNTER, COUPLING, MOON, MOON_DRIVE, MOON_FIRST, MOON_SECOND, RELAY, TEETH, Z, type Fixed, type Level, type Turning } from './layout';
import {
  add, angleOf, arc, band, bezier, dist, fillet, fromSvg, meshOffset, overlap, polar, RAD, rotate, soften, unite, type Pt,
} from './outline';

const S = fromSvg;
const ring = (c: Pt, r: number, segments = 72): Pt[] => arc(c, r, 0, 360 - 360 / segments, segments - 1);
const minus = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const mod = (a: number, n: number): number => ((a % n) + n) % n;
/** The same direction, within half a turn of straight ahead. */
const near0 = (deg: number): number => mod(deg + 180, 360) - 180;
/** Turn an outline about a point. */
const about = (poly: Pt[], c: Pt, deg: number): Pt[] => poly.map((p) => add(rotate(minus(p, c), deg), c));

/** Stacking order, as [bottom, top] heights above the mainplate. */
export const W = {
  /** Every wheel driven from the rim of the fourth wheel. */
  wheels: Z.fourthWheel,
  clutch: [9.5, 13.5],
  columnBase: [3.5, 7.5],
  columns: [7.5, 30],
  heart: [24, 27],
  hammer: [24, 27.5],
  counterDial: [28.4, 32],
  counterHand: [35.5, 38],
  moonPinion: [24.6, 33],
  moonDisc: [26, 31],
  moonFace: [30, 32],
  moonCover: [38, 42.5],
  star: [7.5, 10.5],
  units: [12, 14.5],
  tens: [16, 18.5],
  dateBridge: [20.5, 24.5],
} as const satisfies Record<string, Level>;

/* ── Followers: anything that rides on the edge of something turning ── */

/**
 * How far a follower must swing about its pivot, in deg along `sign`, to
 * clear a wheel, over one `pitch` of that wheel's rotation. This is what
 * makes a lever lift over a column or a spring over a star's points.
 */
function rider(nose: Pt[], pivot: Pt, wheel: (a: number) => Pt[][], pitch: number, sign: 1 | -1, most: number, steps: number): (a: number) => number {
  const table = Array.from({ length: steps }, (_, i) => {
    const shapes = wheel((i * pitch) / steps);
    const hits = (by: number): boolean => {
      const moved = about(nose, pivot, by * sign);
      return shapes.some((s) => overlap(moved, s) > 0.04);
    };
    if (!hits(0)) return 0;
    let lo = 0;
    let hi = most;
    for (let k = 0; k < 11; k++) {
      const mid = (lo + hi) / 2;
      if (hits(mid)) lo = mid;
      else hi = mid;
    }
    return hi;
  });
  return (a) => {
    const x = (mod(a, pitch) / pitch) * steps;
    const i = Math.floor(x) % steps;
    const [from, to] = [table[i], table[(i + 1) % steps]];
    // Over a sheer edge there is nothing in between.
    return Math.abs(to - from) > most / 6 ? Math.max(from, to) : from + (to - from) * (x - Math.floor(x));
  };
}

/* ── Chronograph ────────────────────────────────────────────────────── */

/** Dial round the counter: its marks lie between these. */
export const COUNTER_DIAL = { inner: 51, outer: 76 } as const;

/** Column wheel: every press turns it half a column on. */
export const COLUMN = S(800, 746);
export const COLUMN_R = 18;
const COLUMNS = 6;
export const COLUMN_STEP = 360 / COLUMNS / 2;
/** Where the two levers bear on it. At rest a column points at the first. */
export const CLUTCH_AT = 44.5;
const HAMMER_AT = -42.5;
export const columnOutlines = (): Pt[][] =>
  Array.from({ length: COLUMNS }, (_, i) =>
    fillet([...arc([0, 0], COLUMN_R, i * 60 - 12.5, i * 60 + 12.5, 5), ...arc([0, 0], 7, i * 60 + 11, i * 60 - 11, 2)], 0.7, 3));
/** The columns at a given turn of the wheel; at 0 the clutch is held out. */
export const columnsAt = (deg: number): Pt[][] => columnOutlines().map((c) => c.map((p) => add(rotate(p, CLUTCH_AT + deg), COLUMN)));

/**
 * The clutch lever turns about the relay wheel's staff, so the coupling
 * wheel it carries stays in mesh with that wheel wherever it swings. Drawn
 * with the wheel in mesh with the counter as well.
 */
const beak = (at: number, tip: number, base: number, wide: number): Pt[] => {
  const end = (r: number): Pt => add(COLUMN, polar(r, at));
  return band([end(base), end((base + tip) / 2), end(tip)], (t) => wide - (wide - 1.1) * t, 5);
};
const CLUTCH_BEAK = beak(CLUTCH_AT, 9.2, 29, 4.4);
export const CLUTCH_LEVER: Pt[] = (() => {
  const end = add(COLUMN, polar(28, CLUTCH_AT));
  const arm = band(
    [...bezier(RELAY, add(RELAY, [16, -30]), add(COUPLING, [-14, 20]), COUPLING, 14), ...bezier(COUPLING, add(COUPLING, [22, -26]), add(end, [-26, 16]), end, 18).slice(1)],
    (t) => 5.6 - 1.4 * t,
  );
  return soften([ring(RELAY, 10.5, 40), ring(COUPLING, 9.5, 40), CLUTCH_BEAK].reduce(unite, arm), 2.2);
})();
/** Clutch lever swing, deg, that takes the coupling wheel clear. */
const clutchHeld = rider(CLUTCH_BEAK, RELAY, columnsAt, 60, 1, 5, 120);
export const CLUTCH_OUT = clutchHeld(0);

/**
 * Flyback. A heart-shaped cam on the counter's staff: pressed anywhere on
 * its edge it turns until the notch faces the hammer, which is zero.
 */
const HEART = { least: 4.8, most: 13 } as const;
const NOSE_R = 2;
/** Direction from the counter to the hammer's pivot, and to its nose. */
const HAMMER_FROM = -35;
const NOSE_AT = HAMMER_FROM + 90;
export const HAMMER_PIVOT = add(COUNTER, polar(84, HAMMER_FROM));
/** The cam about its own centre with the hand at zero. */
export const HEART_CAM: Pt[] = Array.from({ length: 96 }, (_, i) => {
  const a = (i / 96) * 360;
  return polar(HEART.least + ((HEART.most - HEART.least) * Math.abs(near0(a))) / 180, NOSE_AT + a);
});
const HAMMER_NOSE = ring(add(COUNTER, polar(HEART.least + NOSE_R + 0.3, NOSE_AT)), NOSE_R, 24);
const HAMMER_BEAK = beak(HAMMER_AT, 10.6, 27, 4.2);
/** The hammer at rest, with the hand at zero. */
export const HAMMER: Pt[] = (() => {
  const over = add(COUNTER, polar(17, NOSE_AT));
  const nose = band([over, add(COUNTER, polar(HEART.least + NOSE_R + 0.3, NOSE_AT))], (t) => 3.2 + (NOSE_R - 3.2) * t, 8);
  const arm = band(bezier(HAMMER_PIVOT, add(HAMMER_PIVOT, [-22, 26]), add(over, [24, -10]), over, 18), (t) => 5.4 - 2 * t);
  const end = add(COLUMN, polar(26, HAMMER_AT));
  const tail = band(bezier(HAMMER_PIVOT, add(HAMMER_PIVOT, [20, 6]), add(end, [-8, -14]), end, 14), (t) => 5.4 - 1.2 * t);
  return soften([tail, nose, HAMMER_BEAK, ring(HAMMER_PIVOT, 9.5, 40)].reduce(unite, arm), 1.8);
})();
// Lifting it off the cam is a clockwise turn.
const hammerHeld = rider(HAMMER_BEAK, HAMMER_PIVOT, columnsAt, 60, -1, 9, 120);
const hammerRides = rider(HAMMER_NOSE, HAMMER_PIVOT, (a) => [HEART_CAM.map((p) => add(rotate(p, a), COUNTER))], 360, -1, 9, 180);

export interface ChronographPose {
  /** All in degrees: column wheel, how far the clutch lever is swung out
   *  and the hammer lifted, and the coupling wheel and counter. */
  column: number;
  clutch: number;
  hammer: number;
  coupling: number;
  counter: number;
}

/** Where the coupling wheel is with its lever swung out by so much. */
export const couplingAt = (clutch: number): Pt => add(rotate(minus(COUPLING, RELAY), clutch), RELAY);
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Chronograph {
  /** Column wheel now, and where its last step takes it. */
  private column = 0;
  private stepTo = 0;
  private clutch = CLUTCH_OUT;
  private hammer = 0;
  private on = false;
  /** Counter angle while it is out of gear, 0 at zero. */
  private loose = 0;
  /** 0..1, how firmly the coupling wheel has hold of it. */
  private grip = 0;
  /** Which of its teeth the coupling wheel fell between. */
  private tooth = 0;

  /** The counter's angle with its teeth between the coupling wheel's. */
  private geared(relay: number): number {
    const at = couplingAt(this.clutch);
    const coupling = meshOffset(TEETH.relay, relay, angleOf(RELAY, at), TEETH.coupling);
    return meshOffset(TEETH.coupling, coupling, angleOf(at, COUNTER), TEETH.counter);
  }

  step(dt: number, on: boolean, relay: number): void {
    if (on !== this.on) {
      this.on = on;
      this.stepTo += COLUMN_STEP;
    }
    this.column += Math.min(this.stepTo - this.column, 190 * dt);

    // A column pushes a lever out at once; its spring brings it back in.
    this.clutch = Math.max(clutchHeld(this.column), this.clutch - 30 * dt, 0);
    // Hold starts as the tips of the teeth meet.
    const open = dist(couplingAt(this.clutch), COUNTER) - TEETH.coupling - TEETH.counter;
    const grip = 1 - smooth(2.8, 3.5, open);
    const geared = this.geared(relay);
    const pitch = 360 / TEETH.counter;
    if (this.grip === 0) this.tooth = Math.round((this.loose - geared) / pitch) * pitch;
    // Let go, it stays where the wheels last had hold of it.
    if (this.grip === 1) this.loose = geared + this.tooth;
    this.grip = grip;

    const held = hammerHeld(this.column);
    if (grip === 0 && this.loose !== 0) {
      // The cam knows no full turns: home is the short way round.
      this.loose = near0(this.loose);
      if (held < hammerRides(this.loose) + 0.5) {
        const by = Math.max(500, Math.abs(this.loose) * 15) * dt;
        this.loose = Math.sign(this.loose) * Math.max(0, Math.abs(this.loose) - by);
      }
    }
    const counter = this.pose(relay).counter;
    this.hammer = Math.max(held, hammerRides(counter), this.hammer - 90 * dt);
  }

  /** Every part, with the relay wheel at a given angle. */
  pose(relay: number): ChronographPose {
    const at = couplingAt(this.clutch);
    return {
      column: this.column,
      clutch: this.clutch,
      hammer: this.hammer,
      coupling: meshOffset(TEETH.relay, relay, angleOf(RELAY, at), TEETH.coupling),
      counter: this.loose + (this.geared(relay) + this.tooth - this.loose) * this.grip,
    };
  }
}

/* ── Moonphase ──────────────────────────────────────────────────────── */

/** Two moons on the disc, half a turn apart. */
export const MOON_ORBIT = 30;
export const MOON_R = 14;
/** The two humps that hide a moon, and the arch above them. */
const HUMP_R = 15.5;
const ARCH_R = 45.2;

/** Opening in the cover, about its centre. */
export const MOON_WINDOW: Pt[] = (() => {
  const sill = 6;
  // Where a hump meets the arch, and where it meets the sill between them.
  const outer = Math.acos((ARCH_R ** 2 + MOON_ORBIT ** 2 - HUMP_R ** 2) / (2 * ARCH_R * MOON_ORBIT)) / RAD;
  const foot = polar(ARCH_R, outer);
  const from = angleOf([MOON_ORBIT, 0], foot);
  const to = 180 - Math.asin(sill / HUMP_R) / RAD;
  const right = arc([MOON_ORBIT, 0], HUMP_R, from, to, 24);
  const arch = arc([0, 0], ARCH_R, 180 - outer, outer, 60);
  return soften([...arch, ...right.slice(1), ...right.map(([x, y]) => [-x, y] as Pt).reverse().slice(0, -1)], 2.2);
})();

/** The cover stands on two pillars outside the disc. */
export const MOON_PILLARS: Pt[] = [130, 310].map((a) => add(MOON, polar(71, a)));
export const MOON_COVER: Pt[] = soften(
  unite(ring(MOON, 53, 120), band([MOON_PILLARS[0], MOON, MOON_PILLARS[1]], () => 9, 14)),
  7,
);

/** How far round a moon has come when it has just risen, deg. */
const MOONRISE = 64;

/**
 * The disc sits on its driving pinion by friction. When a quiet part
 * begins a moon springs up into the window, and then the watch carries it
 * on; when it ends the moon sets, and the other one is next.
 */
export class MoonDisc {
  /** Disc angle, deg. At every half turn both moons are hidden. */
  private spring = new Spring(0, C.ENGAGE_STIFFNESS, C.ENGAGE_DAMPING);
  private goal = 0;
  private up = false;
  private last: number | null = null;

  step(dt: number, up: boolean, drive: number): void {
    const turned = drive - (this.last ?? drive);
    this.last = drive;
    if (up !== this.up) {
      this.up = up;
      // Clockwise, so a moon comes up on the left.
      if (up) this.goal = Math.round(this.goal / 180) * 180 - MOONRISE;
      else this.goal = Math.ceil(this.goal / 180 - 1) * 180;
    }
    if (up) this.goal -= (turned * TEETH.moonPinion) / TEETH.moonDisc;
    this.spring.step(this.goal, dt);
  }

  get angle(): number {
    return this.spring.value;
  }

  /** The pinion that turns with it. */
  get pinion(): number {
    return meshOffset(TEETH.moonDisc, this.angle, angleOf(MOON, MOON_DRIVE), TEETH.moonPinion);
  }
}

/* ── Big date ───────────────────────────────────────────────────────── */

/** The two windows, each around its digit. */
export const DATE_WINDOW = { w: 33, h: 46 } as const;
export const DATE_AT: Record<'tens' | 'units', Pt> = { tens: S(579, 182), units: S(623, 182) };
/** Digits ride this far from the centre of their disc. */
export const DIGIT_R = { tens: 44, units: 56 } as const;
export const TENS = add(DATE_AT.tens, [0, DIGIT_R.tens]);
export const UNITS = add(DATE_AT.units, [0, -DIGIT_R.units]);
export const UNITS_R = 76;
/** Tens are a cross, not a disc, so the units show between its arms. */
const TENS_REACH = DIGIT_R.tens + 25;
export const TENS_CROSS: Pt[] = (() => {
  const arm = fillet([[0, -18.4], [TENS_REACH, -18.4], [TENS_REACH, 18.4], [0, 18.4]], 5, 6);
  return soften([90, 180, 270].map((a) => arm.map((p) => rotate(p, a))).reduce(unite, arm), 4);
})();
export const DATE_STEP = { tens: 90, units: 36 } as const;

/** Each disc is clicked from day to day by a star and a sprung nose. */
const STAR = { tens: { points: 4, tip: 21, root: 15 }, units: { points: 10, tip: 27, root: 21.5 } } as const;
export const starOutline = (which: 'tens' | 'units'): Pt[] => {
  const { points, tip, root } = STAR[which];
  const half = 180 / points;
  return fillet(Array.from({ length: points }, (_, i) => [polar(tip, 2 * i * half), polar(root, (2 * i + 1) * half)]).flat(), 1.2, 4);
};
/** Foot of each spring, and which way round from it the nose bears. */
export const JUMPER_FOOT: Record<'tens' | 'units', Pt> = { tens: add(TENS, polar(86, 20)), units: add(UNITS, polar(93, -15)) };
const NOSE = { tens: 97, units: -88 } as const;
/** Star angle that leaves a gap facing the nose. */
export const starSeat = (which: 'tens' | 'units'): number => NOSE[which] - 180 / STAR[which].points;
export const jumperOutline = (which: 'tens' | 'units'): { spring: Pt[]; nose: Pt[] } => {
  const c = which === 'tens' ? TENS : UNITS;
  const { points, root } = STAR[which];
  const at = NOSE[which];
  const foot = JUMPER_FOOT[which];
  // The nose fills the gap it rests in.
  const wide = which === 'tens' ? 7 : 4.6;
  const seat = root + (points === 4 ? 0.7 : 0.9);
  const nose = fillet([polar(seat, at), add(polar(root + 9, at), polar(wide, at - 90)), add(polar(root + 9, at), polar(wide, at + 90))].map((p) => add(c, p)), 1, 5);
  const head = add(c, polar(root + 10, at));
  const lean = dist(foot, head);
  const line = bezier(foot, add(foot, rotate([lean * 0.3, 0], angleOf(foot, head) + 6)), add(head, rotate([lean * 0.3, 0], angleOf(head, foot) - 4)), head, 18);
  return { spring: band(line, (t) => 3.2 - 1.6 * t, 8), nose };
};
const jumps = Object.fromEntries((['tens', 'units'] as const).map((which) => {
  const c = which === 'tens' ? TENS : UNITS;
  const star = starOutline(which);
  const { points } = STAR[which];
  const sign = which === 'tens' ? -1 : 1;
  return [which, rider(jumperOutline(which).nose, JUMPER_FOOT[which], (a) => [star.map((p) => add(rotate(p, a + starSeat(which)), c))], 360 / points, sign, 9, 72)];
})) as Record<'tens' | 'units', (a: number) => number>;

/** One disc, stepping from day to day and settling with a click. */
class DateDisc {
  private spring = new Spring(0, C.DATE_STIFFNESS, C.DATE_DAMPING);
  private goal = 0;
  private shows = 0;

  constructor(private which: 'tens' | 'units', private digits: number) {}

  step(dt: number, digit: number): void {
    // Always onwards, as a real one can only be pushed one way.
    this.goal += mod(digit - this.shows, this.digits) * DATE_STEP[this.which];
    this.shows = digit;
    this.spring.step(this.goal, dt);
  }

  get angle(): number {
    return this.spring.value;
  }

  /** How far its spring is pushed aside, deg. */
  get jumper(): number {
    return jumps[this.which](this.angle) * (this.which === 'tens' ? -1 : 1);
  }
}

export class BigDate {
  readonly tens = new DateDisc('tens', 4);
  readonly units = new DateDisc('units', 10);

  /** Before a song's first section there is no day yet: 00. */
  step(dt: number, day: number): void {
    const shown = day > 0 ? ((day - 1) % 31) + 1 : 0;
    this.tens.step(dt, Math.floor(shown / 10));
    this.units.step(dt, shown % 10);
  }
}

/** Bridge over the discs, with the two windows cut in it. */
export const DATE_FOOT = S(696, 174);
export const dateWindow = (which: 'tens' | 'units', grow = 0): Pt[] => {
  const { w, h } = DATE_WINDOW;
  const [x, y] = DATE_AT[which];
  const [a, b] = [w / 2 + grow, h / 2 + grow];
  return fillet([[x - a, y - b], [x + a, y - b], [x + a, y + b], [x - a, y + b]], 3 + grow, 5);
};
export const DATE_BRIDGE: Pt[] = (() => {
  const [l, r] = [DATE_AT.tens[0] - DATE_WINDOW.w / 2 - 7, DATE_AT.units[0] + DATE_WINDOW.w / 2 + 7];
  const [b, t] = [DATE_AT.tens[1] - DATE_WINDOW.h / 2 - 7, DATE_AT.tens[1] + DATE_WINDOW.h / 2 + 7];
  const frame = fillet([[l, b], [r, b], [r, t], [l, t]], 7, 8);
  const arm = band([[r - 12, DATE_AT.units[1]], [r + 20, DATE_AT.units[1] + 3], DATE_FOOT], (k) => 15 - 1.5 * k, 16);
  return soften(unite(frame, arm), 8);
})();

/* ── What occupies which height, for the clearance test ─────────────── */

const TIP = 1.9;
const LEAF = 1.35;
export const WORKS_TURNING: Turning[] = [
  { name: 'carrier wheel', at: CARRIER, r: TEETH.carrier + TIP, z: W.wheels },
  { name: 'relay wheel', at: RELAY, r: TEETH.relay + TIP, z: W.wheels },
  { name: 'coupling wheel', at: COUPLING, r: TEETH.coupling + TIP, z: W.wheels },
  { name: 'counter wheel', at: COUNTER, r: TEETH.counter + TIP, z: W.wheels },
  { name: 'heart cam', at: COUNTER, r: HEART.most, z: W.heart },
  { name: 'counter hand', at: COUNTER, r: 64, z: W.counterHand },
  { name: 'column wheel', at: COLUMN, r: 19.5, z: [W.columnBase[0], W.columns[1]] },
  { name: 'moon wheel 1', at: MOON_FIRST, r: TEETH.moonFirst + TIP, z: W.wheels },
  { name: 'moon wheel 2', at: MOON_SECOND, r: TEETH.moonSecond + TIP, z: W.wheels },
  { name: 'moon drive', at: MOON_DRIVE, r: TEETH.moonDrive + TIP, z: W.wheels },
  { name: 'moon pinion', at: MOON_DRIVE, r: TEETH.moonPinion + LEAF, z: W.moonPinion },
  { name: 'moon disc', at: MOON, r: TEETH.moonDisc + TIP, z: [W.moonDisc[0], 35.5] },
  { name: 'units star', at: UNITS, r: STAR.units.tip, z: W.star },
  { name: 'units disc', at: UNITS, r: UNITS_R, z: W.units },
  { name: 'tens star', at: TENS, r: STAR.tens.tip, z: W.star },
  { name: 'tens cross', at: TENS, r: Math.hypot(TENS_REACH, 18.4), z: W.tens },
];

export const WORKS_MESHES: Array<[string, string]> = [
  ['fourth wheel', 'carrier wheel'],
  ['carrier wheel', 'relay wheel'],
  ['relay wheel', 'coupling wheel'],
  ['coupling wheel', 'counter wheel'],
  ['fourth wheel', 'moon wheel 1'],
  ['moon wheel 1', 'moon wheel 2'],
  ['moon wheel 2', 'moon drive'],
  ['moon pinion', 'moon disc'],
];

/** The counter dial's three pillars. */
export const DIAL_PILLARS: Pt[] = [115, 205, 285].map((a) => add(COUNTER, polar(68, a)));

export const WORKS_FIXED: Fixed[] = [
  { name: 'counter dial', outline: ring(COUNTER, COUNTER_DIAL.outer), holes: [ring(COUNTER, COUNTER_DIAL.inner)], z: W.counterDial },
  ...DIAL_PILLARS.map((p, i) => ({ name: `dial pillar ${i + 1}`, outline: ring(p, 4, 20), holes: [], z: [0, 29] as const })),
  { name: 'moon cover', outline: MOON_COVER, holes: [MOON_WINDOW.map((p) => add(p, MOON))], z: W.moonCover },
  ...MOON_PILLARS.map((p, i) => ({ name: `moon pillar ${i + 1}`, outline: ring(p, 8, 28), holes: [], z: [0, 39] as const })),
  { name: 'date bridge', outline: DATE_BRIDGE, holes: [dateWindow('tens'), dateWindow('units')], z: W.dateBridge },
  { name: 'date bridge foot', outline: ring(DATE_FOOT, 13, 40), holes: [], z: [0, 21] },
];
/** Parts that rock rather than turn, at rest. */
export const WORKS_ROCKING: Fixed[] = [
  { name: 'clutch lever', outline: CLUTCH_LEVER, holes: [], z: W.clutch },
  { name: 'hammer', outline: HAMMER, holes: [], z: W.hammer },
  ...(['tens', 'units'] as const).map((which) => {
    const { spring, nose } = jumperOutline(which);
    return { name: `${which} jumper`, outline: unite(spring, nose), holes: [], z: W.star };
  }),
];
