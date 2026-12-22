/**
 * @purpose The lab's music (prototype phase, #2046): a quiet synthesised quiz-clock beat per sample (David's reference: "thinking time" countdown tracks) that drives forward with progress — a tick-tock and a pulse first, then kick, bass movement, a low ostinato and a backbeat join at each quarter — and resolves on the home chord when the picture is ready. Low and mid register only. No audio files. PROTOTYPE.
 * @subsystem visual-pipeline
 */

export interface ScorePreset {
  bpm: number;
  /** Midi note of the home bass note. */
  root: number;
  /** Four one-bar chords: semitones from the root to the chord's root, and whether it is minor. */
  chords: ReadonlyArray<{ at: number; minor: boolean }>;
  /** 16 steps of bass: 0 rest, 1 chord root, 2 fifth, 3 octave. */
  bass: string;
  /** 16 steps of the ostinato: "." rest, or an index into the chord's tones (0–3). */
  riff: string;
  /** The ostinato's voice. */
  voice: OscillatorType;
}

const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Schedule this far ahead, so a slow frame never drops a beat. */
const LOOKAHEAD_S = 0.3;

export class Score {
  private readonly out: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly pump: GainNode;
  private readonly noise: AudioBuffer;
  private readonly nodes = new Set<AudioScheduledSourceNode>();
  private step = 0;
  private next: number;
  private finished = false;

