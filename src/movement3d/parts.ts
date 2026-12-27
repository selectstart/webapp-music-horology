/**
 * Every part of the movement, modelled in code at the positions and
 * heights set in layout.ts. Heights are caliber units above the mainplate.
 */
import * as THREE from 'three';
import { HAIRSPRING, MATERIAL } from '../mappings';
import {
  BALANCE, ESCAPE, escapeOutline, leverOutline, LINE_DEG, PALLET, PIN_ORBIT, PIN_R, STONE_WIDTH, stoneOutline,
} from './escapement';
import { Engraving } from './engraving';
import { makeMaterial, type FinishOptions } from './finish';
import { at, circle, clean, merge, needle, screwHead, slab, spiral, turned } from './geometry';
import { layer, LAYER_NAMES, liftAt, outAt, travel, type LayerName } from './layers';
import {
  BALANCE_COCK, BALANCE_ROOT, BARREL, BARREL_BRIDGE, BARREL_OPENING, BARREL_POCKET, BRIDGE_SCREWS, CENTRE, CLICK, clickOutline, COIL, CROWN,
  ESCAPE_COCK, FEET, FINGER_BRIDGE, FOURTH, GLIDE, NECK_FOOT, neckBend, neckHalf, neckLine, PALLET_COCK, PALLET_FOOT, PLATE_R, POCKET, RECESS,
  REGULATOR, REGULATOR_COIL, RESERVE, RESERVE_R, SCREW_POST, screwAt, SECONDS, SETTING, STEM, STEM_BLOCK, STEM_WINDOW, TAIL, TEETH, THIRD,
  WINDING, Z,
} from './layout';
import {
  add, angleOf, arc, band, bezier, crossings, dist, fillet, fromSvg, pinionLeaves, polar, rotate, wheelTeeth, type Pt,
} from './outline';
import { buildWorks, type Works } from './works';

/** How far the barrel's cover rises above its drum in the exploded view. */
const COVER_LIFT = 150;
/** How far the hand's own wheel stays below the stepping one. */
const HAND_WHEEL_DROP = 60;
const TIMING_SCREWS = 16;
/** Where the timing screws sit, and the angle each one covers (rad). */
export const TIMING_R = 164;
export const TIMING_WIDTH = 9.4 / TIMING_R;

/* ── Assembly ───────────────────────────────────────────────────────── */

/** Every part that moves on its own. */
export interface Moving extends Works {
  balance: THREE.Object3D;
  fork: THREE.Object3D;
  escape: THREE.Object3D;
  fourth: THREE.Object3D;
  third: THREE.Object3D;
  centre: THREE.Object3D;
  drum: THREE.Object3D;
  ratchet: THREE.Object3D;
  crown: THREE.Object3D;
  winding: THREE.Object3D;
  setting: THREE.Object3D;
  click: THREE.Object3D;
  /** Steps with the escapement… */
  seconds: THREE.Object3D;
  /** …and the hand glides after it, geared to the flywheel. */
  hand: THREE.Object3D;
  glide: THREE.Object3D;
  reserve: THREE.Object3D;
  /** Parts that turn with another one, but lift apart from it. */
  mainspring: THREE.Object3D;
  needle: THREE.Object3D;
}

/** The parts a hand can move, besides the balance. */
export interface Controls3D {
  /** Crown with its stem, and the pinion it drives: both turn about Y. */
  knob: THREE.Object3D;
  stemPinion: THREE.Object3D;
  /** Set the regulator, deg: lever, pins, screw and swan neck together. */
  setRegulator: (deg: number) => void;
}

/** One layer of the exploded view. */
export interface PartLayer {
  group: THREE.Group;
  /** Its light, 1 = normal; lowered to set off another part. */
  dim: { value: number };
}

export interface MovementParts {
  root: THREE.Group;
  layers: Record<LayerName, PartLayer>;
  /** Pull the movement apart, 0 (assembled) to 1. */
  setApart: (t: number) => void;
  /** Corners of every layer's box when fully apart, to fit them in view. */
  corners: THREE.Vector3[];
  /** What a pointer can meet; userData.layer names the part. */
  targets: THREE.Mesh[];
  moving: Moving;
  controls: Controls3D;
  /** Slots of the timing screws, to hide when they would only streak. */
  slots: THREE.Object3D;
  spring: THREE.Mesh;
  engraving: Engraving;
  /** Parts left out of the top-down map that close reflections read. */
  unmapped: THREE.Object3D[];
  /** How fast the balance is turning, 0..1, for its highlights. */
  balanceSpeed: { value: number };
  timingStretch: { value: number };
  /** Balance angle in radians, for the hairspring's vertex shader. */
  springAngle: { value: number };
  /** Gilded parts, retinted by spectral brightness. */
  gilded: THREE.MeshPhysicalMaterial[];
}

