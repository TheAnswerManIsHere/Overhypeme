/**
 * @purpose The face cut-out placement a moderator saves on an example picture (prototype, Issue #1733): the oval's box, the label's box and the arrow's bend, each relative to the picture (0..1).
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK.md. The same shape is what the public reads
 * return as `faceMask` (openapi ExampleFaceMask).
 */
import { z } from "zod";

const unit = z.number().finite().min(0).max(1);
/** A box inside the picture: left, top, width, height, all fractions of the picture. */
const box = z.strictObject({ x: unit, y: unit, w: unit.refine((v) => v > 0), h: unit.refine((v) => v > 0) })
  .refine((b) => b.x + b.w <= 1.0001 && b.y + b.h <= 1.0001, "the box must lie inside the picture");

export const exampleFaceMaskSchema = z.strictObject({
  oval: box,
  label: box.nullable(),
  /** The arrow's middle handle, a point in the picture; null for the automatic curve. */
  bend: z.strictObject({ x: unit, y: unit }).nullable(),
});

export type ExampleFaceMaskPlacement = z.infer<typeof exampleFaceMaskSchema>;
