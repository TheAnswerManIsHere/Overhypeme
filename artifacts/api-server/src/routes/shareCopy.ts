/**
 * Phase-6 share-copy endpoint.
 *
 *   GET /api/share-copy/:memeId/:platform
 *
 * Returns the pre-filled copy and pre-built share-intent URL for one of the
 * four meme-share buttons. The frontend keeps zero copy logic — every string
 * the user sees in the share modal comes from this endpoint, so admins can
 * edit the templates in `admin_config` without a redeploy.
 *
 * The `:memeId` path param accepts the meme's permalink slug (the same
 * value used in the user-facing /m/:slug URL). Internally we look up the
 * meme by slug, render the templates, and emit an absolute permalink so
 * the share content is host-independent.
 *
 * Open to anyone who can view the item (launch Phase 6, increment 2: Q13,
 * signed-out visitors may share public memes and Overhypes). Rate-limited per
 * member, or per address when signed out, to keep slug enumeration slow.
 *
 * Supported template variables: {name}, {fact_text}, {permalink}.
 *   - {name}       — the meme creator's display name (the SUBJECT of the
 *                    meme; the recipient sees "look at this meme of {name}",
 *                    not "{sender} sent this to you")
 *   - {fact_text}  — the meme's frozen rendered fact text
 *   - {permalink}  — the absolute https URL of the meme detail page
 */
import { rowRestricted, factPublic } from "../lib/reports/restrictions";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { memesTable, factsTable, usersTable } from "@workspace/db/schema";
import type { ShareIntentPlatform } from "@workspace/db/schema";
import { and, eq, getTableColumns } from "drizzle-orm";
import { getConfigString } from "../lib/adminConfig";
import { renderPersonalized } from "../lib/renderCanonical";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { itemAccess, memeItem } from "../lib/memeVisibility";
import { liveContent } from "../lib/contentVisibility";
import { overhypeForRequest } from "../lib/overhypes";
import { withShareMarker } from "../lib/shareOpens";

const router: IRouter = Router();

const VALID_PLATFORMS: readonly ShareIntentPlatform[] = ["twitter", "web_share", "copy_link", "email"];

// ── Per-user rate limit ────────────────────────────────────────────────────
// Light limit to prevent enumeration. 60 requests/minute/user is plenty for
// the share modal (one fetch per platform tab on open, ~4 max per session)
// while being low enough that scripted iteration over slugs is conspicuous.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
function takeBucket(key: string): boolean {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || now > entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_MAX) return false;
  entry.count += 1;
  return true;
}
/**
 * A member is limited per account; a signed-out visitor per address. Anyone
 * who can view a public meme or Overhype may share it (Q13: yes, David,
 * 2026-11-30), so the copy is no longer for members only; what each viewer
 * sees is still decided by the privacy rule.
 */
function rateKeyFor(req: Request): string {
  return req.isAuthenticated() ? `share-copy:${req.user.id}` : `share-copy:ip:${req.ip ?? "unknown"}`;
}
export function __resetShareCopyRateLimitForTests(): void {
  buckets.clear();
}

// ── Template defaults ──────────────────────────────────────────────────────
// Kept in sync with the seed rows in 0052_share_intents.sql. These defaults
// apply when the admin_config row is missing (which should only happen in
// tests where the seed migration was not run).
const DEFAULTS = {
  twitterTemplate:        "{fact_text}",
  twitterHashtags:        "overhype,legendsaremadeup",
  emailSubjectTemplate:   "A meme of {name} on overhype.me",
  emailBodyTemplate:
    "{name} thought you'd appreciate this:\n\n\"{fact_text}\"\n\nSee it: {permalink}\n\n— Sent from overhype.me, where legends are made up.",
  webShareTitleTemplate:  "{name} on overhype.me",
  webShareTextTemplate:   "{fact_text}",
} as const;

// ── Twitter truncation ─────────────────────────────────────────────────────
// Twitter caps tweets at 280 chars. The intent URL appends `&url=…` (rendered
// as a t.co short link, ~23 chars + one separator space). Hashtags are
// appended client-side by the Twitter composer (`&hashtags=…`) but they DO
// count against the limit visible to the user. We reserve a conservative
// budget so the text never causes the composer to open in a "tweet too long"
// state when hashtags + URL are added.
const TWITTER_MAX_CHARS = 280;
const TWITTER_URL_RESERVE = 24;             // t.co (23) + leading space
const TWITTER_HASHTAG_RESERVE_PER_TAG = 16; // generous; hashtags average shorter
function truncateForTwitter(text: string, hashtagCount: number): string {
  const reserve = TWITTER_URL_RESERVE + hashtagCount * TWITTER_HASHTAG_RESERVE_PER_TAG;
  const budget = TWITTER_MAX_CHARS - reserve;
  if (text.length <= budget) return text;
  return text.slice(0, Math.max(1, budget - 1)).trimEnd() + "…";
}

