/**
 * The small sounds a watch makes in the hand. They have their own audio
 * context: pausing a song suspends the song's, and the clicks must be
 * heard then too, without reaching the analyser that drives the balance.
 */
export type Click = 'wind' | 'slip' | 'tick' | 'detent';

/** Resonances [Hz, decay s, level], the knock that excites them, volume. */
const VOICES: Record<Click, { rings: Array<[number, number, number]>; knock: number; volume: number }> = {
  // The click dropping into the ratchet: bright steel on steel.
  wind: { rings: [[2350, 0.011, 1], [4120, 0.007, 0.7], [6900, 0.004, 0.45]], knock: 0.7, volume: 0.34 },
  // The crown turned backwards, its clutch riding over.
  slip: { rings: [[1500, 0.007, 1], [3100, 0.004, 0.4]], knock: 0.5, volume: 0.13 },
  // A tooth dropping on a ruby.
  tick: { rings: [[3300, 0.009, 1], [5600, 0.006, 0.8]], knock: 0.6, volume: 0.2 },
  // The regulator finding its true setting.
  detent: { rings: [[1100, 0.012, 1], [2600, 0.006, 0.5]], knock: 0.4, volume: 0.2 },
};

export class Clicks {
  private ctx: AudioContext | null = null;
  private sounds = new Map<Click, AudioBuffer>();

  /** Call from a press: browsers only let sound start from one. */
  wake(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      for (const name of Object.keys(VOICES) as Click[]) this.sounds.set(name, this.render(this.ctx, name));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  play(name: Click): void {
    const { ctx } = this;
    const sound = this.sounds.get(name);
    if (!ctx || !sound || ctx.state !== 'running') return;
    const source = ctx.createBufferSource();
    source.buffer = sound;
    // No two teeth sound quite alike.
    source.playbackRate.value = 0.96 + Math.random() * 0.08;
    const gain = ctx.createGain();
    gain.gain.value = VOICES[name].volume * (0.85 + Math.random() * 0.3);
    source.connect(gain).connect(ctx.destination);
    source.start();
  }

  private render(ctx: AudioContext, name: Click): AudioBuffer {
    const { rings, knock } = VOICES[name];
    const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.08), ctx.sampleRate);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < out.length; i++) {
      const t = i / ctx.sampleRate;
      let s = (Math.random() * 2 - 1) * knock * Math.exp(-t / 0.0009);
      for (const [hz, decay, level] of rings) s += level * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / decay);
      out[i] = s * 0.45;
    }
    return buffer;
  }
}
