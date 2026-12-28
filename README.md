# Complications

Music rendered as a living, mechanically plausible watch movement in the browser.

Drop an audio file (or use your microphone) and watch a fully simulated Swiss lever escapement respond in real time — tempo drives oscillation frequency, loudness swings the balance wheel, bass charges the mainspring barrel, and spectral brightness shifts the metal finish between rose gold and rhodium.

---

## Features

### The Movement
- **Swiss lever escapement** — 15-tooth escape wheel, pallet fork, impulse pin, and second-order damped spring physics throughout
- **Full gear train** — mainspring barrel → third wheel → fourth wheel → escape wheel, with gear ratios derived from drawn SVG radii so visible meshing and motion agree
- **Hairspring breathing** — 8-turn spiral with power-law coil falloff; the inner coils visibly bunch and relax each oscillation
- **Keyless works** — 4-wheel winding cascade (ratchet R78 → crown R48 → winding R22 → setting R18) driven by bass energy

### Grand Seiko–style Sweep Seconds
The centre seconds hand is **strictly geared** to the escape wheel at a 78:14 ratio — it speeds up, slows down, and stops with the music, never animating independently. A tri-synchro exponential follower (τ = 0.35 s) smooths the stepped escapement ticks into a continuous sweep, the same principle as a Spring Drive glide-spring regulator. A small R12 flywheel spinning at 6.5× the seconds wheel is visible at the pivot, flanked by two pole shoes and a copper coil winding.

### Audio Engine
| Mode | How it works |
|------|-------------|
| **File** | Drop mp3 / wav / m4a. BPM detected via autocorrelation with octave-preference fix. Full song analysed offline (own FFT, 12 log-spaced bands, cosine-distance novelty curve) to find section boundaries and classify each segment as chorus / verse / quiet. Complications engage on the upbeat. |
| **Mic** | Real-time tempo tracking: AGC / echo-cancel disabled, Bark-band flux with rolling mean+σ onset threshold, PLL phase lock. Locks in ≈ 3 s, re-locks to a new tempo in ≈ 4 s. |

Both modes use rolling-peak normalisation so quiet masters, loud masters, and AGC'd phone mics all drive the full range of movement.

### Complications
| Complication | Trigger | Mechanism |
|---|---|---|
| **Flyback chronograph** | Chorus sections | Column-wheel lever throws; 30-min subdial totaliser accumulates; spring flyback on disengage |
| **Moonphase** | Quiet / bridge sections | Moon disc rises into aperture on a damped spring; self-rotates on a 90 s period |
| **Power reserve** | Bass energy | Fan-type indicator, bass-charged, passively drains at 0.03/s; collapses at 10× rate on silence |
| **Big date** | Section boundaries | Twin digit windows with gold bezels; only the disc that changed numerically snaps |

