/**
 * Migration 0255 (docs/plans/PLAN_OVERHYPE_RENAME.md, increment 4; PI-11): the Features screen's labels. Run on a
 * scratch database left just before it by the runner itself: every label some migration wrote is reworded, nothing but
 * those words changes, a wording it does not know is kept and named, a second run changes nothing, and the reverse
 * gives back the start.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type pg from "pg";

import { getMigrationsFolder } from "./migrate.js";
import { migrationScratch, runMigrationSql as run } from "./testing/migrationScratch.js";

const TAG = "0255_feature_labels";
const forward = fs.readFileSync(path.join(getMigrationsFolder(), `${TAG}.sql`), "utf8");
const reverse = fs.readFileSync(path.join(getMigrationsFolder(), "reverse", `${TAG}.sql`), "utf8");
const { create, copy, drop } = migrationScratch(TAG, async () => {});

type Flag = { key: string; display_name: string; description: string | null };
const flags = async (c: pg.Client): Promise<Flag[]> => (await c.query("SELECT * FROM feature_flags ORDER BY key")).rows;
const permissions = async (c: pg.Client) => (await c.query("SELECT * FROM tier_feature_permissions ORDER BY tier, feature_key")).rows;
const keysAndDates = (all: Flag[]) => all.map(({ display_name: _n, description: _d, ...rest }) => rest);
const wordsOf = (all: Flag[]) => all.map((f) => `${f.display_name}\n${f.description ?? ""}`).join("\n");

describe("migration 0255: the Features screen's labels use the two names", { concurrency: false }, () => {
  before(create);
  after(drop);

  it("rewords every label, changes nothing else, runs twice, and reverses", async () => {
    await copy(async (c) => {
      const [start, may] = [await flags(c), await permissions(c)];
      assert.match(wordsOf(start), /meme/i, "there is something to reword");
      const said: string[] = [];
      c.on("notice", (m) => said.push(m.message ?? ""));
      await run(c, forward);
      const done = await flags(c);
      assert.doesNotMatch(wordsOf(done), /meme/i);
      assert.equal(done.find((f) => f.key === "overhype_private_visibility")!.display_name, "Private Overhypes");
      // Drawn, so a picture: a look, an outfit and the free Hy are an AI Image's.
      for (const key of ["styled_looks", "virtual_outfits"]) assert.doesNotMatch(done.find((f) => f.key === key)!.description!, /Overhype/, key);
      assert.deepEqual([keysAndDates(done), await permissions(c)], [keysAndDates(start), may]);
      assert.ok(said.some((s) => /labels: 8 converted, 0 already converted, 0 left/.test(s)), said.join("\n"));
      await run(c, forward);
      assert.deepEqual(await flags(c), done, "run again");
      assert.ok(said.some((s) => /labels: 0 converted, 8 already converted, 0 left/.test(s)), said.join("\n"));
      await run(c, reverse);
      assert.deepEqual(await flags(c), start);
    });
  });

  it("knows the wordings from before the migrations' own, and keeps and names one nobody wrote in a migration", async () => {
    await copy(async (c) => {
      await c.query("UPDATE feature_flags SET description = 'Grants a higher meme generation rate limit (100/hour instead of 10/hour)' WHERE key = 'overhype_rate_limit_high'");
      await c.query("UPDATE feature_flags SET display_name = 'Private Memes', description = 'Ability to create private (unlisted) memes' WHERE key = 'overhype_private_visibility'");
      await c.query("UPDATE feature_flags SET description = 'Typed by hand' WHERE key = 'max_it'");
      await c.query("DELETE FROM feature_flags WHERE key = 'virtual_outfits'");
      const said: string[] = [];
      c.on("notice", (m) => said.push(m.message ?? ""));
      await run(c, forward);
      const now = Object.fromEntries((await flags(c)).map((f) => [f.key, f.description]));
      assert.doesNotMatch(wordsOf(await flags(c)), /meme/i);
      assert.match(now["overhype_rate_limit_high"]!, /Overhype save cap/);
      assert.equal(now["max_it"], "Typed by hand");
      assert.ok(!("virtual_outfits" in now), "a missing row is not made");
      assert.ok(said.some((s) => /max_it description: left as it is.*Typed by hand/.test(s)) && said.some((s) => /6 converted, 0 already converted, 1 left/.test(s)), said.join("\n"));
    });
  });
});
