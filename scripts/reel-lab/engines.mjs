/**
 * One profile per candidate engine: how it reads, its numbers, its traps, and
 * what to change when a clip comes back wrong.
 *
 * Every lesson carries where it came from. `ours` is a result we measured,
 * `maker` is the engine maker's or fal's own documentation, `public` is someone
 * else's published test. Where they disagree, ours wins. Nothing here has been
 * tested by this harness yet: `ours` lines come from the 13-clip probe of
 * 2026-12-24, which is a hint and not evidence.
 *
 * Endpoints, limits and prices were read live from fal on 2026-12-24
 * (`get_model_schema`, `get_pricing`, `estimate_cost`; no paid call).
 * `usdPerSecond` is this account's price for the settings in `settings`, with
 * `priceNote` where fal's estimate was partial or a discount is temporary.
 */

const lesson = (from, text) => ({ from, text });

const NORMALISES = lesson("ours", "Asked for the impossible, engines drew the ordinary version (probe batch: ordinary pushups). State what does not happen as well as what does.");

export const ENGINES = {
  kling4: {
    name: "Kling 4.0",
    endpoint: "kling/v4/reference-to-video",
    layout: "timeline",
    ref: "@Image1",
    imageField: "image_urls",
    seconds: { min: 3, max: 30 },
    promptMax: 26000,
    settings: { resolution: "720p" },
    seed: false,
    rewriter: { offered: false },
    usdPerSecond: 0.157,
    reads: [
      lesson("maker", "Say what each reference contributes, then settings, then a timeline, then audio."),
      lesson("public", "It splits shots on its own by default. Ask for one continuous take when there must be no cut."),
      lesson("public", "A spoken line drifts late unless it is tied to a time."),
    ],
    traps: { speech: "A line can land in the last second; tie it to a time.", hands: "Contact between hand and object breaks in close fast work." },
    diagnosis: [
      { saw: "It cut where no cut was asked for", likely: "Automatic multi-shot", change: "Move the one-take sentence to the first line" },
      { saw: "The action happened too fast", likely: "Too many actions in one beat", change: "Take one action out of the proof beat" },
      { saw: "The spoken line came late or was clipped", likely: "The line was not tied to a time", change: "Start the line one second earlier" },
    ],
  },
  kling45: {
    name: "Kling 4.5 Preview",
    endpoint: "kling/v4.5-preview/reference-to-video",
    layout: "timeline",
    ref: "@Image1",
    imageField: "image_urls",
    seconds: { min: 3, max: 45 },
    promptMax: 52000,
    settings: { resolution: "1080p" },
    seed: false,
    rewriter: { offered: false },
    usdPerSecond: 0.246,
    reads: [
      lesson("maker", "It turns the reference images into one composed first frame, then animates that. The opening beat must hold everything the reel needs."),
      lesson("public", "Prompt habits are assumed the same as Kling 4.0; no separate guide was found."),
    ],
    traps: { hands: "Contact between hand and object breaks in close fast work." },
    diagnosis: [
      { saw: "Something needed later was missing from the scene", likely: "It was not in the composed first frame", change: "Name it in the opening beat" },
      { saw: "It cut where no cut was asked for", likely: "Automatic multi-shot", change: "Move the one-take sentence to the first line" },
    ],
  },
  muse2: {
    name: "Muse Video 2",
    endpoint: "meta/muse-video-2/reference-to-video",
    layout: "prose",
    ref: "@Image1",
    imageField: "reference_image_urls",
    seconds: { min: 4, max: 30 },
    promptMax: 32000,
    settings: { resolution: "720p" },
    seed: false,
    rewriter: { offered: false },
    usdPerSecond: 0.04,
    priceNote: "Half price for now; the list price is $0.08 a second.",
    reads: [
      lesson("maker", "Put a spoken line in quotes with its speaker."),
      lesson("public", "Give the reference its job at first mention."),
      lesson("public", "Sound cannot be switched off and characters improvise lines. Say 'no speech' and 'no music' outright."),
    ],
    traps: { speech: "Characters improvise extra lines." },
    diagnosis: [
      { saw: "Someone said words that were not in the brief", likely: "Sound is always on and it fills silence", change: "Move 'No speech' to the first line" },
      { saw: "It cut where no cut was asked for", likely: "The one-take sentence was too late in the prompt", change: "Move it to the first line" },
    ],
  },
  seedance26f: {
    name: "Seedance 2.6 Flash",
    endpoint: "bytedance/seedance-2.6/flash/reference-to-video",
    layout: "shotlist",
    ref: "@Image1",
    imageField: "image_urls",
    seconds: { min: 4, max: 30 },
    secondsAsText: true,
    settings: { resolution: "720p", generate_audio: true, task: "reference" },
    seed: true,
    rewriter: { offered: false },
    usdPerSecond: 0.2041,
    reads: [
      lesson("public", "It reads a short shot list best: one line per beat, each with an action and a camera instruction."),
      lesson("public", "Photos of real people are often refused before the prompt is read; the maker restricts direct real-face uploads. A reworded prompt does not help."),
    ],
    traps: { "real-face": "The reference photo may be refused outright." },
    diagnosis: [
      { saw: "The request was refused", likely: "The real face in the photo", change: "None: record the refusal and stop. Do not reword and resend" },
    ],
  },
  h3turbo: {
    name: "MiniMax H3 Max Turbo",
    endpoint: "minimax/h3-max-turbo/reference-to-video",
    layout: "h3",
    ref: "Image 1",
    imageField: "reference_image_urls",
    seconds: { min: 0.92, max: 15 },
    promptMax: 50000,
    settings: { resolution: "768P", generate_audio: true },
    seed: true,
    rewriter: { offered: true, field: "prompt_expansion_mode", off: "disabled" },
    usdPerSecond: 0.08,
    priceNote: "Reference images bill extra tokens fal does not quote, so the ceiling adds $0.10 a clip.",
    ceilingExtraUsd: 0.1,
    reads: [
      lesson("maker", "Three labelled fields: the picture shot by shot, the soundscape, the music. Shot times on the half second."),
      lesson("maker", "Send a carefully timed prompt with prompt expansion off; expansion loosens the timing."),
      lesson("maker", "Shots under two seconds, or more than about three shots in ten seconds, do not read."),
    ],
    traps: {},
    diagnosis: [
      { saw: "Timing slid away from the brief", likely: "Prompt expansion was on", change: "Check the recorded expansion setting, then shorten the longest beat" },
      { saw: "The clip ran longer than asked", likely: "It can overrun by up to 0.7 s", change: "None: the edit trims it" },
    ],
  },
  happywan: {
    name: "HappyWan",
    endpoint: "alibaba/happy-wan/reference-to-video",
    layout: "timeline",
    ref: "Image 1",
    imageField: "reference_image_urls",
    seconds: { min: 2, max: 45 },
    promptMax: 25000,
    settings: { resolution: "720p", audio: true },
    seed: false,
    rewriter: { offered: false },
    usdPerSecond: 0.05,
    priceNote: "Half price until 2027-01-14; the list price is $0.10 a second.",
    reads: [
      lesson("public", "It follows written times, not just the order of beats."),
      lesson("public", "Fence the reference: what to take from it, and what to ignore."),
      lesson("public", "Quoted lines can come back as on-screen text unless the prompt ends with 'No subtitles'."),
    ],
    traps: { speech: "A quoted line can appear as a subtitle." },
    diagnosis: [
      { saw: "Words appeared on screen", likely: "It read the quoted line as a caption", change: "Put 'No subtitles' directly after the line as well as at the end" },
      { saw: "The person's clothes came from the photo", likely: "The reference was not fenced", change: "Say 'ignore the clothes in Image 1'" },
    ],
  },
  flux31: {
    name: "FLUX 3.1",
    endpoint: "blackforestlabs/flux-3.1/reference-to-video",
    layout: "prose",
    ref: "image 1",
    imageField: "image_urls",
    seconds: { min: 5, max: 20 },
    settings: { resolution: "720p" },
    seed: false,
    rewriter: { offered: false },
    usdPerSecond: 0.0975,
    priceNote: "Read from fal on 2026-12-25. The fast mode is $0.0825 a second.",
    reads: [
      lesson("maker", "Name the reference 'image 1', with no @. Give it a role and say what to ignore."),
      lesson("maker", "Timestamps with 'cut' make shots; 'Single continuous shot, no cuts.' holds one take."),
      lesson("maker", "Keep speech near two words a second and name the ambient sound, or it comes out rushed."),
    ],
    traps: {},
    diagnosis: [
      { saw: "The spoken line was rushed or muddy", likely: "More than about two words a second, or no ambient sound named", change: "Give the line more time" },
      { saw: "It cut where no cut was asked for", likely: "The one-take sentence was not in the maker's words", change: "Use 'Single continuous shot, no cuts.'" },
    ],
  },
  magi2: {
    name: "Magi 2",
    endpoint: "sand-ai/magi-2/reference-to-video",
    layout: "timeline",
    ref: "Image 1",
    imageField: "reference_image_urls",
    seconds: { min: 4, max: 30 },
    settings: { generate_audio: true },
    seed: true,
    rewriter: { offered: true, field: "enable_prompt_expansion", off: false },
    usdPerSecond: 0.1,
    priceNote: "fal gives a rate but no estimate for this one.",
    reads: [
      lesson("public", "Timed beats with 'hard cut to' work; it can plan the framing itself when the camera is left out."),
      lesson("maker", "It may rewrite the prompt unless told not to. We tell it not to, so the brief is what is tested."),
    ],
    traps: {},
    diagnosis: [
      { saw: "The clip follows a different story from the brief", likely: "The prompt was rewritten", change: "Check the recorded expansion setting" },
    ],
  },
};

for (const [id, engine] of Object.entries(ENGINES)) {
  engine.id = id;
  engine.reads.unshift(NORMALISES);
}

export function engineById(id) {
  const engine = ENGINES[id];
  if (!engine) throw new Error(`no engine "${id}" (have ${Object.keys(ENGINES).join(", ")})`);
  return engine;
}

/** What one clip should cost, and the most the ledger holds aside for it. */
export function priceOf(engine, seconds) {
  const estimate = engine.usdPerSecond * seconds;
  const ceiling = estimate * 1.1 + (engine.ceilingExtraUsd ?? 0);
  const cents = (n) => Math.ceil(n * 100 - 1e-9) / 100;
  return { estimateUsd: cents(estimate), ceilingUsd: cents(ceiling) };
}
