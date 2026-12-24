/**
 * @purpose One mounted show's sound (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): its music, its touch effects and the electricity, kept quiet and dark, joined at the right place however late it starts, faded to silence when the picture is ready and never started again after that. It exists only while the member has sound on, so a muted member's own music is left alone.
 * @subsystem visual-pipeline
 */
import type { SoundPort } from "./types";
import type { Recording } from "./roster";

const MUTE_KEY = "overhype.drawingShow.muted";
/** The whole show's level: background music, not a soundtrack. */
const LOUDNESS = 0.6;
/** The recordings are mastered at RMS 0.12; this sits them at the level David approved in the lab. */
const MUSIC_LEVEL = 0.125;
/** How bright the electricity is let through, in Hz: the only bright sound in the show. */
const ELECTRIC_TONE = 4000;
/** A quick tap still gets a whole snap, as long as its lightning shows. */
const ZAP_SNAP_S = 0.3;
/** A browser that will allow sound does so within this; after it, the member is asked for a tap. */
const GRACE_MS = 400;
/** Seconds from ready to silence. */
const FADE_OUT_S = 3.2;

export function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}
export function rememberMuted(muted: boolean): void {
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* storage refused: not remembered */ }
}

/** Where in the recording the music is after `elapsed` seconds of the wait. */
export function playhead(elapsed: number, [from, to]: Recording["loop"]): number {
  const at = Math.max(0, elapsed);
  return at < to ? at : from + ((at - from) % (to - from));
}

/**
 * iPhone Safari files Web Audio as "ambient", which the ring/silent switch mutes. The show is meant
 * to be heard (David, Q9/Q10), so while it plays the page is a player, as a video would be.
 */
export function claimPlayback(on: boolean): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try { if (nav.audioSession) nav.audioSession.type = on ? "playback" : "auto"; } catch { /* older Safari: unchanged */ }
}

/** A new Web Audio session, or null where the browser has none or refuses one. */
export function openAudio(): AudioContext | null {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  try { return Ctx ? new Ctx({ latencyHint: "interactive" }) : null; } catch { return null; }
}
/** An iPhone wants a sound started inside the tap that allows it: one silent sample. */
export function startSilently(a: AudioContext): void {
  const s = a.createBufferSource();
  s.buffer = a.createBuffer(1, 1, 22050); s.connect(a.destination); s.start();
}

export interface ShowSound {
  /** What a show plays its effects into; null while the browser holds the sound, and once it is over. */
  readonly port: SoundPort | null;
  /** Whether the browser is holding it until the member taps. */
  readonly needsTap: boolean;
  /** Call inside a tap: starts the sound if the browser was holding it. */
  unlock(): void;
  /** The picture's progress opens the music's tone from muffled to full. */
  update(progress: number): void;
  zap(touching: boolean): void;
  /** The page was hidden or shown. */
  setHidden(hidden: boolean): void;
  /** The picture is ready: everything fades to silence and stays there. */
  finish(): void;
  dispose(): void;
}

