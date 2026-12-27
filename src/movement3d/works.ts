/**
 * The complications, modelled: chronograph, moonphase and big date, with
 * the wheels that drive them. Shapes and heights come from cadrature.ts.
 */
import * as THREE from 'three';
import type { FinishOptions } from './finish';
import { at, circle, needle, screwHead, slab, turned } from './geometry';
import {
  CLUTCH_LEVER, COLUMN, columnOutlines, COUNTER_DIAL, DATE_BRIDGE, DATE_FOOT, DATE_STEP, dateWindow, DIAL_PILLARS, DIGIT_R, HAMMER, HAMMER_PIVOT, HEART_CAM,
  JUMPER_FOOT, jumperOutline, MOON_COVER, MOON_ORBIT, MOON_PILLARS, MOON_R, MOON_WINDOW, starOutline, starSeat, TENS, TENS_CROSS, UNITS, UNITS_R, W,
} from './cadrature';
import { layer, type LayerName } from './layers';
import { CARRIER, COUNTER, COUPLING, MOON, MOON_DRIVE, MOON_FIRST, MOON_SECOND, RELAY, TEETH } from './layout';
import { add, arc, band, bezier, crossings, dist, pinionLeaves, polar, wheelTeeth, type Pt } from './outline';

/** What parts.ts lends: ways to add pieces to the movement. */
export interface Bench {
  on: Record<LayerName, THREE.Group>;
  put: (parent: THREE.Object3D, name: string, opts: FinishOptions, ...list: THREE.BufferGeometry[]) => void;
  pivot: (name: LayerName, c: Pt) => THREE.Group;
  /** A group that rises further than its layer. */
  riser: (name: LayerName, parent: THREE.Object3D, by: number) => THREE.Group;
  /** Declare a screw; returns the hole to cut in the part it holds. */
  screw: (name: LayerName, p: Pt, r: number, top: number, deg: number) => Pt[];
  jewel: (parent: THREE.Object3D, p: Pt, r: number, top: number) => Pt[];
  finish: Record<'BRIDGE' | 'STEEL' | 'LEVER' | 'GOLD' | 'BLUED' | 'TRAIN' | 'FLOOR' | 'SPRING_STEEL' | 'PINION' | 'RUBY', FinishOptions>;
}

/** The parts of the complications that move. */
export interface Works {
  carrier: THREE.Object3D;
  relay: THREE.Object3D;
  /** Swings about the relay wheel, carrying the coupling wheel. */
  clutch: THREE.Object3D;
  coupling: THREE.Object3D;
  counter: THREE.Object3D;
  counterHand: THREE.Object3D;
  column: THREE.Object3D;
  hammer: THREE.Object3D;
  moonFirst: THREE.Object3D;
  moonSecond: THREE.Object3D;
  moonDrive: THREE.Object3D;
  /** On the same post as its wheel, but slips when a moon jumps up. */
  moonPinion: THREE.Object3D;
  moon: THREE.Object3D;
  units: THREE.Object3D;
  tens: THREE.Object3D;
  unitsSpring: THREE.Object3D;
  tensSpring: THREE.Object3D;
}

/* ── Digits, drawn with one even stroke like those on instruments ───── */

const HALF_W = 7.2;
const HALF_H = 13.4;
const STROKE = 1.95;

