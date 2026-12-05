/**
 * @purpose The version of the mailing-list wording the set-up screen shows (Issue #1535): the lead-in and each list's name and line. Stored with every sign-up answer, so a later wording change can tell who agreed to which. Kept free of imports so a process with no database (the acceptance driver) can read it.
 * @subsystem accounts-auth
 */

/**
 * Change it whenever that wording changes, in `Onboard.tsx` or the shared list
 * copy (`artifacts/overhype-me/src/lib/emailLists.ts`). The single-box
 * sentence before it was `marketing-2026-11-01`.
 */
export const LIST_WORDING_VERSION = "lists-2026-12-05";
