/**
 * @purpose The face cut-out's geometry where the site imports it (Issue #1733): one home, shared with the server's Fact of the Day picture (Issue #1817), so this file only re-exports it.
 * @subsystem public-site
 */
export {
  boxToPixels, defaultLabelBox, LABEL_TEXT, ellipseRimToward, ellipseRimAt, ellipseAngleOf, labelAnchor,
  defaultHandle, arrowPath, quadAt, maskToPixels, visibleRegion, fitInside, clampInside, maskForRegion,
  type Pt, type Box, type ArrowPath, type CutoutMask,
} from "@workspace/api-zod/faceCutout";
