/**
 * @purpose Sound building blocks for the lab's Claude samples (prototype phase, #2046): a generated reverb, noise, one-shot bursts, and a sample-scoped bus that fades and stops everything on dispose. Nothing here plays a note: touch sounds are breath and impact, so they never argue with the music's melody. No audio files. PROTOTYPE.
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

  /** A filtered noise burst (whoosh, splash, impact). */
  burst(opts: { gain?: number; attack?: number; decay?: number; freq?: number; q?: number; sweepTo?: number; type?: BiquadFilterType; send?: number; at?: number } = {}): void {
    const { gain = 0.3, attack = 0, decay = 0.6, freq = 1200, q = 0.8, sweepTo, type = "bandpass", send = 0.5, at = this.now } = opts;
    const env = this.out(send);
    env.gain.setValueAtTime(attack > 0 ? 0.0001 : gain, at);
    if (attack > 0) env.gain.linearRampToValueAtTime(gain, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    const f = this.a.createBiquadFilter();
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, at);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, at + attack + decay);
    const n = this.noise(false);
    n.connect(f).connect(env); n.start(at, Math.random() * 0.3); n.stop(at + attack + decay + 0.05);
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
