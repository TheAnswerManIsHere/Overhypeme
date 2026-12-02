/**
 * @purpose The typical time a new Overhype in a given look would take, quoted on the Overhype page before anything is spent (plan PLAN_OVERHYPE_GUIDANCE.md): the same look resolution, engine routing and measured pacing that freeze a picture's pacing when it is made, so the page and the drawing screen quote the same engine's figure.
 * @subsystem visual-pipeline
 */
import { resolveRenderStyle } from "../imagePrompt/styleResolution";
import { ImageEngineRoutingError, lookClassOfSelection, resolveImageEngine } from "../imageEngineRouting";
import { currentEnginePacing, type MemberPacing } from "./pacing";

/**
 * Every Overhype draws from a photo (decisions.md, 2026-11-14), so it is always
 * drawn image-to-image; only the look's class changes the engine. Null when the
 * look cannot be drawn (unknown or inactive), when no engine routes for it, or
 * when that engine has too few deliveries to claim a typical time (Q7: 2).
 * Reads only: nothing is stored and nothing is queued.
 */
export async function typicalTimeForLook(styleId: string | null): Promise<MemberPacing | null> {
  const style = await resolveRenderStyle(styleId, "i2i");
  if (style.selection === "invalid") return null;
  try {
    const engine = await resolveImageEngine("i2i", null, lookClassOfSelection(style.selection));
    return await currentEnginePacing(engine.id);
  } catch (e) {
    if (e instanceof ImageEngineRoutingError) return null;
    throw e;
  }
}