### 3D view
The app opens with the whole movement as a real 3D model: turn it around, hold the balance to stop the song, wind the crown, set the regulator, or take it apart into 35 pieces. Works with mouse or touch. **Side by side** shows the drawn movement next to it, and `?drawn` in the URL opens the drawn one alone. Details are under [Running locally](#running-locally).

### Lighting & Materials
- **Pointer-following bench lamp** — move your mouse to reposition the light source; all metal surfaces (bridges, wheels, jewels, hands) react via shared SVG gradient definitions, not per-element filters, so the scene runs at 60 fps
- **Spectral material shift** — treble-heavy passages shift the train toward cool rhodium; bass-heavy passages warm it to rose gold; τ = 2.5 s
- **30 jewels** — count shown live on the caliber plate; increments as complications engage

---

## Running locally

```bash
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

Add `?demo` to the URL to run a synthetic signal (no audio required) — useful for visual tuning.

In the 3D view, drag to look around, scroll to zoom in on whatever the pointer is over, move the pointer to move the lamp. The drawn movement runs until the 3D one has loaded, and stays where there is no WebGL or no graphics chip. Add `?drawn` for the drawn movement alone, without loading Three.js (`?demo&drawn` combines both).

Three parts of the 3D movement respond to a hand, by mouse or touch:

| Part | What it does |
|---|---|
| **Balance wheel** | Hold it and the song drags to a stop. Turn it slowly and the song creeps along with it. Flick it and both start again, on the beat. A song that has ended plays again. |
| **Crown** | Drag right to wind: it clicks once per ratchet tooth, charges the power reserve, and starts a stopped watch after six clicks. Dragging left slips, as on a real watch. |
| **Regulator** | Drag the lever on the balance cock to run the song up to 25% faster or 20% slower. The pitch moves with the speed. It rests at true speed in the middle. |

With the microphone the balance stops only the watch, since the room plays on, and the regulator is off.

**Take apart** pulls the movement into 35 floating parts while it keeps running, and **Put together** closes it again. Tap a part to read what it does and which sound drives it, with a live meter for each sound; tap beside it, or press Escape, to close the card. The balance, crown and regulator still work: a short tap opens the card, holding or dragging takes hold.

The parts of a song work the same complications as in the drawing. A chorus lets in the chronograph's clutch, so its hand moves one mark per beat until the hammer sends it home. A quiet passage brings up the moon, and each new part of the song steps the big date.

On a phone, pinch to zoom, and tilt the phone to move the lamp. An iPhone asks first, through the **tilt light** button. Browsers only share motion and the microphone with pages served over https (or localhost), so both need that on a real phone.

The 3D movement is geared like a real one, so two things differ from the drawing. Bass turns the ratchet and winding wheels, while the barrel drum and centre wheel run only as fast as the escapement lets them, which is barely visible.

The code is in `src/movement3d/`: `layout.ts` holds positions, tooth counts and heights, `escapement.ts` the escapement, `parts.ts` and `works.ts` the modelling, `cadrature.ts` how the chronograph, moon and date move, `hand.ts` what a held balance does and `touch.ts` the dragging, `tilt.ts` the lamp on a phone. For the exploded view, `layers.ts` holds how far each part travels and what its card says, and `guide.ts` draws the card. `src/audio/clock.ts` keeps the song's place while its speed changes. The gear meshes, the clearances (also on the way apart), the hand and the clock are checked by:

```bash
npx rolldown scripts/mechanics-test.ts --platform=node | node --input-type=module
```

---

## Sharing

Hit the **REC** button while a song is playing to capture a 10-second clip with its sound, downloaded automatically. The drawn view saves a square WebM. The 3D views save what is on screen as you have framed it, without the buttons, as an MP4 where the browser can write one.

---

## Tuning

Every audio→mechanism mapping lives in [`src/mappings.ts`](src/mappings.ts) — nothing elsewhere needs to change for tuning. Key constants:

| Constant | Default | Effect |
|---|---|---|
| `ESCAPEMENT.GLIDE_TAU` | `0.35` | Seconds hand smoothness — higher is silkier, lower is closer to raw ticking |
| `AMPLITUDE.MIN_DEG / MAX_DEG` | `180 / 310` | Balance wheel swing range |
| `TEMPO.PHASE_SERVO_GAIN` | `1.5` | How tightly ticks lock to detected song beats |
| `BARREL.BASS_DPS` | `9` | How much bass accelerates the barrel |
| `MATERIAL.TAU` | `2.5` | How slowly the metal finish shifts with brightness |
| `TOUCH.DRAG_S` | `0.7` | Seconds a hand on the 3D balance takes to stop the song |
| `TOUCH.FASTEST` | `1.25` | Song speed with the 3D regulator fully over; the slowest is 1 / this |

---

## Tech stack

- **Vite + TypeScript** — no framework, vanilla DOM
- **SVG + requestAnimationFrame** — all rendering of the drawn movement; no canvas, no WebGL
- **Three.js** — the 3D movement, loaded after the page opens; not at all with `?drawn`
- **Web Audio API** — AnalyserNode, OfflineAudioContext, MediaRecorder, MediaStreamAudioDestination
- **Meyda** — real-time RMS, spectral centroid, Bark-band loudness
- **web-audio-beat-detector** — file-mode BPM detection

---

## Caliber specification

| Parameter | Value |
|---|---|
| Movement type | Manual-wind mechanical (audio-driven) |
| Balance frequency | BPM × 2 / 60 Hz |
| Vibrations per hour | BPM × 120 vph |
| Escape wheel teeth | 15 (Swiss lever) |
| Centre seconds ratio | 78 : 14 |
| Glide wheel ratio | 78 : 12 |
| Base jewels | 23 |
| Max jewels (all complications) | 30 |

Full interactive feature reference: [`/features.html`](features.html)
