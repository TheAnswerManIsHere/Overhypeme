/**
 * @purpose What a pasted link reports, and how long a report's details may be, (launch Phase 9, increment 2): an Overhype (`/o/:slug`), an AI Image (`/i/:slug`), a fact (`/facts/:id`), a comment (`/facts/:id#comment-:id`) or a stored photo (`/api/storage/objects/…`), on this site; anything else is no target.
 * @subsystem community
 */
export type ReportKind = "overhype" | "ai_image" | "photo" | "fact" | "comment";
export interface ReportTarget { kind: ReportKind; key: string }

/** The sites a pasted link may name: this one, wherever it runs, and the canonical host. */
function siteOrigins(): Set<string> {
  const origins = new Set(["https://overhype.me", "https://www.overhype.me"]);
  if (typeof window !== "undefined" && window.location?.origin) origins.add(window.location.origin);
  return origins;
}

export function parseReportLink(raw: string): ReportTarget | null {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text, "https://overhype.me");
  } catch {
    return null;
  }
  // A link to another site names nothing here, whatever its path (Codex, PR #1517 round 9).
  if (!siteOrigins().has(url.origin)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  let m = /^\/o\/([A-Za-z0-9_-]{4,16})$/.exec(path);
  if (m) return { kind: "overhype", key: m[1]! };
  m = /^\/i\/([A-Za-z0-9_-]{4,16})$/.exec(path);
  if (m) return { kind: "ai_image", key: m[1]! };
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

/**
 * The address `parseReportLink` reads back as this item: the inverse of it,
 * for the four kinds the Report control is on (Issue #1634). A comment is
 * named on its fact's page, so it needs the fact's id.
 */
export function reportPath(target: { kind: "overhype" | "ai_image" | "fact"; key: string } | { kind: "comment"; key: string; factId: number }): string {
  switch (target.kind) {
    case "overhype": return `/o/${target.key}`;
    case "ai_image": return `/i/${target.key}`;
    case "fact": return `/facts/${target.key}`;
    case "comment": return `/facts/${target.factId}#comment-${target.key}`;
  }
}

/**
 * How long a report's details may be, as the server takes them (routes/reports.ts):
 * 4,000 for copyright, 2,000 for the other legal categories, 1,000 for a member's report.
 */
export function reportDetailsLimit(category: string | null): number {
  if (category === "copyright") return 4000;
  if (category === "minor" || category === "about_me") return 2000;
  return 1000;
}
