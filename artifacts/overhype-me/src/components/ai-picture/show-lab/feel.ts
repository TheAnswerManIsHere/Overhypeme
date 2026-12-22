/**
 * @purpose The lab's sound bus and haptics (prototype phase, #2046): one shared AudioContext kept quiet and dark, with separate music and effects inputs, a fade to silence when the picture is ready and a remembered mute; vibration where the browser has it, and on iPhone a real switch label laid over the show so each tap ticks. PROTOTYPE.
 * @subsystem visual-pipeline
 */

const MUTE_KEY = "overhype.showLab.muted";
/** The whole show's level: background music, not a soundtrack. */
const LOUDNESS = 0.6;

export interface SoundBus {
  audio: AudioContext;
  /** Samples connect here. */
  out: GainNode;
  /** The one effect allowed to be bright: electricity under a finger. */
  bright: AudioNode;
  /** The score connects here. */
  music: GainNode;
  /** Everything the show plays, after the end-of-show fade and before the mute. */
  show: GainNode;
  /** A show starts: full level again. */
  open(): void;
  /** The picture is ready: everything, music and effects alike, fades to silence and stays there. */
  fadeOut(seconds: number): void;
  muted: boolean;
  setMuted(m: boolean): void;
  /** Call from inside a tap: resumes the context if the browser suspended it. */
  unlock(): void;
}

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}

/**
 * iPhone Safari files Web Audio as "ambient" sound by default, and the ring/silent switch mutes
 * ambient sound. The show is meant to be heard (David, Q9/Q10), so the page declares itself a
 * player ("playback"), which plays through the switch, as a video would. Safari 16.4+.
 */
function declarePlayback() {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try { if (nav.audioSession) nav.audioSession.type = "playback"; } catch { /* older Safari: unchanged */ }
}

export function createSoundBus(): SoundBus {
  declarePlayback();
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audio = new Ctx({ latencyHint: "interactive" });
  // Effects are kept low and dark (David, version 2: nothing high-pitched, all of it subtle); the
  // music sits just above them. Both go through a gentle limiter, the end-of-show fade, then the mute.
  const out = audio.createGain(); out.gain.value = 0.3;
  const dark = audio.createBiquadFilter(); dark.type = "lowpass"; dark.frequency.value = 1500; dark.Q.value = 0.5;
  const music = audio.createGain(); music.gain.value = 0.5;
  const bright = audio.createBiquadFilter(); bright.type = "lowpass"; bright.frequency.value = 4000; bright.Q.value = 0.5;
  const comp = audio.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  const show = audio.createGain();
  const mute = audio.createGain();
  out.connect(dark).connect(comp); music.connect(comp); bright.connect(comp);
  comp.connect(show).connect(mute).connect(audio.destination);
  let muted = readMuted();
  mute.gain.value = muted ? 0 : LOUDNESS;
  return {
    audio,
    out,
    bright,
    music,
    show,
    open() {
      const t = audio.currentTime;
      show.gain.cancelScheduledValues(t);
      show.gain.setValueAtTime(1, t);
    },
    fadeOut(seconds) {
      const t = audio.currentTime;
      show.gain.cancelScheduledValues(t);
      show.gain.setValueAtTime(show.gain.value, t);
      show.gain.linearRampToValueAtTime(0, t + seconds);
    },
    get muted() { return muted; },
    setMuted(m) {
      muted = m;
      try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* private mode: not remembered */ }
      mute.gain.setTargetAtTime(m ? 0 : LOUDNESS, audio.currentTime, 0.05);
    },
    unlock() {
      declarePlayback();
      if (audio.state !== "running") void audio.resume();
      // iOS also wants a sound started inside the gesture.
      const b = audio.createBuffer(1, 1, 22050), s = audio.createBufferSource();
      s.buffer = b; s.connect(audio.destination); s.start();
    },
  };
}

/**
 * Haptics. Android: navigator.vibrate. iPhone Safari has no vibrate; its only web haptic is the
 * tick of an `<input type=checkbox switch>`, and since iOS 26.5 that plays only when a real finger
 * taps the switch or its label (scripted clicks, versions 1 and 2, are ignored). So on iPhone the
 * show's touch surface *is* such a label: every tap on it ticks, natively, and nothing else can.
 */
export interface Haptics {
  haptic(p: number | number[]): void;
  /** The iPhone touch surface to lay over the show, or null where vibrate exists. */
  surface: HTMLElement | null;
  kind: "vibrate" | "tap" | "none";
}

export function createHaptics(): Haptics {
  const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
  if (typeof nav.vibrate === "function") {
    let last = 0;
    return {
      kind: "vibrate",
      surface: null,
      haptic(p) {
        const t = performance.now();
        if (t - last < 60) return;
        last = t;
        try { nav.vibrate!(p); } catch { /* blocked before a gesture */ }
      },
    };
  }
  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = "lab-haptic-switch";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  input.style.cssText = "position:absolute;left:0;top:0;opacity:0;pointer-events:none";
  const label = document.createElement("label");
  label.htmlFor = input.id;
  label.setAttribute("aria-hidden", "true");
  label.style.cssText = "position:absolute;inset:0;z-index:1;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none";
  const surface = document.createElement("div");
  surface.append(input, label);
  const supported = "switch" in input;
  return { kind: supported ? "tap" : "none", surface: supported ? surface : null, haptic() { /* only a finger can tick */ } };
}
