/**
 * @purpose Which browser errors the dev site's error overlay shows: every error the app throws, and none of the message-less ones that come from scripts outside the app.
 * @subsystem public-site
 *
 * The Replit runtime-error overlay (dev server only, never a build) turns a
 * window `error` or `unhandledrejection` whose value is not an `Error` into
 * one with the fixed message below and a stack pointing at the overlay's own
 * script. That is what a script outside the app produces, such as the one
 * iPhone Safari's share sheet runs on the page when it opens: the browser
 * hides its details, so the overlay could only ever say "(unknown runtime
 * error)" and cover the page David is testing. Such an error carries nothing
 * to act on, so dropping it loses nothing; every real `Error` still shows.
 */
export const UNKNOWN_RUNTIME_ERROR = "(unknown runtime error)";

export function showInDevOverlay(error: Error): boolean {
  return error.message !== UNKNOWN_RUNTIME_ERROR;
}