export function buildMovement(): MovementParts {
  const root = new THREE.Group();
  const balanceSpeed = { value: 0 };
  const timingStretch = { value: 1 };

  const layers = {} as Record<LayerName, PartLayer>;
  /** Pieces that rise further than the layer they belong to. */
  const risers: Array<{ name: LayerName; object: THREE.Object3D; by: number }> = [];
  const riser = (name: LayerName, parent: THREE.Object3D, by: number): THREE.Group => {
    const g = new THREE.Group();
    parent.add(g);
    risers.push({ name, object: g, by });
    return g;
  };
  const on = {} as Record<LayerName, THREE.Group>;
  const screwsOf = {} as Record<LayerName, THREE.Group>;
  for (const name of LAYER_NAMES) {
    const group = new THREE.Group();
    group.userData.layer = name;
    root.add(group);
    layers[name] = { group, dim: { value: 1 } };
    on[name] = group;
    screwsOf[name] = riser(name, group, layer(name).screws ?? 0);
  }
  const layerOf = (o: THREE.Object3D): LayerName => o.userData.layer ?? layerOf(o.parent!);

  const pieces = new Map<string, { opts: FinishOptions; list: THREE.BufferGeometry[]; parent: THREE.Object3D }>();
  /** Queue a piece; same-material pieces under one parent become one mesh. */
  const put = (parent: THREE.Object3D, name: string, opts: FinishOptions, ...list: THREE.BufferGeometry[]): void => {
    const key = `${parent.id}/${name}`;
    const entry = pieces.get(key) ?? { opts, list: [], parent };
    entry.list.push(...list);
    pieces.set(key, entry);
  };
  // Each layer has its own copy of a finish, so it can be dimmed alone.
  const materials = new Map<string, THREE.MeshPhysicalMaterial>();
  const kinds: FinishOptions[] = [];
  const materialFor = (o: FinishOptions, name: LayerName): THREE.MeshPhysicalMaterial => {
    if (!kinds.includes(o)) kinds.push(o);
    const key = `${kinds.indexOf(o)}/${name}`;
    if (!materials.has(key)) materials.set(key, makeMaterial(o, layers[name].dim));
    return materials.get(key)!;
  };
  const pivot = (name: LayerName, c: Pt): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(c[0], c[1], 0);
    on[name].add(g);
    return g;
  };

  /* Finishes. Colours are reflectances of the real metals, darkened for
   * the black-rhodium plate and bridges the flat version established. */
  const PLATE: FinishOptions = { finish: 'perlage', color: '#42454c', roughness: 0.38, edge: '#a9acb4', width: 17, anisotropy: 0.1 };
  const BRIDGE: FinishOptions = { finish: 'stripes', color: '#777a82', roughness: 0.27, edge: '#e2e4e8', edgeRoughness: 0.09, direction: 62, width: 24, anisotropy: 0.4 };
  const STEEL: FinishOptions = { finish: 'polish', color: '#cfd2d8', roughness: 0.1 };
  const LEVER: FinishOptions = { finish: 'grain', color: '#c3c6cc', roughness: 0.2, edge: '#e6e8ec', edgeRoughness: 0.07, direction: 0, anisotropy: 0.6 };
  const RIM: FinishOptions = { finish: 'circular', color: '#d2d4d9', roughness: 0.17, edge: '#eceef1', edgeRoughness: 0.07, anisotropy: 0.66 };
  const ARM: FinishOptions = { finish: 'grain', color: '#cccfd5', roughness: 0.19, edge: '#d8dade', edgeRoughness: 0.09, direction: 90, anisotropy: 0.6, speed: balanceSpeed };
  const ROLLER: FinishOptions = { finish: 'circular', color: '#8d9097', roughness: 0.3, edge: '#e6e8ec', edgeRoughness: 0.08, anisotropy: 0.6 };
  const GOLD: FinishOptions = { finish: 'polish', color: '#e9bd72', roughness: 0.17 };
  const TIMING: FinishOptions = { finish: 'polish', color: '#e9bd72', roughness: 0.14, speed: balanceSpeed, stretch: { count: TIMING_SCREWS, amount: timingStretch } };
  const BLUED: FinishOptions = { finish: 'polish', color: '#1c3172', roughness: 0.13 };
  const TRAIN: FinishOptions = { finish: 'circular', color: MATERIAL.WARM_LIGHT, roughness: 0.24, edge: MATERIAL.WARM_LIGHT, edgeRoughness: 0.1, anisotropy: 0.72 };
  const SUNBURST: FinishOptions = { finish: 'sunburst', color: MATERIAL.WARM_LIGHT, roughness: 0.23, edge: MATERIAL.WARM_LIGHT, edgeRoughness: 0.09, anisotropy: 0.74 };
  const DRUM: FinishOptions = { finish: 'circular', color: '#6b6e76', roughness: 0.26, edge: '#d4d6db', edgeRoughness: 0.1, anisotropy: 0.7 };
  const FLOOR: FinishOptions = { finish: 'sunburst', color: '#5d616b', roughness: 0.32, edge: '#c4c7cd', anisotropy: 0.7 };
  const SPRING_STEEL: FinishOptions = { finish: 'polish', color: '#9aa0ab', roughness: 0.2 };
  const COPPER: FinishOptions = { finish: 'polish', color: '#c4703c', roughness: 0.24 };
  // Slightly soft, so some part of the hand always catches a light.
  const HAND: FinishOptions = { finish: 'polish', color: '#eef0f4', roughness: 0.27 };
  const ESCAPE_STEEL: FinishOptions = { finish: 'circular', color: '#c9ccd2', roughness: 0.2, edge: '#eceef1', edgeRoughness: 0.06, anisotropy: 0.66 };
  const PINION: FinishOptions = { finish: 'polish', color: '#b9bcc3', roughness: 0.14 };
  const RUBY: FinishOptions = { finish: 'ruby', color: '#160104', roughness: 0.05, depth: 5 };
  const DARK: FinishOptions = { finish: 'polish', color: '#26272b', roughness: 0.4 };

  const screws: Screw[] = [];
  /** Declare a screw; returns the hole to cut in the part it holds. */
  const screw = (name: LayerName, p: Pt, r: number, top: number, deg: number): Pt[] => {
    screws.push({ on: name, p, r, top, deg });
    return circle(r + 1.3, p, 48);
  };
  /** Set a jewel in a gold chaton; returns the hole to cut for it. */
  const jewel = (parent: THREE.Object3D, p: Pt, r: number, top: number): Pt[] => {
    const o = r * 1.72;
    put(parent, 'gold', GOLD, at(turned([[r * 0.98, -4], [r * 0.98, -0.6], [r * 1.12, 0.3], [o - 0.9, 0.3], [o, -0.6], [o, -5]], 48), p, top));
    put(parent, 'ruby', RUBY, at(turned([[r * 0.2, -3.4], [r * 0.24, -1.9], [r * 0.45, -1.1], [r * 0.7, -0.45], [r * 0.86, -0.35], [r, -0.8], [r, -3.6]], 40, 0.9), p, top));
    put(parent, 'steel', STEEL, at(turned([[0, -0.9], [r * 0.1, -1], [r * 0.17, -1.5], [r * 0.17, -5]], 20, 0.9), p, top));
    return circle(o + 0.5, p, 48);
  };

  /* ── mainplate ── */
  put(
    on.plate, 'plate', PLATE,
    slab(circle(PLATE_R, [0, 0], 240), [-34, 0], 2.4, [
      circle(178, BALANCE, 128),
      circle(44, ESCAPE, 72),
      circle(RESERVE_R + 4, RESERVE, 96),
      ...[PALLET, FOURTH, THIRD, CENTRE, SECONDS].map((p) => jewel(on.plate, p, 5, 0)),
      jewel(on.plate, GLIDE, 3.2, 0),
      screw('plate', fromSvg(640, 660), 9, -0.6, 25),
      circle(4.2, fromSvg(664, 610), 32),
      circle(4.2, fromSvg(600, 690), 32),
    ]),
    slab(circle(PLATE_R - 8, [0, 0], 120), [-60, RECESS], 0),
  );
  jewel(on.plate, BALANCE, 9, RECESS + 2);
  jewel(on.plate, ESCAPE, 5, RECESS + 2);

  /* ── train: gilded wheels, every one in mesh with the next ── */
  const wheel = (teeth: number, spokes: number, hub: number, z: readonly [number, number]): THREE.BufferGeometry =>
    slab(wheelTeeth(teeth), z, 0.55, [...crossings(teeth - 9.5, hub, spokes, 7.5, 5), circle(2, [0, 0], 24)]);

  const fourth = pivot('fourth', FOURTH);
  put(fourth, 'train', TRAIN, wheel(TEETH.fourth, 5, 15, Z.fourthWheel));
  put(fourth, 'pinion', PINION,
    slab(pinionLeaves(TEETH.fourthPinion), Z.fourthPinion, 0.5),
    turned([[0, 65], [2, 65], [2, 52], [2.6, 52], [2.6, 46], [5, 45.4], [5, 24], [9, 23.4], [9, 16.6], [3, 16], [3, -3]], 32));

  const third = pivot('third', THIRD);
  put(third, 'train', TRAIN, wheel(TEETH.third, 5, 15, Z.thirdWheel));
  put(third, 'pinion', PINION,
    slab(pinionLeaves(TEETH.thirdPinion), Z.thirdPinion, 0.5),
    turned([[0, 65], [2, 65], [2, 50], [4, 49], [5, 46], [9, 44.4], [9, 36], [4, 35.4], [4, 24], [3, 23], [3, -3]], 32));

  const centre = pivot('centre', CENTRE);
  put(centre, 'train', TRAIN, wheel(TEETH.centre, 5, 19, Z.centreWheel));
  put(centre, 'pinion', PINION,
    slab(pinionLeaves(TEETH.centrePinion), Z.centrePinion, 0.5),
    turned([[0, 79], [2, 79], [2, 64], [4.6, 63], [4.6, 48], [12, 47.4], [12, 26], [3.4, 25.4], [3.4, -3]], 32));

  /* ── barrel: the drum gives power out, the ratchet winds it in ── */
  const [drum0, drum1] = Z.drum;
  const drum = pivot('barrel', BARREL);
  put(drum, 'teeth', TRAIN, slab(wheelTeeth(TEETH.drum), Z.drumTeeth, 0.6, [circle(110, [0, 0], 120)]));
  // An open cover, so the mainspring shows.
  put(riser('barrel', drum, COVER_LIFT), 'drum', DRUM,
    slab(circle(114.5, [0, 0], 160), [drum1 - 3, drum1], 0.9, [...crossings(106, 76, 6, 7, 5), circle(9, [0, 0], 40)]));
  put(drum, 'drum', DRUM,
    turned([[108.5, drum0 + 2], [108.5, drum1 - 2], [113.6, drum1 - 2], [113.6, drum0 + 0.8], [112.8, drum0]], 160),
    slab(circle(113, [0, 0], 120), [drum0, drum0 + 2], 0));
  const mainspring = pivot('mainspring', BARREL);
  put(mainspring, 'mainspring', SPRING_STEEL, slab(spiral(70, 107, 9, 1.15), [drum0 + 3, drum1 - 4], 0.35));
  put(on.barrel, 'steel', STEEL, at(turned([[0, drum0], [8, drum0], [8, 0]], 40), BARREL));

  const ratchet = pivot('ratchet', BARREL);
  const ringOfHoles = (n: number, at0: number, r: number): Pt[][] => Array.from({ length: n }, (_, i) => circle(r, polar(at0, (i * 360) / n), 32));
  const [wind0, wind1] = Z.winding;
  put(ratchet, 'sunburst', SUNBURST, slab(wheelTeeth(TEETH.ratchet), Z.winding, 0.9, ringOfHoles(6, 52, 6.5)));
  put(ratchet, 'steel', STEEL, turned([[13, wind0 + 1], [20, wind0 + 1], [17, wind0 - 5], [15, drum1 + 3], [18, drum1 + 1], [18, drum1 - 4]], 48));
  put(riser('ratchet', ratchet, layer('ratchet').screws!), 'blued', BLUED, at(screwHead(13, 6), [0, 0], wind1 + 5, 30));
  put(ratchet, 'gold', GOLD, turned([[12, wind1 + 1.2], [16.5, wind1 + 1.2], [17.4, wind1 + 0.4], [17.4, wind1 - 1]], 56));

  /* ── winding wheels, sunk into the barrel bridge ── */
  const winder = (c: Pt, teeth: number, holes: Pt[][], core: number): THREE.Group => {
    const g = pivot('winders', c);
    put(g, 'sunburst', SUNBURST, slab(pinionLeaves(teeth), Z.winding, 0.8, holes));
    // Each turns on a post screwed to the bridge.
    put(on.winders, 'steel', STEEL, at(turned([[0, wind1 + 1], [core + 1.6, wind1 + 1], [core + 2.4, wind1 + 0.3], [core + 2.4, wind1 - 1], [core, wind1 - 1], [core, POCKET]], 40), c));
    screws.push({ on: 'winders', p: c, r: core, top: wind1 + 1 + core * 0.55, deg: c[0] * 7 });
    return g;
  };
  const crown = winder(CROWN, TEETH.crown, ringOfHoles(5, 30, 6), 10);
  const winding = winder(WINDING, TEETH.winding, ringOfHoles(3, 13.6, 2.3), 5.6);
  const setting = winder(SETTING, TEETH.setting, ringOfHoles(3, 12.4, 2), 5);

  // The click, and the wire spring that keeps it in the ratchet.
  const click = pivot('click', CLICK);
  put(click, 'lever', LEVER, slab(clickOutline(), Z.click, 0.8, [circle(3, [0, 0], 24)]));
  put(on.click, 'steel', STEEL, at(turned([[0, Z.click[1] + 0.4], [2.6, Z.click[1] + 0.4], [2.6, POCKET]], 24), CLICK));
  screws.push({ on: 'click', p: CLICK, r: 6.2, top: Z.click[1] + 4, deg: 25 });
  const clickSpring = bezier(fromSvg(174, 262), fromSvg(196, 268), fromSvg(214, 250), fromSvg(226, 233), 20);
  const bridgeTop = Z.barrelBridge[1];
  put(on.click, 'neck', STEEL,
    slab(band(clickSpring, (t) => 1.7 - 0.7 * t, 6), [bridgeTop + 0.2, bridgeTop + 3.4], 0.4),
    slab(circle(7.4, clickSpring[0], 36), [bridgeTop + 0.1, bridgeTop + 3], 0.7, [circle(4.4, clickSpring[0], 28)]),
    // It bears on a pin standing up from the click's tail.
    slab(circle(2.2, add(CLICK, [1.6, -27]), 20), [Z.click[1] - 1, bridgeTop + 3.6], 0.4));
  screws.push({ on: 'click', p: clickSpring[0], r: 5.6, top: bridgeTop + 5.2, deg: 70 });

  /* ── crown and stem ── */
  // Built along Z like everything else, then laid down along Y.
  const lay = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateX(-Math.PI / 2);
  const axle = (): THREE.Group => {
    const g = pivot('crown', [STEM.x, 0]);
    g.position.z = STEM.z;
    return g;
  };
  const [pinion0, pinion1] = STEM.pinion;
  const [block0, block1] = STEM.block;
  const [knob0, knob1] = STEM.knob;
  const stemPinion = axle();
  // A leaf points straight up at angle 0.
  put(stemPinion, 'pinion', PINION, lay(slab(pinionLeaves(STEM.teeth), STEM.pinion, 0.5)).rotateY(-Math.PI / 2));
  const knob = axle();
  put(knob, 'steel', STEEL, lay(turned([
    [0, knob0 + 2], [STEM.r + 2, knob0 + 2], [STEM.r + 2, block1 + 9], [STEM.r, block1 + 7], [STEM.r, block1 + 3], [2.9, block1 + 2],
    [2.9, block0 - 3], [STEM.r, block0 - 4], [STEM.r, pinion1 + 1], [3, pinion1 + 0.6], [3, pinion0 - 5], [0, pinion0 - 6],
  ], 40)));
  const flutes = 44;
  const grip = Array.from({ length: flutes * 8 }, (_, i) => polar(STEM.knobR - 1.1 + 1.1 * Math.cos((i / 8) * 2 * Math.PI), (i * 360) / (flutes * 8)));
  put(knob, 'gold', GOLD,
    lay(slab(grip, [knob0 + 2.4, knob1], 0.9)),
    lay(turned([[0, knob1 + 5.4], [14, knob1 + 5], [24, knob1 + 3.4], [29.4, knob1 + 1.2], [30.6, knob1 - 1.6]], 96)),
    lay(turned([[STEM.r + 2, knob0], [27, knob0], [30.4, knob0 + 1.4], [31, knob0 + 4]].reverse() as Pt[], 96)));
  // The block that carries the stem at the edge of the plate.
  const blockAt: Pt = [STEM.x, (block0 + block1) / 2];
  put(on.crown, 'bridge', BRIDGE, slab(STEM_BLOCK, [0, 76], 1.4, [screw('crown', blockAt, 5, 75.6, 20)]));
  for (const [y, out] of [[block0, -1], [block1, 1]] as const) {
    const bush = turned([[STEM.r + 0.4, 1.4], [7, 1.4], [7.8, 0.7], [7.8, -1.5]], 48);
    put(on.crown, 'gold', GOLD, (out > 0 ? lay(bush) : bush.rotateX(Math.PI / 2)).translate(STEM.x, y, STEM.z));
  }

  /* ── centre seconds: a stepping wheel, a spring, a gliding hand ── */
  const seconds = pivot('seconds', SECONDS);
  put(seconds, 'train', TRAIN, wheel(TEETH.seconds, 5, 16, Z.secondsWheel));
  put(seconds, 'pinion', PINION, turned([[5, 21], [9.6, 21], [10.4, 20.2], [10.4, 8.4], [5, 8]], 40));
  put(seconds, 'blued', BLUED, slab(spiral(9.5, 25, 3.5, 0.6), [17, 20], 0.15));
  const hand = pivot('seconds', SECONDS);
  const handWheel = riser('seconds', hand, -HAND_WHEEL_DROP);
  put(handWheel, 'train', TRAIN, slab(wheelTeeth(TEETH.seconds), Z.glideRing, 0.5, [...crossings(TEETH.seconds - 8, 14, 5, 6, 5), circle(2, [0, 0], 24)]));
  put(handWheel, 'pinion', PINION, turned([[3, 58], [3.6, 57], [3.6, 7], [8, 6.8], [8, 2.6], [3, 2], [3, -3]], 32));

  // The flywheel that makes it glide, between the poles of its brake.
  const glide = pivot('flywheel', GLIDE);
  put(glide, 'gold', GOLD,
    slab(pinionLeaves(TEETH.glide), Z.glidePinion, 0.4),
    slab(circle(15.5, [0, 0], 72), Z.flywheel, 0.9, crossings(10.6, 4.6, 3, 2.6, 1.4)));
  put(glide, 'steel', STEEL, turned([[0, 26], [1.4, 26], [2.6, 24], [2.6, 7], [1.6, 2], [1.6, -3]], 20));
  const pole = [0, 1].map((k) => arc([0, 0], 21.5, k ? -34 : 34, k ? -140 : 140, 24));
  for (const line of pole) put(on.flywheel, 'brake', LEVER, at(slab(band(line, (t) => 3.6 - 1.2 * t, 6), [15, 24], 0.7), GLIDE));
  put(on.flywheel, 'brake', LEVER, at(slab(band(arc([0, 0], 21.5, -40, 40, 16), () => 2.4, 4), [16, 23], 0.4), GLIDE));
  for (let i = -4; i <= 4; i++) {
    put(on.flywheel, 'copper', COPPER, at(slab(fillet([[17.2, -1.3], [25.8, -1.3], [25.8, 1.3], [17.2, 1.3]], 0.9, 3), [13.4, 25.6], 0.8), GLIDE, 0, i * 7.6));
  }
  put(on.flywheel, 'steel', STEEL, at(turned([[0, 16], [4, 16], [4, 0]], 28), add(GLIDE, [23, 0])));

  /* ── centre seconds hand, above everything ── */
  const [hand0, hand1] = Z.hand;
  const needleParts = pivot('hand', SECONDS);
  put(needleParts, 'hand', HAND,
    needle([[-84, 3.1], [0, 3.1], [348, 1.5], [385, 0.15]], Z.hand),
    at(slab(circle(9, [0, 0], 48), [hand0, hand1 - 0.6], 0.7, [circle(4.6, [0, 0], 36)]), [0, -92]),
    slab(circle(10.5, [0, 0], 56), [hand0 - 0.4, hand1 + 0.4], 0.8),
    // Its pipe rises from the jewel in the bridge arm.
    turned([[7.4, hand0], [7.4, hand0 - 4], [5, hand0 - 7], [4.2, hand0 - 20], [4.2, 104], [5.4, 96], [7.6, 91], [7.6, 88], [3.4, 86.6], [3.4, 56]], 48));
  put(needleParts, 'gold', GOLD, turned([[9.6, hand1 + 2], [12.6, hand1 + 2], [13.5, hand1 + 1], [13.5, hand1 - 0.6], [10, hand1 - 0.6]], 56));
  put(needleParts, 'ruby', { ...RUBY, depth: 4 }, turned([[6.8, hand1 + 2.6], [8.6, hand1 + 2.4], [9.6, hand1 + 1.4], [9.6, hand1 - 0.4]], 48, 0.9));
  put(needleParts, 'steel', STEEL, turned([[0, hand1 + 5], [3, hand1 + 4.7], [5.4, hand1 + 3.8], [6.8, hand1 + 2.4], [6.8, hand1]], 48, 1.2));

  /* ── power reserve: how far bass has wound the mainspring ── */
  // Brushed outward from the hand, so it needs its own centre.
  put(pivot('reserve', RESERVE), 'floor', FLOOR, slab(circle(RESERVE_R + 5, [0, 0], 96), [-12, -4], 0));
  put(on.reserve, 'scale', STEEL, at(slab(band(arc([0, 0], RESERVE_R - 5, 140, 40, 48), () => 1.1, 4), [-4, -2], 0.4), RESERVE));
  for (let i = 0; i <= 5; i++) {
    const thick = i === 0 || i === 5 ? 1.5 : 0.95;
    put(on.reserve, 'scale', STEEL, at(slab([[RESERVE_R - 11, -thick], [RESERVE_R - 1, -thick], [RESERVE_R - 1, thick], [RESERVE_R - 11, thick]], [-4, -1.4], 0.4), RESERVE, 0, 140 - i * 20));
  }
  put(on.reserve, 'steel', STEEL, at(turned([[0, 7], [2.4, 7], [2.4, -4]], 24), RESERVE));
  const reserve = pivot('reserve', RESERVE);
  put(reserve, 'blued', BLUED,
    needle([[-15, 2.4], [0, 3], [RESERVE_R - 14, 1], [RESERVE_R - 8, 0.12]], [3, 5]),
    slab(circle(6, [0, 0], 40), [2.6, 5.6], 0.7));
  jewel(reserve, [0, 0], 2.6, 6.6);

  /* ── escape wheel ── */
  const escape = pivot('escape', ESCAPE);
  put(escape, 'escape', ESCAPE_STEEL, slab(escapeOutline(), Z.escapeWheel, 0.7, [...crossings(34.5, 11.5, 4, 5.5, 4), circle(1.5, [0, 0], 20)]));
  put(escape, 'pinion', PINION,
    slab(pinionLeaves(TEETH.escapePinion), Z.escapePinion, 0.5),
    turned([[0, 53], [2, 53], [2, 46], [4.6, 45], [7.4, 43], [8, 41.4], [8, 33], [3, 33], [3, RECESS]], 36));

  /* ── pallet fork ── */
  const fork = pivot('fork', PALLET);
  put(fork, 'lever', LEVER, slab(leverOutline(), Z.lever, 0.8));
  for (const which of ['entry', 'exit'] as const) {
    const s = stoneOutline(which);
    const inner: Pt = [(s[0][0] + s[3][0]) / 2, (s[0][1] + s[3][1]) / 2];
    const outer: Pt = [(s[1][0] + s[2][0]) / 2, (s[1][1] + s[2][1]) / 2];
    const l = dist(inner, outer);
    const along = (t: number): Pt => [inner[0] + ((outer[0] - inner[0]) * t) / l, inner[1] + ((outer[1] - inner[1]) * t) / l];
    const side = which === 'entry' ? -1 : 1;
    // Arm sweeping out from the pivot to a claw that grips the stone.
    const arm = band(bezier([2, 2 * side], [2, 15 * side], along(l + 8), along(l - 2), 18), (t) => 6 - 1.2 * Math.sin(t * Math.PI));
    const claw = band([along(6.8), along(l * 0.75), along(l + 2.6)], () => STONE_WIDTH / 2 + 2.6, 5);
    put(fork, 'lever', LEVER, slab(arm, Z.lever, 0.8), slab(claw, [Z.lever[0] - 0.4, Z.lever[1] + 0.3], 0.8));
    // The stone stands proud of the claw above and below.
    put(fork, 'stone', { ...RUBY, depth: 4 }, slab(s, Z.stone, 0.45));
  }
  put(fork, 'staff', STEEL, turned([[0, 52], [1.8, 52], [1.8, 46], [4.6, 45], [6, 43.4], [6, 33], [2.4, 32], [2.4, -2]], 32));

  /* ── balance: rim, arm, timing screws, roller, impulse pin ── */
  const balance = pivot('balance', BALANCE);
  put(balance, 'rim', RIM, slab(circle(153, [0, 0], 200), Z.rim, 1.5, [circle(137, [0, 0], 200)]));
  const armHalf: Pt[] = [
    ...arc([0, 0], 17, 25, 155, 14),
    ...bezier([-15.4, 7.2], [-30, 5.6], [-60, 5], [-100, 5.2], 10),
    ...bezier([-112, 5.4], [-126, 6], [-133, 9], [-138.5, 17], 10),
  ];
  put(balance, 'arm', ARM, slab([...armHalf, ...armHalf.map(([x, y]) => [-x, -y] as Pt)], Z.arm, 1.1, [circle(7, [0, 0], 36)]));
  // Gold timing screws, heads facing outward. Their slots are a separate
  // mesh, shown only when the balance is slow enough to see them.
  const slots = new THREE.Group();
  balance.add(slots);
  const headProfile: Pt[] = [[0, 0], [2.6, -0.12], [3.7, -0.5], [4.4, -1.2], [4.7, -2.2], [4.7, -6.4], [4.3, -7.4], [2, -7.8], [2, -13]];
  for (let i = 0; i < TIMING_SCREWS; i++) {
    const place = (g: THREE.BufferGeometry): THREE.BufferGeometry =>
      g.rotateX(i * 1.7).translate(TIMING_R, 0, 70).rotateZ(((i + 0.5) * 2 * Math.PI) / TIMING_SCREWS);
    put(balance, 'timing', TIMING, place(turned(headProfile, 36, 0.9).rotateY(Math.PI / 2)));
    put(slots, 'dark', DARK, place(clean(new THREE.BoxGeometry(0.5, 1.1, 7.4))));
  }
  put(balance, 'staff', STEEL,
    turned([[0, 112], [1.6, 112], [1.6, 106], [4, 104], [4, 100], [7, 99], [7, 76], [11.5, 75], [12.4, 74], [12.4, 62], [6, 61], [6, 40], [2, 38], [2, RECESS + 1]], 40),
    // Collet: the split brass ring that grips the hairspring's inner end.
    slab(circle(HS_INNER - 0.6, [0, 0], 48), [Z.spring[0] - 1, Z.spring[1] + 1], 0.8, [circle(6.6, [0, 0], 36)]),
    slab(circle(18, [0, 0], 64), [43, 48], 0.6, [circle(5, [0, 0], 32)]));
  put(balance, 'roller', ROLLER, slab(circle(PIN_ORBIT + 7.5, [0, 0], 96), Z.roller, 0.7, [circle(5, [0, 0], 32)]));
  // Impulse pin points at the pallets when the balance is at rest.
  const pinAt = polar(PIN_ORBIT, LINE_DEG + 180);
  put(balance, 'pin', RUBY, at(slab(arc([0, 0], PIN_R, -62, 242, 26), [31, 56.5], 0.4), pinAt, 0, LINE_DEG + 90));

  /* ── hairspring, stud and regulator ── */
  const springAngle = { value: 0 };
  const spring = buildHairspring(springAngle, layers.hairspring.dim);
  spring.position.set(BALANCE[0], BALANCE[1], 0);
  on.hairspring.add(spring);

  /* ── bridges and cocks ── */
  // Barrel bridge, in two layers: the pocket for the winding wheels is cut
  // through the upper one only. They overlap inside the metal, so the
  // joint never shows from the side.
  const throughBoth = (): Pt[][] => [
    jewel(on.barrelBridge, CENTRE, 4.8, bridgeTop),
    jewel(on.barrelBridge, SECONDS, 6.2, bridgeTop),
    ...BRIDGE_SCREWS.map((p, i) => screw('barrelBridge', p, i === 1 ? 9 : 8, bridgeTop - 0.4, [10, 55, -30, 75][i])),
  ];
  const holes = throughBoth();
  put(on.barrelBridge, 'bridge', BRIDGE,
    slab(BARREL_BRIDGE, [Z.barrelBridge[0], POCKET], 1.2, [BARREL_OPENING, STEM_WINDOW, ...holes]),
    slab(BARREL_BRIDGE, [POCKET - 7, bridgeTop], 2.6, [BARREL_POCKET, ...holes]),
    ...[FEET.barrel, FEET.barrelTop, FEET.barrelRight].map((f) => slab(f, [0, Z.barrelBridge[0] + 1.2], 0)));

  // Finger bridge over the third and fourth wheels.
  const [finger0, finger1] = Z.trainBridge;
  put(on.trainBridge, 'bridge', BRIDGE,
    slab(FINGER_BRIDGE, Z.trainBridge, 2.2, [
      jewel(on.trainBridge, FOURTH, 5.5, finger1),
      jewel(on.trainBridge, THIRD, 5.5, finger1),
      screw('trainBridge', fromSvg(752, 416), 7.5, finger1 - 0.4, 80),
      screw('trainBridge', fromSvg(872, 428), 7.5, finger1 - 0.4, 15),
    ]),
    slab(FEET.finger, [0, finger0 + 2.2], 0));

  const [esc0, esc1] = Z.escapeCock;
  put(on.escapeCock, 'bridge', BRIDGE,
    slab(ESCAPE_COCK, Z.escapeCock, 2.4, [
      jewel(on.escapeCock, ESCAPE, 5.5, esc1),
      screw('escapeCock', fromSvg(735, 547), 8.5, esc1 - 0.4, 20),
      screw('escapeCock', fromSvg(856, 599), 7, esc1 - 0.4, -35),
      circle(3.2, fromSvg(700, 552), 28),
    ]),
    slab(FEET.escape, [0, esc0 + 2.4], 0));

  const [pal0, pal1] = Z.palletCock;
  put(on.palletCock, 'bridge', BRIDGE,
    slab(PALLET_COCK, Z.palletCock, 1.6, [jewel(on.palletCock, PALLET, 4.8, pal1), screw('palletCock', PALLET_FOOT, 7, pal1 - 0.3, 65)]),
    slab(FEET.pallet, [0, pal0 + 1.6], 0));

  const top = Z.balanceCock[1];
  put(on.balanceCock, 'bridge', BRIDGE,
    slab(BALANCE_COCK, Z.balanceCock, 3.2, [
      circle(17.2, BALANCE, 64),
      screw('balanceCock', fromSvg(243, 824), 11, top - 0.5, -15),
      circle(3.6, fromSvg(268, 838), 28),
      circle(3.6, fromSvg(214, 800), 28),
    ]),
    slab(FEET.balance, [0, Z.balanceCock[0] + 3.2], 0));
  put(on.balanceCock, 'steel', STEEL, slab(circle(3.1, fromSvg(268, 838), 24), [100, top - 0.4], 0.5), slab(circle(3.1, fromSvg(214, 800), 24), [100, top - 0.4], 0.5));

  const engraving = new Engraving(bridgeTop);
  on.barrelBridge.add(engraving.mesh);

  const works = buildWorks({ on, put, pivot, riser, screw, jewel, finish: { BRIDGE, STEEL, LEVER, GOLD, BLUED, TRAIN, FLOOR, SPRING_STEEL, PINION, RUBY } });

  shockSetting(put, on.balanceCock, { GOLD, RUBY, STEEL }, top);
  const regulated = regulator(put, on.regulator, { STEEL, GOLD, BLUED }, top, screws);

  /* ── screws, all of them blued ── */
  for (const s of screws) {
    const float = screwsOf[s.on];
    put(float, 'blued', BLUED, at(screwHead(s.r, s.r * 0.95), s.p, s.top, s.deg));
    // The thread, hidden in the metal until the screw is out.
    if (layer(s.on).screws) put(float, 'steel', STEEL, at(turned([[s.r * 0.45, -s.r], [s.r * 0.45, -s.r * 3], [s.r * 0.3, -s.r * 3.3], [0, -s.r * 3.3]], 20), s.p, s.top));
    put(on[s.on], 'dark', DARK, at(slab(circle(s.r + 1.6, [0, 0], 36), [-s.r * 0.95 - 1, -s.r * 0.95], 0), s.p, s.top));
  }

  const gilded: THREE.MeshPhysicalMaterial[] = [];
  const targets: THREE.Mesh[] = [];
  for (const { opts, list, parent } of pieces.values()) {
    const name = layerOf(parent);
    const mesh = new THREE.Mesh(merge(list), materialFor(opts, name));
    mesh.userData.layer = name;
    targets.push(mesh);
    mesh.castShadow = true;
    // Self-shadowing would stripe the blur of a fast part.
    mesh.receiveShadow = opts.speed === undefined;
    // Draw from the top down, so covered metal is never shaded.
    mesh.geometry.computeBoundingBox();
    mesh.renderOrder = -Math.round(mesh.geometry.boundingBox!.max.z);
    parent.add(mesh);
    if ((opts === TRAIN || opts === SUNBURST) && !gilded.includes(mesh.material)) gilded.push(mesh.material);
  }

  // The hairspring takes its shape in the shader, so a pointer meets a
  // plain ring in its place.
  const ring = new THREE.Mesh(new THREE.RingGeometry(HS_INNER, HS_OUTER + 2, 48));
  ring.position.set(BALANCE[0], BALANCE[1], Z.spring[1]);
  ring.visible = false;
  ring.userData.layer = 'hairspring';
  on.hairspring.add(ring);
  targets.push(ring);

  const setApart = (t: number): void => {
    for (const name of LAYER_NAMES) {
      on[name].position.set(...outAt(name, t), liftAt(name, t));
    }
    for (const { name, object, by } of risers) object.position.z = by * travel(name, t).up;
  };

  setApart(1);
  root.updateMatrixWorld(true);
  const corners = targets.flatMap((mesh) => {
    const { min, max } = new THREE.Box3().setFromObject(mesh);
    return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new THREE.Vector3(x, y, z))));
  });
  setApart(0);
  root.updateMatrixWorld(true);

  if (import.meta.env?.DEV) {
    needleParts.updateMatrixWorld(true);
    const over = new THREE.Box3();
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.parent !== needleParts) over.expandByObject(o);
    });
    if (over.max.z > hand0 - 1) console.warn(`movement: the seconds hand at ${hand0} would strike something ${over.max.z.toFixed(1)} high`);
  }

  return {
    root, layers, setApart, corners, targets,
    controls: { knob, stemPinion, setRegulator: regulated() },
    moving: { balance, fork, escape, fourth, third, centre, drum, ratchet, crown, winding, setting, click, seconds, hand, glide, reserve, mainspring, needle: needleParts, ...works },
    slots, spring, engraving, balanceSpeed, timingStretch, springAngle, gilded,
    unmapped: [spring, needleParts, engraving.mesh],
  };
}

