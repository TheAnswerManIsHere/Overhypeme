/**
 * @purpose The one link-building convention for email (launch Phase 12, increment 1; plan *Attribution*): every first-party page link in a message gets server-authored campaign tags (utm_source=email, utm_medium=email, utm_campaign=<kind>) before the message is frozen, in its HTML and its plain text, keeping the link's own path, query (tokens included) and fragment. API links and links already tagged are left alone; no redirect or click-tracking service is involved.
 * @subsystem accounts-auth
 */
// Where the standalone unsubscribe page is served (outside the SPA, like
// /unavailable), and the token endpoints' prefix (routes/emailUnsubscribe.ts).
import { INVITE_BLOCK_PAGE_PATH, UNSUBSCRIBE_API_PATH, UNSUBSCRIBE_PAGE_PATH } from "./geography";
export { INVITE_BLOCK_PAGE_PATH, UNSUBSCRIBE_API_PATH, UNSUBSCRIBE_PAGE_PATH };

/** The share invite's "Don't send me these" link (launch Phase 12, increment 4): the standalone page, the token in the fragment so it is never sent in a request line or a Referer. */
export function inviteBlockUrl(siteBaseUrl: string, token: string): string {
  return `${new URL(siteBaseUrl).origin}${INVITE_BLOCK_PAGE_PATH}#t=${encodeURIComponent(token)}`;
}

/** The values the web app's analytics allowlist carries into GA4 and PostHog (overhype-me src/lib/analytics.ts). */
export const EMAIL_UTM = { source: "email", medium: "email" } as const;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One link with the tags added, or unchanged when it is an API link or already tagged. */
export function tagLink(url: string, campaign: string): string {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  if (/[?&]utm_[a-z]+=/.test(beforeHash)) return url;
  try {
    if (new URL(beforeHash).pathname.startsWith("/api/")) return url;
  } catch {
    return url;
  }
  const tags = `utm_source=${EMAIL_UTM.source}&utm_medium=${EMAIL_UTM.medium}&utm_campaign=${encodeURIComponent(campaign)}`;
  const sep = beforeHash.includes("?") ? (beforeHash.endsWith("?") || beforeHash.endsWith("&") ? "" : "&") : "?";
  return `${beforeHash}${sep}${tags}${hash}`;
}

/**
 * Tag every first-party link in `content`: each run of URL characters that
 * starts with the site's own origin. Used on both the HTML and the text, so a
 * link and its "copy this link" fallback read the same.
 */
export function tagEmailLinks(content: string, campaign: string, siteBaseUrl: string): string {
  const origin = siteBaseUrl.replace(/\/+$/, "");
  // Stops at whitespace, quotes, angle brackets and a closing parenthesis, which
  // end a link in either form; a link must be the origin exactly or continue
  // with a path, query or fragment (so overhype.me.evil.example never matches).
  const pattern = new RegExp(`${escapeRegExp(origin)}(?=[/?#"'<>\\s)]|$)[^\\s"'<>)]*`, "g");
  return content.replace(pattern, (url) => tagLink(url, campaign));
}


/** The unsubscribe links and headers one list email carries, all frozen with its message. */
export function listUnsubscribeParts(siteBaseUrl: string, token: string, topic: string) {
  const origin = siteBaseUrl.replace(/\/+$/, "");
  // The page's token rides in the fragment: never sent with the page request,
  // so never in a server log or an analytics page view.
  const pageUrl = `${origin}${UNSUBSCRIBE_PAGE_PATH}#t=${encodeURIComponent(token)}&topic=${encodeURIComponent(topic)}`;
  // The mail client's one-click POST (RFC 8058) has only this URL to go on.
  const oneClickUrl = `${origin}${UNSUBSCRIBE_API_PATH}/one-click?token=${encodeURIComponent(token)}&topic=${encodeURIComponent(topic)}`;
  return {
    pageUrl,
    oneClickUrl,
    preferencesUrl: `${origin}/profile#email`,
    headers: {
      "List-Unsubscribe": `<${oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
