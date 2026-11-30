/**
 * @purpose The drawing screen's phrases (plan docs/plans/PLAN_DRAWING_SHOW.md, appendix): twelve fixed progressions of seven, advancing with the bar and worded for who is drawn, plus the queued, running-long and done lines. The copy is what David reviewed.
 * @subsystem visual-pipeline
 */
import type { MemberPictureState } from "../pictureApi";

type Kind = "me" | "someone" | "pet";
interface Words { o: string; p: string; lead: string }

const WORDS: Record<Kind, Words> = {
  me: { o: "you", p: "your", lead: "it's you" },
  someone: { o: "them", p: "their", lead: "it's them" },
  pet: { o: "your sidekick", p: "their", lead: "four legs, no notes" },
};

/** The twelve progressions, in the plan's order; each gives seven phrases. */
export const PHRASE_SETS: ReadonlyArray<{ name: string; phrases: (w: Words) => string[] }> = [
  { name: "The artist", phrases: (w) => [`Checking ${w.o} out`, `Looking ${w.o} up and down`, "Building the scene", "Drawing with stick figures", "Adding details", "Enhancing the awesomeness", "Rendering perfection"] },
  { name: "The hype machine", phrases: (w) => ["Warming up the hype machine", `Studying ${w.p} legend`, "Exaggerating responsibly", "Exaggerating irresponsibly", "Adding dramatic lighting", "Turning it up to eleven", "Polishing the legend"] },
  { name: "The film crew", phrases: (w) => ["Scouting the location", `Casting the lead (${w.lead})`, "Hiring stunt doubles", "Firing the stunt doubles", "Cueing the explosions", "Walking away in slow motion", "Calling it a masterpiece"] },
  { name: "The physicist", phrases: (w) => [`Measuring ${w.p} awesomeness`, "Recalibrating the instruments", "Bending the laws of physics", "Apologizing to physics", "Adding lens flare", "Removing all traces of weakness", "Signing the masterpiece"] },
  { name: "The chef", phrases: () => ["Preheating the legend", "Chopping up the ordinary", "Adding a pinch of thunder", "Seasoning with confidence", "Letting the glory simmer", "Garnishing with lightning", "Plating perfection"] },
  { name: "The trainer", phrases: (w) => ["Stretching the truth", `Warming ${w.o} up`, "Lifting the impossible", "Adding one more rep", "Skipping nothing. Especially leg day", "Flexing for the camera", "Towelling off the glory"] },
  { name: "The wizard", phrases: (w) => ["Lighting the candles", "Consulting the ancient scrolls", `Summoning ${w.p} legend`, "Stirring the cauldron", "Adding a dash of dragon", "Ignoring the safety warnings", "Sealing the spell"] },
  { name: "The newsroom", phrases: () => ["Stopping the presses", "Verifying the unbelievable", "Interviewing eyewitnesses", "Eyewitnesses still speechless", "Writing the headline", "Making the headline bigger", "Going to print"] },
  { name: "Mission control", phrases: () => ["Running pre-flight checks", "Fueling the legend", "Counting down from ten", "Skipping straight to liftoff", "Leaving the atmosphere", "Planting the flag", "Radioing back the good news"] },
  { name: "The sculptor", phrases: () => ["Finding a big enough block of marble", "Chiseling the heroic pose", "Adding extra muscles", "Running out of room for muscles", "Polishing to a blinding shine", "Building a taller pedestal", "Unveiling the statue"] },
  { name: "The red carpet", phrases: () => ["Rolling out the red carpet", "Fitting the cape", "Starting the wind machine", "Turning the wind machine up", "Briefing the paparazzi", "Practicing the hero pose", "Cueing the spotlight"] },
  { name: "The historian", phrases: (w) => ["Opening the history books", `Finding ${w.p} chapter`, "Making the chapter longer", "Adding footnotes nobody will believe", "Carving it in stone", "Notifying the other legends", "Updating the record books"] },
];

export const QUEUED_PHRASE = "Sharpening the pencils";
const OVERRUN_PHRASES = ["Perfection takes a moment", "Still adding awesome. There's a lot of it", "One more pass. The artist insists"];
export const DONE_PHRASE = "Overhype complete!";
/** The bar position at which each of the seven phrases begins. */
export const PHRASE_CUTS = [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.82];
/** Past this multiple of the typical time, the running-long lines take over, each for six seconds. */
const OVERRUN_AFTER = 1.25;
const OVERRUN_EACH_MS = 6_000;

/** The phrase for this moment. Ends with an ellipsis, except the done line. */
export function phraseAt(args: {
  set: number;
  subject: MemberPictureState["subject"];
  status: MemberPictureState["status"];
  bar: number;
  elapsedMs: number;
  medianMs: number;
}): string {
  if (args.status === "done") return DONE_PHRASE;
  if (args.status === "queued") return `${QUEUED_PHRASE}…`;
  const over = args.elapsedMs - args.medianMs * OVERRUN_AFTER;
  if (over > 0) return `${OVERRUN_PHRASES[Math.floor(over / OVERRUN_EACH_MS) % OVERRUN_PHRASES.length]}…`;
  const list = PHRASE_SETS[args.set % PHRASE_SETS.length]!.phrases(WORDS[args.subject?.kind ?? "me"]); // no record: worded as the member's own
  let i = 0;
  while (i < PHRASE_CUTS.length - 1 && args.bar >= PHRASE_CUTS[i + 1]!) i++;
  return `${list[i]}…`;
}
