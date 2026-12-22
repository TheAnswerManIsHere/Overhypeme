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
      declarePlayback();
      if (audio.state !== "running") void audio.resume();
      // iOS also wants a sound started inside the gesture.
      const b = audio.createBuffer(1, 1, 22050), s = audio.createBufferSource();
      s.buffer = b; s.connect(audio.destination); s.start();
    },
  };
}

/**
 * Haptics. Android: navigator.vibrate. iPhone Safari has no vibrate; Safari 18+ ticks when an
 * `<input type=checkbox switch>` is toggled by its linked label, but only from inside a tap. So on
 * iPhone a request ticks at once while the page holds a fresh tap (userActivation), and otherwise
 * waits for the next finger lifting off the show (`release`, called from the lab's pointerup).
 */
export interface Haptics {
  haptic(p: number | number[]): void;
  /** Call from a pointerup/click handler on the show: a tap's release is felt, and any waiting request is spent. */
  release(): void;
  kind: "vibrate" | "switch" | "none";
}

export function createHaptics(): Haptics {
  const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean; userActivation?: { isActive: boolean } };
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
      release() { /* vibrate needs no gesture once the page has had one */ },
    };
  }
  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = "lab-haptic-switch";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  const label = document.createElement("label");
  label.htmlFor = input.id;
  label.setAttribute("aria-hidden", "true");
  // On the page (not off-screen), but invisible and untouchable.
  label.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1";
  input.style.cssText = "margin:0;width:1px;height:1px";
  document.body.append(input, label);
  input.style.position = "fixed"; input.style.left = "0"; input.style.top = "0"; input.style.opacity = "0.01"; input.style.pointerEvents = "none"; input.style.zIndex = "-1";
  const supported = "switch" in input || /iP(hone|ad)/.test(navigator.userAgent);
  let last = 0;
  let pending = false;
  const tick = () => {
    const t = performance.now();
    if (t - last < 70) return;
    last = t;
    label.click();
  };
  return {
    kind: supported ? "switch" : "none",
    haptic() {
      if (!supported) return;
      if (nav.userActivation?.isActive) tick();
      else pending = true;
    },
    release() {
      if (!supported) return;
      pending = false;
      tick();
    },
  };
}
