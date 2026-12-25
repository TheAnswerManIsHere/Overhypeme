#!/usr/bin/env node
/**
 * Do shared links show a real preview on the deployed site? (launch Phase 6,
 * increment 2, S8; plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2.)
 * ────────────────────────────────────────────────────────────────────────────
 * Through the real domain, as Facebook's and X's crawlers, it fetches each
 * kind's permalink — an Overhype, an AI Image, and a fact with a recipient's name —
 * reads the OG shell the worker serves, then fetches the image that shell
 * advertises. It fails unless:
 *   - the shell is a 200 carrying og:title and og:image;
 *   - the title is the item's own, not the site's generic card (for a fact,
 *     it carries the recipient's name);
 *   - the image is not the generic site card, answers 200 as an image, and
 *     sets no cookie (a picture answered with a cookie is one a link preview
 *     may refuse; launch Phase 17, increment 7).
 * `--home` checks "/" (launch Phase 17, increment 7): the page itself, whose
 * card IS the site card, so it needs only a title and an image that answers
 * 200 as an image. Its image is served off the worker, so it carries Google's
 * cookie; that is reported as a note, not a failure.
 * The generic fallback card passing is a failure: that is what a broken
 * worker route or a missing item looks like to a crawler.
 *
 * Read-only: GETs only. Runs in the `live` lane after a publish and a worker
 * deploy, both David's to trigger:
 *   node scripts/check-share-previews.mjs --overhype <slug> --ai-image <slug> --fact <id> [--home] [--name Raena] [--base https://overhype.me]
 * Any kind can be left out; at least one is required. Exit 1 on any failure.
 */
import { pathToFileURL } from "node:url";

export const CRAWLERS = [
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Twitterbot/1.0",
];
const GENERIC_IMAGE = /\/og-default\.png(\?|$)/;
const GENERIC_TITLE = /^(overhype\.me|Not found · overhype\.me|Removed · overhype\.me)$/;

/** HTML entity decoding for the few entities the shell's escaper writes. */
export function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** The og:* properties a shell declares. */
export function parseOg(html) {
  const out = {};
  for (const m of html.matchAll(/<meta\s+property="(og:[a-z:_]+)"\s+content="([^"]*)"\s*\/?>/gi)) {
    out[m[1]] = decodeEntities(m[2]);
  }
  return out;
}

/** What is wrong with a shell, judged on its own: [] when it is the item's own card. */
export function shellFailures(label, status, og, expect = {}) {
  const f = [];
  if (status !== 200) f.push(`${label}: the shell answered ${status}`);
  const title = og["og:title"];
  const image = og["og:image"];
  // The home page's card IS the site card, so the generic checks are not asked of it.
  const own = !expect.home;
  if (!title) f.push(`${label}: no og:title`);
  else if (own && GENERIC_TITLE.test(title)) f.push(`${label}: the generic card's title ("${title}")`);
  else if (expect.titleIncludes && !title.includes(expect.titleIncludes)) f.push(`${label}: og:title "${title}" does not name ${expect.titleIncludes}`);
  if (!image) f.push(`${label}: no og:image`);
  else if (own && GENERIC_IMAGE.test(image)) f.push(`${label}: the generic site card's image`);
  return f;
}

/** What is wrong with the image a shell advertises: [] when it answers 200 as an image, with no cookie unless `cookieAllowed`. */
export function imageFailures(label, status, contentType, setCookie = null, cookieAllowed = false) {
  if (status !== 200) return [`${label}: its image answered ${status}`];
  if (!/^image\//i.test(contentType ?? "")) return [`${label}: its image is ${contentType || "untyped"}, not an image`];
  if (setCookie && !cookieAllowed) return [`${label}: its image sets a cookie, which a link preview may refuse`];
  return [];
}

/** The permalinks to check, from the command line. */
export function targets(argv) {
  const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const base = (arg("base") ?? "https://overhype.me").replace(/\/+$/, "");
  const name = arg("name") ?? "Raena";
  const out = [];
  if (argv.includes("--home")) out.push({ label: "home page", url: `${base}/`, expect: { home: true } });
  if (arg("overhype")) out.push({ label: `Overhype ${arg("overhype")}`, url: `${base}/o/${encodeURIComponent(arg("overhype"))}` });
  if (arg("ai-image")) out.push({ label: `AI Image ${arg("ai-image")}`, url: `${base}/i/${encodeURIComponent(arg("ai-image"))}` });
  if (arg("fact")) {
    const q = new URLSearchParams({ displayName: name, pronouns: "she/her" });
    out.push({ label: `fact ${arg("fact")} for ${name}`, url: `${base}/facts/${encodeURIComponent(arg("fact"))}?${q}`, expect: { titleIncludes: name } });
  }
  return out;
}

async function check(t, ua) {
  const label = `${t.label} (${ua.split("/")[0]})`;
  const res = await fetch(t.url, { headers: { "user-agent": ua }, redirect: "manual" });
  const og = parseOg(await res.text());
  const failures = shellFailures(label, res.status, og, t.expect);
  if (og["og:image"] && !failures.some((f) => f.includes("image"))) {
    const img = await fetch(og["og:image"], { headers: { "user-agent": ua } });
    await img.arrayBuffer();
    const setCookie = img.headers.get("set-cookie");
    failures.push(...imageFailures(label, img.status, img.headers.get("content-type"), setCookie, !!t.expect?.home));
    if (setCookie && t.expect?.home) console.log(`  note: ${label}'s image sets a cookie (it is served off the worker)`);
  }
  console.log(`${failures.length ? "✗" : "✓"} ${label}: ${og["og:title"] ?? "(no title)"}`);
  return failures;
}

async function main() {
  const list = targets(process.argv.slice(2));
  if (!list.length) {
    console.error("Name at least one of --overhype <slug>, --ai-image <slug>, --fact <id>, --home.");
    process.exit(2);
  }
  const failures = [];
  for (const t of list) for (const ua of CRAWLERS) failures.push(...(await check(t, ua)));
  if (failures.length) {
    console.error(`\nFAIL — ${failures.length} problem(s):\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }
  console.log("\nOK — every shared link shows its own preview.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
