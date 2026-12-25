/**
 * Migration 0253 (docs/plans/PLAN_OVERHYPE_RENAME.md, increment 1; MNC-1, MNC-10): the stored kind of the bare AI
 * picture becomes `ai_image`. Run on a scratch database left at 0250 by the runner itself, holding a finished one and
 * an AI Image that share a number, each with everything that can hang off an item: every relation stays with its own
 * item, a second run changes nothing, what the migration cannot read stops it whole, the guards of 0240 still refuse
 * what they refused, and the reverse gives back the start.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";

import { applyMigrations, getMigrationsFolder } from "./migrate.js";

const TAG = "0253_ai_image_kind";
const own = getMigrationsFolder();
const forward = fs.readFileSync(path.join(own, `${TAG}.sql`), "utf8");
const reverse = fs.readFileSync(path.join(own, "reverse", `${TAG}.sql`), "utf8");
const template = `ai_image_kind_${crypto.randomBytes(3).toString("hex")}`;
const made: string[] = [];
let control: pg.Pool;

const urlOf = (name: string): string => { const u = new URL(process.env.DATABASE_URL!); u.pathname = `/${name}`; return u.href; };

/** What the runner does with a file: every statement in one transaction. */
async function run(c: pg.Client, sql: string): Promise<void> {
  await c.query("BEGIN");
  try {
    for (const statement of sql.split("--> statement-breakpoint")) await c.query(statement);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  }
}

/** Every table the migration touches, whole. Values come out as text, so nothing is compared loosely. */
const TABLES = ["reactions", "heat_events", "item_status_records", "content_reports", "content_restrictions", "preservation_claims", "handling_copies",
  "share_intents", "picture_enlargements", "vendor_file_cleanups", "picture_copy_conversion", "quarantined_memes", "activity_feed", "async_jobs", "memes", "user_ai_images"];
async function everything(c: pg.Client): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t] = (await c.query(`SELECT to_jsonb(t) AS r FROM ${t} t ORDER BY to_jsonb(t)->>'id', to_jsonb(t)::text`)).rows.map((r) => r.r);
  return out;
}
/** The catalogue's own words for what the migration rebuilds. */
async function rules(c: pg.Client): Promise<string[]> {
  return (await c.query(`
    SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid::regclass::text = ANY ($1)
    UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY ($1)
    UNION ALL SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY ($1)
    UNION ALL SELECT prosrc FROM pg_proc WHERE proname LIKE 'picture_enlargement%'
    UNION ALL SELECT 'enum ' || enumsortorder || ' ' || enumlabel FROM pg_enum WHERE enumtypid = 'activity_type'::regtype
    UNION ALL SELECT table_name || '.' || column_name || ' ' || COALESCE(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY ($1)
    ORDER BY 1`, [TABLES])).rows.map((r) => r.d);
}

const N = 700_001; // the number both items carry
const evidence = "/objects/restricted/quarantine/overhype-700001.jpg";

