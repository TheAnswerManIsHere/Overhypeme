/**
 * @purpose What the admin console may see of a queued email (plan PLAN_ADMIN_USERS_SUPPORT.md, "The response boundary"; PR #1671 round 1): every link with its query and fragment cut, so a credential an email carries (a password-reset or verification token, the Allow or Stop token of sign in as a member, an unsubscribe or counter-notice token) never reaches an administrator, while the stored message keeps its working links for delivery and retry.
 * @subsystem security
 */

/** An absolute link in text or HTML: up to the first space, quote, angle bracket or backslash. */
const LINK = /https?:\/\/[^\s"'<>\\]+/gi;

/** The text with every link's query and fragment cut; the address before them is kept, so an admin can still see where a link went. */
export function withoutLinkCredentials(text: string): string;
export function withoutLinkCredentials(text: string | null): string | null;
export function withoutLinkCredentials(text: string | null): string | null {
  if (text == null) return text;
  return text.replace(LINK, (url) => {
    const cut = url.search(/[?#]/);
    return cut === -1 ? url : `${url.slice(0, cut)}…`;
  });
}
