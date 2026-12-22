/**
 * @purpose Plays a music file David picked on his own device in place of the lab's score (prototype phase, #2046), looped, levelled to the same quiet loudness and mixed under the same effects. The file is never uploaded or stored. PROTOTYPE.
 * @subsystem visual-pipeline
 */

/** The level a track is brought to (RMS), so a loud master sits where the lab's own score does. */
const TARGET_RMS = 0.03;

export async function decodeTrack(a: AudioContext, file: File): Promise<AudioBuffer> {
  return a.decodeAudioData(await file.arrayBuffer());
}

function rms(b: AudioBuffer): number {
  const d = b.getChannelData(0);
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { sum += d[i]! * d[i]!; n++; }
  return Math.sqrt(sum / Math.max(1, n));
}

export class TrackScore {
  private readonly out: GainNode;
  private readonly source: AudioBufferSourceNode;

  constructor(private readonly a: AudioContext, out: AudioNode, buffer: AudioBuffer) {
    this.out = a.createGain();
    const level = Math.min(4, TARGET_RMS / Math.max(0.001, rms(buffer)));
    this.out.gain.setValueAtTime(0, a.currentTime);
    this.out.gain.linearRampToValueAtTime(level, a.currentTime + 0.4);
    this.source = a.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    this.source.connect(this.out).connect(out);
    this.source.start();
  }

  /** A recording plays on its own; only the synthesised score follows progress. */
  update(_progress: number, _t: number, _longWait: boolean): void {}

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
