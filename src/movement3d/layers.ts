/**
 * The exploded view: how far each part lifts off the mainplate, and what
 * the card says when it is tapped. Pure data and maths, no Three.js, so
 * scripts/mechanics-test.ts can check that no part passes through another
 * on the way apart.
 */
import { ESCAPEMENT, TEMPO } from '../mappings';
import { TEETH } from './layout';
import type { Pt } from './outline';

/** What the music is measured for, and what each part can follow. */
export type Sound = 'tempo' | 'loudness' | 'bass' | 'brightness' | 'section';

export interface Layer {
  /** Height above its place in the watch when fully apart, before SPREAD. */
  lift: number;
  /** Drawn out sideways first, where something holds it from above. */
  out?: Pt;
  /** Drifts sideways last, out from behind the cock that covers it. */
  aside?: Pt;
  /** How much further its screws float above it. */
  screws?: number;
  /** Extra light on it when apart, where 1 is as it falls: a dark plate
   *  behind the rest, and a card held up to steel that mirrors black. */
  light?: number;
  name: string;
  does: string;
  /** Which sounds drive it, and what each one does to it. */
  driven: Array<[Sound, string]>;
  /** Said instead when no sound does. */
  still?: string;
}

/* ── Turns per beat, from the gearing itself ────────────────────────── */

const T = TEETH;
const escapeTurn = ESCAPEMENT.TEETH / TEMPO.OSC_PER_BEAT;
const fourthTurn = (escapeTurn * T.fourth) / T.escapePinion;
const thirdTurn = (fourthTurn * T.third) / T.fourthPinion;
const centreTurn = (thirdTurn * T.centre) / T.thirdPinion;
const drumTurn = (centreTurn * T.drum) / T.centrePinion;
const secondsTurn = (escapeTurn * T.seconds) / T.escapePinion;
const counterTurn = (fourthTurn * T.counter) / T.fourth;
/** Beats of the song in one turn of each wheel. */
export const BEATS = { counter: counterTurn, escape: escapeTurn, fourth: fourthTurn, third: thirdTurn, centre: centreTurn, drum: drumTurn, seconds: secondsTurn };

const about = (beats: number): string => {
  const step = beats > 1000 ? 100 : beats > 200 ? 10 : 1;
  return (Math.round(beats / step) * step).toLocaleString('en-US');
};

/* ── The layers ─────────────────────────────────────────────────────── */

const GILDING: [Sound, string] = ['brightness', 'tints it, from rose gold to silver'];

