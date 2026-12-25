/**
 * Leaves the invisible watermark out of the pictures a suite draws. The marker
 * is a neural network that takes about a second a picture, most of the time a
 * suite that saves many Overhypes used to take. The pictures are otherwise drawn as
 * always.
 *
 * Only for a suite that never looks at the mark: what a mark says, and that a
 * saved, redrawn or downloaded Overhype carries one, is held by the suites that read
 * it back (`phase5.overhypeBake`, `phase4.render.routes`, `pictureCopies`, and one test of
 * `phase17.overhypeMaxIt.redraw`).
 *
 * Call it inside a `describe`, never at a file's top level: a shard runs every
 * file in one process, and a top-level hook would take the mark from all of them.
 */
import { after, before } from "node:test";
import { __setWatermarkMarkerForTest } from "../../lib/provenance/watermark.js";

export function unmarkedPictures(): void {
  before(() => __setWatermarkMarkerForTest(async () => undefined));
  after(() => __setWatermarkMarkerForTest(null));
}

/** Draw with the real mark inside a suite that otherwise leaves it out: for the test that reads it back. */
export async function markedPictures<T>(draw: () => Promise<T>): Promise<T> {
  __setWatermarkMarkerForTest(null);
  try {
    return await draw();
  } finally {
    __setWatermarkMarkerForTest(async () => undefined);
  }
}
