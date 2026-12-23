/**
 * @purpose Sound building blocks for the ink and liquid shows: a generated reverb, noise and one-shot bursts, built only while there is sound to play into and silent otherwise. Nothing here plays a note, so touch sounds never argue with the music (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import type { SoundPort } from "../types";

interface Rig { port: SoundPort; bus: GainNode; wet: GainNode; noise: AudioBuffer; nodes: Set<AudioScheduledSourceNode> }

/** Every method is safe with no sound: check `on` before building nodes of your own. */
export class Synth {
  private rig: Rig | null = null;

  constructor(private readonly port: () => SoundPort | null, private readonly reverbSeconds = 2.8) {}

  /** Whether there is sound right now. Follows the host: a new audio context rebuilds everything here. */
  get on(): boolean {
    const port = this.port();
    if (port === (this.rig?.port ?? null)) return port !== null;
    this.dispose();
    if (port) this.rig = this.build(port);
    return port !== null;
  }

  private build(port: SoundPort): Rig {
    const a = port.audio;
    const bus = a.createGain();
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(1, a.currentTime, 0.4);
    bus.connect(port.out);
    const verb = a.createConvolver();
    verb.buffer = impulse(a, this.reverbSeconds);
    const wet = a.createGain();
    wet.gain.value = 0.35;
    wet.connect(verb).connect(bus);
    const noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return { port, bus, wet, noise, nodes: new Set() };
  }

  /** Changes whenever the sound does, so a show can tell its own running nodes are gone. */
  get key(): unknown { return this.rig; }
  get a(): AudioContext { return this.rig!.port.audio; }
  get now(): number { return this.rig!.port.audio.currentTime; }

  track<T extends AudioScheduledSourceNode>(n: T): T {
    const { nodes } = this.rig!;
    nodes.add(n);
    n.addEventListener("ended", () => nodes.delete(n));
    return n;
  }

  /** A gain node wired to the dry bus and the reverb send. */
  out(send = 0.4): GainNode {
    const g = this.a.createGain();
    g.connect(this.rig!.bus);
    if (send > 0) { const s = this.a.createGain(); s.gain.value = send; g.connect(s).connect(this.rig!.wet); }
    return g;
  }

  noise(loop = true): AudioBufferSourceNode {
    const n = this.a.createBufferSource();
    n.buffer = this.rig!.noise;
    n.loop = loop;
    return this.track(n);
  }

  /** A filtered noise burst (whoosh, splash, impact). */
  burst(opts: { gain?: number; attack?: number; decay?: number; freq?: number; q?: number; sweepTo?: number; type?: BiquadFilterType; send?: number; } = {}): void {
    if (!this.on) return;
    const { gain = 0.3, attack = 0, decay = 0.6, freq = 1200, q = 0.8, sweepTo, type = "bandpass", send = 0.5 } = opts, at = this.now;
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

  /** Fade out within 0.3 s and stop every node this show started. */
  dispose(): void {
    const rig = this.rig;
    this.rig = null;
    if (!rig || rig.port.audio.state === "closed") return;
    const t = rig.port.audio.currentTime;
    rig.bus.gain.cancelScheduledValues(t);
    rig.bus.gain.setValueAtTime(rig.bus.gain.value, t);
    rig.bus.gain.linearRampToValueAtTime(0, t + 0.25);
    for (const n of rig.nodes) { try { n.stop(t + 0.3); } catch { /* already stopped */ } }
    setTimeout(() => rig.bus.disconnect(), 400);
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
