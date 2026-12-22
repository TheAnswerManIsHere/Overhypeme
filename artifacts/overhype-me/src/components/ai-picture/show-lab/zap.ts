/**
 * @purpose The electricity under a finger (prototype phase, #2046): a looping arc recording heard only while a show's lightning is reaching for a touch, silent otherwise. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import { fetchAudio } from "./track";

export const ZAP_URL = "https://v3b.fal.media/files/b/0ab77fd2/xVLb2IQbcdiIPbEUCJ_qe_sound_effect.mp3";
/** The recording is a loud master (RMS about 0.34); this sits it just above the music. */
const LEVEL = 0.12;
/** A quick tap still gets a whole snap, as long as its lightning shows. */
const SNAP_S = 0.3;

export class Zap {
  private readonly gain: GainNode;
  private source: AudioBufferSourceNode | null = null;
  private lastOn = -10;
  private on = false;

  constructor(private readonly a: AudioContext, out: AudioNode) {
    this.gain = a.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    void fetchAudio(ZAP_URL).then((b) => a.decodeAudioData(b.slice(0))).then((buffer) => {
      this.source = a.createBufferSource();
      this.source.buffer = buffer;
      this.source.loop = true;
      this.source.connect(this.gain);
      this.source.start();
    }).catch(() => { /* no electricity: the lightning is silent */ });
  }

  /** Call every frame with whether a finger is drawing lightning. */
  set(touching: boolean): void {
    const now = this.a.currentTime;
    if (touching) this.lastOn = now;
    const on = touching || now - this.lastOn < SNAP_S;
    if (on === this.on) return;
    this.on = on;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(on ? LEVEL : 0, now, on ? 0.012 : 0.05);
  }

  /** Off at once, for a new show. */
  stop(): void {
    this.lastOn = -10;
    this.set(false);
  }
}
