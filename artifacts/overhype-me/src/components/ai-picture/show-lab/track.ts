/**
 * @purpose The lab's generated music (prototype phase, #2046): one AI-made "thinking time" track per animation, driving bass from the first second. Each is levelled to the same quiet loudness, opens up as progress rises, and loops whole bars when the wait runs long. PROTOTYPE.
 * @subsystem visual-pipeline
 */

/** The level a track is brought to (RMS), so a loud master sits where the lab's own score does. */
const TARGET_RMS = 0.03;

export interface Track {
  /** The animation it was made for. */
  letter: string;
  url: string;
  /** Seconds into the file where the show begins: past a slow intro, on a bar line. */
  start: number;
  /** Seconds. A whole number of bars, joined where the recording matches itself. */
  loop: readonly [number, number];
}

/** One track per animation, all in the style of the one David scored 5 (now F's). Made on fal, 2026-12-22 and 23. */
export const TRACKS: readonly Track[] = [
  { letter: "A", url: "https://v3b.fal.media/files/b/0ab78598/OoIEZ1LmHYRRYfDiGLs0u_output.mp3", start: 0, loop: [21, 52.979] },
  { letter: "C", url: "https://v3b.fal.media/files/b/0ab78598/E444pinbzdw3RM0I1CjLM_output.mp3", start: 0, loop: [27.89, 51.428] },
  { letter: "D", url: "https://v3b.fal.media/files/b/0ab78598/ZPB7b07OUynXgndGMRZuo_output.mp3", start: 0, loop: [25.05, 48.276] },
  { letter: "E", url: "https://v3b.fal.media/files/b/0ab78598/WMgQVAHnYgdRcPt2fIyZk_output.mp3", start: 18, loop: [32.03, 56.03] },
  { letter: "F", url: "https://v3b.fal.media/files/b/0ab77fd5/s1GWHb4o-zFm_0b4otvOa_output.mp3", start: 0, loop: [26.85, 50.851] },
];

/** Where in the file the music is after `elapsed` seconds of show. */
export function playhead(elapsed: number, { start, loop: [from, to] }: Pick<Track, "start" | "loop">): number {
  const at = start + Math.max(0, elapsed);
  return at < to ? at : from + ((at - from) % (to - from));
}

const files = new Map<string, Promise<ArrayBuffer>>();
const decoded = new Map<string, Promise<AudioBuffer>>();

/** Fetch ahead of the first tap; decoding waits for the audio context. */
export function fetchAudio(url: string): Promise<ArrayBuffer> {
  let f = files.get(url);
  if (!f) {
    f = fetch(url).then((r) => { if (!r.ok) throw new Error(`audio ${r.status}`); return r.arrayBuffer(); });
    f.catch(() => files.delete(url));
    files.set(url, f);
  }
  return f;
}

export function loadTrack(a: AudioContext, t: Track): Promise<AudioBuffer> {
  let d = decoded.get(t.url);
  if (!d) {
    d = fetchAudio(t.url).then((bytes) => a.decodeAudioData(bytes.slice(0))).then(evenOut);
    d.catch(() => decoded.delete(t.url));
    decoded.set(t.url, d);
  }
  return d;
}

/** Bring the track to the target level, lifting quiet openings part of the way so the build is heard, not lost. */
function evenOut(b: AudioBuffer): AudioBuffer {
  const step = Math.round(b.sampleRate * 2), d0 = b.getChannelData(0);
  const levels: number[] = [];
  let total = 0;
  for (let i = 0; i < d0.length; i += step) {
    let sum = 0, n = 0;
    for (let j = i; j < Math.min(d0.length, i + step); j += 8) { sum += d0[j]! * d0[j]!; n++; }
    levels.push(sum / Math.max(1, n));
    total += sum / Math.max(1, n);
  }
  const mean = Math.sqrt(total / levels.length) || 1;
  const gains = levels.map((l) => (TARGET_RMS / mean) * Math.min(4, Math.max(0.6, Math.pow(mean / Math.max(1e-4, Math.sqrt(l)), 0.6))));
  for (let ch = 0; ch < b.numberOfChannels; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const x = Math.max(0, i / step - 0.5), k = Math.min(gains.length - 1, Math.floor(x));
      const next = gains[Math.min(gains.length - 1, k + 1)]!;
      d[i]! *= gains[k]! + (next - gains[k]!) * (x - Math.floor(x));
    }
  }
  return b;
}

export class TrackScore {
  private readonly out: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly source: AudioBufferSourceNode;

  constructor(private readonly a: AudioContext, out: AudioNode, buffer: AudioBuffer, track: Track, elapsed: number) {
    this.out = a.createGain();
    this.out.gain.setValueAtTime(0, a.currentTime);
    this.out.gain.linearRampToValueAtTime(1, a.currentTime + 0.4);
    this.tone = a.createBiquadFilter();
    this.tone.type = "lowpass"; this.tone.Q.value = 0.5; this.tone.frequency.value = 1400;
    this.source = a.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    [this.source.loopStart, this.source.loopEnd] = track.loop;
    this.source.connect(this.tone).connect(this.out).connect(out);
    this.source.start(0, playhead(elapsed, track));
  }

  /** A recording has its own arrangement; the picture's progress opens its tone from muffled to full. */
  update(progress: number, _t: number, _longWait: boolean): void {
    this.tone.frequency.setTargetAtTime(1400 * Math.pow(5, Math.min(1, progress)), this.a.currentTime, 0.4);
  }

  /** The harness fades everything once the picture is ready. */
  finish(): void {}

  dispose(): void {
    const now = this.a.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setTargetAtTime(0, now, 0.06);
    this.source.stop(now + 0.3);
    setTimeout(() => this.out.disconnect(), 400);
  }
}
