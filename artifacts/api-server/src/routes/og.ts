/**
 * Phase-5 Open Graph shell endpoint.
 *
 *   GET /api/og/o/:slug
 *
 * Returns crawler-targeted HTML with og:* / twitter:* tags. The Cloudflare
 * Worker fronting overhype.me/o/:slug rewrites bot UAs here; humans bypass
 * this endpoint entirely (the worker passes through to the static SPA).
 *
 * Soft-deleted Overhypes return 410 with a generic OG card; missing Overhypes 404
 * with the same. Live Overhypes return 200 with the Overhype's own image as the
 * card.
 *
 * A public, live Overhype's 200 card is CACHE.OG_SHELL, set through
 * setPublicCache just before it is sent, so the public intent survives
 * Google's front end for the worker (Issue #596). A private Overhype's card is
 * setNoStore, and the generic not-found and removed cards declare nothing.
 */
import { publishedEnlargementOf } from "../lib/enlargements/files";
import { NO_INDEX, overhypeEmbedsSomeone, setNoIndex } from "../lib/memberPictures/searchExclusion";
import { rowRestricted, factPublic } from "../lib/reports/restrictions";
import { escapeHtml } from "../lib/htmlEscape";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { overhypesTable, factsTable, usersTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { checkPersonalName } from "@workspace/api-zod";
import { EMAIL_PICTURE_MAX_WIDTH, cutoutPictureFor, resolveEmailPicture } from "../lib/factOfTheDayPicture";
import { recipientPronouns, recipientQuery } from "../lib/recipientLink";
import { renderPersonalized } from "../lib/renderCanonical";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { itemAccess, overhypeItem } from "../lib/overhypeVisibility";
import { liveContent } from "../lib/contentVisibility";
import { aiImageForRequest } from "../lib/aiImages";
import { ogDimensions } from "../lib/pictureCopies/serve";
import { logger } from "../lib/logger";
import { storedOverhypePath } from "../lib/pictureCopies/overhypeFile";
import { CACHE, setNoStore, setPublicCache } from "../lib/cacheHeaders";
import { resolveHandle } from "../lib/handles";
import { loadCreatorHeader } from "../lib/creators";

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
  /** Null: the image's size is not known yet (a screen-size copy still to come), so none is stated. */
  imageWidth: number | null;
  imageHeight: number | null;
  imageAlt: string;
  canonicalUrl: string;
  redirectTo: string;
  /** When true, omits the meta-refresh so the page can be inspected in a browser. */
  noRedirect?: boolean;
  /** A Someone Else AI Image, or an Overhype embedding one: not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7). */
  noIndex?: boolean;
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
    noIndex,
  } = input;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(canonicalUrl)}" />
${noIndex ? `<meta name="robots" content="${NO_INDEX}" />\n` : ""}<meta property="og:type" content="website" />
<meta property="og:site_name" content="${esc(SITE_NAME)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(canonicalUrl)}" />
<meta property="og:image" content="${esc(imageUrl)}" />
${imageWidth != null && imageHeight != null ? `<meta property="og:image:width" content="${imageWidth}" />
<meta property="og:image:height" content="${imageHeight}" />
` : ""}<meta property="og:image:alt" content="${esc(imageAlt)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(imageUrl)}" />
${noRedirect ? "" : `<meta http-equiv="refresh" content="0;url=${esc(redirectTo)}" />`}
</head>
<body>
<h1>${esc(title)}</h1>
<p>${esc(description)}</p>
<img src="${esc(imageUrl)}" alt="${esc(imageAlt)}"${imageWidth != null && imageHeight != null ? ` width="${imageWidth}" height="${imageHeight}"` : ""} />
<p><a href="${esc(redirectTo)}">View on ${esc(SITE_NAME)}</a></p>
</body>
</html>
`;
}

/** The generic not-found card: the site's title and picture, nothing of the item asked for. */
function notFoundCard(baseUrl: string, canonicalUrl: string, noRedirect: boolean, title = `Not found · ${SITE_NAME}`): OgShellInput {
  return {
    title, description: SITE_TAGLINE,
    imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`, imageWidth: 1200, imageHeight: 630, imageAlt: SITE_NAME,
    canonicalUrl, redirectTo: "/", noRedirect,
  };
}

/**
 * A card's image (Issue #2017): the `og` screen-size copy of the picture stored at `sourcePath`, shown at
 * `url`, with that file's own size; while the copy is still to come, no size and a card that is not cached;
 * and for a path that is no copy source (an Overhype never baked), `url` itself at its nominal size, as before.
 */
