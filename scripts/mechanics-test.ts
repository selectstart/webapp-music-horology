/**
 * Offline check of the 3D movement's mechanics: over full swings of the
 * balance the pallet stones, escape teeth, impulse pin and fork must
 * never pass through each other, every beat must advance the wheel half
 * a tooth and lock, every pair of gears must mesh, the click must ride
 * the ratchet, and no wheel may pass through another wheel or a bridge.
 *
 *   npx rolldown scripts/mechanics-test.ts --platform=node | node --input-type=module
 */
import {
  BALANCE, BANK_DEG, ESCAPE, escapeOutline, LEVER_LENGTH, leverOutline, LIFT_DEG, LINE_DEG, PALLET,
  PIN_ORBIT, PIN_R, poseAt, STEP_DEG, stoneOutline, wheelTravel,
} from '../src/movement3d/escapement';
import {
  BARREL, CARRIER, CENTRE, CLICK, clickOutline, clicksAt, CROWN, CROWN_TO_RATCHET, FIXED as TRAIN_FIXED, FOURTH, GLIDE, MESHES as TRAIN_MESHES, neckHalf, neckLine, REGULATOR, REGULATOR_COIL, screwAt,
  COUNTER, COUPLING, MOON, MOON_DRIVE, MOON_FIRST, MOON_SECOND, RELAY, SCREW_POST, SECONDS, SETTING, STEM, stemAt, STEM_WINDOW, TAIL, TEETH, THIRD, trainPose, TURNING as TRAIN_TURNING, WINDING, Z,
  type Level, type TrainPose, type Turning,
} from '../src/movement3d/layout';
import {
  BigDate, Chronograph, CLUTCH_LEVER, CLUTCH_OUT, COLUMN_STEP, columnsAt, couplingAt, DATE_AT, DATE_BRIDGE, DATE_STEP, dateWindow, DIGIT_R, HAMMER, HAMMER_PIVOT, HEART_CAM,
  JUMPER_FOOT, jumperOutline, MoonDisc, MOON_COVER, MOON_ORBIT, MOON_R, MOON_WINDOW, starOutline, starSeat, TENS, TENS_CROSS, UNITS, W, WORKS_FIXED, WORKS_MESHES, WORKS_ROCKING, WORKS_TURNING,
} from '../src/movement3d/cadrature';
import { BEATS, layer, LAYER_NAMES, liftAt, outAt, TOP, travel, type LayerName } from '../src/movement3d/layers';
import { BalanceHand, START_DEG } from '../src/movement3d/hand';
import { Escapement, Spring } from '../src/movement/physics';
import { RateClock } from '../src/audio/clock';
import { add, arc, band, dist, edgeDistance, fromSvg, inside, overlap, pinionLeaves, polar, rotate, wheelTeeth, type Pt } from '../src/movement3d/outline';

const TURNING = [...TRAIN_TURNING, ...WORKS_TURNING];
const FIXED = [...TRAIN_FIXED, ...WORKS_FIXED];
const MESHES = [...TRAIN_MESHES, ...WORKS_MESHES];

