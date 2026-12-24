/**
 * What came back, measured rather than believed: the real frame rate once
 * repeated frames are taken out, where it cut, and how much of the end is
 * frozen. Also the contact sheet the proof beat is picked from, by eye.
 *
 * It does not judge the clip. It cannot tell a wrong face, an invented voice or
 * a gag that did not land.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const W = 160;
const H = 90;
/** Colour, not grey: two shots of equal brightness still have a cut between them. */
const CHANNELS = 3;
const BLOCKS_X = 16;
const BLOCKS_Y = 9;
/** Below this, on a 0-255 scale, no part of the picture moved. */
const STILL = 0.6;
/** A frozen picture still twitches once when the encoder refreshes it. */
const REFRESH = 4;
/** A jump in the whole picture this large, and this far above its neighbours, is a cut. */
const CUT = 18;
const CUT_RATIO = 4;

const round = (n, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

export function run(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"], ...opts });
  } catch (err) {
    throw new Error(`${cmd} failed: ${String(err.stderr ?? err.message).trim().split("\n").slice(-3).join(" | ")}`);
  }
}

export function probe(file) {
  const info = JSON.parse(run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const v = info.streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error(`${file} has no picture`);
  const [a, b] = v.avg_frame_rate.split("/").map(Number);
  return { width: v.width, height: v.height, fps: a / (b || 1), seconds: Number(v.duration ?? info.format.duration), hasSound: info.streams.some((s) => s.codec_type === "audio") };
}

/**
 * How much each frame differs from the one before: `peak` is the most-changed
 * block (so one small moving hand counts), `whole` is the picture's average.
 */
export function frameChanges(file) {
  const raw = run("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-fps_mode", "passthrough", "-vf", `scale=${W}:${H},format=rgb24`, "-f", "rawvideo", "-"]);
  const size = W * H * CHANNELS;
  const frames = Math.floor(raw.length / size);
  const changes = [];
  const bw = W / BLOCKS_X;
  const bh = H / BLOCKS_Y;
  for (let n = 1; n < frames; n++) {
    const blocks = new Float64Array(BLOCKS_X * BLOCKS_Y);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const block = Math.floor(y / bh) * BLOCKS_X + Math.floor(x / bw);
        const i = n * size + (y * W + x) * CHANNELS;
        for (let c = 0; c < CHANNELS; c++) blocks[block] += Math.abs(raw[i + c] - raw[i + c - size]);
      }
    }
    const each = blocks.map((b) => b / (bw * bh * CHANNELS));
    changes.push({ peak: Math.max(...each), whole: each.reduce((a, b) => a + b, 0) / each.length });
  }
  return changes;
}

/** Pure arithmetic over the frame changes, so it can be tested without a video. */
export function analyse(changes, fps) {
  const frames = changes.length + 1;
  const still = (i) => i >= 0 && changes[i].peak < STILL;
  let end = changes.length;
  while (still(end - 1) || (end < changes.length && end > 0 && changes[end - 1].peak < REFRESH && still(end - 2) && still(end - 3))) end--;
  const tail = changes.length - end;
  const live = changes.slice(0, end);
  // A still frame is a repeat only when the picture is moving on both sides of
  // it; a run of still frames is the scene holding still, not a dropped rate.
  let repeats = 0;
  for (let i = 1; i < live.length - 1; i++) {
    if (live[i].peak < STILL && live[i - 1].peak >= STILL && live[i + 1].peak >= STILL) repeats++;
  }
  const cuts = [];
  live.forEach((c, i) => {
    const near = Math.max(live[i - 1]?.whole ?? 0, live[i + 1]?.whole ?? 0, 0.5);
    if (c.whole >= CUT && c.whole >= near * CUT_RATIO) cuts.push(round((i + 1) / fps));
  });
  return {
    frames,
    fps: round(fps),
    repeatedFrames: repeats,
    realFps: round(fps * (1 - repeats / Math.max(1, live.length))),
    frozenTailSeconds: round(tail / fps),
    cuts,
  };
}

/** Did it cut as written: each planned cut against the nearest real one. */
export function compareCuts(planned, actual) {
  const left = [...actual];
  const matched = planned.map((want) => {
    let best = -1;
    left.forEach((c, i) => { if (Math.abs(c - want) <= 1.5 && (best < 0 || Math.abs(c - want) < Math.abs(left[best] - want))) best = i; });
    return best < 0 ? { want, got: null } : { want, got: left.splice(best, 1)[0] };
  });
  return {
    matched: matched.map((m) => ({ ...m, off: m.got === null ? null : round(m.got - m.want) })),
    extra: left,
    asWritten: left.length === 0 && matched.every((m) => m.got !== null),
  };
}

/**
 * Where to look first for the proof beat: the strongest motion inside the
 * window the brief gives it, a second either side. A suggestion only; `edit`
 * refuses it until someone has looked at the contact sheet and marked the beat.
 */
export function suggestProof(changes, fps, [from, to]) {
  let best = null;
  changes.forEach((c, i) => {
    const t = (i + 1) / fps;
    if (t >= from - 1 && t <= to + 1 && c.whole < CUT && (best === null || c.peak > best.peak)) best = { peak: c.peak, t };
  });
  return best ? round(best.t) : null;
}

/** Two stills a second, each stamped with its time. */
export function contactSheet(file, out, seconds) {
  const cols = 5;
  const rows = Math.ceil((seconds * 2) / cols);
  run("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `drawtext=text='%{pts\\:flt}':x=8:y=8:fontsize=h/12:fontcolor=white:box=1:boxcolor=black@0.7,fps=2,scale=320:-2,tile=${cols}x${rows}`, "-frames:v", "1", out]);
}

export function arrive(file, gag) {
  const info = probe(file);
  const changes = frameChanges(file);
  const found = analyse(changes, info.fps);
  const planned = gag.brief.beats.filter((b, i) => i > 0 && b.cut).map((b) => b.at[0]);
  const proof = gag.brief.beats.find((b) => b.role === "proof");
  return {
    ...info,
    ...found,
    seconds: round(info.seconds),
    overrunSeconds: round(info.seconds - gag.brief.seconds),
    cutCheck: compareCuts(planned, found.cuts),
    suggestedProof: suggestProof(changes, info.fps, proof.at),
  };
}

export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

export const soundSeconds = (file) => Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());
