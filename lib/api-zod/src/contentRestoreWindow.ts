/**
 * @purpose How long deleted content stays restorable, in days: one value the server's soft delete and purger read (`CODE_SETTINGS.contentRestoreWindowDays`) and every member-facing delete confirmation states (Phase 17, increment 4: one confirmation that names the window), so the promise and the behaviour cannot drift apart.
 * @subsystem public-site
 */
export const CONTENT_RESTORE_WINDOW_DAYS = 30;
