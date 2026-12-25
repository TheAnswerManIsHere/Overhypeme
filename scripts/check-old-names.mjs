#!/usr/bin/env node
/**
 * One name everywhere (docs/plans/PLAN_OVERHYPE_RENAME.md): the finished, captioned thing is an Overhype, in the system's own names too.
 * ────────────────────────────────────────────────────────────────────────────
 * Fails the build when a NAME still says "meme" for it: an identifier, a file path, a route, a SQL name, a key, a
 * test id or a stored-kind literal in the code trees. What may keep the word is listed below, each with its reason.
 * Before the finished thing took the word "overhype", this check held that word for the bare picture, an AI Image.
 *
 * A DETECTOR, NOT A PROOF. Read as a name: any run of letters, digits and the joiners of names (_ - . / $) that holds
 * the word joined to something, and the bare word where code puts it (quoted alone, a key, a property, a SQL table).
 * The bare word in a sentence is text a person reads, which the word check reads instead. A name built at run time
 * from pieces is outside it.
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
  { path: /^lib\/db\/src\/(aiImageKind|overhypeKind)\.test\.ts$/, why: "the tests of the two conversions, which name both" },
  { path: /^lib\/db\/scripts\/check-migration-snapshots\.ts$/, why: "a list of applied migrations and what each did" },
  { path: /^lib\/db\/scripts\/rebuild-snapshots\.ts$/, why: "rebuilds the schema snapshots of past migrations, in the names they had" },
  { path: /^artifacts\/api-server\/fixtures\/legacy\//, why: "the historical fixture" },
  { path: /^artifacts\/api-server\/src\/testing\/legacyFixture\//, why: "the adapter that loads the historical fixture, in the names it was written in" },
  { path: /^artifacts\/api-server\/src\/testing\/namesAsOf0254\.ts$/, why: "the map a test uses to write in the names of before the rename" },
  { path: /^artifacts\/api-server\/src\/__tests__\/fixtures\/productionConfig\.ts$/, why: "production's settings as captured on a past date" },
  { path: /^artifacts\/api-server\/(scripts\/(upgrade-rehearsal|export-legacy-fixture)|src\/lib\/retirementLosses)\.ts$/, why: "read a database, or write a fixture, in the names of before the rename" },
  { path: /^artifacts\/api-server\/scripts\/(migrate-ai-backgrounds(-v2)?|fix-ai-backgrounds-db|migrate-storage-keys)\.ts$/, why: "one-off moves of files already stored, by the names those files have" },
  { path: /^artifacts\/api-server\/src\/lib\/aiDouble\/recordings\//, why: "recorded model requests: changing one falsifies the record" },
  { path: /^artifacts\/overhype-me\/e2e\/acceptance\/rename[A-Z]\w*(\.spec)?\.ts$/, why: "the acceptance tests of the rename, written to hold before, between and after its steps" },
  { path: /^scripts\/(__tests__\/)?check-old-names(\.test)?\.mjs$/, why: "this check" },
  { path: /^artifacts\/overhype-me\/src\/generated\/(help|memberHelp|legal)\//, why: "generated from the Manual, member help and the legal pages, whose words are the word check's" },
  { path: /\.(md|png|jpe?g|webp|ico|svg|mp3|onnx|woff2?|ttf|snap)$/, why: "prose, pictures, sound and models" },
];

/** What keeps the word. `name` is matched against the whole name found; `file` narrows it to the files it is true of. */
export const KEPT = [
  { name: /internet_memes?/, why: "a fact's reference to a meme in the ordinary sense" },
  { name: /potentialMeme/, file: /ncmec/i, why: "a field of the external child-safety reporting format" },
  { name: /PLAN_\w*MEME\w*|PR398_MEME\w*/, why: "a dated document's file" },
  { name: /\d{4}_\w*meme\w*/, why: "an applied migration's file" },
  { name: /^memes$/, file: /lib\/storageKeys\.ts$/, why: "the prefix files stored before the rename are still under: the one resolver" },
  { name: /^memes\/\$$/, file: /__tests__\/(copyright\.phase9|reports\.phase9|reports\.childSafetyDisposal|phase5\.contentVisibility|phase6\.privacyRule)\.test\.ts$/, why: "a file stored before the rename, still served, copied and destroyed where it lies" },
  { name: /^(share_copy_\w+|max_memes_per_fact)$/, file: /settingsRegistry\.ts$/, why: "settings an old migration moved, by the names it moved" },
  { name: /^meme_(private_visibility|rate_limit_high)$/, file: /baseline\.test\.ts$/, why: "rows of a database from before the rename, upgraded by the test" },
  { name: /\/api\/storage\/upload-meme/, file: /photoConfirmation\.test\.ts$/, why: "the address a form opened before the rename posts to, which is refused" },
  { name: /^memes$/, file: /scripts\/__tests__\/map\.unit\.test\.mjs$/, why: "an example in a test KITT owns and syncs here" },
  { name: /^memeId$/, file: /routes\.shareIntents\.test\.ts$/, why: "a body of before the rename, which is refused" },
  { name: /^meme(-builder)?$/, file: /e2e\/a11yGuard\.spec\.ts$/, why: "a scan's id of before the rename, translated to read main's baseline" },
  { name: /^meme$/, file: /routes\.reactions\.test\.ts$/, why: "a stored kind of before the rename, which is refused" },
  { name: /^\\b\)?memes?$|^memes?$/, file: /(AiImagePage|UnifiedUpgradeModal)\.test\.tsx$|oneBuilderKit\.ts$/, why: "a test that the word is not on the page" },
  { name: /^memes?(\\n[a-z]*)?$/, file: /(factEnrichment|reading|referenceResearch|visualConcepts|imagePrompt)Config\.ts$/, why: "a model instruction: changing its words changes what the model does" },
  // Renamed with what names them, in the plan's later increments; each entry goes with its increment.
  { name: /making-memes|make-a-memes?|my-meme|a-memes-page/, file: /components\/(help|overhype-builder)\//, why: "increment 3: the help page's address and its passages" },
  { name: /^meme$/, file: /lib\/reports\/mail\.ts$/, why: "increment 3: the noun in report emails" },
  { name: /^meme\/$/, file: /phase13\.invites\.test\.ts$/, why: "increment 3: the Seed invitation's words" },
  { name: /^memes$|meme-bake/, file: /recurringTasks\.ts$/, why: "increment 4: an admin screen's sentences" },
  { name: /^meme\$?$/, file: /components\/admin\/factSheet\/FactSheet\.tsx$/, why: "increment 4: an admin screen's sentence" },
  { name: /^\/meme$/, file: /admin\/trace\.test\.tsx$/, why: "increment 4: an admin screen's sentence" },
];

