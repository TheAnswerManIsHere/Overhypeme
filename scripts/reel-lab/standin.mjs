/**
 * Stand-in clips for a dry run: plain coloured shapes on the brief's own
 * timing, one per planned clip, each with a fault put in on purpose. Because the
 * fault is known, the dry run can check that the arrival step measures it.
 * They show nothing about any engine.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shotsOf } from "./compile.mjs";
import { run, soundSeconds } from "./arrive.mjs";

const W = 320;
const H = 180;
const COLOURS = [[46, 74, 98], [150, 92, 60], [70, 110, 74], [120, 70, 110], [190, 180, 160]];

/** What is wrong with each engine's stand-in. */
export const FAULTS = {
  muse2: { fps: 30, repeatEvery: 5, says: "every fifth frame is a repeat" },
  happywan: { fps: 24, frozen: 1, says: "the last second is frozen" },
  h3turbo: { fps: 24, late: 0.5, says: "everything lands half a second late" },
  magi2: { fps: 24, extraCutBefore: 1, says: "one cut that was not asked for" },
  kling4: { fps: 24, says: "nothing" },
  kling45: { fps: 24, says: "nothing" },
};

export function makeStandIn({ gag, engineId, label, out }) {
  const { brief } = gag;
  const fault = FAULTS[engineId];
  const late = fault.late ?? 0;
  const seconds = brief.seconds + late;
  const frames = Math.round(seconds * fault.fps);
  const live = frames - Math.round((fault.frozen ?? 0) * fault.fps);
  const proof = brief.beats.find((b) => b.role === "proof").at[0];
  const starts = shotsOf(brief).slice(1).map((s) => s.start);
  if (fault.extraCutBefore) starts.push(brief.seconds - fault.extraCutBefore);
  starts.sort((a, b) => a - b);

  const [w, h] = brief.shape === "9:16" ? [H, W] : [W, H];
  const raw = Buffer.alloc(w * h * 3 * frames);
  let shown = 0;
  for (let n = 0; n < frames; n++) {
    const repeat = fault.repeatEvery && n > 0 && n % fault.repeatEvery === fault.repeatEvery - 1;
    if (!repeat && n < live) shown = n / fault.fps - late;
    const colour = COLOURS[starts.filter((s) => shown >= s - 1e-6).length % COLOURS.length];
    const speed = shown >= proof && shown < proof + 0.5 ? 220 : 60;
    const x0 = Math.floor((((shown + late) * speed) % (w - 40)) + 0);
    const y0 = Math.floor(h / 2);
    const at = n * w * h * 3;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const on = x >= x0 && x < x0 + 36 && y >= y0 && y < y0 + 36;
        const i = at + (y * w + x) * 3;
        for (let c = 0; c < 3; c++) raw[i + c] = on ? 240 : colour[c];
      }
    }
  }

  const dir = mkdtempSync(join(tmpdir(), "reel-standin-"));
  try {
    const draws = [`drawtext=text='${label} - stand-in':x=8:y=8:fontsize=13:fontcolor=white`];
    brief.beats.forEach((beat, i) => {
      const file = join(dir, `beat${i}.txt`);
      writeFileSync(file, beat.role);
      draws.push(`drawtext=textfile=${file}:x=8:y=28:fontsize=22:fontcolor=white:enable='between(t,${beat.at[0] + late},${beat.at[1] + late - 0.001})'`);
    });
    const done = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-r", String(fault.fps), "-i", "-", "-f", "lavfi", "-i", `sine=frequency=220:sample_rate=48000:duration=${seconds}`, "-vf", draws.join(","), "-af", "volume=0.15", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out], { input: raw, maxBuffer: 1 << 26 });
    if (done.status !== 0) throw new Error(`could not make the stand-in: ${done.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { late, proofAt: proof + late, reactionAt: brief.beats.find((b) => b.role === "reaction").at[0] + late, speechAt: brief.speech[0] ? brief.speech[0].from + late : null };
}

/** A robot voice, so the narration has a real length to be placed by. */
export function standInVoice(words, out) {
  const dir = mkdtempSync(join(tmpdir(), "reel-voice-"));
  try {
    const file = join(dir, "words.txt");
    writeFileSync(file, words);
    run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `flite=textfile=${file}:voice=slt`, "-ar", "48000", out]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return soundSeconds(out);
}

/** Compare what arrival measured with the fault that was put in. */
export function checkMeasured(engineId, gag, found) {
  const fault = FAULTS[engineId];
  const wrong = [];
  const near = (what, got, want, by) => { if (Math.abs(got - want) > by) wrong.push(`${what} measured ${got}, put in ${want}`); };
  near("real frame rate", found.realFps, fault.repeatEvery ? fault.fps * (1 - 1 / fault.repeatEvery) : fault.fps, 0.6);
  near("frozen end", found.frozenTailSeconds, fault.frozen ?? 0, 0.15);
  near("overrun", found.overrunSeconds, fault.late ?? 0, 0.1);
  near("extra cuts", found.cutCheck.extra.length, fault.extraCutBefore ? 1 : 0, 0);
  for (const m of found.cutCheck.matched) {
    if (m.got === null) wrong.push(`the cut at ${m.want} s was not found`);
    else near(`cut at ${m.want} s, offset`, m.off, fault.late ?? 0, 0.1);
  }
  return wrong;
}