// ── Template substitution ──────────────────────────────────────────────────
function applyTemplate(
  template: string,
  vars: { name: string; fact_text: string; permalink: string },
): string {
  return template
    .replace(/\{name\}/g, vars.name)
    .replace(/\{fact_text\}/g, vars.fact_text)
    .replace(/\{permalink\}/g, vars.permalink);
}

function parseHashtags(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim().replace(/^#/, ""))
    .filter((s) => s.length > 0);
}

// ── Meme lookup ────────────────────────────────────────────────────────────
interface ResolvedMeme {
  status: "ok" | "not_found" | "deleted";
  creatorName: string;
  factText: string;
  permalink: string;
}

async function resolveMeme(slug: string, req: Request): Promise<ResolvedMeme> {
  const baseUrl = getSiteBaseUrl();
  const permalink = withShareMarker(`${baseUrl}/m/${slug}`);

  const [meme] = await db
    .select({ ...getTableColumns(memesTable), isLive: liveContent(memesTable), restricted: rowRestricted("meme") })
    .from(memesTable)
    .where(eq(memesTable.permalinkSlug, slug))
    .limit(1);

  if (!meme) {
    return { status: "not_found", creatorName: "", factText: "", permalink };
  }
  // Private (owner-only) memes: a non-owner gets nothing — report not_found so
  // the private meme's existence and content stay hidden. BEFORE the not-live
  // branch so a deleted private meme is also indistinguishable from missing.
  const access = itemAccess(memeItem(meme), req);
  if (access === "private" || access === "not_found") {
    return { status: "not_found", creatorName: "", factText: "", permalink };
  }
  if (access === "removed") {
    return { status: "deleted", creatorName: "", factText: "", permalink };
  }

  let creatorName = "";
  let creatorPronouns: string | null = null;
  if (meme.createdById) {
    const [user] = await db
      .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
      .from(usersTable)
      .where(and(eq(usersTable.id, meme.createdById), eq(usersTable.isActive, true)))
      .limit(1);
    creatorName = user?.displayName ?? "";
    creatorPronouns = user?.pronouns ?? null;
  }

  // Prefer the frozen rendered fact text. Fall back to dynamic rendering for
  // older memes that pre-date the renderedFactText column — mirrors the
  // GET /api/memes/:slug path so share copy never disagrees with the page.
  let factText = meme.renderedFactText ?? "";
  if (!factText) {
    const [fact] = await db
      .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
      .from(factsTable)
      .where(and(eq(factsTable.id, meme.factId), factPublic()))
      .limit(1);
    const rawTemplate = fact?.text ?? fact?.canonicalText ?? "";
    factText = creatorName && rawTemplate
      ? renderPersonalized(rawTemplate, creatorName, creatorPronouns)
      : (fact?.canonicalText ?? fact?.text ?? "");
  }

  return { status: "ok", creatorName, factText, permalink };
}

// ── Intent URL builders ────────────────────────────────────────────────────
function buildTwitterIntentUrl(text: string, permalink: string, hashtags: string[]): string {
  const params = new URLSearchParams();
  params.set("text", text);
  params.set("url", permalink);
  if (hashtags.length > 0) params.set("hashtags", hashtags.join(","));
  // twitter.com/intent/tweet remains the recommended path in 2026 (confirmed
  // via X for Websites docs; x.com/intent/post exists but reportedly opens an
  // X-app login screen inside the in-app browser on some platforms).
  return `https://twitter.com/intent/tweet?${params.toString()}`;
}

function buildMailtoUrl(subject: string, body: string): string {
  const params = new URLSearchParams();
  params.set("subject", subject);
  params.set("body", body);
  // mailto: URLs use RFC 3986 encoding, but URLSearchParams emits
  // form-urlencoded (spaces as `+`). Mail clients vary in their tolerance —
  // Apple Mail and Gmail accept `+` for spaces, but Outlook will sometimes
  // render the `+` literally. Normalize to `%20` for the widest support.
  return `mailto:?${params.toString().replace(/\+/g, "%20")}`;
}

// ── Route handler ──────────────────────────────────────────────────────────
router.get("/share-copy/:memeId/:platform", async (req: Request, res: Response) => {
  if (!takeBucket(rateKeyFor(req))) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }

  const slug = String(req.params["memeId"] ?? "").trim();
  const platform = String(req.params["platform"] ?? "").trim();
  if (!slug) {
    res.status(400).json({ error: "memeId is required" });
    return;
  }
  if (!(VALID_PLATFORMS as readonly string[]).includes(platform)) {
    res.status(400).json({ error: `Invalid platform. Expected one of: ${VALID_PLATFORMS.join(", ")}` });
    return;
  }

  const meme = await resolveMeme(slug, req);
  if (meme.status === "not_found") {
    res.status(404).json({ error: "Meme not found" });
    return;
  }
  if (meme.status === "deleted") {
    res.status(410).json({ error: "This meme has been removed." });
    return;
  }

  const vars = {
    name: meme.creatorName || "Someone",
    fact_text: meme.factText,
    permalink: meme.permalink,
  };
  await respondShareCopy(res, platform as ShareIntentPlatform, vars, "meme");
});