/** A screw and the layer it holds down. */
interface Screw { on: LayerName; p: Pt; r: number; top: number; deg: number }

type Put = (parent: THREE.Object3D, name: string, opts: FinishOptions, ...list: THREE.BufferGeometry[]) => void;

/** Shock setting: cap jewel in a gold bezel, held by a lyre spring. */
function shockSetting(put: Put, root: THREE.Object3D, m: Record<'GOLD' | 'RUBY' | 'STEEL', FinishOptions>, top: number): void {
  put(root, 'gold', m.GOLD, at(turned([[9.4, -9], [9.4, -1.6], [10.6, -0.6], [15.6, -0.6], [16.8, 0.6], [17.1, 0.2], [17.1, -10]], 64), BALANCE, top));
  put(root, 'ruby', { ...m.RUBY, depth: 7 }, at(turned([[0, 0.5], [3, 0.35], [6, -0.2], [8, -1], [9.2, -2], [9.2, -8]], 48, 0.9), BALANCE, top));
  // The lyre: two arms springing from a hinge, meeting over the stone.
  const half = [
    ...bezier([0, -14.2], [-4, -14], [-8, -11.5], [-9.4, -7], 10),
    ...bezier([-9.4, -7], [-11, -1], [-10.5, 6], [-7.4, 9.6], 12).slice(1),
    ...bezier([-7.4, 9.6], [-5, 12], [-2.4, 10.4], [-3.2, 7], 10).slice(1),
    ...bezier([-3.2, 7], [-4, 3.4], [-4.8, 1.4], [-1.6, -0.6], 10).slice(1),
  ];
  for (const flip of [1, -1]) {
    const line = half.map(([x, y]) => [x * flip, y] as Pt);
    put(root, 'gold', m.GOLD, at(slab(band(line, () => 0.95, 5), [0.5, 2.1], 0.35), BALANCE, top, 128));
  }
  put(root, 'gold', m.GOLD, at(slab(fillet([[-3, -16.2], [3, -16.2], [3, -13], [-3, -13]], 1), [0.3, 2.3], 0.4), BALANCE, top, 128));
}

