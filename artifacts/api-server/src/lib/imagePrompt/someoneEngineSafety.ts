/**
 * Each engine's own safety control for a Someone Else picture (plan
 * `docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md`, product intent 3): as strict
 * as that engine allows, never weaker than today, set only when the stored
 * attempt's subject is someone. Me and pet pictures, the moderation renders and
 * the engine comparison keep the engines' shared defaults.
 *
 * The settings, by engine, as read from fal's schemas on 2026-12-03:
 * - **Nano Banana 2.1** (`google/nano-banana-2.1`, `/edit`; the styled looks
 *   and the photoreal fallback): `safety_tolerance` "1", the strictest of
 *   "1"–"6" (the shared default is "5").
 * - **GPT Image 2.6** (`openai/gpt-image-2.6/sunburst/text-to-image`, `/edit`;
 *   photoreal): `enable_safety_checker` true, sent explicitly. It is the only
 *   control the endpoint offers and true is its stricter value; fal's default
 *   is already true, so this pins it rather than tightening it.
 *
 * Each key reaches only the engine whose schema declares its `from` name; the
 * interpreter drops the rest (`engineInterpreter.ts`, `buildEngineInput`).
 *
 * @purpose The interpreter parameters that set each image engine's safety control to its strictest for a Someone Else picture.
 * @subsystem legal-safety
 */
export const SOMEONE_ENGINE_SAFETY: Readonly<Record<string, unknown>> = Object.freeze({
  safetyTolerance: "1",
  enableSafetyChecker: true,
});
