/**
 * Phase-5 Open Graph shell endpoint.
 *
 *   GET /api/og/m/:slug
 *
 * Returns crawler-targeted HTML with og:* / twitter:* tags. The Cloudflare
 * Worker fronting overhype.me/m/:slug rewrites bot UAs here; humans bypass
 * this endpoint entirely (the worker passes through to the static SPA).
 *
 * Soft-deleted memes return 410 with a generic OG card; missing memes 404
 * with the same. Live memes return 200 with the meme's own image as the
 * card.
 *
 * A public, live meme's 200 card is CACHE.OG_SHELL, set through
 * setPublicCache just before it is sent, so the public intent survives
 * Google's front end for the worker (Issue #596). A private meme's card is
 * setNoStore, and the generic not-found and removed cards declare nothing.
 */
import { escapeHtml } from "../lib/htmlEscape";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { memesTable, factsTable, usersTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { checkPersonalName } from "@workspace/api-zod";
import { availableGags, exampleImagePath } from "../lib/gags/resolver";
import { renderPersonalized } from "../lib/renderCanonical";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { itemAccess, memeItem } from "../lib/memeVisibility";
import { liveContent } from "../lib/contentVisibility";
import { overhypeForRequest } from "../lib/overhypes";
import { CACHE, setNoStore, setPublicCache } from "../lib/cacheHeaders";

const router: IRouter = Router();

const SITE_NAME = "overhype.me";
const SITE_TAGLINE = "Where legends are made up.";
const DEFAULT_OG_IMAGE_PATH = "/og-default.png";

/**
 * HTML escape for dynamic values that land inside attribute strings or text
 * nodes in the OG shell. We never accept HTML from these fields, but the
 * data is user-authored (display names, fact text), so escape is required.
 */
const esc = escapeHtml;

interface OgShellInput {
  title: string;
  description: string;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  imageAlt: string;
  canonicalUrl: string;
  redirectTo: string;
  /** When true, omits the meta-refresh so the page can be inspected in a browser. */
  noRedirect?: boolean;
}

function renderOgShell(input: OgShellInput): string {
  const {
    title,
    description,
    imageUrl,
    imageWidth,
    imageHeight,
    imageAlt,
    canonicalUrl,
    redirectTo,
    noRedirect,
  } = input;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(canonicalUrl)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="${esc(SITE_NAME)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(canonicalUrl)}" />
<meta property="og:image" content="${esc(imageUrl)}" />
<meta property="og:image:width" content="${imageWidth}" />
<meta property="og:image:height" content="${imageHeight}" />
<meta property="og:image:alt" content="${esc(imageAlt)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(imageUrl)}" />
${noRedirect ? "" : `<meta http-equiv="refresh" content="0;url=${esc(redirectTo)}" />`}
</head>
<body>
<h1>${esc(title)}</h1>
<p>${esc(description)}</p>
<img src="${esc(imageUrl)}" alt="${esc(imageAlt)}" width="${imageWidth}" height="${imageHeight}" />
<p><a href="${esc(redirectTo)}">View on ${esc(SITE_NAME)}</a></p>
</body>
</html>
`;
}

function aspectRatioToDims(ar: string | null | undefined): { width: number; height: number } {
  switch (ar) {
    case "portrait":  return { width: 1080, height: 1920 };
    case "landscape": return { width: 1920, height: 1080 };
    case "square":
    default:          return { width: 1080, height: 1080 };
  }
}

function firstLine(s: string, max = 100): string {
  const line = (s.split(/\r?\n/)[0] ?? "").trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
}

/**
 * Production memes are stored with a relative image path
 * (`/api/memes/<slug>/image`) so the SPA can resolve them on whatever
 * host it's running on. Social crawlers don't have a host context — they
 * fetch `og:image` exactly as written — so we MUST emit an absolute URL
 * here. Already-absolute URLs (e.g. R2 / Cloudinary CDN paths used by
 * older memes) pass through unchanged.
 */
function absolutize(url: string, base: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

router.get("/og/m/:slug", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");

  const slugParam = req.params["slug"];
  const slug = (typeof slugParam === "string" ? slugParam : "").trim();
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const canonicalUrl = `${baseUrl}/m/${slug}`;

  if (!slug) {
    res.status(404).send(renderOgShell({
      title: SITE_NAME,
      description: SITE_TAGLINE,
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`,
      imageWidth: 1200,
      imageHeight: 630,
      imageAlt: SITE_NAME,
      canonicalUrl: baseUrl,
      redirectTo: "/",
      noRedirect,
    }));
    return;
  }

  const [meme] = await db
    .select({ ...getTableColumns(memesTable), isLive: liveContent(memesTable) })
    .from(memesTable)
    .where(eq(memesTable.permalinkSlug, slug))
    .limit(1);

  if (!meme) {
    res.status(404).send(renderOgShell({
      title: `Not found · ${SITE_NAME}`,
      description: SITE_TAGLINE,
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`,
      imageWidth: 1200,
      imageHeight: 630,
      imageAlt: SITE_NAME,
      canonicalUrl,
      redirectTo: "/",
      noRedirect,
    }));
    return;
  }

  // Private (owner-only) memes must never render a rich public preview. OG
  // requests come from unauthenticated crawlers, so a private meme is not
  // viewable here. This runs BEFORE the not-live branch so a non-viewer gets
  // the SAME generic not-found card whether the private meme is live or
  // deleted (no existence disclosure). no-store so a later visibility change
  // isn't masked by a stale edge cache and the worker can't publicly cache it.
  const access = itemAccess(memeItem(meme), req);
  if (access === "private" || access === "not_found") {
    setNoStore(res);
    res.status(404).send(renderOgShell({
      title: `Not found · ${SITE_NAME}`,
      description: SITE_TAGLINE,
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`,
      imageWidth: 1200,
      imageHeight: 630,
      imageAlt: SITE_NAME,
      canonicalUrl,
      redirectTo: "/",
      noRedirect,
    }));
    return;
  }

  if (access === "removed") {
    // Don't leak any of the deleted meme's content (text, image URL, creator
    // name) — generic card only.
    res.status(410).send(renderOgShell({
      title: `Removed · ${SITE_NAME}`,
      description: "This meme has been removed.",
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`,
      imageWidth: 1200,
      imageHeight: 630,
      imageAlt: SITE_NAME,
      canonicalUrl,
      redirectTo: "/",
      noRedirect,
    }));
    return;
  }

  let factText = meme.renderedFactText ?? null;
  let createdByName: string | null = null;

  if (meme.createdById) {
    const [user] = await db
      .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
      .from(usersTable)
      .where(and(eq(usersTable.id, meme.createdById), eq(usersTable.isActive, true)))
      .limit(1);
    createdByName = user?.displayName ?? null;
    if (!factText) {
      const [fact] = await db
        .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
        .from(factsTable)
        .where(and(eq(factsTable.id, meme.factId), eq(factsTable.isActive, true)))
        .limit(1);
      const rawTemplate = fact?.text ?? fact?.canonicalText ?? "";
      factText = createdByName && rawTemplate
        ? renderPersonalized(rawTemplate, createdByName, user?.pronouns ?? null)
        : (fact?.canonicalText ?? fact?.text ?? "");
    }
  } else if (!factText) {
    const [fact] = await db
      .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
      .from(factsTable)
      .where(and(eq(factsTable.id, meme.factId), eq(factsTable.isActive, true)))
      .limit(1);
    factText = fact?.canonicalText ?? fact?.text ?? "";
  }

  const dims = aspectRatioToDims(meme.aspectRatio);
  const factLine = firstLine(factText ?? "", 110);
  const title = createdByName
    ? `${createdByName} — ${factLine || SITE_NAME}`
    : (factLine || SITE_NAME);
  const description = factLine
    ? `${factLine} · ${SITE_TAGLINE}`
    : SITE_TAGLINE;

  // Public intent is declared here and nowhere earlier, once the card is
  // known to be a live meme's 200 (Issue #596, Phase Two). Owners and admins
  // also reach here for a private meme (canViewMeme admits them); theirs is
  // no-store, so the worker can never store it.
  if (meme.isPublic) setPublicCache(res, CACHE.OG_SHELL);
  else setNoStore(res);

  res.status(200).send(renderOgShell({
    title,
    description,
    imageUrl: absolutize(meme.imageUrl, baseUrl),
    imageWidth: dims.width,
    imageHeight: dims.height,
    imageAlt: factLine || `Meme on ${SITE_NAME}`,
    canonicalUrl,
    redirectTo: `/m/${slug}`,
    noRedirect,
  }));
});

/**
 * An Overhype's preview card (plan PLAN_PHASE7_OVERHYPES.md §2), for the
 * crawler the worker routes `/o/:slug` to. Only a public, live Overhype gets
 * a rich card; anything else gets the generic not-found card, no-store, the
 * same whether it is private, deleted or missing (crawlers are anonymous).
 */
router.get("/og/o/:slug", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const slug = String(req.params["slug"] ?? "").trim();
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const canonicalUrl = `${baseUrl}/o/${slug}`;
  const access = await overhypeForRequest(slug, req);
  if (access.status !== "viewable" || !access.overhype.isPublic) {
    setNoStore(res);
    res.status(404).send(renderOgShell({
      title: `Not found · ${SITE_NAME}`, description: SITE_TAGLINE,
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`, imageWidth: 1200, imageHeight: 630, imageAlt: SITE_NAME,
      canonicalUrl, redirectTo: "/", noRedirect,
    }));
    return;
  }
  const o = access.overhype;
  setPublicCache(res, CACHE.OG_SHELL);
  const dims = aspectRatioToDims(o.shape);
  const factLine = firstLine(o.factText, 110);
  const name = o.drawnAs?.name ?? o.ownerName;
  res.status(200).send(renderOgShell({
    title: name ? `${name}, Overhyped — ${factLine || SITE_NAME}` : (factLine || SITE_NAME),
    // The visible AI label (plan PLAN_OVERHYPE_WHO.md, Q34: 1).
    description: factLine ? `Made with AI. ${factLine} · ${SITE_TAGLINE}` : `Made with AI. ${SITE_TAGLINE}`,
    imageUrl: `${baseUrl}/api/overhypes/${o.slug}/image`,
    imageWidth: dims.width,
    imageHeight: dims.height,
    imageAlt: factLine ? `Made with AI: ${factLine}` : `An Overhype made with AI on ${SITE_NAME}`,
    canonicalUrl,
    redirectTo: `/o/${o.slug}`,
    noRedirect,
  }));
});

