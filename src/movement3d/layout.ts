/**
 * Where everything sits: positions, tooth counts, heights, gear ratios
 * and the outlines of the bridges. Pure maths, no Three.js, so
 * scripts/mechanics-test.ts can check that every gear meshes and that
 * nothing passes through anything else.
 *
 * Positions are those of the flat drawing. Two things differ from it:
 *
 * - Every wheel has its own height, because here overlapping wheels would
 *   collide. Each pinion shares a level with the wheel it meshes.
 * - The barrel is two parts, as in a real watch. Bass winds the ratchet
 *   and the wheels behind it; the drum below lets that power out through
 *   the train, only as fast as the escapement allows.
 */
import { HAIRSPRING } from '../mappings';
import { BALANCE, ESCAPE, LINE_DEG, PALLET } from './escapement';
import {
  add, angleOf, arc, band, bezier, clipCircle, dist, fillet, fromSvg, meet, meshOffset, overlap, polar, RAD, rotate, soften, unite, wheelTeeth,
  type Pt,
} from './outline';

const S = fromSvg;

export const PLATE_R = 472;
export const RECESS = -14;

export const BARREL = S(320, 300);
export const CENTRE = S(429, 391);
export const THIRD = S(530, 354);
export const FOURTH = S(604, 397);
export const SECONDS = S(500, 510);
export const GLIDE = S(558, 579);
export const CROWN = S(409, 211);
export const WINDING = S(459, 162);
export const SETTING = S(499, 150);
export const CLICK = S(230, 205);
export const RESERVE = S(565, 858);
export const RESERVE_R = 62;

/** Tooth counts. At module 2 these are also the pitch radii. */
export const TEETH = {
  drum: 120,
  ratchet: 78,
  crown: 48,
  winding: 22,
  // 18 in the flat drawing, which leaves a gap to the winding pinion.
  setting: 20,
  centrePinion: 22,
  centre: 90,
  thirdPinion: 18,
  third: 70,
  fourthPinion: 16,
  fourth: 75,
  escapePinion: 14,
  seconds: 78,
  glide: 12,
  // To the chronograph. With these the counter turns once in 60 beats.
  carrier: 42,
  relay: 64,
  coupling: 28,
  counter: 56,
  // To the moonphase. A lunar month is 29½ days, and the disc has two moons.
  moonFirst: 18,
  moonSecond: 18,
  moonDrive: 28,
  moonPinion: 8,
  moonDisc: 59,
} as const;

/* The complications keep their places too, but the drawing leaves out most
 * of what drives them: only two small wheels, in mesh with nothing. Here
 * the fourth wheel drives them all. The chronograph's clutch is by its
 * dial, where its levers can reach it. */
export const COUNTER = S(700, 758);
export const CARRIER = add(FOURTH, polar(TEETH.fourth + TEETH.carrier, -67.5));
export const COUPLING = add(COUNTER, polar(TEETH.counter + TEETH.coupling, 65));
export const RELAY = meet(CARRIER, TEETH.carrier + TEETH.relay, COUPLING, TEETH.relay + TEETH.coupling, 1);
export const MOON = S(800, 330);
export const MOON_DRIVE = add(MOON, polar(TEETH.moonPinion + TEETH.moonDisc, 200));
export const MOON_FIRST = add(FOURTH, polar(TEETH.fourth + TEETH.moonFirst, 30));
export const MOON_SECOND = meet(MOON_FIRST, TEETH.moonFirst + TEETH.moonSecond, MOON_DRIVE, TEETH.moonSecond + TEETH.moonDrive, 1);

/** Stacking order, as [bottom, top] heights above the mainplate. */
export const Z = {
  glideRing: [3, 7],
  glidePinion: [2.4, 7.6],
  secondsWheel: [9, 14],
  escapePinion: [8.2, 32],
  flywheel: [16, 23],
  fourthWheel: [17, 23],
  thirdPinion: [25, 35],
  centreWheel: [26.5, 32],
  fourthPinion: [25, 45],
  centrePinion: [33.5, 47],
  drum: [35, 56.5],
  drumTeeth: [37, 45],
  thirdWheel: [37, 43],
  escapeWheel: [34, 41],
  lever: [34, 42],
  stone: [31, 46],
  palletCock: [50, 60],
  roller: [51, 55],
  rim: [62, 78],
  arm: [66, 74],
  trainBridge: [50, 70],
  escapeCock: [50, 72],
  barrelBridge: [58, 84],
  winding: [74, 82],
  click: [75, 81],
  spring: [87, 95],
  balanceCock: [106, 130],
  hand: [141.5, 144.5],
  regulator: [133.8, 136.6],
} as const;
export type Level = readonly [number, number];