async function ogImage(sourcePath: string | null, url: string, nominal: { width: number; height: number }): Promise<{ url: string; width: number | null; height: number | null; cacheable: boolean }> {
  const og = sourcePath ? await ogDimensions(sourcePath) : null;
  if (og === null) return { url, ...nominal, cacheable: true };
  const sized = new URL(url);
  sized.searchParams.set("size", "og");
  return og === "provisional"
    ? { url: sized.toString(), width: null, height: null, cacheable: false }
    : { url: sized.toString(), ...og, cacheable: true };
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
 * Production Overhypes are stored with a relative image path
 * (`/api/overhypes/<slug>/image`) so the SPA can resolve them on whatever
 * host it's running on. Social crawlers don't have a host context — they
 * fetch `og:image` exactly as written — so we MUST emit an absolute URL
 * here. Already-absolute URLs (e.g. R2 / Cloudinary CDN paths used by
 * older Overhypes) pass through unchanged.
 */
function absolutize(url: string, base: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

router.get("/og/o/:slug", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");

  const slugParam = req.params["slug"];
  const slug = (typeof slugParam === "string" ? slugParam : "").trim();
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const canonicalUrl = `${baseUrl}/o/${slug}`;

  if (!slug) {
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, baseUrl, noRedirect, SITE_NAME)));
    return;
  }

  const [overhype] = await db
    .select({ ...getTableColumns(overhypesTable), isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype") })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);

  if (!overhype) {
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, canonicalUrl, noRedirect)));
    return;
  }

  // Private (owner-only) Overhypes must never render a rich public preview. OG
  // requests come from unauthenticated crawlers, so a private Overhype is not
  // viewable here. This runs BEFORE the not-live branch so a non-viewer gets
  // the SAME generic not-found card whether the private Overhype is live or
  // deleted (no existence disclosure). no-store so a later visibility change
  // isn't masked by a stale edge cache and the worker can't publicly cache it.
  const access = itemAccess(overhypeItem(overhype), req);
  if (access === "private" || access === "not_found") {
    setNoStore(res);
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, canonicalUrl, noRedirect)));
    return;
  }

  if (access === "removed") {
    // Don't leak any of the deleted Overhype's content (text, image URL, creator
    // name) — generic card only.
    res.status(410).send(renderOgShell({
      title: `Removed · ${SITE_NAME}`,
      description: "This Overhype has been removed.",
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

  let factText = overhype.renderedFactText ?? null;
  let createdByName: string | null = null;

  if (overhype.createdById) {
    const [user] = await db
      .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
      .from(usersTable)
      .where(and(eq(usersTable.id, overhype.createdById), eq(usersTable.isActive, true)))
      .limit(1);
    createdByName = user?.displayName ?? null;
    if (!factText) {
      const [fact] = await db
        .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
        .from(factsTable)
        .where(and(eq(factsTable.id, overhype.factId), factPublic()))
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
      .where(and(eq(factsTable.id, overhype.factId), factPublic()))
      .limit(1);
    factText = fact?.canonicalText ?? fact?.text ?? "";
  }

  // An older Overhype's address can be a picture outside our storage, which takes no size: only our own image route does.
  const cardUrl = absolutize(overhype.imageUrl, baseUrl);
  const storedPath = cardUrl === `${baseUrl}/api/overhypes/${slug}/image`
    ? await storedOverhypePath({ slug, bakedAt: overhype.bakedAt, filePath: overhype.filePath, imageSource: overhype.imageSource }).catch((err) => {
        logger.warn({ err, slug }, "[og] an Overhype's stored file could not be looked for; its card keeps the full picture");
        return null;
      })
    : null;
  const image = await ogImage(storedPath, cardUrl, aspectRatioToDims(overhype.aspectRatio));
  const factLine = firstLine(factText ?? "", 110);
  const title = createdByName
    ? `${createdByName} — ${factLine || SITE_NAME}`
    : (factLine || SITE_NAME);
  const description = factLine
    ? `${factLine} · ${SITE_TAGLINE}`
    : SITE_TAGLINE;

  // Public intent is declared here and nowhere earlier, once the card is
  // known to be a live Overhype's 200 (Issue #596, Phase Two). Owners and admins
  // also reach here for a private Overhype (canViewOverhype admits them); theirs is
  // no-store, so the worker can never store it.
  if (overhype.isPublic && image.cacheable) setPublicCache(res, CACHE.OG_SHELL);
  else setNoStore(res);
  const noIndex = await overhypeEmbedsSomeone(overhype);
  if (noIndex) setNoIndex(res);

  res.status(200).send(renderOgShell({
    title,
    description,
    imageUrl: image.url,
    imageWidth: image.width,
    imageHeight: image.height,
    imageAlt: factLine || `An Overhype on ${SITE_NAME}`,
    canonicalUrl,
    redirectTo: `/o/${slug}`,
    noRedirect,
    noIndex,
  }));
});

/**
 * An AI Image's preview card (plan PLAN_PHASE7_OVERHYPES.md §2), for the
 * crawler the worker routes `/i/:slug` to. Only a public, live AI Image gets
 * a rich card; anything else gets the generic not-found card, no-store, the
 * same whether it is private, deleted or missing (crawlers are anonymous).
 */
router.get("/og/i/:slug", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const slug = String(req.params["slug"] ?? "").trim();
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const canonicalUrl = `${baseUrl}/i/${slug}`;
  const access = await aiImageForRequest(slug, req);
  if (access.status !== "viewable" || !access.aiImage.isPublic) {
    setNoStore(res);
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, canonicalUrl, noRedirect)));
    return;
  }
  const o = access.aiImage;
  const image = await ogImage(o.servedPath, `${baseUrl}/api/ai-images/${o.slug}/image`, aspectRatioToDims(o.shape));
  if (image.cacheable) setPublicCache(res, CACHE.OG_SHELL);
  else setNoStore(res);
  if (o.someone) setNoIndex(res);
  const factLine = firstLine(o.factText, 110);
  const name = o.drawnAs?.name ?? o.ownerName;
  res.status(200).send(renderOgShell({
    title: name ? `${name}, Overhyped — ${factLine || SITE_NAME}` : (factLine || SITE_NAME),
    // The visible AI label (plan PLAN_OVERHYPE_WHO.md, Q34: 1).
    // A maxed one says so (Phase 17 plan 3, M7); the card keeps the screen-size picture.
    description: `Made with AI.${(await publishedEnlargementOf(o.id)) ? " Maxed." : ""} ${factLine ? `${factLine} · ` : ""}${SITE_TAGLINE}`,
    imageUrl: image.url,
    imageWidth: image.width,
    imageHeight: image.height,
    imageAlt: factLine ? `Made with AI: ${factLine}` : `An AI Image made with AI on ${SITE_NAME}`,
    canonicalUrl,
    redirectTo: `/i/${o.slug}`,
    noRedirect,
    noIndex: o.someone,
  }));
});