// The word in its three cases, never the letters where two words meet ("OneTimeMembership").
const NAME = /[A-Za-z0-9_$./\\-]*(?:meme|Meme|MEME)[A-Za-z0-9_$./\\-]*/g;
const trim = (name) => name.replace(/^[./\\$-]+(?=[A-Za-z_]*meme)/i, (m) => (m.includes("/") ? m : "")).replace(/[.\\-]+$/, "");

/** A pattern that ignores case matches text a person reads, unless the word stands in it joined to something, as in an address or an id. */
const readingText = (line) => line.replace(/\/(?:[^/\\\n]|\\.)+\/[gmsuy]*i[gmsuy]*/g, (re) => re.replace(/(?<![A-Za-z0-9_/-])memes?(?![A-Za-z0-9_-])|(?<=^\/|\\[sb])memes?(?![A-Za-z0-9_-])/gi, ""));

/** Where code puts a bare word as a name: quoted alone, a key, a property or variable, or after SQL's own words. */
const usedAsName = (line, at, end) => {
  const before = line.slice(0, at), after = line.slice(end);
  if (/^\s*(\*|\/\/|\/\*|#|--)/.test(line) || /(^|\s)\/\/ [^"'`]*$/.test(before)) return /["'`]$/.test(before) && /^["'`]/.test(after);
  if (/["'`]$/.test(before)) return /^["'`]/.test(after);
  if (/\b(FROM|JOIN|INTO|UPDATE|TABLE|ON|AS)\s+(public\.)?"?$/.test(before)) return true;
  if (/^\s*(:(?!\s*\*)|=(?!=)|=>|\?\.|\.[A-Za-z_]|\(|\[)/.test(after)) return /(^|[\s{(,;.!&|?:=<[]|\$\{)$/.test(before);
  return /[.{(]\s*$/.test(before) && /^\s*[,}).;&|?]/.test(after) && !/[A-Za-z]\s*\($/.test(before) || /[=(,:?&|]\s*$/.test(before) && /^\s*[,);]/.test(after) && !/["'`][^"'`]*$/.test(before);
};

/** The names in one line of one file that nothing keeps. */
export function oldNames(file, source) {
  const line = readingText(source);
  const out = [];
  for (const m of line.matchAll(NAME)) {
    const name = trim(m[0]);
    if (KEPT.some((k) => (!k.file || k.file.test(file)) && k.name.test(name) && !/meme/i.test(name.replace(new RegExp(k.name, "gi"), "")))) continue;
    const start = m.index + m[0].indexOf(name);
    const bare = /^memes?$/i.test(name);
    if (bare && !(name === name.toLowerCase() && usedAsName(line, start, start + name.length))) continue;
    out.push(name);
  }
  return out;
}

export const isSkipped = (file) => SKIPPED.some((s) => s.path.test(file));

export function scan(files, read) {
  const violations = [];
  for (const file of files) {
    if (!SKIPPED.slice(0, -1).some((s) => s.path.test(file))) {
      if (/meme/i.test(file) && oldNames(file, `"${file}"`).length) violations.push({ file, line: 0, name: file });
    }
    if (isSkipped(file)) continue;
    read(file).split("\n").forEach((line, i) => {
      if (/meme|Meme|MEME/.test(line)) for (const name of oldNames(file, line)) violations.push({ file, line: i + 1, name });
    });
  }
  return violations;
}

function main() {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...ROOTS], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);
  const violations = scan(files, (f) => { try { return readFileSync(path.join(REPO_ROOT, f), "utf8"); } catch { return ""; } });
  if (violations.length) {
    for (const v of violations) console.error(`  ✗ ${v.file}${v.line ? `:${v.line}` : ""} — ${v.name}`);
    console.error(`\ncheck-old-names: ${violations.length} name(s) still say "meme". The finished thing is an Overhype (overhype, overhypes); the bare AI picture is an AI Image (aiImage, ai_image, ai-image). See scripts/check-old-names.mjs.`);
    process.exit(1);
  }
  console.log(`check-old-names: ${files.length} files, and nothing is named "meme" but what is listed.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