/** Floor of the pocket milled into the barrel bridge for the winding wheels. */
export const POCKET = 72;

/* ── Gearing ────────────────────────────────────────────────────────── */

export interface TrainPose {
  /** All in degrees, counter-clockwise positive. */
  fourth: number;
  third: number;
  centre: number;
  drum: number;
  seconds: number;
  crown: number;
  winding: number;
  setting: number;
  click: number;
  glide: number;
  carrier: number;
  relay: number;
  moonFirst: number;
  moonSecond: number;
  moonDrive: number;
}

/**
 * Every wheel's angle, from the three that are free: the escape wheel,
 * the ratchet that bass winds, and the seconds hand, which glides after
 * its stepping wheel. Each driven wheel is placed so its gap meets the
 * driver's tooth, so meshing is exact at any angle.
 */
export function trainPose(escape: number, ratchet: number, hand: number): TrainPose {
  const mesh = (from: Pt, n: number, angle: number, to: Pt, m: number): number => meshOffset(n, angle, angleOf(from, to), m);
  const fourth = mesh(ESCAPE, TEETH.escapePinion, escape, FOURTH, TEETH.fourth);
  const third = mesh(FOURTH, TEETH.fourthPinion, fourth, THIRD, TEETH.third);
  const centre = mesh(THIRD, TEETH.thirdPinion, third, CENTRE, TEETH.centre);
  const drum = mesh(CENTRE, TEETH.centrePinion, centre, BARREL, TEETH.drum);
  const crown = mesh(BARREL, TEETH.ratchet, ratchet, CROWN, TEETH.crown);
  const winding = mesh(CROWN, TEETH.crown, crown, WINDING, TEETH.winding);
  const carrier = mesh(FOURTH, TEETH.fourth, fourth, CARRIER, TEETH.carrier);
  const moonFirst = mesh(FOURTH, TEETH.fourth, fourth, MOON_FIRST, TEETH.moonFirst);
  const moonSecond = mesh(MOON_FIRST, TEETH.moonFirst, moonFirst, MOON_SECOND, TEETH.moonSecond);
  return {
    carrier,
    relay: mesh(CARRIER, TEETH.carrier, carrier, RELAY, TEETH.relay),
    moonFirst,
    moonSecond,
    moonDrive: mesh(MOON_SECOND, TEETH.moonSecond, moonSecond, MOON_DRIVE, TEETH.moonDrive),
    fourth,
    third,
    centre,
    drum,
    crown,
    winding,
    setting: mesh(WINDING, TEETH.winding, winding, SETTING, TEETH.setting),
    seconds: mesh(ESCAPE, TEETH.escapePinion, escape, SECONDS, TEETH.seconds),
    glide: mesh(SECONDS, TEETH.seconds, hand, GLIDE, TEETH.glide),
    click: clickAt(ratchet),
  };
}

/* ── Click: the pawl that stops the ratchet running back ────────────── */

const CLICK_DEG = 158;

/** Outline around the click's own pivot, at rest in a tooth gap. */
export function clickOutline(): Pt[] {
  const nib = [[80.9, 1.3], [75.9, 0.62], [75.9, -0.62], [80.9, -1.3]].map(([r, d]) => polar(r, CLICK_DEG + d));
  const inner = [[84, 152.5], [91, 145.5], [105, 138.5], [120, 132]].map(([r, a]) => polar(r, a));
  const outer = [[126, 141], [113, 145], [100, 151], [91, 158], [86, 162]].map(([r, a]) => polar(r, a));
  const pivot: Pt = [CLICK[0] - BARREL[0], CLICK[1] - BARREL[1]];
  const body = fillet([...nib, ...inner, ...outer], 1.1, 4).map(([x, y]) => [x - pivot[0], y - pivot[1]] as Pt);
  return unite(body, arc([0, 0], 9.5, 0, 351, 39));
}