export const LAYERS = {
  plate: {
    lift: 0,
    light: 0.5,
    name: 'Mainplate',
    does: 'The base everything stands on. The rubies in it carry the lower end of every wheel.',
    driven: [],
    still: 'No sound moves it.',
  },
  crown: {
    lift: 0,
    out: [0, 62],
    screws: 40,
    name: 'Crown and stem',
    does: 'Winds the watch by hand. Drag it right: each click adds power.',
    driven: [['bass', 'turns it when your hand is off it']],
  },
  reserve: {
    lift: 110,
    name: 'Power reserve',
    does: 'Shows how far the mainspring is wound, from empty on the left to full on the right.',
    driven: [['bass', 'fills it; without bass it runs down']],
  },
  flywheel: {
    lift: 235,
    // Its pinion lies under the seconds wheel and its rim above it.
    out: [19, -23],
    name: 'Flywheel and brake',
    does: 'Spins between the poles of a magnet. The drag smooths the steps of the seconds hand into a glide.',
    driven: [['tempo', `sets its speed, ${T.seconds / T.glide} turns for each turn of the hand`]],
  },
  seconds: {
    lift: 170,
    name: 'Seconds wheels',
    does: 'The upper wheel steps forward with every tick. Its blue spring draws the lower one along behind, and the hand with it.',
    driven: [['tempo', 'moves them on, two steps a beat'], ['brightness', 'tints them, from rose gold to silver']],
  },
  fourth: {
    lift: 265,
    name: 'Fourth wheel',
    does: `The last wheel before the escapement. It goes round in about ${about(fourthTurn)} beats.`,
    driven: [['tempo', 'sets its speed'], GILDING],
  },
  escape: {
    lift: 300,
    aside: [-50, -90],
    name: 'Escape wheel',
    does: 'Held still, then let go by half a tooth at each tick. Each release gives the balance a small push.',
    driven: [['tempo', 'lets one tooth through on every beat']],
  },
  barrel: {
    lift: 225,
    name: 'Barrel',
    does: `The drum around the mainspring. Its teeth pass the power on. It takes about ${about(drumTurn)} beats to go round, so it hardly seems to move.`,
    driven: [['tempo', 'lets its power out, tick by tick'], GILDING],
  },
  centre: {
    lift: 215,
    name: 'Centre wheel',
    does: `The first wheel after the barrel. It takes about ${about(centreTurn)} beats to go round, so it hardly seems to move.`,
    driven: [['tempo', 'sets its speed'], GILDING],
  },
  mainspring: {
    lift: 300,
    name: 'Mainspring',
    does: 'The long coiled strip that stores the power. The whole watch runs on it as it uncoils.',
    driven: [['bass', 'winds it, through the ratchet wheel']],
  },
  fork: {
    lift: 370,
    light: 1.6,
    name: 'Pallet fork',
    does: 'Locks the escape wheel and lets it go again with its two rubies. This is the tick you hear in a watch.',
    driven: [['tempo', 'rocks it, two ticks a beat']],
  },
  third: {
    lift: 350,
    name: 'Third wheel',
    does: `Carries the power from the centre wheel to the fourth. It goes round in about ${about(thirdTurn)} beats.`,
    driven: [['tempo', 'sets its speed'], GILDING],
  },
  chronoTrain: {
    lift: 130,
    name: 'Chronograph drive',
    does: 'Two wheels that bring power from the fourth wheel. They always turn, ready for the clutch.',
    driven: [['tempo', 'sets their speed'], GILDING],
  },
  clutch: {
    lift: 185,
    screws: 35,
    name: 'Clutch',
    does: 'A small wheel on a lever. When the lever drops between two columns, the wheel swings in and drives the counter.',
    driven: [['section', 'drops it into gear for every chorus'], ['tempo', 'turns its wheel']],
  },
  counterWheel: {
    lift: 240,
    name: 'Counter wheel',
    does: 'Carries the chronograph hand. Struck by the hammer, the heart-shaped cam on top always turns it back to zero.',
    driven: [['section', 'starts it and sends it back'], GILDING],
  },
  columnWheel: {
    lift: 310,
    screws: 40,
    light: 1.4,
    name: 'Column wheel and hammer',
    does: 'The switch of the chronograph. Each step of the column wheel moves two levers: one starts the hand, the other sends it home.',
    driven: [['section', 'turns it one step as a chorus starts, and one as it ends']],
  },
  counterDial: {
    lift: 400,
    screws: 45,
    name: 'Chronograph',
    does: `Times the chorus. One mark is one beat, and the blue hand goes round in ${about(counterTurn)}.`,
    driven: [['section', 'runs it during a chorus, then it flies back to zero'], ['tempo', 'sets its speed']],
  },
  moonTrain: {
    lift: 140,
    name: 'Moon wheels',
    does: 'Small wheels that bring power from the fourth wheel across to the moon.',
    driven: [['tempo', 'sets their speed'], GILDING],
  },
  moon: {
    lift: 245,
    light: 1.3,
    name: 'Moon disc',
    does: `A night sky with two gold moons, one for each half turn. Its ${T.moonDisc} teeth are the days of two lunar months.`,
    driven: [['section', 'brings a moon up in quiet parts'], ['tempo', 'carries it across the sky']],
  },
  moonCover: {
    lift: 350,
    screws: 45,
    name: 'Moon window',
    does: 'The two round humps hide the moons until one is due.',
    driven: [],
    still: 'No sound moves it.',
  },
  units: {
    lift: 120,
    screws: 30,
    name: 'Date, second digit',
    does: 'Carries 0 to 9. A star wheel and a small spring make it snap from one to the next.',
    driven: [['section', 'moves it on by one, at each new part of the song']],
  },
  tens: {
    lift: 205,
    screws: 30,
    name: 'Date, first digit',
    does: 'Carries 0 to 3 on a cross, so the other digit can show between its arms.',
    driven: [['section', 'moves it on after every ten parts of the song']],
  },
  dateBridge: {
    lift: 310,
    screws: 45,
    name: 'Big date',
    does: 'Counts the parts of the song, such as a verse or a chorus. It starts again after 31, as a calendar does.',
    driven: [['section', 'changes the date']],
  },
  palletCock: {
    lift: 465,
    screws: 50,
    name: 'Pallet cock',
    does: 'A small bridge that holds the top of the pallet fork.',
    driven: [],
    still: 'No sound moves it.',
  },
  escapeCock: {
    lift: 490,
    screws: 60,
    name: 'Escape cock',
    does: 'The bridge that holds the top of the escape wheel.',
    driven: [],
    still: 'No sound moves it.',
  },
  trainBridge: {
    lift: 510,
    light: 0.8,
    screws: 60,
    name: 'Train bridge',
    does: 'Holds the top of the third and fourth wheels, so their teeth stay in mesh.',
    driven: [],
    still: 'No sound moves it.',
  },
  barrelBridge: {
    lift: 560,
    light: 0.8,
    screws: 70,
    name: 'Barrel bridge',
    does: 'Holds the barrel, the centre wheel and the seconds hand in line. Its gold plate is engraved again for every song.',
    driven: [['tempo', 'is engraved on it, as ticks an hour']],
  },
  balance: {
    lift: 610,
    name: 'Balance wheel',
    does: 'Keeps the time: every swing lets the watch move on by one tick. Hold it to stop, flick it to start again.',
    driven: [['tempo', 'sets how often it swings'], ['loudness', 'sets how far it swings']],
  },
  hairspring: {
    lift: 670,
    name: 'Hairspring',
    does: 'Pulls the balance back after each swing. The shorter its working part, the faster the balance swings.',
    driven: [['tempo', 'makes it breathe, once a beat'], ['loudness', 'sets how deeply']],
  },
  winders: {
    lift: 680,
    screws: 50,
    name: 'Winding wheels',
    does: 'Three wheels that carry each turn of the crown to the ratchet wheel.',
    driven: [['bass', 'turns them from the ratchet end'], ['brightness', 'tints them, from rose gold to silver']],
  },
  ratchet: {
    lift: 700,
    screws: 60,
    name: 'Ratchet wheel',
    does: 'Winds the mainspring from the middle. It can only turn one way.',
    driven: [['bass', 'turns it: the heavier the bass, the faster'], GILDING],
  },
  click: {
    lift: 710,
    screws: 50,
    light: 1.8,
    name: 'Click',
    does: 'The catch that stops the ratchet wheel running back. It makes the clicks you hear when you wind a watch.',
    driven: [['bass', 'lifts it over each tooth']],
  },
  balanceCock: {
    lift: 750,
    light: 0.8,
    screws: 80,
    name: 'Balance cock',
    does: 'The bridge over the balance. Its ruby sits under a gold spring, which takes the shock if the watch is dropped.',
    driven: [],
    still: 'No sound moves it.',
  },
  regulator: {
    lift: 820,
    screws: 50,
    light: 2.4,
    name: 'Regulator',
    does: 'Sets the working length of the hairspring, and so the speed of the watch. Drag it to run the song faster or slower.',
    driven: [],
    still: 'No sound drives it. It drives the song.',
  },
  hand: {
    lift: 900,
    light: 2.6,
    name: 'Seconds hand',
    does: `Glides instead of ticking. It goes round in about ${about(secondsTurn)} beats, so a faster song sends it round sooner.`,
    driven: [['tempo', 'sets its speed']],
  },
} satisfies Record<string, Layer>;

