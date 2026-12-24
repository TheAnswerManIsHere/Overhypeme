/**
 * The edit: one clip plus the narrator, cut around the proof beat that was
 * found in the picture. Setup is trimmed and the payoff never is; a frozen end
 * is trimmed to a short hold; the engine's own sound sits under the narrator;
 * and every clip leaves at the same size, rate and loudness, filled to the frame
 * (a thin black bar would name an engine) and with its metadata stripped, so
 * nothing but the picture says which engine made it.
 */
import { HANDOVER, NARRATION_LEAD, placeNarration } from "./checks.mjs";
import { run } from "./arrive.mjs";

export const FPS = 24;
const HOLD = 0.6;
const AFTER_VOICE = 0.4;
/** The shortest run-up that still lets a viewer see where they are. */
const MIN_SETUP = 1;
const round = (n) => Math.round(n * 100) / 100;

/** The arithmetic of the cut, with no video in it. All `at` times are in the clip. */
export function planEdit({ clipSeconds, frozenTailSeconds, beats, briefProofAt, narrationSeconds, speechAt = null }) {
  if (beats.by !== "eye") throw new Error("the beats are only a suggestion; look at the contact sheet and mark them");
  const { proof, reaction } = beats;
  if (!(proof >= 0 && reaction > proof && reaction <= clipSeconds)) throw new Error(`the beats do not run in order inside the clip (proof ${proof} s, reaction ${reaction} s, clip ${clipSeconds} s)`);
  const spoken = speechAt !== null;

  // The run-up the brief asked for, and no more. The narrator may talk over the
  // action, so only a spoken line can ask for a longer one: the narrator has to
  // be finished before STAR speaks.
  const forHandover = spoken ? NARRATION_LEAD + narrationSeconds + HANDOVER - (speechAt - proof) : 0;
  const runUp = Math.max(MIN_SETUP, briefProofAt, forHandover);
  const from = round(Math.max(0, proof - runUp));

  const liveEnd = clipSeconds - frozenTailSeconds;
  let to = Math.min(clipSeconds, Math.max(liveEnd, reaction) + (frozenTailSeconds > 0 ? HOLD : 0));
  const voice = placeNarration({
    seconds: Infinity,
    proofAt: proof - from,
    narrationSeconds,
    spokenAt: spoken ? speechAt - from : null,
  });
  if (!voice.fits) throw new Error(`the narrator (${narrationSeconds} s) cannot finish before STAR speaks at ${speechAt} s`);
  // If the narrator is still going at the end, hold the last picture for them.
  const need = voice.end + AFTER_VOICE;
  if (to - from < need) to = Math.min(clipSeconds, from + need);
  const hold = round(Math.max(0, need - (to - from)));
  return {
    from, to: round(to), hold,
    seconds: round(to - from + hold),
    voiceAt: voice.start,
    beats: { setup: 0, proof: round(proof - from), reaction: round(reaction - from) },
  };
}

export function renderEdit({ clip, narration, plan, shape, hasSound, out }) {
  const [w, h] = shape === "9:16" ? [720, 1280] : [1280, 720];
  const len = plan.to - plan.from;
  const bed = hasSound ? `[0:a]atrim=${plan.from}:${plan.to},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${plan.seconds}[bed]` : `anullsrc=r=48000:cl=stereo,atrim=0:${plan.seconds}[bed]`;
  const graph = [
    `[0:v]trim=${plan.from}:${plan.to},setpts=PTS-STARTPTS,fps=${FPS},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,tpad=stop_mode=clone:stop_duration=${plan.hold}[v]`,
    bed,
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(plan.voiceAt * 1000)}:all=1,apad=whole_dur=${plan.seconds},asplit=2[voice][key]`,
    "[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=300[ducked]",
    `[ducked][voice]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:${plan.seconds}[a]`,
  ].join(";");
  run("ffmpeg", ["-v", "error", "-y", "-i", clip, "-i", narration, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-map_metadata", "-1", "-t", String(round(len + plan.hold)), "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-movflags", "+faststart", "-fflags", "+bitexact", out]);
}

/** One still per beat, for the page: a second into the setup, the proof and the reaction as marked. */
export function stills({ video, plan, outFor }) {
  const at = { setup: Math.min(0.5, plan.beats.proof / 2), proof: plan.beats.proof + 0.4, reaction: plan.beats.reaction + 0.4 };
  for (const [beat, t] of Object.entries(at)) {
    run("ffmpeg", ["-v", "error", "-y", "-ss", String(Math.min(t, plan.seconds - 0.1)), "-i", video, "-frames:v", "1", "-vf", "scale=360:-2", "-map_metadata", "-1", outFor(beat)]);
  }
}