/** Click angle over one tooth of the ratchet: as low as the teeth allow. */
const CLICK_TABLE = (() => {
  const pitch = 360 / TEETH.ratchet;
  const local = (p: Pt): Pt => [p[0] + CLICK[0] - BARREL[0], p[1] + CLICK[1] - BARREL[1]];
  const click = clickOutline();
  const nib = click.filter((p) => Math.hypot(...local(p)) < 84);
  const near = wheelTeeth(TEETH.ratchet).filter((p) => Math.abs(angleOf([0, 0], p)) < pitch * 2.6);
  near.sort((a, b) => angleOf([0, 0], a) - angleOf([0, 0], b));
  const sector: Pt[] = [...near, polar(60, pitch * 2.6), polar(60, -pitch * 2.6)];
  const steps = 48;
  const start = Math.round(CLICK_DEG / pitch) * pitch;
  return Array.from({ length: steps }, (_, i) => {
    const teeth = sector.map((p) => rotate(p, start + (i * pitch) / steps));
    const hits = (lift: number) => overlap(nib.map((p) => local(rotate(p, -lift))), teeth) > 0.03;
    if (!hits(0)) return 0;
    let lo = 0;
    let hi = 8;
    for (let k = 0; k < 12; k++) {
      const mid = (lo + hi) / 2;
      if (hits(mid)) lo = mid;
      else hi = mid;
    }
    return -hi;
  });
})();

/** How many times the click has dropped by a given ratchet angle. */
export const clicksAt = (ratchet: number): number => Math.floor(ratchet / (360 / TEETH.ratchet) - CLICK_DROP);
const CLICK_DROP = CLICK_TABLE.findIndex((a, i) => CLICK_TABLE[(i + 1) % CLICK_TABLE.length] - a > 1) / CLICK_TABLE.length;

function clickAt(ratchet: number): number {
  const pitch = 360 / TEETH.ratchet;
  const x = ((((ratchet / pitch) % 1) + 1) % 1) * CLICK_TABLE.length;
  const i = Math.floor(x) % CLICK_TABLE.length;
  const next = CLICK_TABLE[(i + 1) % CLICK_TABLE.length];
  // It climbs a tooth smoothly, but drops only once the tip has passed.
  if (next - CLICK_TABLE[i] > 1) return CLICK_TABLE[i];
  return CLICK_TABLE[i] + (next - CLICK_TABLE[i]) * (x - Math.floor(x));
}

