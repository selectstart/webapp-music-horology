/**
 * The shapes every part is cut from: bevelled slabs, turned pieces, screw
 * heads, hands and springs.
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { arc, band, edgeDistance, polar, type Pt } from './outline';

/**
 * A hole that runs into an edge, or into another hole, once both are
 * bevelled does not fail loudly: the triangulator just closes it over.
 */
function checkHoles(outline: Pt[], holes: Pt[][], bevel: number): void {
  holes.forEach((hole, i) => {
    for (const other of [outline, ...holes.filter((_, k) => k !== i)]) {
      const gap = Math.min(...hole.map((p) => edgeDistance(p, other)));
      if (gap <= bevel * 2) console.warn(`movement: a hole near ${hole[0].map(Math.round)} is ${gap.toFixed(1)} from an edge, bevel ${bevel}`);
    }
  });
}

/* ── Geometry helpers ───────────────────────────────────────────────── */

const toShape = (outline: Pt[], holes: Pt[][] = []): THREE.Shape => {
  const s = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  s.holes.push(...holes.map((h) => new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y)))));
  return s;
};

export const circle = (r: number, c: Pt = [0, 0], segments = 72): Pt[] => arc(c, r, 0, 360 - 360 / segments, segments - 1);

/** A flat part with a crisp 45° polished bevel on every edge. */
export function slab(outline: Pt[], [z0, z1]: readonly [number, number], bevel: number, holes: Pt[][] = []): THREE.BufferGeometry {
  if (import.meta.env?.DEV) checkHoles(outline, holes, bevel);
  const g = new THREE.ExtrudeGeometry(toShape(outline, holes), {
    depth: z1 - z0 - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 1,
  });
  g.translate(0, 0, z0 + bevel);
  return clean(toCreasedNormals(g, 0.55));
}

/**
 * A turned part: profile of [radius, z] points, spun about its axis. List
 * them from the inside over the top and down the outside; LatheGeometry
 * faces outward only when fed the other way round.
 */
export function turned(profile: Pt[], segments = 56, crease = 0.5): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)).reverse(), segments);
  g.rotateX(Math.PI / 2);
  return clean(toCreasedNormals(g, crease));
}

export function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(flat.attributes)) if (!['position', 'normal', 'uv'].includes(name)) flat.deleteAttribute(name);
  flat.clearGroups();
  return flat;
}

export const at = (g: THREE.BufferGeometry, [x, y]: Pt, z = 0, deg = 0): THREE.BufferGeometry =>
  g.rotateZ((deg * Math.PI) / 180).translate(x, y, z);

export const merge = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeGeometries(list, false)!;

/** Slotted screw head, top face at z = 0. The slot is a real cut. */
export function screwHead(r: number, h: number): THREE.BufferGeometry {
  const half = Math.max(0.9, r * 0.13);
  const a = Math.asin(half / r) * (180 / Math.PI);
  const cheek = arc([0, 0], r, a, 180 - a, 30);
  return merge([
    slab(cheek, [-h * 0.55, 0], r * 0.09),
    slab(cheek.map(([x, y]) => [-x, -y] as Pt), [-h * 0.55, 0], r * 0.09),
    slab(circle(r, [0, 0], 48), [-h, -h * 0.5], 0.05),
  ]);
}

/** Needle hand: two facets meeting in a ridge, which split the light. */
export function needle(stations: Array<[y: number, half: number]>, [z0, z1]: readonly [number, number]): THREE.BufferGeometry {
  const position: number[] = [];
  const push = (...pts: Array<[number, number, number]>): void => pts.forEach((p) => position.push(...p));
  for (let i = 0; i < stations.length - 1; i++) {
    const [ya, wa] = stations[i];
    const [yb, wb] = stations[i + 1];
    const rise = (w: number): number => z0 + (z1 - z0) * Math.min(1, w / 2.2);
    for (const side of [1, -1]) {
      const quad: Array<[number, number, number]> = [[0, ya, rise(wa)], [side * wa, ya, z0], [side * wb, yb, z0], [0, yb, rise(wb)]];
      const order = side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      push(...order.map((k) => quad[k]));
    }
    push([-wa, ya, z0], [wb, yb, z0], [wa, ya, z0], [-wa, ya, z0], [-wb, yb, z0], [wb, yb, z0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

/** A flat spiral strip: the mainspring, and the spring behind the hand. */
export function spiral(r0: number, r1: number, turns: number, half: number): Pt[] {
  const n = Math.ceil(turns * 64);
  const line = Array.from({ length: n + 1 }, (_, i) => polar(r0 + ((r1 - r0) * i) / n, (i / n) * turns * 360));
  return band(line, () => half, 3);
}
