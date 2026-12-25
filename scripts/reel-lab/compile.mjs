/**
 * Director's brief → one engine's request.
 *
 * The brief says what happens; this says it the way one engine reads best.
 * Every engine gets the same facts in the same order of importance, so a
 * difference between clips is the engine's and not the prompt's. The layouts
 * are `timeline`, `prose`, `shotlist` and `h3` (see each engine's `reads`).
 */
import { createHash } from "node:crypto";
import { STARS } from "./gags.mjs";

const num = (n) => String(Math.round(n * 100) / 100);

/** STAR and pronoun tokens → words. STAR becomes a name, so "the man" can never mean two people. */
export function fill(text, star) {
  const s = STARS[star];
  return text.replace(/\bSTAR\b/g, s.name).replace(/\{(\w+)\}/g, (_, k) => {
    if (!(k in s)) throw new Error(`unknown token {${k}} in "${text.slice(0, 60)}"`);
    return s[k];
  });
}

/** Beats grouped into shots: a beat with `cut` opens a new one. */
export function shotsOf(brief) {
  const shots = [];
  for (const beat of brief.beats) {
    if (shots.length === 0 || beat.cut) shots.push({ start: beat.at[0], framing: beat.cut ?? brief.camera.framing, beats: [] });
    shots.at(-1).beats.push(beat);
    shots.at(-1).end = beat.at[1];
  }
  return shots;
}

/** The engine's name for a second photo: `@Image1` → `@Image2`. */
const secondRef = (engine) => engine.ref.replace("1", "2");

function parts(gag, star, engine, face) {
  const { brief } = gag;
  const s = STARS[star];
  const f = (t) => fill(t, star);
  const shots = shotsOf(brief);
  const cuts = shots.slice(1).map((shot) => shot.start);
  const body = star === "cat" ? "face, fur and markings" : "face, hair and build";
  const bound = face
    ? `${s.name} is the ${s.noun} in ${engine.ref} and ${secondRef(engine)}. ${secondRef(engine)} is a close view of ${s.their} face: match that face exactly in every shot. Take ${s.their} hair and build from ${engine.ref}. Ignore the photos' clothes`
    : `${s.name} is the ${s.noun} in ${engine.ref}. Take ${s.their} ${brief.physique ? "face and hair" : body} from that photo and keep them the same throughout. Ignore the photo's clothes`;
  return {
    brief, f, shots, cuts,
    bind: `${bound}, pose and background.${star === "cat" ? "" : ` Here ${s.name} wears ${f(brief.wardrobe)}.`}`,
    takes: cuts.length === 0
      ? "One continuous take with no cuts."
      : `${shots.length} shots, with ${cuts.length === 1 ? "one hard cut" : "hard cuts"} at ${cuts.map((c) => `${num(c)} s`).join(" and ")} and nowhere else.`,
    camera: brief.camera.move === "locked" ? "The camera is locked off and does not move within a shot." : f(brief.camera.move),
    look: `${brief.physique ? `${s.name} is ${f(brief.physique)}. ` : ""}Live action, photorealistic, ${brief.music ? "lit and shot like a big action movie" : "natural light"}, real time with no slow motion.`,
    cast: `Also present: ${brief.cast.map(f).join("; ")}.`,
    sound: `Sound: ${brief.sounds.map(f).join("; ")}.${brief.music ? ` Music: ${f(brief.music)}.` : ""}`,
    quiet: brief.speech.length === 0
      ? `Nobody speaks. No voice-over.${brief.music ? "" : " No music."}`
      : `Nobody says any other words. No voice-over.${brief.music ? "" : " No music."}`,
    clean: "No subtitles and no on-screen text.",
    says: (beat, write = ({ from, who, voice, line }) => `At ${from} s ${who} says, in ${voice}: "${line}"`) => brief.speech
      .filter((sp) => sp.role === beat.role)
      .map((sp) => ` ${write({ from: num(sp.from), who: f(sp.by), voice: sp.voice, line: sp.line })}`)
      .join(""),
  };
}