export type LayerName = keyof typeof LAYERS;
export const LAYER_NAMES = Object.keys(LAYERS) as LayerName[];
export const layer = (name: LayerName): Layer => LAYERS[name];

/* ── Coming apart ───────────────────────────────────────────────────── */

/** Stretches all the gaps between the layers alike. */
const SPREAD = 1.25;
const HIGHEST = Math.max(...LAYER_NAMES.map((n) => layer(n).lift));
/** How far up the topmost layer goes. */
export const TOP = HIGHEST * SPREAD;
/** Share of the time by which the lowest layer starts after the highest. */
const STAGGER = 0.4;
/** What goes sideways does so early, before anything around it lifts. */
const DRAWN_BY = 0.42;
/** What drifts aside starts once the parts above it are well clear. */
const ASIDE_FROM = 0.55;

const ease = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * t * (t * (6 * t - 15) + 10);
};

/**
 * Where a layer is at time t, 0 (assembled) to 1 (apart), as shares of its
 * own travel. Highest first, the way a watchmaker takes one down, so a
 * part is never overtaken by one beneath it.
 */
export function travel(name: LayerName, t: number): { up: number; out: number; screws: number } {
  const start = (1 - layer(name).lift / HIGHEST) * STAGGER;
  const up = ease((t - start) / (1 - STAGGER));
  return { up, out: ease(t / DRAWN_BY), screws: up };
}

/** The same in caliber units: how far up, and how far out. */
export const liftAt = (name: LayerName, t: number): number => layer(name).lift * SPREAD * travel(name, t).up;
export function outAt(name: LayerName, t: number): Pt {
  const { out = [0, 0], aside = [0, 0] } = layer(name);
  const go = travel(name, t).out;
  const drift = ease((t - ASIDE_FROM) / (1 - ASIDE_FROM));
  return [out[0] * go + aside[0] * drift, out[1] * go + aside[1] * drift];
}