/** Centre lines of each digit; a closed one is a loop. */
const DIGITS: Array<Array<{ line: Pt[]; loop?: boolean }>> = (() => {
  const [w, h] = [HALF_W, HALF_H];
  const oval = (c: Pt, rx: number, ry: number, a0: number, a1: number, n = 40): Pt[] =>
    arc([0, 0], 1, a0, a1, n).map(([x, y]) => [c[0] + x * rx, c[1] + y * ry]);
  const loop = (c: Pt, rx: number, ry: number) => ({ line: oval(c, rx, ry, 0, 360 - 7.5, 47), loop: true });
  const low = 7.6;
  const six = [loop([0, -h + low], w, low), { line: bezier([-w, -h + low], [-w, 4], [-2, h - 3], [4.6, h], 24) }];
  return [
    [{ line: [...oval([0, h - w], w, w, 0, 180, 24), ...oval([0, w - h], w, w, 180, 360, 24)], loop: true }],
    [{ line: [[1.6, -h], [1.6, h]] }, { line: [[1.6, h], [-4.8, h - 5.4]] }],
    [{ line: [...oval([0, h - w], w, w, 165, -28, 30), ...bezier([w * 0.86, h - w * 1.5], [3, -2], [-w + 1, -h + 5], [-w, -h], 16).slice(1)] }, { line: [[-w, -h], [w, -h]] }],
    [{ line: oval([0, h - 6.5], w - 0.9, 6.5, 160, -90, 30) }, { line: oval([0, -h + low - 0.4], w, low - 0.2, 90, -160, 34) }],
    [{ line: [[3, h], [-w, -5.4], [w + 0.6, -5.4]] }, { line: [[3.2, 1.5], [3.2, -h]] }],
    [{ line: [[w - 1.2, h], [-w + 1.6, h], [-w + 0.8, 1.5]] }, { line: [[-w + 0.8, 1.5], ...oval([-0.4, -h + 8.2], w, 8.2, 118, -155, 36)] }],
    six,
    [{ line: [[-w, h], [w, h], [-2.2, -h]] }],
    [loop([0, h - 6.1], w - 1.1, 6.1), loop([0, -h + 7.3], w, 7.3)],
    six.map((s) => ({ ...s, line: s.line.map(([x, y]) => [-x, -y] as Pt) })),
  ];
})();

function digit(n: number, z: readonly [number, number]): THREE.BufferGeometry[] {
  return DIGITS[n].map(({ line, loop }) => {
    if (!loop) return slab(band(line, () => STROKE, 6), z, 0.12);
    // Outer and inner edge of the loop, square to its centre line.
    const edge = (by: number): Pt[] => line.map((p, i) => {
      const [a, b] = [line[(i + line.length - 1) % line.length], line[(i + 1) % line.length]];
      const l = dist(a, b);
      return [p[0] + ((b[1] - a[1]) / l) * by, p[1] - ((b[0] - a[0]) / l) * by];
    });
    return slab(edge(STROKE), z, 0.12, [edge(-STROKE)]);
  });
}

/* ── The night sky ──────────────────────────────────────────────────── */

/** Stars anywhere on the disc but on a moon, each its own size. */
const STARS: Array<{ p: Pt; r: number; deg: number }> = (() => {
  const out: Array<{ p: Pt; r: number; deg: number }> = [];
  const moons = [0, 180].map((a) => polar(MOON_ORBIT, a));
  for (let i = 1; out.length < 46 && i < 400; i++) {
    // An even scatter, no two close together.
    const p = polar(51 * Math.sqrt((i * 0.7548777) % 1), ((i * 0.5698403) % 1) * 360);
    const r = 0.9 + 1.3 * Math.pow((i * 0.381966) % 1, 2.2);
    if (Math.hypot(...p) < 9 || moons.some((m) => dist(m, p) < MOON_R + 4) || out.some((s) => dist(s.p, p) < 6)) continue;
    out.push({ p, r, deg: i * 47 });
  }
  return out;
})();
const star = (r: number): Pt[] => Array.from({ length: 10 }, (_, i) => polar(i % 2 ? r * 0.42 : r, i * 36));

/** Shallow seas on a moon's face, so it reads as one. */
const SEAS: Array<[x: number, y: number, r: number]> = [[-4.6, 3.6, 3.4], [2.2, 5.4, 2.2], [4.8, -1.4, 2.8], [-2.4, -4.8, 2], [-7.6, -2.2, 1.4], [1, -8.6, 1.5]];