  constructor(private readonly a: AudioContext, out: AudioNode, private readonly preset: ScorePreset) {
    this.out = a.createGain();
    this.out.gain.setValueAtTime(0, a.currentTime);
    this.out.gain.linearRampToValueAtTime(1, a.currentTime + 1.2);
    this.out.connect(out);
    // Everything pitched goes through one low-pass that opens as the picture nears, and ducks to the kick.
    this.pump = a.createGain();
    this.tone = a.createBiquadFilter();
    this.tone.type = "lowpass"; this.tone.frequency.value = 320; this.tone.Q.value = 0.8;
    this.tone.connect(this.pump).connect(this.out);
    this.noise = a.createBuffer(1, a.sampleRate, a.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.next = a.currentTime + 0.12;
  }

  private play(n: AudioScheduledSourceNode, at: number, until: number) {
    this.nodes.add(n);
    n.onended = () => { this.nodes.delete(n); n.disconnect(); };
    n.start(at); n.stop(until);
  }

  private note(freq: number, at: number, gain: number, attack: number, decay: number, type: OscillatorType, to: AudioNode) {
    const o = this.a.createOscillator(), g = this.a.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    o.connect(g).connect(to);
    this.play(o, at, at + attack + decay + 0.05);
  }

  private kick(at: number, gain: number) {
    const o = this.a.createOscillator(), g = this.a.createGain();
    o.frequency.setValueAtTime(115, at); o.frequency.exponentialRampToValueAtTime(46, at + 0.11);
    g.gain.setValueAtTime(gain, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
    o.connect(g).connect(this.out);
    this.play(o, at, at + 0.32);
    this.pump.gain.setValueAtTime(0.55, at);
    this.pump.gain.linearRampToValueAtTime(1, at + 0.22);
  }

  /** A soft, dull tap (backbeat or shuffle): noise kept under `freq`, never a hiss. */
  private brush(at: number, gain: number, freq: number, decay: number) {
    const n = this.a.createBufferSource(), f = this.a.createBiquadFilter(), g = this.a.createGain();
    n.buffer = this.noise; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.9;
    g.gain.setValueAtTime(gain, at); g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    n.connect(f).connect(g).connect(this.out);
    this.play(n, at, at + decay + 0.03);
  }

  private tones(bar: number): number[] {
    const c = this.preset.chords[bar % this.preset.chords.length]!;
    const r = this.preset.root + c.at;
    return [r, r + (c.minor ? 3 : 4), r + 7, r + 12];
  }

  /**
   * Call every frame. Layers follow progress; past the typical wait progress crawls, so `t` keeps
   * the music moving: on the long wait every fourth bar breaks down and the next one lands again.
   */
  update(progress: number, t: number, longWait: boolean): void {
    if (this.finished) return;
    const now = this.a.currentTime;
    const p = clamp01(progress), push = clamp01((t - 35) / 70);
    this.tone.frequency.setTargetAtTime(320 + 900 * p * p + 250 * push, now, 0.4);
    const sixteenth = 60 / this.preset.bpm / 4;
    // After a suspended tab, pick up from now rather than replaying what was missed.
    if (this.next < now) this.next = now + 0.05;
    while (this.next < now + LOOKAHEAD_S) {
      this.schedule(this.step, this.next, sixteenth, p, push, longWait);
      this.step++;
      this.next += sixteenth;
    }
  }

  private schedule(step: number, at: number, len: number, p: number, push: number, longWait: boolean) {
    const s = step % 16, bar = Math.floor(step / 16), chord = this.tones(bar);
    const breakdown = longWait && bar % 4 === 3;
    // Pad: the chord, held for the bar.
    if (s === 0) for (const m of chord.slice(0, 3)) this.note(hz(m + 12), at, 0.035 + 0.02 * p, len * 3, len * 15, "triangle", this.tone);
    // Bass: a steady pulse from the first bar.
    const b = this.preset.bass[s]!;
    if (b !== "0" && !(breakdown && s >= 8)) {
      const m = b === "1" ? chord[0]! : b === "2" ? chord[2]! : chord[3]!;
      this.note(hz(m), at, 0.13 + 0.05 * p, 0.012, len * 1.7, "triangle", this.tone);
    }
    // The quiz clock: a soft wooden tick-tock on the beat, twice as fast from three quarters.
    if (s % 4 === 0 || (p > 0.72 && s % 2 === 0)) this.note(s % 8 === 0 ? 620 : 470, at, 0.05 + 0.03 * p, 0.002, 0.045, "sine", this.out);
    // Kick: a heartbeat to start, four to the floor from the first quarter.
    if (!breakdown && (p > 0.22 ? s % 4 === 0 : s === 0 || s === 8)) this.kick(at, 0.2 + 0.1 * p);
    // Ostinato from the first quarter, louder with progress.
    const r = this.preset.riff[s]!;
    if (r !== "." && p > 0.25) this.note(hz(chord[Number(r)]! + 12), at, 0.045 + 0.05 * p, 0.008, 0.22, this.preset.voice, this.tone);
    // Backbeat from halfway, a dull shuffle from three quarters.
    if (p > 0.5 && !breakdown && (s === 4 || s === 12)) this.brush(at, 0.07, 700, 0.12);
    if (p > 0.72 && s % 2 === 1) this.brush(at, 0.02 + 0.015 * push, 1100, 0.045);
    // A low tom roll leads back in after each breakdown.
    if (breakdown && s >= 12) this.note(hz(this.preset.root + 12 - (s - 12) * 2), at, 0.1, 0.005, 0.16, "sine", this.out);
  }

  /** The picture is ready: one home chord, and no more beats. The harness fades everything after it. */
  finish(): void {
    if (this.finished) return;
    this.finished = true;
    const now = this.a.currentTime, c = this.preset.chords[0]!, r = this.preset.root;
    this.kick(now + 0.02, 0.28);
    for (const [i, m] of [r, r + 12, r + 12 + (c.minor ? 3 : 4), r + 19, r + 24].entries()) this.note(hz(m), now + 0.02 + i * 0.05, i === 0 ? 0.18 : 0.07, 0.03, 2.6, "triangle", this.tone);
  }

  dispose(): void {
    this.finished = true;
    const now = this.a.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setTargetAtTime(0, now, 0.06);
    for (const n of this.nodes) { try { n.stop(now + 0.3); } catch { /* already stopped */ } }
    setTimeout(() => this.out.disconnect(), 400);
  }
}

export const SCORES: Record<string, ScorePreset> = {
  // Molten vessel: a warm rolling pulse in A minor.
  "claude-vessel": { bpm: 112, root: 33, chords: [{ at: 0, minor: true }, { at: 8, minor: false }, { at: 3, minor: false }, { at: 10, minor: false }], bass: "1010102010101030", riff: "0.2.3.2.0.2.3.1.", voice: "sine" },
  // Star forge: slower and heavier, in E minor.
  "astra-forge": { bpm: 104, root: 28, chords: [{ at: 0, minor: true }, { at: 0, minor: true }, { at: 8, minor: false }, { at: 10, minor: false }], bass: "1001001010010010", riff: "0..2..3.0..2..1.", voice: "triangle" },
  // Hero in ink: open and rising, in D major.
  "claude-hero": { bpm: 120, root: 38, chords: [{ at: 0, minor: false }, { at: -3, minor: true }, { at: -7, minor: false }, { at: -5, minor: false }], bass: "1010101010102030", riff: "0.1.2.3.2.1.2.3.", voice: "triangle" },
  // Honey vessel: light and bouncing, in C major.
  "astra-vessel": { bpm: 116, root: 36, chords: [{ at: 0, minor: false }, { at: -3, minor: true }, { at: 5, minor: false }, { at: 7, minor: false }], bass: "1001002010010030", riff: "0..1.2..3..2.1..", voice: "sine" },
  // Forge: the driving one, in A minor.
  "claude-forge": { bpm: 120, root: 33, chords: [{ at: 0, minor: true }, { at: 0, minor: true }, { at: 8, minor: false }, { at: 7, minor: false }], bass: "1011101110111013", riff: "0.0.2.0.3.0.2.1.", voice: "sawtooth" },
};
