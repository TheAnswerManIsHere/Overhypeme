/**
 * @purpose What a pasted link reports (launch Phase 9, increment 2): a meme (`/m/:slug`), an Overhype (`/o/:slug`), a fact (`/facts/:id`), a comment (`/facts/:id#comment-:id`) or a stored photo (`/api/storage/objects/…`), on this site; anything else is no target.
 * @subsystem community
 */
export type ReportKind = "meme" | "overhype" | "photo" | "fact" | "comment";
export interface ReportTarget { kind: ReportKind; key: string }

export function parseReportLink(raw: string): ReportTarget | null {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text, "https://overhype.me");
  } catch {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, "");
  let m = /^\/m\/([A-Za-z0-9_-]{4,16})$/.exec(path);
  if (m) return { kind: "meme", key: m[1]! };
  m = /^\/o\/([A-Za-z0-9_-]{4,16})$/.exec(path);
  if (m) return { kind: "overhype", key: m[1]! };
  m = /^\/facts\/(\d{1,10})(?:\/[^/]*)?$/.exec(path);
  if (m) {
    const comment = /^#comment-(\d{1,10})$/.exec(url.hash);
    return comment ? { kind: "comment", key: comment[1]! } : { kind: "fact", key: m[1]! };
  }
  m = /^\/api\/storage(\/objects\/.+)$/.exec(path);
  if (m) {
    // A malformed escape is not a link we can read (Codex, PR #1517 round 2).
    try { return { kind: "photo", key: decodeURIComponent(m[1]!) }; } catch { return null; }
  }
  return null;
}