/** The recipient a fact link names, if any: a name the share route's name rule admits, and its pronouns. */
function factCardRecipient(req: Request): { name: string; pronouns: string | null } | null {
  const raw = req.query["displayName"];
  if (typeof raw !== "string" || !raw.trim()) return null;
  const checked = checkPersonalName(raw);
  return checked.ok ? { name: checked.value, pronouns: recipientPronouns(req.query["pronouns"]) } : null;
}

/** A fact id from a path segment: one to nine digits, else null. */
function parseFactId(raw: unknown): number | null {
  return typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

/**
 * The picture a fact card shows: the fact's example with the moderator's
 * "your face here" cut-out drawn on, as the site shows it, else the site card
 * (#1910). Never the bare example: the site never shows the model's face
 * uncovered, and a link preview cannot draw the cut-out the way a browser
 * does, so it gets the example's saved copy with the cut-out baked in, the
 * same one the Fact of the Day email uses (`resolveEmailPicture`,
 * `cutoutPictureFor`). An example with no placement yet gets the site card.
 *
 * The picture is addressed under `/api/og/` (launch Phase 17, increment 7):
 * on overhype.me only `/api/og/*` and the Overhype and AI Image image paths go
 * through the worker that strips Google's cookie, and this server issues no
 * CSRF cookie on `/api/og/*`. A picture answered with a cookie is one a link
 * preview may refuse to show (app.ts, PUBLIC_ASSET_PATH_PATTERNS).
 */
async function factCardImage(factId: number, baseUrl: string): Promise<{ url: string; width: number; height: number }> {
  const picture = await resolveEmailPicture(factId, null);
  if (picture.kind !== "cutout") return { url: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`, width: 1200, height: 630 };
  const [attempt] = await db
    .select({ aspect: sql<string | null>`${imagePromptAttemptsTable.requestSettings}->>'aspectRatio'` })
    .from(imagePromptAttemptsTable)
    .where(eq(imagePromptAttemptsTable.id, picture.attemptId))
    .limit(1);
  // The drawn picture is the example's shape, no wider than the email's width.
  const natural = aspectRatioToDims(attempt?.aspect);
  const scale = Math.min(1, EMAIL_PICTURE_MAX_WIDTH / natural.width);
  return { url: `${baseUrl}/api/og/facts/${factId}/image`, width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) };
}

/**
 * A fact card's picture (#1910): the fact's example with its cut-out drawn
 * on, for a public fact whose example has a placement; anything else is a
 * 404. A moderator moving the oval or its label saves a new copy, which this
 * serves from then on (`cutoutPictureFor`). The card
 * names no recipient, so it is the same for every link to the fact and may
 * sit in the edge cache for its five minutes.
 */
router.get("/og/facts/:factId/image", async (req: Request, res: Response) => {
  const factId = parseFactId(req.params["factId"]);
  setNoStore(res);
  try {
    const picture = factId === null ? null : await resolveEmailPicture(factId, null);
    if (picture?.kind !== "cutout") { res.status(404).json({ error: "Not found" }); return; }
    const bytes = await cutoutPictureFor(picture);
    res.setHeader("Content-Type", "image/jpeg");
    setPublicCache(res, CACHE.GAG_EXAMPLE);
    res.status(200).end(bytes);
  } catch (err) {
    req.log.error({ err, factId }, "[og] a fact card's picture could not be drawn");
    if (!res.headersSent) { setNoStore(res); res.status(503).json({ error: "Picture unavailable" }); }
  }
});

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
  const notFound = () => {
    setNoStore(res);
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, baseUrl, noRedirect)));
  };
  const factId = parseFactId(req.params["factId"]);
  if (factId === null) return notFound();
  // Independent reads: the picture's comes back empty for an inactive fact.
  const [[fact], image] = await Promise.all([
    db.select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
      .from(factsTable)
      .where(and(eq(factsTable.id, factId), factPublic()))
      .limit(1),
    factCardImage(factId, baseUrl),
  ]);
  if (!fact) return notFound();

  const recipient = factCardRecipient(req);
  const text = recipient
    ? renderPersonalized(fact.text ?? fact.canonicalText ?? "", recipient.name, recipient.pronouns)
    : (fact.canonicalText ?? fact.text ?? "");
  const factLine = firstLine(text, 110);
  const path = recipient ? `/facts/${factId}?${recipientQuery(recipient.name, recipient.pronouns)}` : `/facts/${factId}`;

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

// The creator card (launch Phase 6, increment 5): a member's name and handle,
// with what is public on their page. Never cached, like the page's data, so a
// suspended or departing account's card goes with its page. An old handle in
// its hold gets the card of the account's current handle.
router.get("/og/creators/:handle", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  setNoStore(res);
  const noRedirect = req.query["noredirect"] === "1";
  const baseUrl = getSiteBaseUrl();
  const resolved = await resolveHandle(String(req.params["handle"] ?? ""));
  const creator = resolved.kind === "none" ? null : await loadCreatorHeader(resolved.userId);
  if (!creator) {
    res.status(404).send(renderOgShell(notFoundCard(baseUrl, baseUrl, noRedirect)));
    return;
  }
  const path = `/@${creator.handle}`;
  const name = creator.displayName?.trim() || `@${creator.handle}`;
  const counted = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? "" : "s"}` : null);
  const parts = [counted(creator.counts.overhypes, "Overhype"), counted(creator.counts["ai-images"], "AI Image"), counted(creator.counts.facts, "fact")].filter(Boolean);
  res.status(200).send(renderOgShell({
    title: `${name} (@${creator.handle}) · ${SITE_NAME}`,
    description: parts.length ? `${parts.join(" · ")} · ${SITE_TAGLINE}` : SITE_TAGLINE,
    imageUrl: `${baseUrl}${DEFAULT_OG_IMAGE_PATH}`,
    imageWidth: 1200,
    imageHeight: 630,
    imageAlt: `${name} on ${SITE_NAME}`,
    canonicalUrl: `${baseUrl}${path}`,
    redirectTo: path,
    noRedirect,
  }));
});

export default router;
