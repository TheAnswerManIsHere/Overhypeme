/**
 * What staging and production say of a version: the AWS half of *eligible*
 * (docs/plans/PLAN_SDLC.md, part 3). A provider answers. Until AWS has a
 * staging site and a production one there is none, everything it would answer
 * counts as missing, and nothing is eligible.
 *
 * What these places answer may quote a member or a login. Nothing they say is
 * repeated here except a value whose shape is known.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const COMMIT = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** The acceptance tests' provider: a folder of records (artifacts/overhype-me/e2e/acceptance/sdlcKit.ts, `Records`). */
function recordProvider(dir) {
  const read = (file) => JSON.parse(readFileSync(path.join(dir, file), "utf8"));
  return {
    built: (sha) => read(`images/${sha}.json`),
    staging: () => read("sites/staging.json"),
    production: () => read("production-answer.json"),
    release: ({ commit, image, worker }) => writeFileSync(path.join(dir, "sites/production.json"), JSON.stringify({ ...read("sites/production.json"), commit, image, worker })),
  };
}

export function hosting(env) {
  if (!env.HOSTING_PROVIDER) return null;
  if (env.HOSTING_PROVIDER === "record" && env.HOSTING_STATE_DIR) return recordProvider(env.HOSTING_STATE_DIR);
  throw new Error("HOSTING_PROVIDER names no hosting this release knows");
}

/** What stops this version on the hosting side, and the facts the request shows. */
export function judgeHosting(provider, sha) {
  if (!provider) return { problems: ["AWS has no staging or production site yet, so there is no image, Worker, staging check, setting or migration trial to go by"], facts: null };
  const problems = [];
  const ask = (what, question) => {
    try {
      const answer = question();
      if (answer && typeof answer === "object" && !answer.error) return answer;
    } catch { /* the reason may quote anything, so it stays unsaid */ }
    problems.push(`${what} could not be read; the reason is in its private log`);
    return null;
  };
  const built = ask("the record of the image and the Worker built from this commit", () => provider.built(sha));
  if (built && !DIGEST.test(built.image)) problems.push("no image is recorded as built from this commit");
  if (built && !DIGEST.test(built.worker)) problems.push("no Worker is recorded as built from this commit");

  const staging = ask("staging's record", () => provider.staging());
  if (staging) {
    if (staging.commit !== sha) problems.push(`staging runs another commit than ${sha.slice(0, 7)}`);
    if (built && staging.image !== built.image) problems.push("the image staging ran is not the image built from this commit");
    if (built && staging.worker !== built.worker) problems.push("the Worker staging ran is not the Worker built from this commit");
    if (staging.checks !== "passed") problems.push("staging has not passed its checks");
    if (staging.migrations !== "passed") problems.push("the version now serving has not been shown to work after each of this version's migrations");
  }

  const production = ask("production's answer", () => provider.production());
  const migrated = Number(String(production?.migrated ?? "").match(/^(\d{4})\w*$/)?.[1] ?? NaN);
  if (production) {
    const settings = Object.entries(production.settings ?? {});
    const names = settings.filter(([, set]) => set !== true).map(([name]) => (/^[A-Z][A-Z0-9_]{0,80}$/.test(name) ? name : "one whose name cannot be shown"));
    if (names.length) problems.push(`production has no value for a setting it needs: ${names.join(", ")}`);
    if (!settings.length) problems.push("production did not say which settings it has");
    if (!COMMIT.test(production.release)) problems.push("production did not say which version is serving");
    if (Number.isNaN(migrated)) problems.push("production did not say how far its database is migrated");
    if (!["passed", "failed"].includes(production.earlierVersion)) problems.push("production did not say whether the version now serving could be gone back to");
  }
  return { problems, facts: problems.length ? null : { image: built.image, worker: built.worker, serving: production.release, migrated, back: production.earlierVersion === "passed" } };
}