/** A finished one and an AI Image numbered alike, with different makers, and everything an item can have, on each. */
async function seed(c: pg.Client): Promise<void> {
  const q = (text: string, values: unknown[] = []) => c.query(text, values);
  await q(`INSERT INTO users (id) VALUES ('ana'), ('bo'), ('cy')`);
  const fact = (await q(`INSERT INTO facts (text, canonical_text) VALUES ('{NAME} can hear /o/ silence.', 'x') RETURNING id`)).rows[0].id;
  await q(`INSERT INTO memes (id, fact_id, template_id, image_url, permalink_slug, created_by_id) VALUES ($1, $2, 't', '/api/memes/MemeSlug01/image', 'MemeSlug01', 'ana')`, [N, fact]);
  await q(`INSERT INTO user_ai_images (id, user_id, fact_id, gender, storage_path, image_type, permalink_slug, is_public) VALUES
    ($1, 'bo', $2, 'neutral', '/objects/a.png', 'member_picture', 'ImageSlug1', true),
    ($1 + 1, 'bo', $2, 'neutral', '/objects/b.png', 'member_picture', 'ImageSlug2', false)`, [N, fact]);
  await q(`UPDATE user_ai_images SET deleted_at = now() WHERE id = $1`, [N + 1]);
  let n = 0;
  for (const kind of ["meme", "overhype"]) {
    n += 1;
    const slug = kind === "meme" ? "MemeSlug01" : "ImageSlug1";
    const href = kind === "meme" ? `/m/${slug}` : `/o/${slug}`;
    const owner = kind === "meme" ? "ana" : "bo";
    const other = kind === "meme" ? "photo" : "meme";
    await q(`INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ('cy', $1, $2, $3)`, [kind, N, kind === "meme" ? ["like"] : ["fire", "love"]]);
    await q(`INSERT INTO heat_events (user_id, fact_id, kind, item_kind, item_id) VALUES ('cy', $1, 'reaction', $2, $3)`, [fact, kind, N]);
    await q(`INSERT INTO item_status_records (item_kind, item_key, address, classification, was_public) VALUES ($1, $2, $3, 'removed', true)`, [kind, String(N), slug]);
    const report = (await q(`INSERT INTO content_reports (target_kind, target_key, category, intake, known_copies, form, target_snapshot, details) VALUES ($1, $2, 'about_me', 'legal', $3, '{"kind": "overhype"}', '{"kind": "overhype", "slug": "x"}', 'my overhype') RETURNING id`,
      [kind, String(N), JSON.stringify([{ kind: other, key: String(N), why: "embeds" }, { kind, key: String(N + 1), why: "exact" }, { kind: "photo", key: "/objects/p.png", why: "source" }])])).rows[0].id;
    await q(`INSERT INTO content_restrictions (target_kind, target_key, cause, report_id) VALUES ($1, $2, $3, $4)`, [kind, String(N), kind === "meme" ? "report" : "child_safety", report]);
    const claim = (await q(`INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ($1, $2, 'hold') RETURNING id`, [kind, String(N)])).rows[0].id;
    await q(`INSERT INTO handling_copies (claim_id, target_kind, target_key, object_path) VALUES ($1, $2, $3, $4)`, [claim, kind, String(N), `/objects/restricted/${kind}.jpg`]);
    await q(`INSERT INTO quarantined_memes (evidence_object_path, source, request_metadata) VALUES ($1, 'human_report', $2)`, [evidence, JSON.stringify({ targetKind: kind, targetKey: String(N), reportId: report, note: "the overhype at /o/x" })]);
    await q(`INSERT INTO share_intents (user_id, platform, item_kind, meme_id, overhype_id) VALUES ('cy', 'whatsapp', $1, $2, $3)`, [kind, kind === "meme" ? N : null, kind === "meme" ? null : N]);
    for (const [type, key, data] of [
      ["reactions_received", `reactions:${kind}:${N}:2026-12-20`, { itemKind: kind, itemId: N, href, reactors: ["cy"] }],
      ["content_removed", `status:${kind}:${N}:1766000000000:removed`, { itemKind: kind, itemId: N, href }],
      ["made_from_your_fact", `made:${kind}:${N}`, { itemKind: kind, itemId: N, href, factId: fact }],
    ] as const) await q(`INSERT INTO activity_feed (user_id, action_type, event_key, metadata) VALUES ($1, $2::activity_type, $3, $4)`, [owner, type, key, JSON.stringify(data)]);
  }
  for (const [type, key] of [["overhype_finished", "overhype:finished:41"], ["overhype_failed", "overhype:failed:42"], ["overhype_fact_off", `status:overhype:${N + 1}:1766000000001:fact_off`], ["overhype_fact_back", `status:overhype:${N + 1}:1766000000001:fact_back`]]) {
    await q(`INSERT INTO activity_feed (user_id, action_type, event_key, metadata) VALUES ('bo', $1::activity_type, $2, '{"href": "/o/ImageSlug2"}')`, [type, key]);
  }
  // Words of before 0232, an entry on a fact that names /o/ in the middle, and an entry with no address.
  await q(`INSERT INTO activity_feed (user_id, action_type, message, event_key, metadata) VALUES ('bo', 'reactions_received', 'someone liked your overhype', NULL, NULL), ('bo', 'reactions_received', NULL, 'reactions:fact:9:2026-12-20', '{"itemKind": "fact", "href": "/facts/9?from=/o/x"}'), ('bo', 'overhype_failed', NULL, 'overhype:failed:43', '{"href": null}')`);
  await q(`INSERT INTO picture_enlargements (image_id, user_id, request_id, period_ref, factor) VALUES ($1, 'bo', gen_random_uuid(), 'p', 2), ($1 + 1, 'bo', gen_random_uuid(), 'p', 2)`, [N]);
  await q(`UPDATE picture_enlargements SET image_id = NULL WHERE image_id = $1`, [N + 1]); // its picture purged since
  await q(`INSERT INTO vendor_file_cleanups (file_url, kind, hold_until) VALUES ('https://v.fal.media/a', 'overhype', now()), ('https://v.fal.media/b', 'friend_photo', now())`);
  await q(`UPDATE picture_copy_conversion SET covers_since = '2026-12-01', started_at = '2026-12-02', started_by = 'ana' WHERE kind = 'overhype'`);
  const mail = { to: "cy@example.test", text: "See https://overhype.me/o/ImageSlug1?utm_source=email and https://overhype.me/facts/9/o/x", html: '<a href="https://overhype.me/o/ImageSlug1">x</a>', delivery: { text: "https://overhype.me/o/ImageSlug1" } };
  await q(`INSERT INTO async_jobs (queue, payload, status, attempts) VALUES ('email', $1, 'pending', 0), ('email', $1, 'pending', 1), ('email', $1, 'done', 1), ('picture_copies', '{"sourcePath": "/objects/o/ImageSlug1"}', 'pending', 0)`, [JSON.stringify(mail)]);
}

