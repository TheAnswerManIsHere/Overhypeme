/**
 * @purpose Keys typed in Sentry's "Report a Bug" form stay in the form (launch Phase 17, increment 7; PR #1907 round 1). The form lives in a shadow root on `#sentry-feedback`, outside every window of ours, so a key pressed in it reached the page's own key handlers retargeted to that host: a full-screen flow's Tab containment sent focus back into the flow, its Escape closed the flow, and a review window's shortcuts fired on letters typed into the report. One listener on the host stops a key on its way out of the form, never on its way in, so the form's own keys still work and no page handler is suspended or has to know about Sentry.
 * @subsystem frontend-shell
 */

const HOST_ID = "sentry-feedback";
const KEY_EVENTS = ["keydown", "keyup", "keypress"] as const;
const guarded = new WeakSet<HTMLElement>();

const stopAtBoundary = (e: Event) => e.stopPropagation();

/** Puts the boundary on Sentry's host when it is on the page; true once it is there. Safe to call any number of times. */
export function guardFeedbackKeys(): boolean {
  const host = document.getElementById(HOST_ID);
  if (!host) return false;
  if (!guarded.has(host)) {
    for (const type of KEY_EVENTS) host.addEventListener(type, stopAtBoundary);
    guarded.add(host);
  }
  return true;
}

/** Puts the boundary on Sentry's host now, or as soon as Sentry adds the host to the page. */
export function guardFeedbackKeysWhenReady(): void {
  if (guardFeedbackKeys() || typeof MutationObserver === "undefined") return;
  const watch = new MutationObserver(() => {
    if (guardFeedbackKeys()) watch.disconnect();
  });
  watch.observe(document.body, { childList: true });
}
