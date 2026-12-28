/**
 * 2D outlines for the 3D movement: gears, bridges and the small geometry
 * kit they need. Pure maths, no Three.js, so scripts/mechanics-test.ts
 * can check that parts mesh without opening a browser.
 *
 * Units are the caliber units of movement/render.ts (the movement is 944
 * across), but Y points UP and the origin is the movement centre, so
 * positive angles are counter-clockwise on screen.
 */
export type Pt = [number, number];

export const RAD = Math.PI / 180;

/** SVG caliber coordinates → movement coordinates. */
export const fromSvg = (x: number, y: number): Pt => [x - 500, 510 - y];

export const polar = (r: number, deg: number): Pt => [r * Math.cos(deg * RAD), r * Math.sin(deg * RAD)];

export const rotate = ([x, y]: Pt, deg: number): Pt => {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return [x * c - y * s, x * s + y * c];
};

export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
export const angleOf = (from: Pt, to: Pt): number => Math.atan2(to[1] - from[1], to[0] - from[0]) / RAD;
export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Where a point is, ra from a and rb from b; `side` 1 is left of a → b. */
export function meet(a: Pt, ra: number, b: Pt, rb: number, side: 1 | -1): Pt {
  const d = dist(a, b);
  const along = (d * d + ra * ra - rb * rb) / (2 * d);
  const off = Math.sqrt(ra * ra - along * along) * side;
  return add(a, rotate([along, off], angleOf(a, b)));
}

export function inside(p: Pt, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function edgeDistance(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const dx = poly[i][0] - ax;
    const dy = poly[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - ax - dx * t, p[1] - ay - dy * t));
  }
  return best;
}

/** How far polygon a pokes into polygon b (and vice versa); 0 = clear. */
export function overlap(a: Pt[], b: Pt[]): number {
  let worst = 0;
  for (const p of a) if (inside(p, b)) worst = Math.max(worst, edgeDistance(p, b));
  for (const p of b) if (inside(p, a)) worst = Math.max(worst, edgeDistance(p, a));
  return worst;
}

/** Round every corner of a polygon. Radius is limited by the shorter side. */
export function fillet(poly: Pt[], radius: number, segments = 6): Pt[] {
  const out: Pt[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const a = poly[(i + n - 1) % n];
    const b = poly[(i + 1) % n];
    const la = dist(p, a);
    const lb = dist(p, b);
    const cut = Math.min(radius, la * 0.45, lb * 0.45);
    const s: Pt = [p[0] + ((a[0] - p[0]) * cut) / la, p[1] + ((a[1] - p[1]) * cut) / la];
    const e: Pt = [p[0] + ((b[0] - p[0]) * cut) / lb, p[1] + ((b[1] - p[1]) * cut) / lb];
    for (let k = 0; k <= segments; k++) {
      const t = k / segments;
      const u = 1 - t;
      out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]);
    }
  }
  return out;
}

/** Round only the sharp corners of an outline that is mostly curves. */
export function soften(poly: Pt[], radius: number, sharp = 24): Pt[] {
  const n = poly.length;
  const corner = poly.map((p, i) => {
    const turn = angleOf(p, poly[(i + 1) % n]) - angleOf(poly[(i + n - 1) % n], p);
    return Math.abs(((turn + 540) % 360) - 180) > sharp;
  });
  const gone = new Set<number>();
  // Walk away from the corner along the outline until `radius` is covered.
  const walk = (from: number, step: 1 | -1): Pt => {
    let left = radius;
    for (let i = from; ; i = (i + step + n) % n) {
      const next = (i + step + n) % n;
      const l = dist(poly[i], poly[next]);
      if (l >= left || corner[next]) {
        const t = Math.min(left / l, 0.48);
        return [poly[i][0] + (poly[next][0] - poly[i][0]) * t, poly[i][1] + (poly[next][1] - poly[i][1]) * t];
      }
      gone.add(next);
      left -= l;
    }
  };
  const curves = new Map(poly.flatMap((p, i) => (corner[i] ? [[i, [walk(i, -1), p, walk(i, 1)]] as const] : [])));
  return poly.flatMap((p, i) => {
    const c = curves.get(i);
    if (c) return bezier(c[0], add(c[0], [(p[0] - c[0][0]) * 0.6, (p[1] - c[0][1]) * 0.6]), add(c[2], [(p[0] - c[2][0]) * 0.6, (p[1] - c[2][1]) * 0.6]), c[2], 10);
    return gone.has(i) ? [] : [p];
  });
}

export function bezier(a: Pt, b: Pt, c: Pt, d: Pt, segments = 20): Pt[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments;
    const u = 1 - t;
    const f = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [
      f[0] * a[0] + f[1] * b[0] + f[2] * c[0] + f[3] * d[0],
      f[0] * a[1] + f[1] * b[1] + f[2] * c[1] + f[3] * d[1],
    ] as Pt;
  });
}

