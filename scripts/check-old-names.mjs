#!/usr/bin/env node
/**
 * One name everywhere (docs/plans/PLAN_OVERHYPE_RENAME.md): the bare AI picture is an AI Image, in the system's own names too.
 * ────────────────────────────────────────────────────────────────────────────
 * Fails the build when a NAME still says "overhype" for it: an identifier, a file path, a route, a SQL name, a key, a
 * test id or a stored-kind literal in the code trees. What may keep the word is listed below, each with its reason.
 *
 * Until the finished thing takes the word (the plan's increment 2, which turns this check to "meme"), a new name with
 * "overhype" in it is either the brand or a mistake.
 *
 * A DETECTOR, NOT A PROOF. Read as a name: any run of letters, digits and the joiners of names (_ - . / $) that holds
 * the word, unless it is the plain capitalised word (Overhype, Overhypes), which is text a person reads and another
 * check's business. A name built at run time from pieces is outside it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

export const ROOTS = ["artifacts", "lib", "scripts", "cloudflare"];

/** Files not read, by path, each with why. */
export const SKIPPED = [
  { path: /^lib\/db\/migrations\//, why: "applied migrations and their reverses: history, or the conversion itself" },
  { path: /^lib\/db\/baseline-reference\//, why: "the captured schema of a past date" },
  { path: /^lib\/db\/src\/aiImageKind\.test\.ts$/, why: "the test of the conversion, which names both" },
  { path: /^artifacts\/api-server\/fixtures\/legacy\//, why: "the historical fixture" },
  { path: /^artifacts\/api-server\/src\/lib\/aiDouble\/recordings\//, why: "recorded model requests: changing one falsifies the record" },
  { path: /^artifacts\/overhype-me\/e2e\/acceptance\/rename[A-Z]\w*(\.spec)?\.ts$/, why: "the acceptance tests of the rename, written to hold before, between and after its steps" },
  { path: /^scripts\/(__tests__\/)?check-old-names(\.test)?\.mjs$/, why: "this check" },
  { path: /^artifacts\/overhype-me\/src\/generated\/(help|memberHelp|legal)\//, why: "generated from the Manual, member help and the legal pages, whose words are the word check's" },
  { path: /\.(md|png|jpe?g|webp|ico|svg|mp3|onnx|woff2?|ttf|snap)$/, why: "prose, pictures, sound and models" },
];

/** What keeps the word. `name` is matched against the whole name found. */
export const KEPT = [
  { name: /overhype(\\*\.|[._-])?me(?![a-z]|https)|overhype\\?\.me|\/\/overhype\.test/i, why: "the brand: Overhype.me, its addresses and the overhype-me package" },
  { name: /overhype_?-?fit/i, why: "the fact classification field, \"Overhype fit\"" },
  { name: /overhyped/i, why: "the verb" },
  { name: /^overhype$/, file: /voiceLines\.ts$/, why: "the verb, in the site's voice" },
  { name: /^\/?OVERHYPE\/?$/, why: "the brand in capitals: the wordmark, and Overhype me" },
  { name: /turn-?into-?overhype|overhypeItHref|(^|-)overhype-it\b|(show|handle)Overhype|fact-card-overhype|overhype-of-this|making?-an?-overhype|overhype-a-friend/i, why: "the verb and the finished thing: Overhype me, Overhype it, Turn this into an Overhype" },
  { name: /used_?in_?overhype/i, why: "an AI Image an Overhype was made from: already the finished thing" },
  { name: /who-can-see-my-overhype|on-an-overhypes-page/, why: "help passages about the finished thing" },
  { name: /^overhype$/, file: /\/meme-builder\/copy\.ts$/, why: "whose audience the switch sets: the finished thing" },
  { name: /^overhype-(\$|abc|\[)?$|^overhype$/, file: /\/lib\/download(\.test)?\.ts$|routes\/render\.ts$|phase4\.render|MemePage\.test|ShareOptions\.tsx$/, why: "the finished thing's file name when it is saved" },
  { name: /^overhypes?$/, file: /handleRule\.ts$|handles\.test\.ts$/, why: "handles nobody may take" },
  { name: /^overhype(\/overhypeme)?$/, file: /codeSettings|productionConfig|taxonomy|[hH]ashtag|routes\.reviews|routes\/ai\.ts$|routes\.ai\.test|adminFactSheet\.test|redundantMechanism|shareCopy\.test|MemeShareModal\.test|settings/, why: "the app's name as a hashtag" },
  { name: /^overhype$/, file: /stripe|Stripe|costLedger\.bills|excludedClassesInventory|membershipCredits/, why: "the app tag on the Stripe account's objects" },
  { name: /^\.?overhype_(app|audit_\w+|credit\w*|membership|max_quantity|price|currency|amount|delivery\w*|visit)|metadata\.overhype_membership/, why: "brand-prefixed Stripe metadata, database roles and cookies" },
  { name: /overhype_(test|baseline|acceptance|e2e|app_exists)|^overhype$/, file: /setup-test-db|test-?db|\.sh$|databaseRules|acceptance-run|testDatabase|migrate|baseline|purchaseKit|docker/i, why: "the database's name, role and password" },
  { name: /^(\/|\/tmp\/|\w+\/)?overhype[-_.](test|baseline|acceptance|mail|storage|idle|history|guidance|email|e2e|dev|cleanup|celebrations|canary|og-router|sign-up|standalone|reauth|photos|legacy|seen|hero_seen|last_display_at|strip_done|facts_show)/, why: "brand-prefixed names of files, databases, browser storage and services" },
  { name: /overhype-og-router/, why: "the Cloudflare worker's name" },
  { name: /^overhype\.[a-z]/, why: "brand-prefixed browser-storage and database settings" },
  { name: /^x-overhype-/, why: "a brand-prefixed header" },
  { name: /OVERHYPE_(SOURCE_COMMIT|GUIDANCE_UAT)|overhypeApp/, why: "brand-prefixed settings of the build, and the app itself" },
  { name: /^overhype(-builder)?$/, file: /e2e\/a11yGuard\.spec\.ts$/, why: "the two scans' old ids, to read an earlier baseline" },
  { name: /PLAN_\w*OVERHYPE\w*/, why: "a dated plan's file" },
];

const NAME = /[A-Za-z0-9_$./\\-]*overhype[A-Za-z0-9_$./\\-]*/gi;
const trim = (name) => name.replace(/^[./\\$-]+(?=[A-Za-z_]*overhype)/i, (m) => (m.includes("/") ? m : "")).replace(/[.\\]+$/, "");

/** A pattern that ignores case matches text a person reads, unless the word stands in it joined to something, as in an address or an id. */
const readingText = (line) => line.replace(/\/(?:[^/\\\n]|\\.)+\/[gmsuy]*i[gmsuy]*/g, (re) => re.replace(/(?<![A-Za-z0-9_/-])overhypes?(?![A-Za-z0-9_-])|(?<=^\/|\\[sb])overhypes?(?![A-Za-z0-9_-])/gi, ""));

/** The names in one line of one file that nothing keeps. */
export function oldNames(file, source) {
  const line = readingText(source);
  const out = [];
  for (const [found] of line.matchAll(NAME)) {
    const name = trim(found);
    // Each part of a path or a dotted chain is a name of its own, so a kept one never covers its neighbour.
    if (/^([^A-Za-z]*|20)Overhypes?$/.test(name.replace(/\\b|\/[gimsuy]*$/g, ""))) continue;
    if (KEPT.some((k) => (!k.file || k.file.test(file)) && k.name.test(name) && !/overhype/i.test(name.replace(new RegExp(k.name, "gi"), "")))) continue;
    out.push(name);
  }
  return out;
}

export const isSkipped = (file) => SKIPPED.some((s) => s.path.test(file));

export function scan(files, read) {
  const violations = [];
  for (const file of files) {
    if (!SKIPPED.slice(0, -1).some((s) => s.path.test(file))) {
      const own = file.replace(/^artifacts\/overhype-me\//, "");
      if (/overhype/i.test(own) && oldNames(file, own).length) violations.push({ file, line: 0, name: own });
    }
    if (isSkipped(file)) continue;
    read(file).split("\n").forEach((line, i) => {
      if (/overhype/i.test(line)) for (const name of oldNames(file, line)) violations.push({ file, line: i + 1, name });
    });
  }
  return violations;
}

function main() {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...ROOTS], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);
  const violations = scan(files, (f) => { try { return readFileSync(path.join(REPO_ROOT, f), "utf8"); } catch { return ""; } });
  if (violations.length) {
    for (const v of violations) console.error(`  ✗ ${v.file}${v.line ? `:${v.line}` : ""} — ${v.name}`);
    console.error(`\ncheck-old-names: ${violations.length} name(s) still say "overhype" for something that is not the brand. The bare AI picture is an AI Image (aiImage, ai_image, ai-image). See scripts/check-old-names.mjs.`);
    process.exit(1);
  }
  console.log(`check-old-names: ${files.length} files, and nothing but the brand is named "overhype".`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