/** The longest pronouns string a fact card reads (the share route's limit). */
const FACT_CARD_PRONOUNS_MAX = 120;

/** The recipient a fact link names, if any: a name the name rule admits, and pronouns of sane length. */
function factCardRecipient(req: Request): { name: string; pronouns: string | null } | null {
  const raw = req.query["displayName"];
  if (typeof raw !== "string" || !raw.trim()) return null;
  const checked = checkPersonalName(raw);
  if (!checked.ok) return null;
  const p = req.query["pronouns"];
  const pronouns = typeof p === "string" && p.trim() && p.trim().length <= FACT_CARD_PRONOUNS_MAX ? p.trim() : null;
  return { name: checked.value, pronouns };
}

/**
 * A fact's preview card (launch Phase 6, increment 2; plan
 * PLAN_PHASE6_THE_LOOP.md, Proposed Design 2), for the crawler the worker
 * routes `/facts/:id` to. A link naming a recipient (`?displayName=…&pronouns=…`)
 * gets the fact rendered for them; its card is no-store, since it carries a
 * name the sender typed and one card per name would fill the edge cache. A
 * nameless card is public. The picture is the fact's default gag's approved
 * example, else the site card. An inactive or missing fact gets the generic
 * not-found card, no-store.
 */
router.get("/og/facts/:factId", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const idParam = String(req.params["factId"] ?? "");
  const factId = /^\d{1,9}$/.test(idParam) ? Number(idParam) : null;
  const [fact] = factId == null ? [] : await db
    .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
    .from(factsTable)
    .where(and(eq(factsTable.id, factId), eq(factsTable.isActive, true)))
    .limit(1);
  if (!fact || factId == null) {
    setNoStore(res);
    res.status(404).send(renderOgShell({
      title: `Not found · ${SITE_NAME}`, description: SITE_TAGLINE,
      imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`, imageWidth: 1200, imageHeight: 630, imageAlt: SITE_NAME,
      canonicalUrl: baseUrl, redirectTo: "/", noRedirect,
    }));
    return;
  }

  const recipient = factCardRecipient(req);
  const text = recipient
    ? renderPersonalized(fact.text ?? fact.canonicalText ?? "", recipient.name, recipient.pronouns)
    : (fact.canonicalText ?? fact.text ?? "");
  const factLine = firstLine(text, 110);

  const exampleId = (await availableGags(factId))[0]?.examples.male ?? null;
  let image = { url: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`, width: 1200, height: 630 };
  if (exampleId != null) {
    const [attempt] = await db
      .select({ aspect: sql<string | null>`${imagePromptAttemptsTable.requestSettings}->>'aspectRatio'` })
      .from(imagePromptAttemptsTable)
      .where(eq(imagePromptAttemptsTable.id, exampleId))
      .limit(1);
    const dims = aspectRatioToDims(attempt?.aspect);
    image = { url: `${baseUrl}${exampleImagePath(exampleId)}`, ...dims };
  }

  const query = recipient
    ? `?${new URLSearchParams({ displayName: recipient.name, ...(recipient.pronouns ? { pronouns: recipient.pronouns } : {}) })}`
    : "";
  const path = `/facts/${factId}${query}`;
  if (recipient) setNoStore(res);
  else setPublicCache(res, CACHE.OG_SHELL);
  res.status(200).send(renderOgShell({
    title: factLine || SITE_NAME,
    description: recipient ? `A legend about ${recipient.name} · ${SITE_TAGLINE}` : SITE_TAGLINE,
    imageUrl: image.url,
    imageWidth: image.width,
    imageHeight: image.height,
    imageAlt: factLine || `A fact on ${SITE_NAME}`,
    canonicalUrl: `${baseUrl}${path}`,
    redirectTo: path,
    noRedirect,
  }));
});

export default router;