let failed = 0;
function check(label: string, ok: boolean, detail: string): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}  ${detail}`);
}

const place = (poly: Pt[], deg: number, at: Pt): Pt[] => poly.map((p) => add(rotate(p, deg), at));

console.log(`lever ${LEVER_LENGTH.toFixed(1)} long, fork ±${BANK_DEG}°, lift angle ${(2 * LIFT_DEG).toFixed(1)}° total`);
console.log(`pallet pivot moved ${dist(PALLET, fromSvg(510, 555)).toFixed(1)} units from the flat drawing\n`);

const wheel = escapeOutline();
const lever = leverOutline();
const pin = arc([0, 0], PIN_R, 0, 340, 17);

for (const amp of [310, 240, 180, 60]) {
  let stoneHit = 0;
  let forkHit = 0;
  let backwards = 0;
  let last = -Infinity;
  for (let i = 0; i <= 4000; i++) {
    const phase = Math.PI * 0.5 + (i / 4000) * Math.PI * 4;
    const pose = poseAt(phase, amp);
    const teeth = place(wheel, pose.wheel, ESCAPE);
    for (const which of ['entry', 'exit'] as const) {
      stoneHit = Math.max(stoneHit, overlap(place(stoneOutline(which), LINE_DEG + pose.fork, PALLET), teeth));
    }
    const at = add(BALANCE, polar(PIN_ORBIT, LINE_DEG + 180 + pose.balance));
    forkHit = Math.max(forkHit, overlap(place(pin, 0, at), place(lever, LINE_DEG + pose.fork, PALLET)));
    backwards = Math.max(backwards, last - pose.wheel);
    last = pose.wheel;
  }
  check(`amplitude ${amp}°: stones clear the teeth`, stoneHit < 0.35, `worst overlap ${stoneHit.toFixed(2)}`);
  check(`amplitude ${amp}°: pin clears the fork`, forkHit < 0.35, `worst overlap ${forkHit.toFixed(2)}`);
  check(`amplitude ${amp}°: wheel never runs back`, backwards < 0.05, `worst ${Math.max(0, backwards).toFixed(3)}°`);
}

for (let beat = 1; beat <= 4; beat++) {
  const at = wheelTravel(poseAt(beat * Math.PI + Math.PI / 2, 280));
  check(`beat ${beat} locks`, Math.abs(at - beat * STEP_DEG) < 1e-3, `wheel at ${at.toFixed(3)}°`);
}

// Every pair of gears, turned together through three tooth pitches of
// the faster one, at the angles the movement really uses.
const T = TEETH;
/** How deep any of these points sits inside the outline. */
const poke = (points: Pt[], outline: Pt[]): number =>
  points.reduce((worst, p) => (inside(p, outline) ? Math.max(worst, edgeDistance(p, outline)) : worst), 0);
type Angle = (a: number) => number;
const at = (a: number) => trainPose(a, a, a);
const gears: Array<[string, Pt, Pt[], Angle, Pt, Pt[], Angle, number]> = [
  ['drum 120, centre pinion 22', BARREL, wheelTeeth(T.drum), (a) => at(a).drum, CENTRE, pinionLeaves(T.centrePinion), (a) => at(a).centre, 1e4],
  ['centre wheel 90, third pinion 18', CENTRE, wheelTeeth(T.centre), (a) => at(a).centre, THIRD, pinionLeaves(T.thirdPinion), (a) => at(a).third, 1500],
  ['third wheel 70, fourth pinion 16', THIRD, wheelTeeth(T.third), (a) => at(a).third, FOURTH, pinionLeaves(T.fourthPinion), (a) => at(a).fourth, 380],
  ['fourth wheel 75, escape pinion 14', FOURTH, wheelTeeth(T.fourth), (a) => at(a).fourth, ESCAPE, pinionLeaves(T.escapePinion), (a) => a, 77],
  ['seconds wheel 78, escape pinion 14', SECONDS, wheelTeeth(T.seconds), (a) => at(a).seconds, ESCAPE, pinionLeaves(T.escapePinion), (a) => a, 77],
  ['glide ring 78, glide pinion 12', SECONDS, wheelTeeth(T.seconds), (a) => a, GLIDE, pinionLeaves(T.glide), (a) => at(a).glide, 14],
  ['ratchet 78, crown wheel 48', BARREL, wheelTeeth(T.ratchet), (a) => a, CROWN, pinionLeaves(T.crown), (a) => at(a).crown, 14],
  ['crown wheel 48, winding pinion 22', CROWN, pinionLeaves(T.crown), (a) => at(a).crown, WINDING, pinionLeaves(T.winding), (a) => at(a).winding, 14],
  ['winding pinion 22, setting wheel 20', WINDING, pinionLeaves(T.winding), (a) => at(a).winding, SETTING, pinionLeaves(T.setting), (a) => at(a).setting, 14],
  ['fourth wheel 75, carrier wheel 42', FOURTH, wheelTeeth(T.fourth), (a) => at(a).fourth, CARRIER, wheelTeeth(T.carrier), (a) => at(a).carrier, 77],
  ['carrier wheel 42, relay wheel 64', CARRIER, wheelTeeth(T.carrier), (a) => at(a).carrier, RELAY, wheelTeeth(T.relay), (a) => at(a).relay, 140],
  ['fourth wheel 75, moon wheel 18', FOURTH, wheelTeeth(T.fourth), (a) => at(a).fourth, MOON_FIRST, wheelTeeth(T.moonFirst), (a) => at(a).moonFirst, 77],
  ['moon wheel 18, moon wheel 18', MOON_FIRST, wheelTeeth(T.moonFirst), (a) => at(a).moonFirst, MOON_SECOND, wheelTeeth(T.moonSecond), (a) => at(a).moonSecond, 77],
  ['moon wheel 18, moon drive 28', MOON_SECOND, wheelTeeth(T.moonSecond), (a) => at(a).moonSecond, MOON_DRIVE, wheelTeeth(T.moonDrive), (a) => at(a).moonDrive, 77],
];
console.log('');
for (const [name, c1, g1, a1, c2, g2, a2, range] of gears) {
  let worst = 0;
  let turned = 0;
  // Only teeth near the line of centres can touch.
  const near = (p: Pt) => Math.abs(dist(p, c1) + dist(p, c2) - dist(c1, c2)) < 8;
  for (let i = 0; i <= 160; i++) {
    const a = (i / 160) * range;
    const one = place(g1, a1(a), c1);
    const two = place(g2, a2(a), c2);
    worst = Math.max(worst, poke(one.filter(near), two), poke(two.filter(near), one));
    turned = Math.abs(a2(a) - a2(0));
  }
  const gap = dist(c1, c2) - name.match(/\d+/g)!.reduce((sum, n) => sum + Number(n), 0);
  check(`mesh: ${name}`, worst < 0.25 && turned > 20, `worst overlap ${worst.toFixed(2)}, centres off by ${gap.toFixed(2)}`);
}

// Power has to flow one way: each wheel turns against its neighbour, and
// the drum unwinds the same way the ratchet winds.
{
  const d = (k: keyof TrainPose) => trainPose(100, 0, 0)[k] - trainPose(0, 0, 0)[k];
  const signs = [100, d('fourth'), d('third'), d('centre'), d('drum')].map(Math.sign);
  check('train: neighbours turn opposite ways', signs.join() === '1,-1,1,-1,1', signs.join(' '));
  const ratio = 100 / d('drum');
  const expected = (75 / 14) * (70 / 16) * (90 / 18) * (120 / 22);
  check('train: escape wheel to drum ratio', Math.abs(ratio - expected) < 1e-6 * expected, `${ratio.toFixed(1)} : 1`);
}

// Click: rests in the gaps, lifts over the tips, never cuts into a tooth.
{
  const ratchet = wheelTeeth(T.ratchet);
  const click = clickOutline();
  let worst = 0;
  let lift = 0;
  let rest = 9;
  for (let i = 0; i <= 200; i++) {
    const a = (i / 200) * 2 * (360 / T.ratchet);
    const c = at(a).click;
    worst = Math.max(worst, overlap(place(click, c, CLICK), place(ratchet, a, BARREL)));
    lift = Math.max(lift, -c);
    rest = Math.min(rest, -c);
  }
  check('click rides the ratchet', worst < 0.3 && lift > 1.5 && rest < 0.3, `worst overlap ${worst.toFixed(2)}, lifts ${lift.toFixed(1)}°, rests at ${rest.toFixed(1)}°`);
  const back = overlap(place(click, 0, CLICK), place(ratchet, -360 / T.ratchet / 2, BARREL));
  check('control: a click that does not lift is caught', back > 0.3, `overlap ${back.toFixed(2)}`);
}

const apart = (a: Level, b: Level) => a[0] >= b[1] + 0.4 || b[0] >= a[1] + 0.4;

// The complications, played out: choruses, quiet parts and new sections
// arrive at awkward moments while the watch runs on.
{
  const DT = 1 / 60;
  const HZ = 2;
  const chrono = new Chronograph();
  const moon = new MoonDisc();
  const date = new BigDate();
  const swing = (poly: Pt[], pivot: Pt, deg: number): Pt[] => poly.map((p) => add(rotate([p[0] - pivot[0], p[1] - pivot[1]], deg), pivot));
  const cut = { relay: 0, counter: 0, clutch: 0, hammer: 0, heart: 0, moon: 0, units: 0, tens: 0, rocking: 0 };
  const touched = { clutch: 9, hammer: 9, heart: 9 };
  const hits = new Set<string>();
  const see = (k: keyof typeof cut, by: number) => { cut[k] = Math.max(cut[k], by); };
  const poked = (c1: Pt, one: Pt[], c2: Pt, two: Pt[]): number => {
    const near = (p: Pt) => Math.abs(dist(p, c1) + dist(p, c2) - dist(c1, c2)) < 8;
    return Math.max(poke(one.filter(near), two), poke(two.filter(near), one));
  };
  const teeth = { relay: wheelTeeth(T.relay), coupling: wheelTeeth(T.coupling), counter: wheelTeeth(T.counter), disc: wheelTeeth(T.moonDisc), pinion: pinionLeaves(T.moonPinion) };
  const spots = { units: UNITS, tens: TENS };
  const jumper = { units: jumperOutline('units').nose, tens: jumperOutline('tens').nose };
  const stars = { units: starOutline('units'), tens: starOutline('tens') };
  // Everything a lever could run into, at its own height.
  const around = WORKS_ROCKING.map((l) => ({
    l,
    turning: TURNING.filter((t) => !apart(l.z, t.z) && !/column|heart|star/.test(t.name)),
    fixed: FIXED.filter((f) => !apart(l.z, f.z)),
  }));
  let phase = 0.4;
  let on = false;
  let last = 0;
  let back = 0;
  let snag = 0;
  let zero = 0;
  let since = 0;
  let slowest = 0;
  let ran = 0;
  let ranBeats = 0;
  let presses = 0;
  let day = 0;
  let engaged = 0;
  const frames = 60 * 90;
  for (let i = 0; i < frames; i++) {
    phase += 2 * Math.PI * HZ * DT;
    const t = trainPose(poseAt(phase, 280).wheel, 0, 0);
    // Starts and stops at uneven times, now and then a very short one.
    const span = [310, 197, 460, 151, 33, 122, 700, 240, 20, 300][presses % 10];
    if (since++ > span) { on = !on; since = 0; presses++; if (on) day++; }
    chrono.step(DT, on, t.relay);
    moon.step(DT, !on && presses % 4 === 2, t.moonDrive);
    date.step(DT, day);
    const c = chrono.pose(t.relay);
    const cAt = couplingAt(c.clutch);
    const moving = since < 60;
    if (moving || i % 7 === 0) {
      const coupling = place(teeth.coupling, c.coupling, cAt);
      see('relay', poked(RELAY, place(teeth.relay, t.relay, RELAY), cAt, coupling));
      see('counter', poked(cAt, coupling, COUNTER, place(teeth.counter, c.counter, COUNTER)));
      see('moon', poked(MOON_DRIVE, place(teeth.pinion, moon.pinion, MOON_DRIVE), MOON, place(teeth.disc, moon.angle, MOON)));
      const lever = swing(CLUTCH_LEVER, RELAY, c.clutch);
      const hammer = swing(HAMMER, HAMMER_PIVOT, -c.hammer);
      const cam = place(HEART_CAM, c.counter, COUNTER);
      const posts = columnsAt(c.column);
      for (const p of posts) { see('clutch', overlap(lever, p)); see('hammer', overlap(hammer, p)); }
      see('heart', overlap(hammer, cam));
      if (since === 59 && !on) {
        touched.clutch = Math.min(touched.clutch, ...posts.map((p) => Math.min(...lever.map((q) => edgeDistance(q, p)))));
        touched.heart = Math.min(touched.heart, Math.min(...hammer.map((q) => edgeDistance(q, cam))));
      }
      if (since === 59 && on) touched.hammer = Math.min(touched.hammer, ...posts.map((p) => Math.min(...hammer.map((q) => edgeDistance(q, p)))));
      for (const w of ['units', 'tens'] as const) {
        see(w, overlap(swing(jumper[w], JUMPER_FOOT[w], date[w].jumper), place(stars[w], starSeat(w) + date[w].angle, spots[w])));
      }
      if (i % 5 === 0) {
        for (const { l, turning, fixed } of around) {
          const now = l.name === 'clutch lever' ? lever : l.name === 'hammer' ? hammer : l.outline;
          for (const b of turning) if (inside(b.at, now) ? !(b.at === RELAY) : edgeDistance(b.at, now) < b.r + 0.3) hits.add(`${l.name} / ${b.name}`);
          for (const f of fixed) if (overlap(now, f.outline) > 0) hits.add(`${l.name} / ${f.name}`);
        }
      }
    }
    // While it runs the hand only goes forward (clockwise), once it is in gear.
    const gone = c.counter - last;
    if (on && c.clutch === 0 && since > 30) { back = Math.max(back, gone); ran -= gone; ranBeats += HZ * DT; }
    if (on && since <= 30 && since > 1) { snag = Math.max(snag, Math.abs(gone)); engaged = Math.max(engaged, c.clutch === 0 ? 1 : 0); }
    if (!on && presses && since > 1 && Math.abs(c.counter) > 1e-9) slowest = Math.max(slowest, since * DT);
    if (!on && presses && since === 45) zero = Math.max(zero, Math.abs(c.counter));
    last = c.counter;
  }
  const f = (n: number) => n.toFixed(2);
  check('chronograph: relay, clutch and counter wheels mesh', cut.relay < 0.25 && cut.counter < 0.35, `worst overlap ${f(cut.relay)}, ${f(cut.counter)} in ${presses} presses`);
  check('chronograph: levers ride the columns and the cam', cut.clutch < 0.25 && cut.hammer < 0.25 && cut.heart < 0.25, `overlap ${f(cut.clutch)}, ${f(cut.hammer)}, ${f(cut.heart)}`);
  check('chronograph: at rest each lever touches what holds it', Math.max(...Object.values(touched)) < 0.6, `gaps ${f(touched.clutch)}, ${f(touched.hammer)}, ${f(touched.heart)}`);
  check('chronograph: levers and springs clear everything else', hits.size === 0, [...hits].join('; ') || `${around.length} parts`);
  check('chronograph: one turn in 60 beats, never back', Math.abs(ran / ranBeats - 6) < 0.15 && back < 0.6 && engaged === 1, `${f(ran / ranBeats)}° a beat, ${f(back)}° back, at most ${f(snag)}° in a frame as it starts`);
  const gap = dist(couplingAt(CLUTCH_OUT), COUNTER) - T.coupling - T.counter;
  check('chronograph: held out, the clutch leaves the counter free', gap > 3.55, `centres ${f(gap)} apart from meshing`);
  check('chronograph: flies back to exactly zero', zero === 0 && slowest < 0.6, `home within ${f(slowest)} s`);
  check('moon: disc and pinion mesh', cut.moon < 0.25, `worst overlap ${f(cut.moon)}`);
  check('date: springs ride their stars', cut.units < 0.25 && cut.tens < 0.25, `overlap ${f(cut.units)}, ${f(cut.tens)} over ${day} days`);
  const wrong = overlap(CLUTCH_LEVER, columnsAt(0)[0]);
  check('control: a clutch a column fails to lift is caught', wrong > 0.25 || columnsAt(0).some((p) => overlap(CLUTCH_LEVER, p) > 0.25), `it lifts ${f(CLUTCH_OUT)}°, half a column is ${COLUMN_STEP}°`);
}
{
  // The moon is hidden at rest, shown when up, and sets behind the far side.
  const window_ = MOON_WINDOW;
  const seen = (angle: number): number => {
    let n = 0;
    let all = 0;
    for (const turn of [0, 180]) for (const k of [0.2, 0.5, 0.8, 1]) for (const p of arc([0, 0], MOON_R * k, 0, 350, 35)) {
      all += turn ? 0 : 1;
      if (inside(rotate(add([MOON_ORBIT, 0], p), angle + turn), window_)) n++;
    }
    return n / all;
  };
  const moon = new MoonDisc();
  let drive = 0;
  const run = (secs: number, up: boolean): number => {
    for (let i = 0; i < secs * 60; i++) { drive += 24 / 60; moon.step(1 / 60, up, drive); }
    return seen(moon.angle);
  };
  const rest = run(2, false);
  const up = run(3, true);
  const later = run(4, true);
  const gone = run(3, false);
  const again = run(3, true);
  check('moon: hidden, up in a quiet part, then away again', rest === 0 && up > 0.95 && later > 0.95 && gone === 0 && again > 0.95, [rest, up, later, gone, again].map((v) => `${Math.round(v * 100)}%`).join(', '));
  check('moon: its window lies inside the cover', window_.every((p) => inside(add(p, MOON), MOON_COVER) && edgeDistance(add(p, MOON), MOON_COVER) > 3), `${MOON_WINDOW.length} points`);
}
{
  const date = new BigDate();
  const shows = (): string => {
    // Read the digits as the windows show them.
    const read = (w: 'tens' | 'units') => (((Math.round(date[w].angle / DATE_STEP[w])) % (360 / DATE_STEP[w])) + 360 / DATE_STEP[w]) % (360 / DATE_STEP[w]);
    return `${read('tens')}${read('units')}`;
  };
  const wrong: string[] = [];
  let slow = 0;
  for (let day = 0; day <= 64; day++) {
    for (let i = 0; i < 40; i++) date.step(1 / 60, day);
    const want = String(day ? ((day - 1) % 31) + 1 : 0).padStart(2, '0');
    if (shows() !== want) wrong.push(`${want} showed ${shows()}`);
    slow = Math.max(slow, Math.abs(date.units.angle / 36 - Math.round(date.units.angle / 36)) * 36);
  }
  check('date: every day from 00 to 31 and round again', wrong.length === 0 && slow < 0.5, wrong.join('; ') || `settled to ${slow.toFixed(2)}°`);
  const arm = place(TENS_CROSS, 0, TENS);
  const lit = dateWindow('units').every((p) => !inside(p, arm));
  const filled = dateWindow('tens').every((p) => inside(p, arm));
  check('date: tens fill their window and leave the units clear', lit && filled && dateWindow('tens').every((p) => inside(p, DATE_BRIDGE)) && Math.abs(dist(TENS, DATE_AT.tens) - DIGIT_R.tens) < 1e-9, `${DIGIT_R.tens} and ${DIGIT_R.units} from their centres`);
}

// Clearances between everything that turns and everything that does not.
const meshing = (a: string, b: string) => MESHES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
const clashes = (bodies: Turning[], fixed = FIXED): string[] => {
  const out: string[] = [];
  bodies.forEach((a, i) => {
    for (const b of bodies.slice(i + 1)) {
      if (a.at === b.at || meshing(a.name, b.name) || apart(a.z, b.z)) continue;
      const gap = dist(a.at, b.at) - a.r - b.r;
      if (gap < 0.5) out.push(`${a.name} / ${b.name} (${gap.toFixed(1)})`);
    }
    for (const f of fixed) {
      if (apart(a.z, f.z)) continue;
      const disc = [0.2, 0.4, 0.6, 0.8, 1].flatMap((k) => arc(a.at, a.r * k, 0, 357, 119));
      if (disc.some((p) => inside(p, f.outline) && !f.holes.some((h) => inside(p, h)))) out.push(`${a.name} / ${f.name}`);
    }
  });
  return out;
};
{
  const found = clashes(TURNING);
  check('no wheel passes through another wheel or a bridge', found.length === 0, found.join('; ') || `${TURNING.length} turning parts, ${FIXED.length} fixed`);
  const lowered = TURNING.map((t) => (t.name === 'third wheel' ? { ...t, z: Z.fourthWheel } : t));
  check('control: a wheel at the wrong height is caught', clashes(lowered).length > 0, clashes(lowered).join('; '));
  const top = Math.max(...FIXED.map((f) => f.z[1]), ...TURNING.filter((t) => t.at !== SECONDS).map((t) => t.z[1]));
  check('seconds hand clears every bridge', Z.hand[0] > top + 1, `hand at ${Z.hand[0]}, tallest bridge ${top}`);
  const bridges = FIXED.filter((f) => /bridge|cock/.test(f.name) && !/foot|pillar/.test(f.name));
  const hits: string[] = [];
  bridges.forEach((a, i) => bridges.slice(i + 1).forEach((b) => {
    if (a.outline !== b.outline && !apart(a.z, b.z) && overlap(a.outline, b.outline) > 0) hits.push(`${a.name} / ${b.name}`);
  }));
  check('bridges clear each other', hits.length === 0, hits.join('; ') || 'all apart');
}
console.log('');

// Exploded view: on the way apart, nothing may pass through anything.
{
  const COVER = 150;
  const HAND_WHEEL = 60;
  const layerOf = (name: string): LayerName => {
    const found = ([
      [/^(glide ring|seconds|coupling spring)/, 'seconds'], [/^(glide pinion|flywheel)/, 'flywheel'], [/^fourth/, 'fourth'], [/^third/, 'third'],
      [/^centre/, 'centre'], [/^drum/, 'barrel'], [/^barrel arbor|^ratchet/, 'ratchet'], [/^(crown wheel|winding|setting)/, 'winders'],
      [/^escape (wheel|pinion|staff)/, 'escape'], [/^(balance|roller)$/, 'balance'], [/^barrel bridge/, 'barrelBridge'], [/^finger/, 'trainBridge'],
      [/^(carrier|relay) wheel/, 'chronoTrain'], [/^coupling wheel/, 'clutch'], [/^(counter wheel|heart cam)/, 'counterWheel'], [/^column/, 'columnWheel'],
      [/^(counter|dial)/, 'counterDial'], [/^moon (wheel|drive|pinion)/, 'moonTrain'], [/^moon disc/, 'moon'], [/^moon/, 'moonCover'],
      [/^units/, 'units'], [/^tens/, 'tens'], [/^date/, 'dateBridge'],
      [/^escape cock/, 'escapeCock'], [/^pallet cock/, 'palletCock'], [/^stem block/, 'crown'], [/^balance cock/, 'balanceCock'],
    ] as Array<[RegExp, LayerName]>).find(([r]) => r.test(name));
    if (!found) throw new Error(`no layer for ${name}`);
    return found[1];
  };
  const shifted = <T extends { name: string; z: Level }>(b: T, t: number): T => {
    const up = liftAt(layerOf(b.name), t) - (b.name === 'glide ring' ? HAND_WHEEL * travel('seconds', t).up : 0);
    return { ...b, z: [b.z[0] + up, b.z[1] + up] as const };
  };
  // Bodies on one staff share one centre, and must still once it moves:
  // that is how `clashes` knows they are a single part.
  const moved = new Map<string, Pt>();
  const drawn = (b: Turning, t: number): Turning => {
    const by = outAt(layerOf(b.name), t);
    if (!by[0] && !by[1]) return b;
    const key = `${layerOf(b.name)} ${b.at} ${t}`;
    if (!moved.has(key)) moved.set(key, add(b.at, by));
    return { ...b, at: moved.get(key)! };
  };
  // Staffs that several layers share come apart with the parts themselves.
  const solid = TURNING.filter((b) => !['seconds staff', 'barrel arbor'].includes(b.name));
  const cover: Turning = { name: 'drum cover', at: BARREL, r: 114.5, z: [Z.drum[1] - 3, Z.drum[1]] };
  const found = new Set<string>();
  const steps = 60;
  const run = (bend: (b: Turning) => Turning): string[] => {
    const out = new Set<string>();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const bodies = solid.map((b) => drawn(shifted(bend(b), t), t));
      const lid = shifted(cover, t);
      bodies.push({ ...lid, z: [lid.z[0] + COVER * travel('barrel', t).up, lid.z[1] + COVER * travel('barrel', t).up] });
      for (const c of clashes(bodies, FIXED.map((f) => ({ ...shifted(f, t), outline: place(f.outline, 0, outAt(layerOf(f.name), t)) })))) out.add(c.replace(/ \(.*/, ''));
    }
    return [...out];
  };
  run((b) => b).forEach((c) => found.add(c));
  // Two parts that overlap from above must also keep their order, unless
  // one of them goes sideways: the steps above have watched those.
  const over = (a: Turning, b: Turning) => !layer(layerOf(a.name)).out && !layer(layerOf(b.name)).out && a.at !== b.at && !meshing(a.name, b.name) && dist(a.at, b.at) < a.r + b.r;
  for (const a of solid) {
    for (const b of solid) {
      const [la, lb] = [layerOf(a.name), layerOf(b.name)];
      if (a.z[0] >= b.z[1] && over(a, b) && layer(la).lift < layer(lb).lift) found.add(`${a.name} under ${b.name}`);
    }
  }
  for (const [i, a] of FIXED.entries()) {
    for (const b of FIXED.slice(i + 1)) {
      const [la, lb] = [layerOf(a.name), layerOf(b.name)];
      if (la !== lb && overlap(a.outline, b.outline) > 0) found.add(`${a.name} over ${b.name}`);
    }
  }
  check('exploded view: nothing passes through anything', found.size === 0, [...found].join('; ') || `${solid.length + 1} turning parts and ${FIXED.length} fixed, ${steps} steps`);
  const sunk = run((b) => (b.name === 'flywheel' ? { ...b, name: 'glide ring' } : b));
  check('control: a layer that lifts too little is caught', sunk.length > 0, sunk.join('; '));
  // The stem runs through the barrel bridge: out before the bridge lifts.
  const inside_ = 396 - (STEM.pinion[0] - 6);
  let free = 0;
  while (free < 1 && outAt('crown', free)[1] < inside_) free += 0.001;
  check('stem is out before the bridge lifts', liftAt('barrelBridge', free) < 1.5, `free at ${free.toFixed(2)}, bridge up ${liftAt('barrelBridge', free).toFixed(2)}`);
  check('the hand leaves first and ends highest', liftAt('hand', 1) === TOP && LAYER_NAMES.every((n) => n === 'hand' || liftAt(n, 1) < TOP), `${TOP} up`);
  check('assembled means assembled', LAYER_NAMES.every((n) => liftAt(n, 0) === 0 && outAt(n, 0).every((v) => v === 0) && travel(n, 1).up === 1), `${LAYER_NAMES.length} layers`);
  // The turns quoted on the cards, against the gearing itself.
  const turn = (wheel: 'fourth' | 'third' | 'centre' | 'drum' | 'seconds'): number => {
    const beat = 2 * STEP_DEG;
    return 360 / Math.abs((trainPose(beat, 0, 0)[wheel] - trainPose(0, 0, 0)[wheel]) || 1e-9);
  };
  const off = (['fourth', 'third', 'centre', 'drum', 'seconds'] as const).map((w) => Math.abs(turn(w) / BEATS[w] - 1));
  // The counter is driven through the clutch: relay to coupling to counter.
  off.push(Math.abs((360 / Math.abs(trainPose(2 * STEP_DEG, 0, 0).relay - trainPose(0, 0, 0).relay)) * (T.counter / T.relay) / BEATS.counter - 1));
  check('cards quote the true turns', Math.max(...off) < 1e-6, (['seconds', 'fourth', 'third', 'centre', 'drum'] as const).map((w) => `${w} ${BEATS[w].toFixed(1)}`).join(', ') + ' beats');
}
console.log('');

// Stem: its pinion pokes up between the setting wheel's teeth.
{
  const leaves = pinionLeaves(STEM.teeth);
  const teeth = pinionLeaves(T.setting);
  const poked = (slip: number): number => {
    let worst = 0;
    for (let i = 0; i <= 120; i++) {
      const s = (i / 120) * 72;
      const wheelNow = place(teeth, s, SETTING);
      const q = stemAt(s) + slip;
      for (const [x, y] of leaves) {
        const r = Math.hypot(x, y);
        const a = (Math.atan2(y, x) * 180) / Math.PI + q;
        const [up, across] = polar(r, a);
        if (STEM.z + up < Z.winding[0]) continue;
        for (const k of [0, 0.25, 0.5, 0.75, 1]) {
          const p: Pt = [STEM.x + across, STEM.pinion[0] + (STEM.pinion[1] - STEM.pinion[0]) * k];
          if (inside(p, wheelNow)) worst = Math.max(worst, edgeDistance(p, wheelNow));
        }
      }
    }
    return worst;
  };
  const reach = STEM.z + STEM.teeth + 1.35 - Z.winding[0];
  check('stem pinion meshes the setting wheel', poked(0) < 0.25 && reach > 1.5, `worst overlap ${poked(0).toFixed(2)}, ${reach.toFixed(1)} deep`);
  check('control: a stem half a tooth out is caught', poked(180 / STEM.teeth) > 0.25, `overlap ${poked(180 / STEM.teeth).toFixed(2)}`);
  const d = (a: number) => stemAt(trainPose(0, a, 0).setting);
  const ratio = 1 / (d(1) - d(0));
  check('crown winds the ratchet the right way', Math.abs(ratio - CROWN_TO_RATCHET) < 1e-9 && ratio > 0, `${(1 / ratio).toFixed(1)} : 1`);
  check('one click per ratchet tooth', clicksAt(360) - clicksAt(0) === T.ratchet, `${clicksAt(360) - clicksAt(0)} a turn`);
  // The pinion turns inside its window, the knob clear of everything.
  const half = STEM.teeth + 1.35;
  const swept: Pt[] = [];
  for (let i = 0; i <= 20; i++) for (const y of STEM.pinion) swept.push([STEM.x - half + (2 * half * i) / 20, y]);
  const level: Level = [STEM.z - half, STEM.z + half];
  const hits = [
    ...FIXED.filter((f) => !apart(level, f.z) && swept.some((p) => inside(p, f.outline) && !f.holes.some((h) => inside(p, h)))).map((f) => f.name),
    ...TURNING.filter((t) => t.at !== SETTING && !apart(level, t.z) && swept.some((p) => dist(p, t.at) < t.r + 0.5)).map((t) => t.name),
  ];
  check('stem pinion clears the bridge and wheels', hits.length === 0, hits.join('; ') || `window ${dist(STEM_WINDOW[0], STEM_WINDOW[1]).toFixed(1)} wide`);
  check('knob stands clear of the plate', STEM.knob[0] - 472 > 5 && STEM.z - STEM.knobR > 0, `${(STEM.knob[0] - 472).toFixed(0)} out`);
}

// Regulator: lever, spring and screw stay in touch over the whole range.
{
  let cut = 0;
  let gap = 0;
  let post = 0;
  let coil = 9;
  let pinch = 9;
  for (let i = -10; i <= 10; i++) {
    const a = (i / 10) * REGULATOR.range;
    const tail = TAIL.map((p) => rotate(p, a));
    const line = neckLine(a);
    const neck = band(line, neckHalf, 8);
    cut = Math.max(cut, overlap(tail, neck));
    gap = Math.max(gap, Math.min(...neck.map((p) => edgeDistance(p, tail))));
    gap = Math.max(gap, inside(screwAt(a), tail) ? 0 : edgeDistance(screwAt(a), tail));
    post = Math.max(post, overlap(tail, SCREW_POST));
    const last = line.length - 1;
    for (let k = 0; k < last * 0.6; k++) pinch = Math.min(pinch, dist(line[k], line[last]) - neckHalf(k / last) - neckHalf(1));
    for (const pinR of REGULATOR_COIL.pins) coil = Math.min(coil, Math.abs(pinR - REGULATOR_COIL.radiusAt(REGULATOR.pins + a)) - REGULATOR_COIL.pinR - 0.95);
  }
  check('regulator tail rides the spring and screw', cut < 0.25 && gap < 0.4 && post === 0, `overlap ${cut.toFixed(2)}, widest gap ${gap.toFixed(2)}`);
  check('swan neck never folds onto itself', pinch > 0.5, `closest ${pinch.toFixed(1)}`);
  check('curb pins hold the hairspring without cutting it', coil > 0.1 && coil < 1.2, `clearance ${coil.toFixed(2)}`);
}
console.log('');

// A hand on the balance, played out frame by frame.
{
  const HZ = 2;
  const DT = 1 / 60;
  let ran = 0;
  let powered = true;
  const watch = () => {
    const escapement = new Escapement();
    escapement.reset(HZ, 40.3);
    const amplitude = new Spring(240, 5.5, 0.8);
    ran = 0;
    const hand = new BalanceHand(escapement, amplitude, () => (ran++, powered));
    let last: { balance: number; wheel: number } | null = null;
    const log = { back: 0, jump: 0, wheel: 0, beats: 0 };
    const frame = (n = 1) => {
      for (let i = 0; i < n; i++) {
        if (hand.state === 'free') {
          escapement.targetFreq = HZ;
          log.beats += escapement.step(DT, null).length;
          amplitude.step(240, DT);
        } else log.beats += hand.step(DT, HZ, 240, null).length;
        const pose = poseAt(escapement.phase, amplitude.value);
        if (last) {
          log.back = Math.max(log.back, last.wheel - pose.wheel);
          log.jump = Math.max(log.jump, Math.abs(pose.balance - last.balance));
        }
        last = pose;
        log.wheel = pose.wheel;
      }
      return poseAt(escapement.phase, amplitude.value);
    };
    return { hand, escapement, amplitude, frame, log };
  };
  // The fastest the balance moves in one frame when running normally.
  const usual = 300 * 2 * Math.PI * HZ * DT;
  const settle = (w: ReturnType<typeof watch>) => { w.hand.grab(); w.frame(48); };

  {
    let bad = '';
    let back = 0;
    let jump = 0;
    for (let k = 0; k < 40; k++) {
      const w = watch();
      w.frame(20 + k);
      settle(w);
      const at = w.frame().balance;
      if (w.hand.state !== 'held' || w.hand.rate !== 0 || Math.abs(at) > LIFT_DEG + 1) bad = `${w.hand.state} at ${at.toFixed(0)}°`;
      w.hand.release(0, HZ);
      w.frame(200);
      if (w.hand.state !== 'loose' || Math.abs(w.frame().balance) > 1 || ran) bad = `after letting go: ${w.hand.state}, ${ran} starts`;
      back = Math.max(back, w.log.back);
      jump = Math.max(jump, w.log.jump);
    }
    check('hand: holding stops the watch, and it stays stopped', !bad, bad || '40 grabs at different points of the swing');
    check('hand: nothing jumps while it stops', back < 6.1 && jump <= usual, `wheel back ${back.toFixed(2)}°, balance ${jump.toFixed(0)}° in a frame (${usual.toFixed(0)}° is usual)`);
  }
  {
    let started = 0;
    let jump = 0;
    let back = 0;
    let took = 0;
    const flicks: Array<[number, number]> = [[60, 0], [-60, 0], [20, 700], [20, -700], [-90, 500], [150, -900], [5, 460]];
    for (const [turn, speed] of flicks) {
      const w = watch();
      settle(w);
      for (let i = 0; i < 12; i++) { w.hand.turn(turn / 12); w.frame(); }
      w.hand.release(speed, HZ);
      const from = w.log.beats;
      let n = 0;
      while (w.hand.state !== 'free' && n < 200) { w.frame(); n++; }
      took = Math.max(took, n * DT);
      w.frame(60);
      if (w.hand.state === 'free' && ran === 1 && w.log.beats - from >= 4 && Math.abs(w.amplitude.value - 240) < 12) started++;
      jump = Math.max(jump, w.log.jump);
      back = Math.max(back, w.log.back);
    }
    check('hand: a flick restarts it, either way round', started === flicks.length, `${started} of ${flicks.length}, song at speed within ${took.toFixed(2)} s`);
    check('hand: nothing jumps as it starts', jump <= usual * 1.1 && back < 6.1, `balance ${jump.toFixed(0)}° in a frame, wheel back ${back.toFixed(2)}°`);
  }
  {
    // Wherever the song was left, watch and song meet on a beat.
    let worst = 0;
    for (let k = 0; k < 24; k++) {
      const w = watch();
      settle(w);
      let song = k * 0.27;
      for (let i = 0; i < 8; i++) { w.hand.turn(6 + (k % 5) * 2); w.frame(); }
      w.hand.release(200 + k * 30, HZ);
      while (w.hand.state !== 'free') {
        song += 2 * Math.PI * HZ * w.hand.rate * DT;
        w.hand.step(DT, HZ, 240, song);
      }
      const gap = (w.escapement.phase - song) / Math.PI;
      worst = Math.max(worst, Math.abs(gap - Math.round(gap)));
    }
    check('hand: after a flick the watch lands on the beat', worst < 0.08, `off by ${((worst * 1000) / HZ / 2).toFixed(0)} ms at worst`);
  }
  {
    const w = watch();
    settle(w);
    for (let i = 0; i < 10; i++) { w.hand.turn(1); w.frame(); }
    w.hand.release(20, HZ);
    w.frame(120);
    check('hand: a gentle nudge does not start it', w.hand.state === 'loose' && ran === 0, `needs a ${START_DEG.toFixed(0)}° swing`);
    w.hand.start(HZ);
    w.frame(120);
    check('hand: winding starts it from rest', w.hand.state === 'free' && ran === 1, `swing ${w.amplitude.value.toFixed(0)}°`);
  }
  {
    // Rocked by hand, every pass through the middle lets one tooth go.
    const w = watch();
    settle(w);
    // Start from the far side of a swing, where a tooth is fully locked.
    for (let i = 0; i < 40; i++) { w.hand.turn(i < 20 ? 6 : -9); w.frame(); }
    const wheel0 = w.log.wheel;
    const beats0 = w.log.beats;
    for (let half = 0; half < 8; half++) for (let i = 0; i < 20; i++) { w.hand.turn((half % 2 ? -1 : 1) * 7); w.frame(); }
    const teeth = (w.log.wheel - wheel0) / STEP_DEG;
    check('hand: rocking the balance lets teeth go one at a time', Math.abs(teeth - 8) < 0.01 && w.log.beats - beats0 === 8, `${teeth.toFixed(1)} teeth in 8 swings`);
  }
  {
    const w = watch();
    w.hand.grab();
    w.frame(20);
    const slowest = w.hand.rate;
    w.hand.release(0, HZ);
    w.frame(60);
    check('hand: let go early, it picks up again', w.hand.state === 'free' && slowest > 0.3 && slowest < 0.7 && w.hand.rate === 1, `slowed to ${(slowest * 100).toFixed(0)}%`);
    powered = false;
    settle(w);
    for (let i = 0; i < 10; i++) { w.hand.turn(12); w.frame(); }
    w.hand.release(800, HZ);
    w.frame(20);
    const swinging = Math.abs(w.frame().balance);
    w.frame(1200);
    check('hand: with no song it swings, then settles', swinging > 30 && w.hand.state === 'loose' && Math.abs(w.frame().balance) < 0.01, `still swinging ${swinging.toFixed(0)}° after a third of a second`);
    powered = true;
  }
}

// The song's clock against a player that reads its speed every 128
// samples, as browsers do, with the speed changing all the time.
{
  const RATE = 44100;
  const clock = new RateClock(0, 1);
  const ramps = [{ start: 0, from: 1, end: 0, to: 1 }];
  const speedAt = (t: number): number => {
    let i = ramps.length - 1;
    while (i > 0 && ramps[i].start > t) i--;
    const r = ramps[i];
    return t >= r.end ? r.to : r.from + ((r.to - r.from) * (t - r.start)) / (r.end - r.start);
  };
  let played = 0;
  let worst = 0;
  let naive = 0;
  let next = 0;
  for (let q = 0; q * 128 < RATE * 60; q++) {
    const t = (q * 128) / RATE;
    while (next <= t) {
      // A minute of holding, flicking and nudging.
      const beat = next % 6;
      const goal = beat < 2 ? 1 : beat < 2.7 ? 1 - (beat - 2) / 0.7 : beat < 4 ? 0.12 * Math.abs(Math.sin(next * 9)) : beat < 4.6 ? (beat - 4) / 0.6 : 1.25;
      const r = clock.ramp(next, goal);
      if (r) ramps.push(r);
      next += 1 / 60;
    }
    worst = Math.max(worst, Math.abs(clock.at(t) - played));
    const v = speedAt(t);
    played += (v * 128) / RATE;
    naive = Math.abs(t - played);
  }
  check('song clock keeps its place through a minute of handling', worst < 0.01, `off by ${(worst * 1000).toFixed(1)} ms at worst; the old clock would be ${naive.toFixed(1)} s out`);
}
console.log('');

// Controls: deliberately wrong mechanics have to be caught.
{
  const pose = poseAt(Math.PI * 1.5, 280);
  const at = add(BALANCE, polar(PIN_ORBIT, LINE_DEG + 180 + 12));
  const wrongWay = overlap(place(pin, 0, at), place(lever, LINE_DEG + 2.2, PALLET));
  check('control: fork swinging against the pin is caught', wrongWay > 0.35, `overlap ${wrongWay.toFixed(2)}`);
  // (Half a tooth out is the other valid lock, so slip by a third of a step.)
  const slipped = place(wheel, pose.wheel + STEP_DEG / 3, ESCAPE);
  const stones = (['entry', 'exit'] as const).map((w) => overlap(place(stoneOutline(w), LINE_DEG + pose.fork, PALLET), slipped));
  check('control: a wheel slipping its lock is caught', Math.max(...stones) > 0.35, `overlap ${Math.max(...stones).toFixed(2)}`);
  const off = trainPose(0, 0, 0).fourth + 180 / 75;
  const clash = overlap(place(pinionLeaves(14), 0, ESCAPE), place(wheelTeeth(75), off, FOURTH));
  check('control: gears half a tooth out are caught', clash > 0.25, `overlap ${clash.toFixed(2)}`);
}

console.log(failed ? `\n${failed} failed` : '\nall clear');
process.exit(failed ? 1 : 0);