/** The start, with only what the plan says changes, changed: written out here so that it does not repeat the SQL. */
function expected(start: Record<string, unknown[]>): Record<string, unknown[]> {
  const KIND_COLUMN: Record<string, string> = { reactions: "target_type", heat_events: "item_kind", item_status_records: "item_kind", content_reports: "target_kind", content_restrictions: "target_kind",
    preservation_claims: "target_kind", handling_copies: "target_kind", share_intents: "item_kind", picture_enlargements: "source_kind", vendor_file_cleanups: "kind", picture_copy_conversion: "kind" };
  const to = (v: unknown) => (v === "overhype" ? "ai_image" : v);
  const out = structuredClone(start) as Record<string, Array<Record<string, any>>>;
  for (const [t, col] of Object.entries(KIND_COLUMN)) for (const r of out[t]!) r[col] = to(r[col]);
  for (const r of out["share_intents"]!) { r["ai_image_id"] = r["overhype_id"]; delete r["overhype_id"]; }
  for (const r of out["content_reports"]!) for (const c of r["known_copies"]) c.kind = to(c.kind);
  for (const r of out["quarantined_memes"]!) r["request_metadata"].targetKind = to(r["request_metadata"].targetKind);
  for (const r of out["activity_feed"]!) {
    r["action_type"] = r["action_type"].replace(/^overhype_/, "ai_image_");
    if (r["event_key"]) r["event_key"] = r["event_key"].split(":").map(to).join(":");
    if (r["metadata"]?.itemKind) r["metadata"].itemKind = to(r["metadata"].itemKind);
    if (r["metadata"]?.href?.startsWith("/o/")) r["metadata"].href = `/i/${r["metadata"].href.slice(3)}`;
  }
  // async_jobs is left alone: an email already queued goes out as composed, tried or not (the plan's settled decision).
  return out;
}
/** Rows in one order whatever their kind is called. */
const sorted = (all: Record<string, unknown[]>) => Object.fromEntries(Object.entries(all).map(([t, rows]) => [t, rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r as object).sort(([a], [b]) => a.localeCompare(b))))).sort()]));