/** Start a show's sound, or null where the browser has none. `elapsed` is the wait so far, in seconds. */
export function startSound(recording: Recording, elapsed: () => number, onChange: () => void): ShowSound | null {
  claimPlayback(true);
  const a = openAudio();
  if (!a) { claimPlayback(false); return null; }

  // Effects are low and dark (nothing high-pitched, all of it subtle), the music just above them.
  const out = a.createGain(); out.gain.value = 0.3;
  const dark = a.createBiquadFilter(); dark.type = "lowpass"; dark.frequency.value = 1500; dark.Q.value = 0.5;
  const music = a.createGain(); music.gain.value = MUSIC_LEVEL;
  const tone = a.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 1400; tone.Q.value = 0.5;
  // The copy of the music with electricity in it plays in step and silent, and a finger blends over to it.
  const electric = a.createGain(); electric.gain.value = 0;
  const bright = a.createBiquadFilter(); bright.type = "lowpass"; bright.frequency.value = ELECTRIC_TONE; bright.Q.value = 0.5;
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  const master = a.createGain(); master.gain.value = LOUDNESS;
  out.connect(dark).connect(comp);
  tone.connect(music).connect(comp);
  bright.connect(electric).connect(comp);
  comp.connect(master).connect(a.destination);

  let port: SoundPort | null = { audio: a, out };
  let over = false;
  let hidden = false;
  let buffer: AudioBuffer | null = null;
  /** When the music started, on the audio clock, and where in the wait that was. */
  let began: { at: number; elapsed: number } | null = null;
  let electricBuffer: AudioBuffer | null = null;
  let electricPlaying = false;
  let opened = -1;
  let lastTouch = -10;
  let zapping = false;
  let closing: ReturnType<typeof setTimeout> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined = setTimeout(() => { grace = undefined; onChange(); }, GRACE_MS);

  const start = (b: AudioBuffer, into: AudioNode, at: number) => {
    const s = a.createBufferSource();
    s.buffer = b; s.loop = true; [s.loopStart, s.loopEnd] = recording.loop;
    s.connect(into);
    s.start(a.currentTime, at);
  };
  /** The music alone, or the copy with electricity in it. */
  const blend = (on: boolean, seconds: number) => {
    const now = a.currentTime;
    for (const [g, level] of [[electric, on ? MUSIC_LEVEL : 0], [music, on ? 0 : MUSIC_LEVEL]] as const) {
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(level, now, seconds);
    }
  };
  /** Joins where it would have been: only once there is a recording and the browser lets it be heard. */
  const play = () => {
    if (over || a.state !== "running") return;
    if (!began && buffer) {
      began = { at: a.currentTime, elapsed: elapsed() };
      music.gain.value = 0;
      blend(false, 0.15);
      start(buffer, tone, playhead(began.elapsed, recording.loop));
    }
    if (began && electricBuffer && !electricPlaying) {
      electricPlaying = true;
      start(electricBuffer, bright, playhead(began.elapsed + a.currentTime - began.at, recording.loop));
      if (zapping) blend(true, 0.012);
    }
  };
  const load = (url: string) => fetch(url)
    .then((r) => { if (!r.ok) throw new Error(`recording ${r.status}`); return r.arrayBuffer(); })
    .then((bytes) => (over ? null : a.decodeAudioData(bytes)));
  const resume = () => { if (!over && !hidden && a.state !== "running") void a.resume().catch(() => { /* held until a tap */ }); };
  const close = () => {
    clearTimeout(closing);
    clearTimeout(grace);
    over = true;
    if (!port) return;
    port = null;
    buffer = electricBuffer = null; // tens of megabytes, and never needed again
    if (a.state !== "closed") void a.close().catch(() => { /* already gone */ });
    claimPlayback(false);
  };

  a.onstatechange = () => { play(); onChange(); };
  void load(recording.url)
    .then((b) => {
      buffer = b; play();
      // Second, so it never slows the music.
      if (over || !recording.electric) return;
      return load(recording.electric).then((e) => { electricBuffer = e; play(); });
    })
    .catch(() => { /* no music: the show and its touch sounds go on */ });
  resume();

  return {
    // Nothing to play into while the browser holds the sound: its clock stands still, so everything queued would sound at once.
    get port() { return a.state === "running" ? port : null; },
    get needsTap() { return !over && !hidden && grace === undefined && a.state !== "running"; },
    unlock() {
      if (over || hidden || a.state === "running") return;
      resume();
      startSilently(a);
    },
    update(progress) {
      // Called every frame; a step this small cannot be heard.
      if (over || Math.abs(progress - opened) < 0.002) return;
      opened = progress;
      const open = 1400 * Math.pow(5, Math.min(1, progress));
      tone.frequency.setTargetAtTime(open, a.currentTime, 0.4);
      bright.frequency.setTargetAtTime(Math.max(ELECTRIC_TONE, open), a.currentTime, 0.4);
    },
    zap(touching) {
      const now = a.currentTime;
      const live = !over && a.state === "running";
      if (touching && live) lastTouch = now;
      const on = live && (touching || now - lastTouch < ZAP_SNAP_S);
      if (on === zapping) return;
      zapping = on;
      if (electricPlaying) blend(on, on ? 0.012 : 0.05);
    },
    setHidden(h) {
      hidden = h;
      if (!port) return;
      if (over) { if (h) close(); return; }
      if (h) void a.suspend().catch(() => { /* already gone */ }); else resume();
    },
    finish() {
      if (over) return;
      // Out of sight there is nothing to fade, and coming back must not start it again.
      if (hidden) { close(); return; }
      over = true;
      const t = a.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + FADE_OUT_S);
      closing = setTimeout(close, FADE_OUT_S * 1000 + 100);
    },
    dispose() {
      if (!port) return;
      a.onstatechange = null;
      over = true;
      // A blink of a fade, so stopping never clicks.
      master.gain.cancelScheduledValues(a.currentTime);
      master.gain.setTargetAtTime(0, a.currentTime, 0.02);
      clearTimeout(closing);
      clearTimeout(grace);
      port = null;
      claimPlayback(false);
      setTimeout(() => { if (a.state !== "closed") void a.close().catch(() => { /* already gone */ }); }, 120);
    },
  };
}
