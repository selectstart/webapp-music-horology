/**
 * The Swiss lever escapement as geometry rather than as three animations.
 *
 * Everything here is a pure function of the balance's phase and
 * amplitude: the impulse pin carries the fork, the pallet stones release
 * the escape wheel, and the wheel turns only as far as the stones let it.
 * That is what lets the lens renderer sample several instants inside one
 * frame for true motion blur, and lets a test prove the parts never
 * collide.
 *
 * Layout note: a lever's pallet pivot must sit where the tangents at both
 * locking corners meet (R / cos 30°). In the flat drawing it is 106 from
 * the escape wheel, too far to lock; here it moves 44 units up the line
 * from the balance to the escape wheel. Nothing else moves.
 */
import { ESCAPEMENT } from '../mappings';
import { add, angleOf, dist, fromSvg, overlap, polar, RAD, rotate, type Pt } from './outline';

export const ESCAPE: Pt = fromSvg(589, 485);
export const BALANCE: Pt = fromSvg(390, 680);

export const PITCH_DEG = 360 / ESCAPEMENT.TEETH;
export const STEP_DEG = PITCH_DEG / 2;

/** Radius of the locking corner (toe) and of the heel of a club tooth. */
export const TOE_R = 53.5;
export const HEEL_R = 56;
const HEEL_DEG = 4;

/** Half the angle the pallets embrace: 2½ tooth spaces = 60°. */
const EMBRACE_DEG = 30;
const PALLET_DIST = TOE_R / Math.cos(EMBRACE_DEG * RAD);

/** Direction from the escape wheel through the pallets to the balance. */
export const LINE_DEG = angleOf(ESCAPE, BALANCE);
export const PALLET: Pt = add(ESCAPE, polar(PALLET_DIST, LINE_DEG));
export const LEVER_LENGTH = dist(PALLET, BALANCE);

/** Fork swing either side of the line, to its banking. */
export const BANK_DEG = 5;
/** Impulse pin: distance from the balance staff, and its own radius. */
export const PIN_ORBIT = 34;
export const PIN_R = 4;

/** Fork angle that keeps the pin in its slot at a given balance angle. */
const carried = (balanceDeg: number): number =>
  -Math.atan2(PIN_ORBIT * Math.sin(balanceDeg * RAD), LEVER_LENGTH - PIN_ORBIT * Math.cos(balanceDeg * RAD)) / RAD;

/** Balance angle at which the fork reaches its banking and lets go. */
export const LIFT_DEG = (() => {
  let b = 0;
  while (-carried(b) < BANK_DEG) b += 0.01;
  return b;
})();

/* ── Outlines, each in its own part's frame ─────────────────────────── */

/** One club tooth, toe at angle 0, leaning into the direction of travel. */
const TOOTH: Array<[r: number, deg: number]> = [
  [40, -8.4],
  [44, -5.6],
  [49, -2.6],
  [TOE_R, 0],
  [HEEL_R, -HEEL_DEG],
  [51.5, -5.5],
  [47.5, -7.6],
  [43.5, -10.8],
  [41, -14],
  [40, -18],
  [40, -24],
];

/** Escape wheel outline around its own centre; a toe sits at angle 0. */
export function escapeOutline(): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < ESCAPEMENT.TEETH; i++) {
    for (const [r, a] of TOOTH) out.push(polar(r, a - i * PITCH_DEG));
  }
  return out.reverse();
}

const toothTip = (deg: number): Pt[] => TOOTH.slice(1, 8).map(([r, a]) => polar(r, a + deg));

export const STONE_WIDTH = 6;
const STONE_LENGTH = 17;
/** Depth of lock, and how far the impulse face slopes across the stone. */
const LOCK = 1.1;
const STONE_RISE = 1.4;

export type Pallet = 'entry' | 'exit';
/** Fork angle at which each stone is engaged (swung into the teeth). */
const ENGAGED: Record<Pallet, number> = { entry: -BANK_DEG, exit: BANK_DEG };

/**
 * Pallet stone in the fork's frame: origin at the pallet pivot, +x along
 * the lever toward the balance. The locking face runs along the stone's
 * own travel, so a locked tooth is held without being pushed back.
 */
