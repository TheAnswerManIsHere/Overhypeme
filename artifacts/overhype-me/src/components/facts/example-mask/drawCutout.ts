/**
 * @purpose The carnival cut-out's drawing where the site imports it (Issue #1733): one home, shared with the server's Fact of the Day picture (Issue #1817), so this file only re-exports it.
 * @subsystem public-site
 */
export {
  ORANGE, DEFAULT_LABEL_COLOR, labelColorOf, contrastRatio, labelOutlineFor, LABEL_FONT_FAMILY,
  drawHole, drawLabel, arrowOutline, drawArrow, arrowThickness, drawCutout,
} from "@workspace/api-zod/faceCutout";
