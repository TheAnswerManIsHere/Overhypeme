/**
 * @purpose The celebration's sound, made in code (docs/plans/PLAN_PURCHASE_CELEBRATION.md): impacts, hammer blows, coin knocks, a rising bed and a brass chord, silent until the buyer taps inside it and gone the instant it closes. Low and dark, as David asked of the drawing screen's.
 * @subsystem membership
 */
export interface Sound {
  /** Start being heard. Works at once where the browser allows it; where it does not, only inside a finished tap. */
  unlock(): void;
  /** Whether the browser is holding it until the buyer taps. */
  readonly held: boolean;
  readonly state: "silent" | "playing" | "closed";
  setMuted(muted: boolean): void;
  /** The deep hit under every arrival. */
  boom(size?: number): void;
  /** Hammer on iron, `force` 0 to 1. */
  clang(force: number): void;
  /** One coin landing. */
  knock(force: number): void;
  /** The crowd, `force` around 0 to 1. */
  roar(force: number, seconds: number): void;
  stamp(): void;
  clap(): void;
  /** Air rushing up into the finale, over `seconds`. */
  rise(seconds: number): void;
  /** The finale's chord. */
  brass(big: boolean): void;
  dispose(): void;
}

/** `armed`: the audio session the buyer's press opened, if there was one. */
export function createSound(muted: boolean, armed: AudioContext | null): Sound {
  let a: AudioContext | null = null, master: GainNode, room: ConvolverNode, dry: GainNode, noise: AudioBuffer, closed = false, lastKnock = 0;
  const session = (type: string) => { const n = navigator as Navigator & { audioSession?: { type: string } }; try { if (n.audioSession) n.audioSession.type = type; } catch { /* older Safari */ } };

  const build = () => {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    session("playback");
    try { a = armed ?? new Ctx({ latencyHint: "interactive" }); } catch { a = null; return; }
    armed = null;
    master = a.createGain(); master.gain.value = muted ? 0 : 0.75;
    const comp = a.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.2;
    noise = a.createBuffer(1, a.sampleRate, a.sampleRate);
    const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    const tail = a.createBuffer(2, Math.floor(a.sampleRate * 1.8), a.sampleRate);
    for (let c = 0; c < 2; c++) { const d = tail.getChannelData(c); let low = 0; for (let i = 0; i < d.length; i++) { low += (Math.random() * 2 - 1 - low) * 0.3; d[i] = low * Math.pow(1 - i / d.length, 2.6); } }
    room = a.createConvolver(); room.buffer = tail;
    const wet = a.createGain(); wet.gain.value = 0.5;
    dry = a.createGain();
    dry.connect(comp); dry.connect(room); room.connect(wet).connect(comp); comp.connect(master).connect(a.destination);
  };
  /** The context, once it can be heard. Its clock stands still before that, so nothing is queued up. */
  const live = () => (a && !closed && a.state === "running" ? a : null);
  const env = (c: AudioContext, peak: number, attack: number, decay: number) => {
    const g = c.createGain(), t = c.currentTime;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(dry); return g;
  };
  const tone = (c: AudioContext, type: OscillatorType, from: number, to: number, seconds: number, into: AudioNode) => {
    const o = c.createOscillator(), t = c.currentTime; o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + seconds * 0.5); o.connect(into); o.start(); o.stop(t + seconds + 0.1);
  };
  const hiss = (c: AudioContext, type: BiquadFilterType, from: number, to: number, q: number, seconds: number, into: AudioNode) => {
    const s = c.createBufferSource(), f = c.createBiquadFilter(), t = c.currentTime; s.buffer = noise; s.loop = true;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + seconds);
    s.connect(f).connect(into); s.start(t, Math.random()); s.stop(t + seconds + 0.1);
  };

  return {
    get held() { return !closed && !muted && !!a && a.state !== "running"; },
    get state() { return closed ? "closed" : live() ? "playing" : "silent"; },
    unlock() {
      // Muted, nothing of ours claims the phone's sound.
      if (closed || muted || live()) return;
      if (!a) build();
      if (!a) return;
      void a.resume().catch(() => { /* still held */ });
      const s = a.createBufferSource(); s.buffer = a.createBuffer(1, 1, 22050); s.connect(a.destination); s.start();
    },
    setMuted(m) { muted = m; if (a && !closed) master.gain.setTargetAtTime(m ? 0 : 0.75, a.currentTime, 0.015); },
    boom(size = 1) {
      const c = live(); if (!c) return;
      tone(c, "sine", 120, 32, 1.1 * size, env(c, 0.95, 0.004, 1.1 * size));
      hiss(c, "lowpass", 900, 80, 0.5, 0.5, env(c, 0.6, 0.003, 0.4));
    },
    clang(force) {
      const c = live(); if (!c) return;
      // Struck iron: partials that belong to no note, kept low.
      for (const [f, k, d] of [[183, 0.3, 0.9], [297, 0.2, 0.7], [491, 0.14, 0.5], [743, 0.09, 0.32], [1130, 0.05, 0.16]] as const) tone(c, "sine", f * 1.01, f, d, env(c, k * (0.5 + force * 0.6), 0.002, d));
      hiss(c, "bandpass", 1500, 500, 0.8, 0.09, env(c, 0.7 * (0.5 + force * 0.5), 0.001, 0.08));
      tone(c, "sine", 95, 40, 0.35, env(c, 0.7 * force, 0.003, 0.35));
    },
    knock(force) {
      const c = live(); if (!c || c.currentTime - lastKnock < 0.022) return;
      lastKnock = c.currentTime;
      hiss(c, "bandpass", 420 + Math.random() * 500, 260, 3, 0.05, env(c, 0.12 + 0.5 * force, 0.001, 0.05));
    },
    roar(force, seconds) {
      const c = live(); if (!c) return;
      for (const [f, q, k] of [[420, 0.7, 0.3], [780, 0.9, 0.2], [1250, 1.2, 0.07]] as const) hiss(c, "bandpass", f, f * 0.8, q, seconds, env(c, k * force, seconds * 0.18, seconds * 0.8));
    },
    stamp() { const c = live(); if (!c) return; tone(c, "sine", 88, 42, 0.28, env(c, 0.7, 0.004, 0.26)); hiss(c, "lowpass", 300, 90, 0.6, 0.12, env(c, 0.4, 0.003, 0.1)); },
    clap() { const c = live(); if (!c) return; for (const f of [900, 1300]) hiss(c, "bandpass", f, f * 0.7, 1.1, 0.1, env(c, 0.36, 0.002, 0.09)); },
    rise(seconds) {
      const c = live(); if (!c || seconds < 0.1) return;
      const g = c.createGain(), t = c.currentTime; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.34, t + seconds); g.gain.linearRampToValueAtTime(0, t + seconds + 0.04); g.connect(dry);
      hiss(c, "bandpass", 160, 1500, 1.2, seconds, g); tone(c, "sawtooth", 36.7, 73.4, seconds * 2, g);
      setTimeout(() => g.disconnect(), seconds * 1000 + 80);
    },
    brass(big) {
      const c = live(); if (!c) return;
      const t = c.currentTime, long = big ? 3.2 : 1.8, f = c.createBiquadFilter(), g = c.createGain();
      f.type = "lowpass"; f.Q.value = 0.7; f.frequency.setValueAtTime(180, t); f.frequency.exponentialRampToValueAtTime(big ? 2100 : 1300, t + 0.09); f.frequency.exponentialRampToValueAtTime(260, t + long);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(big ? 0.13 : 0.08, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + long); f.connect(g).connect(dry);
      for (const n of big ? [73.42, 110, 146.83, 185, 220, 293.66] : [110, 146.83, 220]) for (const detune of [-7, 6]) { const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = n; o.detune.value = detune; o.connect(f); o.start(t); o.stop(t + long + 0.05); }
    },
    dispose() {
      if (closed) return;
      closed = true;
      if (armed) void armed.close().catch(() => { /* gone */ });
      if (a) { master.disconnect(); void a.close().catch(() => { /* gone */ }); session("auto"); }
    },
  };
}