const LAYOUTS = {
  timeline(p) {
    const lines = p.shots.flatMap((shot, i) => shot.beats.map((beat, j) => {
      const open = j > 0 ? "" : i === 0 ? `${p.f(shot.framing)}. ` : `Hard cut to: ${p.f(shot.framing)}. `;
      return `${num(beat.at[0])} to ${num(beat.at[1])} s: ${open}${p.f(beat.see)}${p.says(beat)}`;
    }));
    return [
      `${p.takes} ${p.camera}`,
      p.bind,
      `Setting: ${p.f(p.brief.setting)}. ${p.cast}`,
      p.look,
      ...lines,
      p.sound,
      `${p.quiet} ${p.clean}`,
    ].join("\n");
  },

  prose(p) {
    const beats = p.shots.flatMap((shot, i) => shot.beats.map((beat, j) => {
      const open = j > 0 ? "" : i === 0 ? `${p.f(shot.framing)}. ` : `Hard cut to a new view: ${p.f(shot.framing)}. `;
      return `From ${num(beat.at[0])} to ${num(beat.at[1])} seconds: ${open}${p.f(beat.see)}${p.says(beat)}`;
    }));
    return [
      `${p.takes} ${p.quiet}`,
      `${p.bind} The scene is ${p.f(p.brief.setting)}. ${p.cast} ${p.camera} ${p.look}`,
      beats.join(" "),
      `${p.sound} ${p.quiet} ${p.clean}`,
    ].join("\n\n");
  },

  shotlist(p) {
    const lines = p.shots.flatMap((shot, i) => shot.beats.map((beat, j) =>
      `${j === 0 ? `Shot ${i + 1}, ` : "Same shot, "}${num(beat.at[0])}-${num(beat.at[1])} s. Camera: ${j === 0 ? `${p.f(shot.framing)}, locked off` : "unchanged, locked off"}. Action: ${p.f(beat.see)}${p.says(beat)}`));
    return [
      p.bind,
      `${p.takes} Setting: ${p.f(p.brief.setting)}. ${p.cast} ${p.look}`,
      ...lines,
      `${p.sound} ${p.quiet} ${p.clean}`,
    ].join("\n");
  },

  h3(p) {
    const stamp = (t) => `00:${String(Math.floor(t)).padStart(2, "0")}.${t % 1 ? "500" : "000"}`;
    const shots = p.shots.map((shot, i) => {
      const open = i === 0
        ? `[Shot 1] Live-action, cinematic, ${p.f(shot.framing)}. ${p.bind} The scene is ${p.f(p.brief.setting)}. ${p.cast} ${p.takes} ${p.camera}`
        : `[Shot ${i + 1}] At ${stamp(shot.start)}, a hard cut lands on this view: ${p.f(shot.framing)}.`;
      const action = shot.beats.map((beat, j) => {
        const when = shot.beats.length > 1 ? (j === 0 ? "First, " : `From about ${num(beat.at[0])} seconds, `) : "";
        const line = p.says(beat, ({ from, who, voice, line: words }) => `At about ${from} seconds ${who}, speaking in ${voice} (S1), says <d>[English] ${words}</d>`);
        return `${when}${p.f(beat.see)}${line}`;
      }).join(" ");
      return `${open} ${action}`;
    });
    return [
      `integrated_multimodal_description: ${shots.join("\n")} ${p.quiet} ${p.clean}`,
      `overall_soundscape: ${p.f(p.brief.sounds.join("; "))}.`,
      "non_diegetic_music: N/A",
    ].join("\n");
  },
};

/** Two levels of prompt detail (a bake-off question): `lean` keeps the act and drops the dressing. */
function lean(gag) {
  return { ...gag, brief: { ...gag.brief, sounds: gag.brief.sounds.slice(0, 1), setting: gag.brief.setting.split(",")[0] } };
}

/** Brief fields a gag may leave out: an exaggerated body for the star, and a score. */
const OPTIONAL = ["physique", "music"];

/** A steering variant: the brief with named fields replaced, so one thing changes and the rest stays. */
export function vary(gag, patch) {
  for (const key of Object.keys(patch)) {
    if (!(key in gag.brief) && !OPTIONAL.includes(key)) throw new Error(`${gag.id}: a variant changes "${key}", which the brief does not have`);
  }
  return { ...gag, brief: { ...gag.brief, ...patch } };
}

/**
 * The whole request for one clip. `photoUrl` is filled in at send time; until
 * then the request holds a placeholder, so a dry run uploads nothing. `face`
 * adds a second photo, cropped close to the face, for a star who is small in
 * the first.
 */
export function compile(gag, engine, { star = gag.brief.star, detail = "full", seed = null, face = false } = {}) {
  const source = detail === "lean" ? lean(gag) : gag;
  const prompt = LAYOUTS[engine.layout](parts(source, star, engine, face));
  const seconds = gag.brief.seconds;
  const input = {
    prompt,
    [engine.imageField]: [`photo:${STARS[star].photo}`, ...(face ? [`face:${STARS[star].photo}`] : [])],
    aspect_ratio: gag.brief.shape,
    duration: engine.secondsAsText ? String(seconds) : seconds,
    ...engine.settings,
  };
  if (engine.rewriter.offered) input[engine.rewriter.field] = engine.rewriter.off;
  if (engine.seed && seed !== null) input.seed = seed;
  return {
    gag: gag.id,
    engine: engine.id,
    endpoint: engine.endpoint,
    star,
    detail,
    input,
    seedNote: engine.seed ? (seed === null ? "random" : String(seed)) : "this engine takes no seed",
    rewriterNote: engine.rewriter.offered ? `${engine.rewriter.field} = ${engine.rewriter.off}` : "this engine offers no setting",
    promptHash: createHash("sha256").update(prompt).digest("hex").slice(0, 12),
  };
}

/**
 * The prompt as a reader sees it: the engine's name for the photo made neutral,
 * so one cold reading covers every engine that is sent the same words.
 */
export function readable(request, engine) {
  return request.input.prompt.replaceAll(engine.ref, "the reference photo").replaceAll(secondRef(engine), "the second reference photo");
}
export function readingHash(request, engine) {
  return createHash("sha256").update(readable(request, engine)).digest("hex").slice(0, 12);
}