export function buildWorks({ on, put, pivot, riser, screw, jewel, finish: F }: Bench): Works {
  const HAMMERED: FinishOptions = { finish: 'polish', color: '#efc777', roughness: 0.32 };
  const SEA: FinishOptions = { finish: 'polish', color: '#c4903f', roughness: 0.42 };
  const SKY: FinishOptions = { finish: 'sunburst', color: '#1d3173', roughness: 0.3, edge: '#33488c', edgeRoughness: 0.12, anisotropy: 0.6 };
  // Blackened metal: enamel would turn grey whenever it mirrored the lamp.
  const BLACK: FinishOptions = { finish: 'polish', color: '#0e0f13', roughness: 0.42, edge: '#33363d' };
  const WHITE: FinishOptions = { finish: 'polish', color: '#f4efe2', roughness: 0.5, metal: 0 };

  const [low, high] = W.wheels;
  const gear = (teeth: number, spokes: number, hub: number): THREE.BufferGeometry =>
    slab(wheelTeeth(teeth), W.wheels, 0.55, [...(spokes ? crossings(teeth - 8, hub, spokes, 5, 3.5) : []), circle(3.4, [0, 0], 28)]);
  /** A wheel turning on a post, with a screw to keep it there. */
  const post = (name: LayerName, c: Pt, r: number, top: number, deg: number): void => {
    put(on[name], 'steel', F.STEEL, at(turned([[0, top + 0.5], [r, top + 0.5], [r + 0.4, top], [r + 0.4, top - 0.6], [3, top - 0.6], [3, low - 0.6], [r + 0.6, low - 0.6], [r + 0.6, 0]], 32), c));
    screw(name, c, r - 0.6, top + 0.5 + r * 0.5, deg);
  };

  /* ── chronograph: drive ── */
  const carrier = pivot('chronoTrain', CARRIER);
  put(carrier, 'train', F.TRAIN, gear(TEETH.carrier, 5, 10));
  post('chronoTrain', CARRIER, 5.4, high, 20);
  const relay = pivot('chronoTrain', RELAY);
  put(relay, 'train', F.TRAIN, gear(TEETH.relay, 5, 12));
  // The clutch lever turns about the foot of this post.
  put(on.chronoTrain, 'steel', F.STEEL, at(turned([[3, low - 0.6], [6.4, low - 0.6], [6.4, 14], [4, 14], [4, 9], [8, 9], [8, 0]], 40), RELAY));
  put(on.chronoTrain, 'steel', F.STEEL, at(turned([[0, high + 0.5], [6, high + 0.5], [6.4, high], [6.4, high - 0.6], [3, high - 0.6], [3, low - 0.6]], 32), RELAY));
  screw('chronoTrain', RELAY, 5.4, high + 3.2, -35);

  /* ── chronograph: clutch ── */
  const local = (poly: Pt[], c: Pt): Pt[] => poly.map(([x, y]) => [x - c[0], y - c[1]]);
  const clutch = pivot('clutch', RELAY);
  put(clutch, 'lever', F.LEVER, slab(local(CLUTCH_LEVER, RELAY), W.clutch, 0.7, [circle(4.4, [0, 0], 32)]));
  const coupling = pivot('clutch', COUPLING);
  put(coupling, 'train', F.TRAIN, gear(TEETH.coupling, 4, 8));
  put(coupling, 'steel', F.STEEL, turned([[0, high + 0.5], [4.8, high + 0.5], [5.2, high], [5.2, high - 0.6], [3, high - 0.6], [3, low - 0.6], [5.6, low - 0.6], [5.6, W.clutch[1] - 0.2]], 32));
  put(riser('clutch', coupling, layer('clutch').screws!), 'blued', F.BLUED, at(screwHead(4.2, 4), [0, 0], high + 2.6, 10));

  /* ── chronograph: counter ── */
  const counter = pivot('counterWheel', COUNTER);
  put(counter, 'train', F.TRAIN, gear(TEETH.counter, 5, 15));
  put(counter, 'heart', F.STEEL, slab(HEART_CAM, W.heart, 0.5, [circle(2, [0, 0], 24)]));
  put(counter, 'steel', F.PINION, turned([[0, 35.2], [1.7, 35.2], [2, 34.8], [2, 28], [4, 27.6], [4, 23.6], [7, 23.4], [7, 16.6], [3, 16], [2, 2], [2, -2]], 28));
  jewel(on.plate, COUNTER, 4, 0.4);

  const [dial0, dial1] = W.counterDial;
  const { inner, outer } = COUNTER_DIAL;
  const face = pivot('counterDial', COUNTER);
  put(face, 'floor', F.FLOOR, slab(circle(outer, [0, 0], 160), W.counterDial, 1.1, [
    circle(inner, [0, 0], 128),
    ...DIAL_PILLARS.map((p, i) => local([...screw('counterDial', p, 3.4, dial1 + 0.4, i * 50)], COUNTER)),
  ]));
  put(on.counterDial, 'steel', F.STEEL, ...DIAL_PILLARS.map((p) => at(turned([[0, dial0 + 0.6], [3.6, dial0 + 0.6], [3.6, 0]], 24), p)));
  // A mark for each beat, a longer one for every fifth.
  for (let i = 0; i < 60; i++) {
    const main = i % 5 === 0;
    const [a, b, t] = main ? [54, 61, 0.85] : [57.4, 61, 0.42];
    put(face, 'scale', F.STEEL, at(slab([[a, -t], [b, -t], [b, t], [a, t]], [dial1 - 0.2, dial1 + 0.7], 0.14), [0, 0], 0, 90 - i * 6));
  }
  put(face, 'gold', F.GOLD, slab(circle(inner + 1.5, [0, 0], 128), [dial1 - 0.6, dial1 + 0.9], 0.45, [circle(inner - 0.2, [0, 0], 128)]));
  const counterHand = pivot('counterDial', COUNTER);
  const [hand0, hand1] = W.counterHand;
  put(counterHand, 'blued', F.BLUED,
    needle([[-17, 2.1], [0, 2.6], [47, 1.05], [58, 0.12]], W.counterHand),
    slab(circle(5.6, [0, 0], 44), [hand0 - 0.3, hand1 + 0.4], 0.6),
    turned([[2.3, hand0], [3.6, hand0], [3.6, 32.4], [2.3, 32.2]], 28));
  put(counterHand, 'gold', F.GOLD, turned([[0, hand1 + 1.7], [1.6, hand1 + 1.5], [2.6, hand1 + 0.8], [2.6, hand1]], 32, 1.2));

  /* ── chronograph: column wheel and hammer ── */
  const column = pivot('columnWheel', COLUMN);
  const saw = Array.from({ length: 12 }, (_, i) => [polar(19.3, i * 30), polar(16.4, i * 30 + 3.5)]).flat();
  put(column, 'lever', F.LEVER, slab(saw, W.columnBase, 0.5, [circle(2.4, [0, 0], 24)]));
  put(column, 'steel', F.STEEL, ...columnOutlines().map((c) => slab(c, W.columns, 0.55)), slab(circle(8.4, [0, 0], 48), [W.columns[0] - 0.3, W.columns[1] - 6], 0.6));
  put(on.columnWheel, 'steel', F.STEEL, at(turned([[0, 24], [2.2, 24], [2.2, 0]], 20), COLUMN));
  screw('columnWheel', COLUMN, 5.4, W.columns[1] - 2.6, 25);
  const hammer = pivot('columnWheel', HAMMER_PIVOT);
  put(hammer, 'lever', F.LEVER, slab(local(HAMMER, HAMMER_PIVOT), W.hammer, 0.6, [circle(3.4, [0, 0], 28)]));
  put(on.columnWheel, 'steel', F.STEEL, at(turned([[0, W.hammer[1] + 0.5], [3, W.hammer[1] + 0.5], [3, W.hammer[0] - 0.5], [7.4, W.hammer[0] - 0.5], [7.4, 0]], 32), HAMMER_PIVOT));
  screw('columnWheel', HAMMER_PIVOT, 5.2, W.hammer[1] + 3, 70);

  /* ── moonphase ── */
  const moonFirst = pivot('moonTrain', MOON_FIRST);
  put(moonFirst, 'train', F.TRAIN, gear(TEETH.moonFirst, 0, 0));
  post('moonTrain', MOON_FIRST, 4.6, high, 40);
  const moonSecond = pivot('moonTrain', MOON_SECOND);
  put(moonSecond, 'train', F.TRAIN, gear(TEETH.moonSecond, 0, 0));
  post('moonTrain', MOON_SECOND, 4.6, high, -20);
  const moonDrive = pivot('moonTrain', MOON_DRIVE);
  put(moonDrive, 'train', F.TRAIN, gear(TEETH.moonDrive, 4, 11));
  const moonPinion = pivot('moonTrain', MOON_DRIVE);
  put(moonPinion, 'pinion', F.PINION, slab(pinionLeaves(TEETH.moonPinion), W.moonPinion, 0.35, [circle(2.8, [0, 0], 24)]), turned([[2.8, 24.8], [8, 24.8], [8, 23.2], [2.8, 23.2]], 32));
  put(on.moonTrain, 'steel', F.STEEL, at(turned([[0, 33.6], [2.6, 33.6], [2.6, low - 0.6], [6, low - 0.6], [6, 0]], 28), MOON_DRIVE));
  screw('moonTrain', MOON_DRIVE, 4.2, 35.8, 15);

  const moon = pivot('moon', MOON);
  const sky = W.moonFace[1];
  put(moon, 'train', F.TRAIN, slab(wheelTeeth(TEETH.moonDisc), W.moonDisc, 0.5, [circle(3, [0, 0], 24)]));
  put(moon, 'sky', SKY, slab(circle(52.4, [0, 0], 160), [W.moonDisc[1] - 0.6, sky], 0.4));
  for (const a of [0, 180]) {
    const c = polar(MOON_ORBIT, a);
    const dome = (r: number): number => sky + 3 - 2.6 * (r / MOON_R) ** 2;
    put(moon, 'moon', HAMMERED, at(turned([...[0, 3, 5, 7, 9, 11, 12.6, 13.6].map((r) => [r, dome(r)] as Pt), [MOON_R, sky - 0.2]], 72, 0.9), c));
    // Upright when it stands at the top of the window.
    for (const [x, y, r] of SEAS) {
      const p: Pt = a ? [-y, x] : [y, -x];
      put(moon, 'sea', SEA, at(turned([[0, dome(Math.hypot(x, y) - r * 0.4) + 0.05], [r * 0.8, dome(Math.hypot(x, y)) + 0.05], [r, dome(Math.hypot(x, y) + r) - 0.1]], 28, 1.2), add(c, p)));
    }
  }
  for (const { p, r, deg } of STARS) put(moon, 'gold', F.GOLD, at(slab(star(r), [sky - 0.1, sky + 0.45], 0.1), p, 0, deg));
  put(on.moon, 'steel', F.STEEL, at(turned([[0, 34.4], [6, 34.4], [6.6, 33.8], [6.6, 32.4], [2.8, 32.4], [2.8, 25], [8, 25], [8, 0]], 40), MOON));

  const [cover0, cover1] = W.moonCover;
  const here = (poly: Pt[]): Pt[] => poly.map((p) => add(p, MOON));
  put(on.moonCover, 'bridge', F.BRIDGE,
    slab(MOON_COVER, W.moonCover, 1.3, [here(MOON_WINDOW), ...MOON_PILLARS.map((p, i) => screw('moonCover', p, 5, cover1 - 0.3, 30 + i * 80))]),
    ...MOON_PILLARS.map((p) => slab(circle(8, p, 40), [0, cover0 + 1.2], 0)));
  // A gold lip round the window, as on a dial.
  put(on.moonCover, 'gold', F.GOLD, slab(here(band([...MOON_WINDOW, MOON_WINDOW[0]], () => 1.15, 6)), [cover1 - 1.6, cover1 + 1], 0.4));

  /* ── big date ── */
  const disc = (which: 'tens' | 'units', c: Pt, digits: number, z: readonly [number, number]): THREE.Group => {
    const g = pivot(which, c);
    const up = which === 'units' ? 90 : -90;
    for (let n = 0; n < digits; n++) {
      const back = -n * DATE_STEP[which];
      put(g, 'digits', WHITE, ...digit(n, [z[1] - 0.2, z[1] + 0.35]).map((d) => at(at(d, [0, up > 0 ? DIGIT_R[which] : -DIGIT_R[which]]), [0, 0], 0, back)));
    }
    put(g, 'star', F.STEEL, at(slab(starOutline(which), W.star, 0.5, [circle(3.4, [0, 0], 28)]), [0, 0], 0, starSeat(which)));
    put(g, 'steel', F.STEEL, turned([[3.2, z[0] + 0.6], [9, z[0] + 0.6], [9, W.star[1] - 0.6], [3.2, W.star[1] - 0.6]], 40));
    put(on[which], 'steel', F.STEEL, at(turned([[0, z[1] + 0.7], [6, z[1] + 0.7], [6.4, z[1] + 0.2], [6.4, z[1] - 0.1], [3, z[1] - 0.1], [3, W.star[0] - 0.5], [8, W.star[0] - 0.5], [8, 0]], 36), c));
    screw(which, c, 5, z[1] + 3, which === 'units' ? 35 : -25);
    return g;
  };
  const units = disc('units', UNITS, 10, W.units);
  put(units, 'black', BLACK, slab(circle(UNITS_R, [0, 0], 180), W.units, 0.5, [circle(3.4, [0, 0], 28)]));
  const tens = disc('tens', TENS, 4, W.tens);
  put(tens, 'black', BLACK, slab(TENS_CROSS, W.tens, 0.5, [circle(3.4, [0, 0], 28)]));

  const jumper = (which: 'tens' | 'units'): THREE.Group => {
    const foot = JUMPER_FOOT[which];
    const g = pivot(which, foot);
    const { spring, nose } = jumperOutline(which);
    const hole = circle(5, [0, 0], 28);
    put(g, 'spring', F.SPRING_STEEL, slab(local(spring, foot), W.star, 0.35), slab(local(nose, foot), W.star, 0.35), slab(circle(7.6, [0, 0], 40), [W.star[0] - 0.4, W.star[1] + 0.3], 0.6, [hole]));
    put(on[which], 'steel', F.STEEL, at(turned([[0, W.star[1] - 1], [5, W.star[1] - 1], [5, W.star[0] - 0.4], [7, W.star[0] - 0.4], [7, 0]], 32), foot));
    screw(which, foot, 5.6, W.star[1] + 3, which === 'units' ? 60 : 15);
    return g;
  };
  const unitsSpring = jumper('units');
  const tensSpring = jumper('tens');

  const [bridge0, bridge1] = W.dateBridge;
  put(on.dateBridge, 'bridge', F.BRIDGE,
    slab(DATE_BRIDGE, W.dateBridge, 1.2, [dateWindow('tens', 0.8), dateWindow('units', 0.8), screw('dateBridge', DATE_FOOT, 7, bridge1 - 0.3, 50)]),
    slab(circle(13, DATE_FOOT, 56), [0, bridge0 + 1.2], 0));
  put(on.dateBridge, 'gold', F.GOLD, ...(['tens', 'units'] as const).map((w) => slab(dateWindow(w, 3), [bridge0 + 0.4, bridge1 + 1.1], 0.7, [dateWindow(w)])));

  return {
    carrier, relay, clutch, coupling, counter, counterHand, column, hammer, moonFirst, moonSecond, moonDrive, moonPinion, moon,
    units, tens, unitsSpring, tensSpring,
  };
}