/**
 * An Overhype's share copy (plan PLAN_PHASE7_OVERHYPES.md §2): the same four
 * buttons and templates, keyed by its `/o/:slug`. `{name}` is the name it was
 * drawn with and `{fact_text}` the fact rendered with it. Seen by the same
 * rule as its page: a private one is not found to anyone but its owner and
 * admins, and a deleted one is not found.
 */
router.get("/share-copy/o/:slug/:platform", async (req: Request, res: Response) => {
  if (!takeBucket(rateKeyFor(req))) { res.status(429).json({ error: "Too many requests" }); return; }
  const slug = String(req.params["slug"] ?? "").trim();
  const platform = String(req.params["platform"] ?? "").trim();
  if (!(VALID_PLATFORMS as readonly string[]).includes(platform)) {
    res.status(400).json({ error: `Invalid platform. Expected one of: ${VALID_PLATFORMS.join(", ")}` });
    return;
  }
  const access = await overhypeForRequest(slug, req);
  if (access.status !== "viewable") { res.status(404).json({ error: "Overhype not found" }); return; }
  const o = access.overhype;
  const permalink = withShareMarker(`${getSiteBaseUrl()}/o/${o.slug}`);
  await respondShareCopy(res, platform as ShareIntentPlatform, {
    name: o.drawnAs?.name || o.ownerName || "Someone",
    fact_text: o.factText,
    permalink,
  }, "overhype");
});

/**
 * The two templates that name what is shared, per kind: a meme's are the
 * admin-editable `share_copy_*` rows; an Overhype's are its own keys, read the
 * same way, so an admin can edit them too once the rows exist.
 */
const NAMING_TEMPLATES = {
  meme: { emailSubject: ["share_copy_email_subject_template", DEFAULTS.emailSubjectTemplate], webShareTitle: ["share_copy_web_share_title_template", DEFAULTS.webShareTitleTemplate] },
  overhype: { emailSubject: ["share_copy_overhype_email_subject_template", "An Overhype of {name} on overhype.me"], webShareTitle: ["share_copy_overhype_web_share_title_template", "{name}, Overhyped, on overhype.me"] },
} as const;
type CopyKind = keyof typeof NAMING_TEMPLATES;

async function respondShareCopy(
  res: Response,
  platform: ShareIntentPlatform,
  vars: { name: string; fact_text: string; permalink: string },
  kind: CopyKind,
): Promise<void> {
  const { permalink } = vars;
  const naming = NAMING_TEMPLATES[kind];
  switch (platform) {
    case "twitter": {
      const [tpl, hashtagsRaw] = await Promise.all([
        getConfigString("share_copy_twitter_template", DEFAULTS.twitterTemplate),
        getConfigString("share_copy_twitter_hashtags", DEFAULTS.twitterHashtags),
      ]);
      const hashtags = parseHashtags(hashtagsRaw);
      const text = truncateForTwitter(applyTemplate(tpl, vars), hashtags.length);
      res.json({ platform: "twitter", url: permalink, text, hashtags, intentUrl: buildTwitterIntentUrl(text, permalink, hashtags) });
      return;
    }
    case "web_share": {
      const [titleTpl, textTpl] = await Promise.all([
        getConfigString(naming.webShareTitle[0], naming.webShareTitle[1]),
        getConfigString("share_copy_web_share_text_template", DEFAULTS.webShareTextTemplate),
      ]);
      res.json({ platform: "web_share", url: permalink, title: applyTemplate(titleTpl, vars), text: applyTemplate(textTpl, vars) });
      return;
    }
    case "copy_link": {
      res.json({ platform: "copy_link", url: permalink });
      return;
    }
    case "email": {
      const [subjectTpl, bodyTpl] = await Promise.all([
        getConfigString(naming.emailSubject[0], naming.emailSubject[1]),
        getConfigString("share_copy_email_body_template", DEFAULTS.emailBodyTemplate),
      ]);
      const subject = applyTemplate(subjectTpl, vars);
      const body = applyTemplate(bodyTpl, vars);
      res.json({ platform: "email", url: permalink, subject, body, intentUrl: buildMailtoUrl(subject, body) });
      return;
    }
  }
}

export default router;