export function stoneOutline(which: Pallet): Pt[] {
  const psi = which === 'entry' ? -EMBRACE_DEG : EMBRACE_DEG;
  const lead = TOE_R - LOCK;
  const corners: Pt[] = [
    [lead, 0],
    [lead + STONE_LENGTH, 0],
    [lead + STONE_LENGTH, STONE_WIDTH],
    [lead - STONE_RISE, STONE_WIDTH],
  ];
  return corners.map((p) => {
    const inWheel = rotate(p, psi);
    return rotate([inWheel[0] - PALLET_DIST, inWheel[1]], -ENGAGED[which]);
  });
}

/** Lever, slot and horns in the fork's frame (arms are separate parts). */
export function leverOutline(): Pt[] {
  const pin = LEVER_LENGTH - PIN_ORBIT;
  const half: Pt[] = [
    [pin - PIN_R - 2, 0],
    [pin - PIN_R - 1.8, 3.2],
    [pin - PIN_R - 0.6, PIN_R + 0.45],
    [pin + 0.8, PIN_R + 0.45],
    [pin + 2.8, PIN_R + 2],
    [pin + 7.4, 13],
    [pin + 7.6, 15],
    [pin + 6, 16],
    [pin + 1, 13.6],
    [pin - 6, 10],
    [pin - 14, 6.6],
    [pin - 26, 4.2],
    [pin - 50, 3.4],
    [70, 3.6],
    [36, 4.4],
    [20, 6],
    [11, 8.5],
    [5, 10.6],
    [0, 11],
  ];
  const mirrored = half.slice(1).map(([x, y]) => [x, -y] as Pt).reverse();
  const back = Array.from({ length: 9 }, (_, i) => polar(11, 90 + ((i + 1) * 180) / 10));
  return [...half, ...back, ...mirrored];
}

/* ── Kinematics ─────────────────────────────────────────────────────── */

const convexHit = (a: Pt[], b: Pt[]): boolean => overlap(a, b) > 0.02;

/**
 * How far the wheel can turn as the fork crosses from one banking to the
 * other, found by turning it until the releasing stone stops it.
 */
function releaseTable(which: Pallet, steps = 120): Float32Array {
  const from = ENGAGED[which];
  const stone = stoneOutline(which);
  const toe = which === 'entry' ? -EMBRACE_DEG : EMBRACE_DEG;
  const table = new Float32Array(steps + 1);
  let w = 0;
  for (let i = 0; i <= steps; i++) {
    const fork = from + (-2 * from * i) / steps;
    const inWheel = stone.map((p) => {
      const q = rotate(p, fork);
      return [q[0] + PALLET_DIST, q[1]] as Pt;
    });
    // The drop at the end is quick but not instant: the wheel has mass.
    const limit = Math.min(STEP_DEG, w + 0.42);
    while (w < limit && !convexHit(toothTip(toe + w + 0.04), inWheel)) w += 0.04;
    table[i] = Math.min(w, STEP_DEG);
  }
  table[steps] = STEP_DEG;
  return table;
}

const RELEASE: Record<Pallet, Float32Array> = { entry: releaseTable('entry'), exit: releaseTable('exit') };

export interface EscapementPose {
  /** All in degrees, counter-clockwise positive. */
  balance: number;
  fork: number;
  /** Escape wheel, including the offset that seats a toe on its stone. */
  wheel: number;
}

/** Wheel angle offset: with the wheel at 0 a toe rests on the exit stone. */
const WHEEL_SEAT = LINE_DEG + EMBRACE_DEG;

export function poseAt(phase: number, amplitudeDeg: number): EscapementPose {
  const amp = Math.max(0, amplitudeDeg);
  const balance = -amp * Math.sin(phase);
  const beat = Math.round(phase / Math.PI);
  // Below the lift angle the pin never leaves the slot; the fork just
  // rides with it as the watch runs down.
  const lift = Math.min(LIFT_DEG, amp || LIFT_DEG);
  const fork = Math.abs(balance) >= LIFT_DEG ? -Math.sign(balance) * BANK_DEG : carried(balance);

  const releasing: Pallet = beat % 2 === 0 ? 'entry' : 'exit';
  const passed = amp > 0 ? amp * Math.sin(phase - beat * Math.PI) : 0;
  const progress = Math.max(0, Math.min(1, (passed + lift) / (2 * lift)));
  const table = RELEASE[releasing];
  const x = progress * (table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(x));
  const turned = table[i] + (table[i + 1] - table[i]) * (x - i);
  return { balance, fork, wheel: WHEEL_SEAT + (beat - 1) * STEP_DEG + turned };
}

/** Degrees the wheel has advanced, without the seating offset. */
export const wheelTravel = (pose: EscapementPose): number => pose.wheel - WHEEL_SEAT;