export function arc(c: Pt, r: number, a0: number, a1: number, segments = 32): Pt[] {
  return Array.from({ length: segments + 1 }, (_, i) => add(c, polar(r, a0 + ((a1 - a0) * i) / segments)));
}

/** A strip of varying width along a polyline: levers, springs, index arms. */
export function band(line: Pt[], halfWidth: (t: number) => number, capSegments = 8): Pt[] {
  const left: Pt[] = [];
  const right: Pt[] = [];
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(n - 1, i + 1)];
    const l = dist(a, b) || 1;
    const nx = -(b[1] - a[1]) / l;
    const ny = (b[0] - a[0]) / l;
    const w = halfWidth(i / (n - 1));
    left.push([line[i][0] + nx * w, line[i][1] + ny * w]);
    right.push([line[i][0] - nx * w, line[i][1] - ny * w]);
  }
  const cap = (at: Pt, from: Pt): Pt[] => {
    const a0 = angleOf(at, from);
    return arc(at, dist(at, from), a0, a0 - 180, capSegments).slice(1, -1);
  };
  return [...left, ...cap(line[n - 1], left[n - 1]), ...right.reverse(), ...cap(line[0], right[right.length - 1])];
}

/**
 * Cut a polygon against a circle: keep the part inside it (bridges that
 * end at the plate edge) or outside it (clearance scallops around the
 * balance). Handles outlines that cross the circle.
 */
export function clipCircle(poly: Pt[], c: Pt, r: number, keep: 'inside' | 'outside'): Pt[] {
  const kept = (p: Pt) => dist(p, c) <= r === (keep === 'inside');
  const crossing = (a: Pt, b: Pt): Pt => {
    let lo = 0;
    let hi = 1;
    const at = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const start = kept(a);
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (kept(at(mid)) === start) lo = mid;
      else hi = mid;
    }
    return at(lo);
  };
  const first = poly.findIndex((p, i) => kept(p) && !kept(poly[(i + poly.length - 1) % poly.length]));
  if (first < 0) return poly;
  const out: Pt[] = [];
  let exit: Pt | null = null;
  const bridgeArc = (from: Pt, to: Pt): Pt[] => {
    const a0 = angleOf(c, from);
    const ccw = (((angleOf(c, to) - a0) % 360) + 360) % 360;
    // The arc has to run through the material that is being cut.
    const sweep = inside(add(c, polar(r, a0 + ccw / 2)), poly) ? ccw : ccw - 360;
    return arc(c, r, a0, a0 + sweep, Math.max(4, Math.ceil(Math.abs(sweep) / 3)));
  };
  for (let k = 0; k <= poly.length; k++) {
    const p = poly[(first + k) % poly.length];
    const prev = poly[(first + k + poly.length - 1) % poly.length];
    if (kept(p) !== kept(prev)) {
      const x = crossing(prev, p);
      if (kept(p)) {
        if (exit) out.push(...bridgeArc(exit, x));
      } else {
        exit = x;
      }
    }
    if (k < poly.length && kept(p)) out.push(p);
  }
  return out;
}

const area = (p: Pt[]): number =>
  p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) / 2;

/** Outer boundary of two overlapping polygons joined into one. */
export function unite(first: Pt[], second: Pt[]): Pt[] {
  const polys = [first, second].map((p) => (area(p) > 0 ? p : [...p].reverse()));
  const cuts: Array<Array<{ edge: number; t: number; id: number; p: Pt }>> = [[], []];
  let id = 0;
  polys[0].forEach((a, i) => {
    const b = polys[0][(i + 1) % polys[0].length];
    polys[1].forEach((c, j) => {
      const d = polys[1][(j + 1) % polys[1].length];
      const r: Pt = [b[0] - a[0], b[1] - a[1]];
      const s: Pt = [d[0] - c[0], d[1] - c[1]];
      const cross = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(cross) < 1e-12) return;
      const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / cross;
      const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / cross;
      if (t < 0 || t >= 1 || u < 0 || u >= 1) return;
      const p: Pt = [a[0] + r[0] * t, a[1] + r[1] * t];
      cuts[0].push({ edge: i, t, id, p });
      cuts[1].push({ edge: j, t: u, id, p });
      id++;
    });
  });
  if (!id) return area(polys[0]) > area(polys[1]) ? polys[0] : polys[1];

  // Each outline with its crossings spliced in, in order along it.
  const rings = polys.map((poly, k) =>
    poly.flatMap((p, i) => [
      { p, id: -1 },
      ...cuts[k].filter((c) => c.edge === i).sort((a, b) => a.t - b.t).map((c) => ({ p: c.p, id: c.id })),
    ]),
  );
  // The leftmost point is certainly on the outside. From there, every
  // crossing leads onto the other outline.
  let on = 0;
  let at = 0;
  rings.forEach((ring, k) => ring.forEach((n, i) => {
    if (n.p[0] < rings[on][at].p[0]) [on, at] = [k, i];
  }));
  const start = rings[on][at];
  const out: Pt[] = [];
  for (let guard = rings[0].length + rings[1].length; guard > 0; guard--) {
    const node = rings[on][at];
    out.push(node.p);
    if (node.id >= 0) {
      on = 1 - on;
      at = rings[on].findIndex((n) => n.id === node.id);
    }
    at = (at + 1) % rings[on].length;
    if (rings[on][at] === start) break;
  }
  return out;
}