const box = (x0: number, x1: number, y0: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/* ── Stem: from the crown down to the winding wheels ────────────────── */

/**
 * The stem lies flat, pointing at 12 o'clock. A pinion at its inner end
 * pokes up between the teeth of the setting wheel from below, which is
 * how a watch turns its winding round a corner. Heights are along Y.
 */
const STEM_DEPTH = 2.2;
export const STEM = {
  teeth: 10,
  x: SETTING[0],
  z: Z.winding[0] + STEM_DEPTH - (10 + 1.35),
  /** Where the pinion, the block that carries the stem, and the knob lie. */
  pinion: [378.6, 383.4],
  block: [446, 465],
  knob: [487, 523],
  r: 4,
  knobR: 34,
} as const;

/** Stem angle about +Y (its top moves right), from the setting wheel's. */
export const stemAt = (setting: number): number => -(setting - 90) * (TEETH.setting / STEM.teeth) + 180 / STEM.teeth;
/** Ratchet turn for each degree the crown is turned. */
export const CROWN_TO_RATCHET = STEM.teeth / TEETH.ratchet;

/** Window in the bridge over the pinion. */
export const STEM_WINDOW = box(STEM.x - 12.2, STEM.x + 12.2, STEM.pinion[0] - 0.8, STEM.pinion[1] + 0.8);
export const STEM_BLOCK = fillet(box(STEM.x - 11, STEM.x + 11, STEM.block[0], STEM.block[1]), 4);

/* ── Regulator ──────────────────────────────────────────────────────── */

/**
 * The curb pins grip the hairspring's outer coil this far round from the
 * stud. Moving them away shortens the working spring, so it runs faster.
 */
export const REGULATOR = { pins: 24, range: 5.5 } as const;
/** Hairspring radii at the collet and the stud. */
export const COIL = { inner: 17, outer: 94 } as const;
/** The outer coil at a given angle round from the stud, and its pins. */
export const REGULATOR_COIL = (() => {
  const radiusAt = (deg: number): number => COIL.outer - ((COIL.outer - COIL.inner) * deg) / 360 / HAIRSPRING.TURNS;
  const middle = radiusAt(REGULATOR.pins);
  return { radiusAt, pins: [middle - 2.6, middle + 2.6], pinR: 1 };
})();

// Outlines in a frame centred on the balance, +x back along its cock.
/** Tail of the index, held between the swan-neck spring and the screw. */
export const TAIL = band([[22, 0], [48, 0], [80, 0]], (t) => 4.6 - 3 * t, 8);
const NOSE_X = 74;
const SCREW_X = 78;
/** The post the screw threads through. */
export const SCREW_POST = fillet(box(SCREW_X - 6, SCREW_X + 6, 11.2, 17.6), 1.2);
/** How far the tail has pushed the screw's tip and the spring's nose. */
export const screwAt = (deg: number): Pt => [SCREW_X, 1.72 / Math.cos(deg * RAD) + SCREW_X * Math.tan(deg * RAD)];
export const NECK_FOOT: Pt = [104, 19];
const NECK = [
  ...bezier([104, 17], [116, 6], [112, -14], [94, -17], 16),
  ...bezier([94, -17], [78, -19], [66, -14], [NOSE_X, -2.95], 16).slice(1),
];
/** A spring bends most at its free end. */
export const neckBend = (t: number, deg: number): number => t * t * NOSE_X * Math.tan(deg * RAD);
export const neckLine = (deg: number): Pt[] => NECK.map(([x, y], i) => [x, y + neckBend(i / (NECK.length - 1), deg)]);
export const neckHalf = (t: number): number => 2.5 - 1.5 * t;

/* ── Bridges ────────────────────────────────────────────────────────── */

const ring = (c: Pt, r: number, segments = 96): Pt[] => arc(c, r, 0, 360 - 360 / segments, segments - 1);
const plateEdge = (p: Pt[]): Pt[] => clipCircle(p, [0, 0], PLATE_R - 7, 'inside');

/** Barrel bridge, scalloped round the balance, with an arm for the hand. */
export const BARREL_BRIDGE: Pt[] = (() => {
  const body: Pt[] = [
    ...bezier(S(150, 170), S(225, 112), S(380, 88), S(500, 114), 28),
    ...bezier(S(500, 114), S(530, 121), S(540, 160), S(524, 185), 12).slice(1),
    ...bezier(S(524, 185), S(512, 245), S(512, 335), S(482, 420)).slice(1),
    ...bezier(S(482, 420), S(432, 502), S(322, 547), S(230, 542), 40).slice(1),
    ...bezier(S(230, 542), S(164, 537), S(140, 480), S(138, 420)).slice(1),
    ...bezier(S(138, 420), S(136, 340), S(140, 240), S(150, 170)).slice(1, -1),
  ];
  const root = S(418, 428);
  const line = Array.from({ length: 24 }, (_, i) => [
    root[0] + ((SECONDS[0] - root[0]) * i) / 23,
    root[1] + ((SECONDS[1] - root[1]) * i) / 23,
  ] as Pt);
  const arm = unite(band(line, (t) => 11.5 + 30 * Math.pow(1 - t, 3), 12), ring(SECONDS, 19.5, 60));
  return soften(unite(clipCircle(plateEdge(body), BALANCE, 176, 'outside'), arm), 13);
})();

const APERTURE = ring(BARREL, 125, 120);
/** Lower layer: the opening over the barrel, less a boss for the crown wheel. */
export const BARREL_OPENING = clipCircle(APERTURE, CROWN, 27, 'outside');
/** Upper layer: the same opening joined to the pockets of the winding wheels. */
// Where two cutouts meet they leave a point, which a cutter would round.
export const BARREL_POCKET = soften(
  [ring(CROWN, 53), ring(WINDING, 27, 60), ring(SETTING, 25, 60), STEM_WINDOW, ring(CLICK, 16.5, 48)].reduce(unite, APERTURE),
  3.2,
);

export const FINGER_BRIDGE = soften(
  plateEdge(band([...bezier(S(930, 432), S(800, 420), S(690, 408), FOURTH, 24), THIRD], () => 18, 14)),
  9,
);

/** A cock: wide foot on the plate, tapering to a round boss. */
function cock(root: Pt, tip: Pt, rootW: number, neckW: number, boss: number): Pt[] {
  const len = dist(root, tip);
  const rw = rootW / 2;
  const nw = neckW / 2;
  const join = Math.asin(nw / boss) / RAD;
  const side = [[0, rw] as Pt, ...bezier([len * 0.5, rw], [len * 0.78, rw * 0.94], [len * 0.74, nw], [len - boss * Math.cos(join * RAD), nw], 24)];
  const outline = [...side, ...arc([len, 0], boss, 180 - join, -180 + join, 40).slice(1, -1), ...side.map(([x, y]) => [x, -y] as Pt).reverse()];
  const dir = angleOf(root, tip);
  return soften(plateEdge(outline.map((p) => add(rotate(p, dir), root))), 11);
}
export const BALANCE_ROOT = S(140, 930);
export const ESCAPE_COCK = cock(S(930, 630), ESCAPE, 74, 22, 15.5);
export const BALANCE_COCK = cock(BALANCE_ROOT, BALANCE, 108, 48, 30);

// The pallet cock stands beside the glide wheel, not on top of it.
export const PALLET_FOOT = add(PALLET, polar(92, LINE_DEG + 86));
export const PALLET_COCK = band(
  Array.from({ length: 20 }, (_, i) => [
    PALLET[0] + ((PALLET_FOOT[0] - PALLET[0]) * i) / 19,
    PALLET[1] + ((PALLET_FOOT[1] - PALLET[1]) * i) / 19,
  ] as Pt),
  (t) => 5.6 + 7.8 * Math.pow(Math.abs(t * 2 - 1), 3),
  20,
);

/** Barrel bridge screws, each over a foot or pillar. */
export const BRIDGE_SCREWS: Pt[] = [S(176, 220), S(196, 470), S(330, 138), S(490, 232)];

/** What carries the bridges: solid outlines standing on the plate. */
export const FEET = {
  // The left flank of the barrel bridge, hollowed to clear the drum.
  barrel: (() => {
    const flank = BARREL_BRIDGE.filter(([x, y]) => x < S(226, 0)[0] && y > S(0, 530)[1]);
    flank.sort((a, b) => a[1] - b[1]);
    const sweep = (p: Pt): number => (angleOf(BARREL, p) + 360) % 360;
    return [...flank, ...arc(BARREL, 134, sweep(flank[flank.length - 1]), sweep(flank[0]), 40)];
  })(),
  barrelTop: ring(BRIDGE_SCREWS[2], 14, 40),
  barrelRight: ring(BRIDGE_SCREWS[3], 14, 40),
  finger: clipCircle(FINGER_BRIDGE, FOURTH, 112, 'outside'),
  // Cut back from the wheels to the chronograph, which run beneath it.
  escape: ([[ESCAPE, 105], [CARRIER, TEETH.carrier + 4], [RELAY, TEETH.relay + 4]] as const).reduce((p, [c, r]) => clipCircle(p, c, r, 'outside'), ESCAPE_COCK),
  pallet: ring(PALLET_FOOT, 13.4, 48),
  balance: clipCircle(BALANCE_COCK, BALANCE, 184, 'outside'),
} as const;

/* ── What occupies which height, for the clearance test ─────────────── */

export interface Turning {
  name: string;
  at: Pt;
  r: number;
  z: Level;
}
const TIP = 1.9;
const LEAF = 1.35;
export const TURNING: Turning[] = [
  { name: 'glide ring', at: SECONDS, r: TEETH.seconds + TIP, z: Z.glideRing },
  { name: 'seconds wheel', at: SECONDS, r: TEETH.seconds + TIP, z: Z.secondsWheel },
  { name: 'seconds staff', at: SECONDS, r: 10.6, z: [-2, 141] },
  { name: 'coupling spring', at: SECONDS, r: 26, z: [17, 20] },
  { name: 'glide pinion', at: GLIDE, r: TEETH.glide + LEAF, z: Z.glidePinion },
  { name: 'flywheel', at: GLIDE, r: 15.5, z: Z.flywheel },
  { name: 'fourth wheel', at: FOURTH, r: TEETH.fourth + TIP, z: Z.fourthWheel },
  { name: 'fourth pinion', at: FOURTH, r: TEETH.fourthPinion + LEAF, z: Z.fourthPinion },
  { name: 'third wheel', at: THIRD, r: TEETH.third + TIP, z: Z.thirdWheel },
  { name: 'third pinion', at: THIRD, r: TEETH.thirdPinion + LEAF, z: Z.thirdPinion },
  { name: 'third staff', at: THIRD, r: 5, z: [-3, 66] },
  { name: 'centre wheel', at: CENTRE, r: TEETH.centre + TIP, z: Z.centreWheel },
  { name: 'centre pinion', at: CENTRE, r: TEETH.centrePinion + LEAF, z: Z.centrePinion },
  { name: 'centre staff', at: CENTRE, r: 5, z: [-3, 80] },
  { name: 'drum', at: BARREL, r: TEETH.drum + TIP, z: Z.drum },
  { name: 'barrel arbor', at: BARREL, r: 20, z: [-3, 88] },
  { name: 'ratchet', at: BARREL, r: TEETH.ratchet + TIP, z: Z.winding },
  { name: 'crown wheel', at: CROWN, r: TEETH.crown + LEAF, z: Z.winding },
  { name: 'winding pinion', at: WINDING, r: TEETH.winding + LEAF, z: Z.winding },
  { name: 'setting wheel', at: SETTING, r: TEETH.setting + LEAF, z: Z.winding },
  { name: 'escape wheel', at: ESCAPE, r: 56, z: Z.escapeWheel },
  { name: 'escape pinion', at: ESCAPE, r: TEETH.escapePinion + LEAF, z: Z.escapePinion },
  { name: 'escape staff', at: ESCAPE, r: 3, z: [RECESS, 53] },
  { name: 'balance', at: BALANCE, r: 164.2, z: Z.rim },
  { name: 'roller', at: BALANCE, r: 42, z: Z.roller },
];

/** Pairs that are meant to touch. */
export const MESHES: Array<[string, string]> = [
  ['drum', 'centre pinion'],
  ['centre wheel', 'third pinion'],
  ['third wheel', 'fourth pinion'],
  ['fourth wheel', 'escape pinion'],
  ['seconds wheel', 'escape pinion'],
  ['glide ring', 'glide pinion'],
  ['ratchet', 'crown wheel'],
  ['crown wheel', 'winding pinion'],
  ['winding pinion', 'setting wheel'],
];

export interface Fixed {
  name: string;
  outline: Pt[];
  holes: Pt[][];
  z: Level;
}
export const FIXED: Fixed[] = [
  { name: 'barrel bridge, lower', outline: BARREL_BRIDGE, holes: [BARREL_OPENING, STEM_WINDOW, ring(CENTRE, 8.7), ring(SECONDS, 11.5)], z: [Z.barrelBridge[0], POCKET] },
  { name: 'barrel bridge, upper', outline: BARREL_BRIDGE, holes: [BARREL_POCKET, ring(CENTRE, 8.7), ring(SECONDS, 11.5)], z: [POCKET, Z.barrelBridge[1]] },
  { name: 'finger bridge', outline: FINGER_BRIDGE, holes: [ring(THIRD, 9.9), ring(FOURTH, 9.9)], z: Z.trainBridge },
  { name: 'escape cock', outline: ESCAPE_COCK, holes: [ring(ESCAPE, 9.9)], z: Z.escapeCock },
  { name: 'pallet cock', outline: PALLET_COCK, holes: [], z: Z.palletCock },
  { name: 'barrel bridge foot', outline: FEET.barrel, holes: [], z: [0, 60] },
  { name: 'barrel bridge top pillar', outline: FEET.barrelTop, holes: [], z: [0, 60] },
  { name: 'barrel bridge right pillar', outline: FEET.barrelRight, holes: [], z: [0, 60] },
  { name: 'finger bridge foot', outline: FEET.finger, holes: [], z: [0, 52] },
  { name: 'escape cock foot', outline: FEET.escape, holes: [], z: [0, 52] },
  { name: 'pallet cock foot', outline: FEET.pallet, holes: [], z: [0, 52] },
  { name: 'stem block', outline: STEM_BLOCK, holes: [], z: [0, 76] },
  { name: 'balance cock foot', outline: FEET.balance, holes: [], z: [0, 108] },
];