/** A copy of the seeded database at 0250. */
async function copy<T>(use: (c: pg.Client) => Promise<T>): Promise<T> {
  const name = `${template}_${made.length}`;
  await control.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
  made.push(name);
  const c = new pg.Client({ connectionString: urlOf(name) });
  await c.connect();
  try { return await use(c); } finally { await c.end(); }
}

describe("migration 0253: the bare picture is stored as an AI Image", { concurrency: false }, () => {
  before(async () => {
    control = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "before-0253-"));
    fs.cpSync(own, folder, { recursive: true });
    const journalPath = path.join(folder, "meta/_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
    journal.entries = journal.entries.slice(0, journal.entries.findIndex((e: { tag: string }) => e.tag === TAG));
    fs.writeFileSync(journalPath, JSON.stringify(journal));
    await control.query(`CREATE DATABASE "${template}" TEMPLATE template0`);
    made.push(template);
    const pool = new pg.Pool({ connectionString: urlOf(template), max: 1 });
    process.env.DRIZZLE_MIGRATIONS_FOLDER = folder;
    try {
      const c = await pool.connect();
      try { await applyMigrations(c); await seed(c as unknown as pg.Client); } finally { c.release(); }
    } finally {
      delete process.env.DRIZZLE_MIGRATIONS_FOLDER;
      await pool.end();
      fs.rmSync(folder, { recursive: true });
    }
  });
  after(async () => {
    for (const name of made.reverse()) await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await control.end();
  });

  it("every relation keeps its own item, a second run changes nothing, and the reverse gives back the start", async () => {
    await copy(async (c) => {
      const start = await everything(c);
      const startRules = await rules(c);
      const said: string[] = [];
      c.on("notice", (m) => said.push(m.message ?? ""));
      await run(c, forward);
      const done = await everything(c);
      assert.deepEqual(sorted(done), sorted(expected(start)));
      assert.ok(said.some((s) => /reactions\.target_type: 1 converted, 0 already converted, 0 left/.test(s)), said.join("\n"));
      const doneRules = await rules(c);
      assert.deepEqual(doneRules.filter((r) => /overhype/i.test(r) && !r.includes("used_in_overhype_at")), [], "no rule, index, default or activity kind still says it");
      await run(c, forward);
      assert.deepEqual([await everything(c), await rules(c)], [done, doneRules], "run again");
      await run(c, reverse);
      assert.deepEqual(sorted(await everything(c)), sorted(start));
      assert.deepEqual(await rules(c), startRules);
    });
  });

  it("a publish cancelled before the new release started: the reverse gives back the old kinds and the runner applies the change again", async () => {
    await copy(async (c) => {
      const client = c as unknown as pg.PoolClient;
      const ledger = async () => (await c.query(`SELECT hash FROM drizzle.__drizzle_migrations ORDER BY hash`)).rows.map((r) => r.hash);
      const held = async () => (await c.query(`SELECT target_kind FROM content_restrictions WHERE target_key = $1 ORDER BY 1`, [String(N)])).rows.map((r) => r.target_kind);
      const [start, applied] = [await everything(c), await ledger()];
      await applyMigrations(client);
      const done = await everything(c);
      assert.deepEqual(sorted(done), sorted(expected(start)));
      assert.deepEqual([(await ledger()).length, await held()], [applied.length + 1, ["ai_image", "meme"]]);
      await run(c, reverse);
      assert.deepEqual(sorted(await everything(c)), sorted(start));
      assert.deepEqual([await ledger(), await held()], [applied, ["meme", "overhype"]], "the release being replaced sees every restriction again");
      await applyMigrations(client);
      assert.deepEqual([sorted(await everything(c)), await held()], [sorted(done), ["ai_image", "meme"]]);
    });
  });

  it("a schema that already has the new shapes beside the old ones, as a publish or a replay can leave it, ends the same", async () => {
    await copy(async (c) => {
      const start = await everything(c);
      await c.query(`ALTER TABLE share_intents ADD COLUMN ai_image_id integer`);
      for (const k of ["finished", "failed", "fact_off", "fact_back"]) await c.query(`ALTER TYPE activity_type ADD VALUE 'ai_image_${k}'`);
      await c.query(`INSERT INTO picture_copy_conversion (kind) VALUES ('ai_image')`);
      await run(c, forward);
      assert.deepEqual(sorted(await everything(c)), sorted(expected(start)));
      const { rows } = await c.query(`SELECT enumlabel FROM pg_enum WHERE enumtypid = 'activity_type'::regtype AND enumlabel ~ '^(overhype|ai_image)_' ORDER BY 1`);
      assert.deepEqual(rows.map((r) => r.enumlabel), ["ai_image_fact_back", "ai_image_fact_off", "ai_image_failed", "ai_image_finished"]);
    });
  });

  it("a kind or a reference it cannot read stops it, and nothing is changed", async () => {
    for (const [why, plant, says] of [
      ["an unknown kind in a column", `INSERT INTO vendor_file_cleanups (file_url, kind, hold_until) VALUES ('https://v.fal.media/c', 'mystery', now())`, /vendor_file_cleanups\.kind holds 1 row.*mystery/],
      ["an unknown known copy", `UPDATE content_reports SET known_copies = known_copies || '[{"kind": "mystery", "key": "1"}]' WHERE target_kind = 'meme'`, /1 report.* known copy/],
      ["an unknown case", `INSERT INTO quarantined_memes (evidence_object_path, source, request_metadata) VALUES ('/x', 'human_report', '{"targetKind": "mystery"}')`, /1 child-safety case/],
      ["an activity key of another shape", `INSERT INTO activity_feed (user_id, action_type, event_key) VALUES ('bo', 'reactions_received', 'later:overhype:5')`, /1 activity key/],
    ] as const) {
      await copy(async (c) => {
        await c.query(plant);
        const start = [await everything(c), await rules(c)];
        await assert.rejects(run(c, forward), says, why);
        assert.deepEqual([await everything(c), await rules(c)], start, why);
      });
    }
  });

  it("the guards on larger pictures refuse what they refused, in the new words", async () => {
    await copy(async (c) => {
      await run(c, forward);
      const insert = (kind: string, image: number | null, photo: string | null) =>
        c.query(`INSERT INTO picture_enlargements (image_id, user_id, request_id, period_ref, factor, source_kind, photo_path) VALUES ($1, 'ana', gen_random_uuid(), 'q', 2, $2, $3) RETURNING id`, [image, kind, photo]);
      await assert.rejects(insert("ai_image", null, null), /names its ai_image source/);
      await assert.rejects(insert("overhype", N + 1, null), /picture_enlargements_source_kind_check/);
      const id = (await insert("ai_image", N + 1, null)).rows[0].id;
      await assert.rejects(c.query(`UPDATE picture_enlargements SET source_kind = 'photo', image_id = NULL WHERE id = $1`, [id]), /fixed at insert/);
      await assert.rejects(c.query(`UPDATE picture_enlargements SET image_id = $2 WHERE id = $1`, [id, N]), /fixed at insert/);
      await assert.rejects(c.query(`INSERT INTO reactions (user_id, target_type, target_id) VALUES ('cy', 'overhype', 5)`), /reactions_target_type_check/);
      await c.query(`DELETE FROM user_ai_images WHERE id = $1`, [N + 1]);
      assert.equal((await c.query(`SELECT image_id FROM picture_enlargements WHERE id = $1`, [id])).rows[0].image_id, null, "a purged picture's run is kept");
    });
  });
});