/**
 * Regulator with a swan-neck fine adjustment. The index turns about the
 * balance staff; its curb pins hold the hairspring, and its long tail sits
 * between a curved spring and a fine screw. Returns what sets it, once the
 * meshes exist.
 */
function regulator(
  put: Put, root: THREE.Object3D, m: Record<'STEEL' | 'GOLD' | 'BLUED', FinishOptions>, top: number, screws: Screw[],
): () => (deg: number) => void {
  const z0 = top + 0.2;
  const rel = (p: Pt): Pt => add(BALANCE, p);
  const POLISHED: FinishOptions = { finish: 'grain', color: '#c9ccd2', roughness: 0.13, edge: '#f0f1f4', edgeRoughness: 0.06, direction: 20, anisotropy: 0.45 };
  const back = angleOf(BALANCE, BALANCE_ROOT);
  const group = (parent: THREE.Object3D, [x, y]: Pt, z: number, deg: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.z = (deg * Math.PI) / 180;
    parent.add(g);
    return g;
  };

  // Stud carrier: collar under the index, with an arm reaching to the
  // hairspring's outer end.
  const studArm = band([[27, 0], [60, 0], [92, 0], [HS_OUTER + 3, 0]], (t) => 5.6 - 1.8 * t, 10);
  put(root, 'index', POLISHED,
    at(slab(circle(28.5, [0, 0], 80), [z0, z0 + 3.4], 0.7, [circle(20.5, [0, 0], 64)]), BALANCE),
    at(slab(studArm, [z0, z0 + 3.4], 0.7), BALANCE));
  put(root, 'steel', m.STEEL, at(slab(fillet([[-3.2, -5], [3.2, -5], [3.2, 5], [-3.2, 5]], 1), [Z.spring[0] - 3, z0 + 1], 0.6), rel([HS_OUTER + 0.6, 0])));
  screws.push({ on: 'regulator', p: rel([HS_OUTER + 0.6, 0]), r: 2.9, top: z0 + 5.2, deg: 35 });

  // Index: a second collar with a long tail pointing back along the cock,
  // and an arm whose curb pins reach down either side of the outer coil.
  const index = group(root, BALANCE, 0, 0);
  const { pins, pinR } = REGULATOR_COIL;
  const reach = (pins[0] + pins[1]) / 2;
  const curbArm = band([polar(23, REGULATOR.pins), polar(60, REGULATOR.pins), polar(reach, REGULATOR.pins)], (t) => 3.8 - 0.4 * t, 8);
  put(index, 'index', POLISHED,
    slab(circle(25.5, [0, 0], 80), Z.regulator, 0.6, [circle(18.6, [0, 0], 64)]),
    slab(TAIL, Z.regulator, 0.6).rotateZ((back * Math.PI) / 180),
    slab(curbArm, Z.regulator, 0.6));
  for (const r of pins) put(index, 'gold', m.GOLD, at(slab(circle(pinR, [0, 0], 14), [Z.spring[0] - 1, Z.regulator[1] + 0.8], 0.2), polar(r, REGULATOR.pins)));

  // Swan neck: an S-shaped spring pressing the tail against a fine screw.
  const along = group(root, BALANCE, 0, back);
  const neck = group(along, [0, 0], 0, 0);
  put(neck, 'neck', m.STEEL, slab(band(neckLine(0), neckHalf, 8), [z0, z0 + 5.6], 0.8));
  put(along, 'neck', m.STEEL, slab(circle(7.6, NECK_FOOT, 40), [z0, z0 + 3], 0.7, [circle(4.6, NECK_FOOT, 32)]));
  screws.push({ on: 'regulator', p: rel(rotate(NECK_FOOT, back)), r: 6, top: z0 + 7.8, deg: 70 });
  put(along, 'steel', m.STEEL, slab(SCREW_POST, [z0, z0 + 7.4], 0.8));
  // The screw lies on its side, and turns about its own length.
  const fine = group(along, [screwAt(0)[0], 0], z0 + 4.4, 0);
  put(fine, 'steel', m.STEEL, clean(new THREE.CylinderGeometry(1.1, 0.8, 24, 14).translate(0, 12, 0)));
  put(fine, 'blued', m.BLUED, screwHead(4.2, 5).rotateX(-Math.PI / 2).translate(0, 28, 0));

  return () => {
    const spring = neck.children[0] as THREE.Mesh;
    const position = spring.geometry.attributes.position as THREE.BufferAttribute;
    const rest = position.array.slice();
    const line = neckLine(0);
    // How far along the spring each vertex is, 0 at the foot.
    const place = Array.from({ length: position.count }, (_, i) => {
      const p: Pt = [rest[i * 3], rest[i * 3 + 1]];
      let best = 0;
      line.forEach((q, k) => { if (dist(p, q) < dist(p, line[best])) best = k; });
      return best / (line.length - 1);
    });
    spring.frustumCulled = false;
    const set = (deg: number): void => {
      index.rotation.z = (deg * Math.PI) / 180;
      const travel = screwAt(deg)[1];
      fine.position.y = travel;
      // A thread of 2.4 units, so it takes several turns end to end.
      fine.rotation.y = (-travel / 2.4) * 2 * Math.PI;
      place.forEach((t, i) => position.setY(i, rest[i * 3 + 1] + neckBend(t, deg)));
      position.needsUpdate = true;
    };
    set(0);
    return set;
  };
}