/* ── Gears ────────────────────────────────────────────────────────────
 * Module 2: the pitch circle radius equals the tooth count, so every
 * wheel radius already used in render.ts is a whole number of teeth and
 * the drawn layout meshes for real.
 */
const PITCH = 2 * Math.PI;

export function wheelTeeth(n: number): Pt[] {
  return teeth(n, PITCH * 0.235, 1.9, 2.7);
}

/** Pinion leaves are slimmer, to leave clearance for the wheel's teeth. */
export function pinionLeaves(n: number): Pt[] {
  return teeth(n, PITCH * 0.19, 1.35, 3.1);
}

function teeth(n: number, half: number, addendum: number, dedendum: number): Pt[] {
  const profile: Pt[] = [
    [-half * 1.25, -dedendum],
    [-half * 1.02, -dedendum * 0.7],
    [-half, 0],
    [-half * 0.82, addendum * 0.5],
    [-half * 0.48, addendum * 0.88],
    [0, addendum],
    [half * 0.48, addendum * 0.88],
    [half * 0.82, addendum * 0.5],
    [half, 0],
    [half * 1.02, -dedendum * 0.7],
    [half * 1.25, -dedendum],
  ];
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    for (const [side, h] of profile) out.push(polar(n + h, (i * 360) / n + side / n / RAD));
  }
  return out;
}

/**
 * Rotation offset for gear B so its gap meets gear A's tooth on the line
 * of centres. `theta` is the direction from A to B, `offsetA` is A's own
 * offset; both gears have a tooth at angle 0 before their offset.
 */
export function meshOffset(nA: number, offsetA: number, theta: number, nB: number): number {
  const toothOnA = (offsetA - theta) / (360 / nA);
  return theta + 180 - (toothOnA + 0.5) * (360 / nB);
}

/** Openings between the spokes of a crossed-out wheel. */
export function crossings(rOuter: number, rInner: number, spokes: number, spokeWidth: number, round = 5): Pt[][] {
  const pitch = 360 / spokes;
  return Array.from({ length: spokes }, (_, i) => {
    const mid = i * pitch;
    const dOut = Math.asin(spokeWidth / 2 / rOuter) / RAD;
    const dIn = Math.asin(Math.min(0.99, (spokeWidth * 1.35) / 2 / rInner)) / RAD;
    const outer = arc([0, 0], rOuter, mid + dOut, mid + pitch - dOut, 26);
    const inner = arc([0, 0], rInner, mid + pitch - dIn, mid + dIn, 12);
    return roundJoins([outer, inner], round);
  });
}

/** Join smooth runs of points, rounding only where the runs meet. */
function roundJoins(runs: Pt[][], radius: number): Pt[] {
  const out: Pt[] = [];
  runs.forEach((run, i) => {
    const next = runs[(i + 1) % runs.length];
    const startCorner = run[0];
    const endCorner = run[run.length - 1];
    const body = run.filter((p) => dist(p, startCorner) > radius && dist(p, endCorner) > radius);
    out.push(...body);
    const from = body[body.length - 1] ?? endCorner;
    const toward = next[0];
    const l = dist(endCorner, toward) || 1;
    const cut = Math.min(radius, l * 0.45);
    const mid: Pt = [
      endCorner[0] + ((toward[0] - endCorner[0]) * cut) / l,
      endCorner[1] + ((toward[1] - endCorner[1]) * cut) / l,
    ];
    out.push(...quad(from, endCorner, mid));
    const nextBody = next.find((p) => dist(p, toward) > radius) ?? toward;
    const mid2: Pt = [toward[0] + ((endCorner[0] - toward[0]) * cut) / l, toward[1] + ((endCorner[1] - toward[1]) * cut) / l];
    out.push(...quad(mid2, toward, nextBody).slice(0, -1));
  });
  return out;
}

function quad(a: Pt, b: Pt, c: Pt, segments = 6): Pt[] {
  return Array.from({ length: segments }, (_, k) => {
    const t = (k + 1) / segments;
    const u = 1 - t;
    return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]] as Pt;
  });
}
