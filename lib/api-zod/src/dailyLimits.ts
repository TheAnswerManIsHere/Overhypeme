/**
 * @purpose The daily limits Legendary raises, in one place: the server's Overhype save cap and photo-upload allowance read them (`CODE_SETTINGS`), and the upgrade offers and the Pricing perk lines state them (Phase 17, increment 5), so an advertised limit cannot drift from the enforced one.
 * @subsystem membership
 */
/** Overhypes a free member may save in a day. */
export const OVERHYPE_DAILY_SAVE_CAP_FREE = 30;
/** Overhypes a Legendary member may save in a day. */
export const OVERHYPE_DAILY_SAVE_CAP_LEGENDARY = 200;
/** Photos a free or signed-out member may upload in a day. */
export const UPLOAD_DAILY_LIMIT_FREE = 20;
/** Photos a Legendary member may upload in a day. */
export const UPLOAD_DAILY_LIMIT_LEGENDARY = 200;
/** iPhone (HEIC) photos a free member may have made ready for the framing window in a day (David, 2026-12-23); not uploads, and counted apart from them. */
export const HEIC_PREPARE_DAILY_LIMIT_FREE = 5;
/** The same for a Legendary member. */
export const HEIC_PREPARE_DAILY_LIMIT_LEGENDARY = 10;