/* ── Hairspring ─────────────────────────────────────────────────────── */

const HS_INNER = COIL.inner;
const HS_OUTER = COIL.outer;

/**
 * A blued strip coiled in the vertex shader, so breathing costs nothing
 * and can be sampled at several instants per frame. Uses the falloff from
 * mappings.ts. The collet end turns with the balance in full, because
 * here it is visibly attached to it.
 */
function buildHairspring(angle: { value: number }, dim: { value: number }): THREE.Mesh {
  const SEG = HAIRSPRING.TURNS * 96;
  const thick = 0.95;
  const [z0, z1] = Z.spring;
  const corners: Array<{ n: [number, number]; a: [number, number]; b: [number, number] }> = [
    { n: [1, 0], a: [thick, z0], b: [thick, z1] },
    { n: [0, 1], a: [thick, z1], b: [-thick, z1] },
    { n: [-1, 0], a: [-thick, z1], b: [-thick, z0] },
    { n: [0, -1], a: [-thick, z0], b: [thick, z0] },
  ];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const { n, a, b } of corners) {
    const base = position.length / 3;
    for (let i = 0; i <= SEG; i++) {
      const s = i / SEG;
      for (const p of [a, b]) {
        position.push(s, p[0], p[1]);
        normal.push(n[0], 0, n[1]);
        uv.push(s, p === a ? 0 : 1);
      }
      if (i < SEG) {
        const k = base + i * 2;
        index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);

  const coil = /* glsl */ `
    uniform float uBalance;
    vec3 coilAt( float s, out vec2 outward ) {
      float left = 1.0 - s;
      float turned = uBalance * pow( left, ${HAIRSPRING.BREATH_FALLOFF.toFixed(3)} );
      float theta = - s * ${(HAIRSPRING.TURNS * 2 * Math.PI).toFixed(5)} + turned;
      // Its length cannot change, so winding draws the middle coils in and
      // unwinding lets them out.
      float r = mix( ${HS_INNER.toFixed(2)}, ${HS_OUTER.toFixed(2)}, s ) - 1.05 * uBalance * sin( 3.14159265 * s );
      vec2 dir = vec2( cos( theta ), sin( theta ) );
      float slope = ${((HS_OUTER - HS_INNER) / (HAIRSPRING.TURNS * 2 * Math.PI)).toFixed(5)} / max( r, 1.0 );
      outward = normalize( dir + vec2( - dir.y, dir.x ) * slope );
      return vec3( dir * r, 0.0 );
    }`;
  const patch = (vertex: string): string =>
    vertex
      .replace('#include <common>', `#include <common>\n${coil}`)
      .replace('#include <beginnormal_vertex>', `vec2 coilOut; vec3 coilC = coilAt( position.x, coilOut );\nvec3 objectNormal = vec3( coilOut * normal.x, normal.z );`)
      .replace('#include <begin_vertex>', `vec2 cOut; vec3 transformed = coilAt( position.x, cOut ) + vec3( cOut * position.y, position.z );`);

  const material = makeMaterial({ finish: 'polish', color: '#223c7c', roughness: 0.22 }, dim);
  const finishHook = material.onBeforeCompile;
  material.side = THREE.DoubleSide;
  material.onBeforeCompile = (s, r) => {
    finishHook(s, r);
    s.uniforms.uBalance = angle;
    s.vertexShader = patch(s.vertexShader);
  };
  material.customProgramCacheKey = () => 'movement-hairspring';

  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = (s) => {
    s.uniforms.uBalance = angle;
    s.vertexShader = patch(s.vertexShader);
  };
  depth.customProgramCacheKey = () => 'movement-hairspring-depth';

  const mesh = new THREE.Mesh(g, material);
  mesh.customDepthMaterial = depth;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
