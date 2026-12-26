/** What David is shown before he approves a version, in plain English (docs/plans/PLAN_SDLC.md, part 3). */
import { execFileSync } from "node:child_process";
import { pages } from "./tested.mjs";

const MIGRATIONS = "lib/db/migrations";
/** What a visitor or member could notice a change in. Tests are not. */
const APP = /^(artifacts\/(overhype-me|api-server)\/(src|public|index\.html)|cloudflare\/og-router\/src\/|lib\/)/;
const TESTS = /(__tests__|\.test\.|\.spec\.|\/testing\/)/;
/** SQL that takes something away, renames it or changes its type. */
const REMOVES = /\b(DROP\s+(TABLE|COLUMN|TYPE|SCHEMA|(MATERIALIZED\s+)?VIEW)|TRUNCATE|DELETE\s+FROM|RENAME\s+(TO|COLUMN)|ALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE)\b/i;

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

/** The migrations this version adds to a database migrated as far as `migrated`, in order. */
export function pendingMigrations(root, sha, migrated) {
  const all = git(root, "ls-tree", "--name-only", sha, `${MIGRATIONS}/`).split("\n").map((f) => f.slice(MIGRATIONS.length + 1)).filter((f) => /^\d{4}\w*\.sql$/.test(f)).sort();
  const newest = Number(all.at(-1)?.slice(0, 4) ?? NaN);
  if (!(migrated <= newest)) throw new Error("production's database is migrated further than this version knows");
  return all.filter((f) => Number(f.slice(0, 4)) > migrated).map((file) => {
    const sql = git(root, "show", `${sha}:${MIGRATIONS}/${file}`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
    return { file, removes: REMOVES.test(sql) };
  });
}

/** The changes between the version now serving and this one, each marked as one the app itself is made of or not. */
export async function changesSince(gh, repo, root, serving, sha) {
  const { status } = await gh.get(`repos/${repo}/compare/${serving}...${sha}?per_page=1`);
  if (!["ahead", "identical"].includes(status)) throw new Error("this version does not follow from the one production is serving");
  return (await pages(gh, `repos/${repo}/compare/${serving}...${sha}`, "commits")).map((c) => {
    let files = null;
    try { files = git(root, "show", "--first-parent", "--name-only", "--format=", c.sha).split("\n").filter(Boolean); } catch { /* not in this checkout: counted as one members may notice */ }
    return { title: c.commit.message.split("\n")[0], app: !files || files.some((f) => APP.test(f) && !TESTS.test(f)) };
  });
}

// A title is somebody's words on a page of ours: shown as text, never as markup.
const text = (s) => s.replace(/[\\`*_[\]<>|~]/g, "\\$&").replace(/@/g, "@\u200b");
const each = (title, items, none) => [`**${title}**`, "", ...(items.length ? items.map((i) => `- ${i}`) : [none]), ""];

export function request({ sha, facts, evidence, changes, migrations }) {
  const removes = migrations.filter((m) => m.removes);
  return [
    `## May version ${sha.slice(0, 7)} go live?`,
    "",
    "Every suite passed on this exact version, and staging has run it. Approving releases it; rejecting changes nothing.",
    "",
    ...each("What members may notice", changes.filter((c) => c.app).map((c) => text(c.title)), "Nothing."),
    ...each("What changed underneath", changes.filter((c) => !c.app).map((c) => text(c.title)), "Nothing else."),
    ...each("Changes to the database", migrations.map((m) => `${m.file}${m.removes ? ": **removes or renames something, or changes its type**" : ""}`), "None."),
    ...(migrations.length ? [removes.length ? `${removes.length} of these may take something away. The version now serving was shown to work after each of them.` : "None of these removes anything, as far as their text shows. The version now serving was shown to work after each of them.", ""] : []),
    "**Can we go back afterwards?**",
    "",
    facts.back ? `As far as the database goes, yes: ${facts.serving.slice(0, 7)}, the version now serving, still works with it afterwards.` : "No. The version now serving could not be shown to work with the database afterwards.",
    "",
    ...each("The evidence", evidence.map((e) => `[${e.name}](${e.url}): every job passed${e.attempts > 1 ? `, on attempt ${e.attempts}` : ""}`), "None."),
    `Commit \`${sha}\`, image \`${facts.image}\`, Worker \`${facts.worker}\`.`,
  ].join("\n");
}
