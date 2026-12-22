/**
 * @purpose The lab's sound bus and haptics (prototype phase, #2046): one shared AudioContext with a master gain and a remembered mute, vibration where the browser has it, and the iPhone switch-tick experiment. PROTOTYPE.
 * @subsystem visual-pipeline
 */

const MUTE_KEY = "overhype.showLab.muted";

export interface SoundBus {
  audio: AudioContext;
  /** Samples connect here. */
  out: GainNode;
  muted: boolean;
  setMuted(m: boolean): void;
  /** Call from inside a tap: resumes the context if the browser suspended it. */
  unlock(): void;
}

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}

export function createSoundBus(): SoundBus {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audio = new Ctx({ latencyHint: "interactive" });
  // Samples feed `out`; a gentle limiter, then the mute.
  const out = audio.createGain();
  const comp = audio.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  const mute = audio.createGain();
  out.connect(comp).connect(mute).connect(audio.destination);
  let muted = readMuted();
  mute.gain.value = muted ? 0 : 0.9;
  return {
    audio,
    out,
    get muted() { return muted; },
    setMuted(m) {
      muted = m;
      try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* private mode: not remembered */ }
      mute.gain.setTargetAtTime(m ? 0 : 0.9, audio.currentTime, 0.05);
    },
    unlock() {
      if (audio.state !== "running") void audio.resume();
      // iOS also wants a sound started inside the gesture.
      const b = audio.createBuffer(1, 1, 22050), s = audio.createBufferSource();
      s.buffer = b; s.connect(audio.destination); s.start();
    },
  };
}

/**
 * Haptics. Android: navigator.vibrate. iPhone Safari has no vibrate; Safari 18+
 * gives a system tick when an `<input type=checkbox switch>` is toggled, which is
 * tried by clicking a hidden one's label — whether a scripted click ticks is the
 * experiment David reports on.
 */
export function createHaptics(): { haptic(p: number | number[]): void; kind: "vibrate" | "switch" | "none" } {
  const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
  if (typeof nav.vibrate === "function") {
    let last = 0;
    return {
      kind: "vibrate",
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
  input.setAttribute("switch", "");
  const label = document.createElement("label");
  label.setAttribute("aria-hidden", "true");
  label.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
  label.appendChild(input);
  document.body.appendChild(label);
  const supported = "switch" in input || /iP(hone|ad)/.test(navigator.userAgent);
  let last = 0;
  return {
    kind: supported ? "switch" : "none",
    haptic() {
      if (!supported) return;
      const t = performance.now();
      if (t - last < 90) return;
      last = t;
      label.click();
    },
  };
}
