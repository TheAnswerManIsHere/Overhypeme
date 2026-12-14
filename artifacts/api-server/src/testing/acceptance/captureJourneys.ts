/**
 * The real-render capture journeys (Launch Phase 2, increment 8, #631;
 * `docs/plans/PLAN_PHASE2_INC8_CAPTURE.md` D7), run by the inner program
 * (`./inner.ts`) under `scripts/acceptance-run.ts --mode capture`: on the
 * Repl only, the real AI clients under the recorder and its allowance, reuse
 * off, against a disposable marked test database with the legacy fixture.
 *
 * Each journey makes the calls the product's own frontend makes and writes
 * the image a UAT step is read from, full size and unaltered, through
 * `writeShot`. **None is declared now.** The last, PR229 step 6's (a bubble
 * attributed to a character not in the scene), went with that step: the gag
 * card refuses such a speaker (`SPEAKER_NOT_IN_SCENE`), the step was retired
 * on 2026-11-18, and the script was accepted and deleted (Issue #562). The
 * PR223 reference-photo journey went with PuLID (launch Phase 4, removal 3;
 * `docs/retired/README.md`). A check that needs a real render adds its
 * journey to `JOURNEYS` and its shots to `CAPTURE_DOCS` together.
 *
 * The run's verdict is only whether each declared shot was produced; the
 * reading is Claude's.
 */
import { CAPTURE_DOCS, writeShot, type CaptureDoc, type ManifestLine, type ShotMeta } from "./captureShots";

export interface CaptureResult {
  shots: ManifestLine[];
  /** Why the run is not green: a shot not produced, or a premise that did not hold. */
  problems: string[];
  /** What each journey observed, for the report. */
  evidence: Record<string, Record<string, unknown>>;
}

/** What a journey is handed: the server, a shot writer, and the result to record into. */
export interface JourneyContext {
  base: string;
  shot: (name: string, bytes: Buffer, format: string, meta: ShotMeta) => void;
  result: CaptureResult;
  log: (line: string) => void;
}

/** One journey per declared doc, and no other. */
export const JOURNEYS: { [D in CaptureDoc]: (ctx: JourneyContext) => Promise<void> } = {};

export async function driveCaptures(base: string, opts: { doc: CaptureDoc; out: string; commit: string; log: (line: string) => void }): Promise<CaptureResult> {
  const { out, commit, log } = opts;
  const result: CaptureResult = { shots: [], problems: [], evidence: {} };
  log(`capturing ${opts.doc}`);
  const shot = (name: string, bytes: Buffer, format: string, meta: ShotMeta) => {
    result.shots.push(writeShot(out, name, bytes, format, meta, commit));
    log(`captured ${name} (${bytes.length} bytes)`);
  };

  // Widened so the call type-checks while no doc is declared (CaptureDoc is then `never`).
  const journey = (JOURNEYS as Record<string, ((ctx: JourneyContext) => Promise<void>) | undefined>)[opts.doc];
  if (!journey) result.problems.push(`${opts.doc}: no capture journey is declared`);
  else await journey({ base, shot, result, log });

  const produced = new Set(result.shots.map((s) => s.shot));
  for (const name of CAPTURE_DOCS[opts.doc] as readonly string[]) {
    if (!produced.has(name)) result.problems.push(`${name}: no image was produced`);
  }
  return result;
}
