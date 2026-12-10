/**
 * @purpose The face cut-out placement a moderator saves on an example picture (Issue #1733): the oval's box and turn, the label's box and colour (Issue #1780), and the arrow's bend and tip, each box and point relative to the picture (0..1).
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md. The same shape is what the public reads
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
  /** The oval's turn in degrees, clockwise about its centre; absent or null for upright (version 2). */
  rotation: z.number().finite().min(-360).max(360).nullable().optional(),
  /** Where round the oval the arrow's head lands, in degrees in the oval's own frame; absent or null for automatic (version 2). */
  tip: z.number().finite().min(-360).max(360).nullable().optional(),
  /** The label's one colour, `#rrggbb`; absent for white (Issue #1780). */
  labelColor: z.string().max(7).regex(/^#[0-9a-fA-F]{6}$/, "the label colour must be #rrggbb").optional(),
});

export type ExampleFaceMaskPlacement = z.infer<typeof exampleFaceMaskSchema>;
