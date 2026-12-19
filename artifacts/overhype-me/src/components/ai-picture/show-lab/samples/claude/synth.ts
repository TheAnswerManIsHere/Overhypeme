/**
 * @purpose Sound building blocks for the lab's Claude samples (prototype phase, #2046): a generated reverb, noise, one-shot voices, and a sample-scoped bus that fades and stops everything on dispose. No audio files. PROTOTYPE.
 * @subsystem visual-pipeline
 */

export class Synth {
  readonly a: AudioContext;
  /** Dry bus for this sample. */
  readonly bus: GainNode;
  /** Send to the shared reverb. */
  readonly wet: GainNode;
  private nodes = new Set<AudioScheduledSourceNode>();
  private noiseBuf: AudioBuffer;

  constructor(a: AudioContext, out: AudioNode, reverbSeconds = 2.8) {
    this.a = a;
    this.bus = a.createGain();
    this.bus.gain.value = 0;
    this.bus.gain.setTargetAtTime(1, a.currentTime, 0.4);
    this.bus.connect(out);
    const verb = a.createConvolver();
    verb.buffer = impulse(a, reverbSeconds);
    this.wet = a.createGain();
    this.wet.gain.value = 0.35;
    this.wet.connect(verb).connect(this.bus);
    this.noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  get now(): number { return this.a.currentTime; }

  track<T extends AudioScheduledSourceNode>(n: T): T {
    this.nodes.add(n);
    n.addEventListener("ended", () => this.nodes.delete(n));
    return n;
  }

  /** A gain node wired to the dry bus and the reverb send. */
  out(send = 0.4): GainNode {
    const g = this.a.createGain();
    g.connect(this.bus);
    if (send > 0) { const s = this.a.createGain(); s.gain.value = send; g.connect(s).connect(this.wet); }
    return g;
  }

  noise(loop = true): AudioBufferSourceNode {
    const n = this.a.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = loop;
    return this.track(n);
  }

  /** A plucked/bell-like note: oscillator(s) with a percussive envelope. */
  note(freq: number, opts: { type?: OscillatorType; gain?: number; attack?: number; decay?: number; send?: number; detune?: number; fm?: number; at?: number } = {}): void {
    const { type = "sine", gain = 0.2, attack = 0.005, decay = 1.2, send = 0.5, detune = 0, fm = 0, at = this.now } = opts;
    const env = this.out(send);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(gain, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    const o = this.track(this.a.createOscillator());
    o.type = type; o.frequency.value = freq; o.detune.value = detune;
    if (fm > 0) {
      const m = this.track(this.a.createOscillator()), mg = this.a.createGain();
      m.frequency.value = freq * 3.5; mg.gain.setValueAtTime(freq * fm, at); mg.gain.exponentialRampToValueAtTime(1, at + decay);
      m.connect(mg).connect(o.frequency); m.start(at); m.stop(at + attack + decay + 0.05);
    }
    o.connect(env); o.start(at); o.stop(at + attack + decay + 0.05);
  }

  /** A filtered noise burst (whoosh, splash, impact). */
  burst(opts: { gain?: number; decay?: number; freq?: number; q?: number; sweepTo?: number; type?: BiquadFilterType; send?: number; at?: number } = {}): void {
    const { gain = 0.3, decay = 0.6, freq = 1200, q = 0.8, sweepTo, type = "bandpass", send = 0.5, at = this.now } = opts;
    const env = this.out(send);
    env.gain.setValueAtTime(gain, at);
    env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    const f = this.a.createBiquadFilter();
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, at);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, at + decay);
    const n = this.noise(false);
    n.connect(f).connect(env); n.start(at, Math.random()); n.stop(at + decay + 0.05);
  }

  /** Fade out within 0.3 s and stop every node this sample started. */
  dispose(): void {
    const t = this.now;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(this.bus.gain.value, t);
    this.bus.gain.linearRampToValueAtTime(0, t + 0.25);
    for (const n of this.nodes) { try { n.stop(t + 0.3); } catch { /* already stopped */ } }
    setTimeout(() => { try { this.bus.disconnect(); } catch { /* gone */ } }, 400);
  }
}

function impulse(a: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(a.sampleRate * seconds);
  const b = a.createBuffer(2, len, a.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  return b;
}

/** Midi note to Hz. */
export const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
