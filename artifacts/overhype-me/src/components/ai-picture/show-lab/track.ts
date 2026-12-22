/**
 * @purpose The lab's generated music (prototype phase, #2046): AI-made "thinking time" tracks auditioned in place of the synthesised score. Each is levelled to the same quiet loudness, opens up as progress rises, and loops its full section on whole bars when the wait runs long. PROTOTYPE.
 * @subsystem visual-pipeline
 */

/** The level a track is brought to (RMS), so a loud master sits where the lab's own score does. */
const TARGET_RMS = 0.03;

export interface Track {
  id: string;
  url: string;
  /** Seconds. A whole number of bars, joined where the music matches itself. */
  loop: readonly [number, number];
}

/** Generated on fal, 2026-12-22; every one is 120 BPM (2 s bars). Which model made which is in questions.json. */
export const TRACKS: readonly Track[] = [
  { id: "1", url: "https://v3b.fal.media/files/b/0ab77fd2/1tTwgmP-6Mj_TRENCAk-0_music_generated.mp3", loop: [37.38, 53.38] },
  { id: "2", url: "https://v3b.fal.media/files/b/0ab77fd5/HEOBSAj5dpnI5Igz3sVAt_output.mp3", loop: [35.02, 51.02] },
  { id: "3", url: "https://v3b.fal.media/files/b/0ab77fd5/s1GWHb4o-zFm_0b4otvOa_output.mp3", loop: [27.35, 51.35] },
  { id: "4", url: "https://v3b.fal.media/files/b/0ab77fd3/dmD5HWJErXCMxuAy182YO_tmppsxm46dd.m4a", loop: [30.86, 46.86] },
];

/** Where in the file the music is after `elapsed` seconds of show. */
export function playhead(elapsed: number, [from, to]: readonly [number, number]): number {
  return elapsed < to ? Math.max(0, elapsed) : from + ((elapsed - from) % (to - from));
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

  constructor(private readonly a: AudioContext, out: AudioNode, buffer: AudioBuffer, loop: readonly [number, number], elapsed: number) {
    this.out = a.createGain();
    this.out.gain.setValueAtTime(0, a.currentTime);
    this.out.gain.linearRampToValueAtTime(1, a.currentTime + 0.4);
    this.tone = a.createBiquadFilter();
    this.tone.type = "lowpass"; this.tone.Q.value = 0.5; this.tone.frequency.value = 1400;
    this.source = a.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    [this.source.loopStart, this.source.loopEnd] = loop;
    this.source.connect(this.tone).connect(this.out).connect(out);
    this.source.start(0, playhead(elapsed, loop));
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
