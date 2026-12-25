/**
 * Migration 0254 (docs/plans/PLAN_OVERHYPE_RENAME.md, increment 2; MNC-2, MNC-3, MNC-9, MNC-10): the finished thing is
 * stored as an Overhype. Run on a scratch database left just before it by the runner itself, holding a finished one and
 * an AI Image that share a number, each with everything that can hang off an item: every relation stays with its own
 * item, every baked file is recorded where it is, a second run changes nothing, what the migration cannot read stops it
 * whole, no tier gains or loses anything, and the reverse gives back the start.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";

import { applyMigrations, getMigrationsFolder } from "./migrate.js";

const TAG = "0254_overhype_kind";
const own = getMigrationsFolder();
const forward = fs.readFileSync(path.join(own, `${TAG}.sql`), "utf8");
const reverse = fs.readFileSync(path.join(own, "reverse", `${TAG}.sql`), "utf8");
const template = `overhype_kind_${crypto.randomBytes(3).toString("hex")}`;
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
  "share_intents", "picture_enlargements", "picture_copies", "picture_copy_conversion", "image_provenance", "ncmec_reports", "activity_feed", "async_jobs", "facts", "user_ai_images",
  "feature_flags", "tier_feature_permissions", "memes", "meme_enlargements", "quarantined_memes"];
const NOW_NAMED: Record<string, string> = { memes: "overhypes", meme_enlargements: "overhype_enlargements", quarantined_memes: "quarantined_overhypes" };
/** What a table is called in the database being read. */
const named = async (c: pg.Client, t: string): Promise<string> => ((await c.query(`SELECT to_regclass($1) IS NOT NULL AS there`, [t])).rows[0].there ? t : NOW_NAMED[t]!);
async function everything(c: pg.Client): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t] = (await c.query(`SELECT to_jsonb(t) AS r FROM ${await named(c, t)} t ORDER BY to_jsonb(t)->>'id', to_jsonb(t)::text`)).rows.map((r) => r.r);
  return out;
}
/** The catalogue's own words for what the migration renames and rebuilds. */
async function rules(c: pg.Client): Promise<string[]> {
  const tables: string[] = [];
  for (const t of TABLES) tables.push(await named(c, t));
  return (await c.query(`
    SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid::regclass::text = ANY ($1)
    UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY ($1)
    UNION ALL SELECT 'sequence ' || relname FROM pg_class WHERE relkind = 'S' AND relnamespace = 'public'::regnamespace
    UNION ALL SELECT prosrc FROM pg_proc WHERE proname = 'ncmec_reports_link_quarantine'
    UNION ALL SELECT table_name || '.' || column_name || ' ' || COALESCE(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY ($1)
    ORDER BY 1`, [tables])).rows.map((r) => r.d);
}

const N = 700_001; // the number both items carry
const evidence = "/objects/restricted/quarantine/meme-700001.jpg";
/** Where a baked file was stored, worked out here and not by the migration's own SQL. */
const oldFile = (slug: string): string => `/objects/memes/${crypto.createHash("sha256").update(`${slug}.jpg`).digest("hex").slice(0, 2)}/${slug}.jpg`;
const GRID: Array<[string, string, boolean]> = [["legendary", "meme_private_visibility", true], ["registered", "meme_private_visibility", false], ["legendary", "meme_rate_limit_high", true], ["registered", "meme_rate_limit_high", false]];

/** A finished one and an AI Image numbered alike, with different makers, and everything an item can have, on each. */
async function seed(c: pg.Client): Promise<void> {
  const q = (text: string, values: unknown[] = []) => c.query(text, values);
  await q(`INSERT INTO users (id) VALUES ('ana'), ('bo'), ('cy')`);
  const fact = (await q(`INSERT INTO facts (text, canonical_text, ai_meme_images) VALUES ('{NAME} made a meme of /m/ silence.', 'x', '{"male": ["/objects/ai_meme_1.png"]}') RETURNING id`)).rows[0].id;
  // Baked; saved with a recipe and not baked yet; stored as a file before recipes; and deleted.
  await q(`INSERT INTO memes (id, fact_id, template_id, image_url, permalink_slug, created_by_id, is_public, image_source, baked_at, deleted_at, rendered_fact_text) VALUES
    ($1, $2, 't', '/api/memes/MemeSlug01/image', 'MemeSlug01', 'ana', true, '{"type": "upload", "uploadKey": "/objects/p.png"}', now(), NULL, 'Ana made a meme'),
    ($1 + 1, $2, 't', '/api/memes/MemeSlug02/image', 'MemeSlug02', 'ana', false, '{"type": "upload", "uploadKey": "/objects/p.png"}', NULL, NULL, NULL),
    ($1 + 2, $2, 't', '/api/memes/MemeSlug03/image', 'MemeSlug03', 'ana', true, NULL, NULL, NULL, NULL),
    ($1 + 3, $2, 't', '/api/memes/MemeSlug04/image', 'MemeSlug04', 'ana', true, NULL, now(), now(), NULL)`, [N, fact]);
  await q(`INSERT INTO user_ai_images (id, user_id, fact_id, gender, storage_path, image_type, permalink_slug, is_public) VALUES
    ($1, 'bo', $2, 'neutral', '/objects/a.png', 'member_picture', 'ImageSlug1', true)`, [N, fact]);
  for (const kind of ["meme", "ai_image"]) {
    const finished = kind === "meme";
    const slug = finished ? "MemeSlug01" : "ImageSlug1";
    const href = finished ? `/m/${slug}` : `/i/${slug}`;
    const owner = finished ? "ana" : "bo";
    await q(`INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ('cy', $1, $2, $3)`, [kind, N, finished ? ["like"] : ["fire", "love"]]);
    await q(`INSERT INTO heat_events (user_id, fact_id, kind, item_kind, item_id) VALUES ('cy', $1, 'reaction', $2, $3)`, [fact, kind, N]);
    await q(`INSERT INTO item_status_records (item_kind, item_key, address, classification, was_public) VALUES ($1, $2, $3, 'removed', true)`, [kind, String(N), slug]);
    const report = (await q(`INSERT INTO content_reports (target_kind, target_key, category, intake, known_copies, form, target_snapshot, details) VALUES ($1, $2, 'about_me', 'legal', $3, '{"kind": "meme"}', '{"kind": "meme", "slug": "x"}', 'my meme') RETURNING id`,
      [kind, String(N), JSON.stringify([{ kind: finished ? "photo" : "meme", key: String(N), why: "embeds" }, { kind, key: String(N + 1), why: "exact" }, { kind: "photo", key: "/objects/p.png", why: "source" }])])).rows[0].id;
    await q(`INSERT INTO content_restrictions (target_kind, target_key, cause, report_id) VALUES ($1, $2, $3, $4)`, [kind, String(N), finished ? "report" : "child_safety", report]);
    const claim = (await q(`INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ($1, $2, 'hold') RETURNING id`, [kind, String(N)])).rows[0].id;
    await q(`INSERT INTO handling_copies (claim_id, target_kind, target_key, object_path, source_path) VALUES ($1, $2, $3, $4, $5)`, [claim, kind, String(N), `/objects/restricted/${kind}.jpg`, oldFile(slug)]);
    await q(`INSERT INTO quarantined_memes (meme_id, evidence_object_path, source, request_metadata) VALUES ($1, $2, 'human_report', $3)`, [finished ? N : null, evidence, JSON.stringify({ targetKind: kind, targetKey: String(N), reportId: report, note: "the meme at /m/x" })]);
    await q(`INSERT INTO share_intents (user_id, platform, item_kind, meme_id, ai_image_id) VALUES ('cy', 'whatsapp', $1, $2, $3)`, [kind, finished ? N : null, finished ? null : N]);
    for (const [type, key, data] of [
      ["reactions_received", `reactions:${kind}:${N}:2026-12-20`, { itemKind: kind, itemId: N, href, reactors: ["cy"] }],
      ["content_removed", `status:${kind}:${N}:1766000000000:removed`, { itemKind: kind, itemId: N, href }],
      ["made_from_your_fact", `made:${kind}:${N}`, { itemKind: kind, itemId: N, href, factId: fact }],
    ] as const) await q(`INSERT INTO activity_feed (user_id, action_type, event_key, metadata) VALUES ($1, $2::activity_type, $3, $4)`, [owner, type, key, JSON.stringify(data)]);
  }
  await q(`INSERT INTO activity_feed (user_id, action_type, message, event_key, metadata) VALUES ('bo', 'reactions_received', 'someone liked your meme', NULL, NULL), ('bo', 'reactions_received', NULL, 'reactions:fact:9:2026-12-20', '{"itemKind": "fact", "href": "/facts/9?from=/m/x"}')`);
  const run = (await q(`INSERT INTO picture_enlargements (image_id, user_id, request_id, period_ref, factor) VALUES ($1, 'bo', gen_random_uuid(), 'p', 2) RETURNING id`, [N])).rows[0].id;
  const failed = (await q(`INSERT INTO meme_enlargements (meme_id, enlargement_id, state, failure_code, path) VALUES ($1, $2, 'failed', 'meme_enlargement_gone', '/objects/memes/aa/MemeSlug01-max-1-1.jpg') RETURNING id`, [N, run])).rows[0].id;
  const queued = (await q(`INSERT INTO meme_enlargements (meme_id, enlargement_id, state) VALUES ($1, $2, 'queued') RETURNING id`, [N, run])).rows[0].id;
  await q(`INSERT INTO async_jobs (queue, payload, status, dedupe_key) VALUES ('meme_enlargement', $1, 'pending', $2), ('meme_enlargement', $3, 'failed', NULL)`, [JSON.stringify({ memeEnlargementId: queued }), `meme-enlargement:${queued}`, JSON.stringify({ memeEnlargementId: failed })]);
  const mail = { to: "cy@example.test", text: "See https://overhype.me/m/MemeSlug01", html: "<a>your meme</a>" };
  await q(`INSERT INTO async_jobs (queue, payload, status) VALUES ('email', $1, 'pending'), ('picture_copies', $2, 'pending')`, [JSON.stringify(mail), JSON.stringify({ sourcePath: oldFile("MemeSlug01") })]);
  await q(`INSERT INTO image_provenance (id, kind, actor_kind, meme_slug, object_path, sha256, mime, byte_size, snapshot) VALUES (700001, 'meme_bake', 'member', 'MemeSlug01', $1, 'aa', 'image/jpeg', 9, '{"memeCreatorId": "ana", "caption": "a meme"}'), (700002, 'meme_live', 'system', 'MemeSlug02', NULL, 'bb', 'image/jpeg', 9, '{}'), (700003, 'ai_marked', 'system', NULL, '/objects/a.png', 'cc', 'image/jpeg', 9, '{}')`, [oldFile("MemeSlug01")]);
  await q(`UPDATE picture_copy_conversion SET covers_since = '2026-12-01', started_at = '2026-12-02', started_by = 'ana' WHERE kind = 'meme_bake'`);
  // A database from before the grid moved to code still holds its rows.
  for (const [tier, key, on] of GRID) await q(`INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ($1, $2, $3) ON CONFLICT (tier, feature_key) DO UPDATE SET enabled = $3`, [tier, key, on]);
}

/** The start, with only what the plan says changes, changed: written out here so that it does not repeat the SQL. */
function expected(start: Record<string, unknown[]>): Record<string, unknown[]> {
  const KIND_COLUMN: Record<string, string> = { reactions: "target_type", heat_events: "item_kind", item_status_records: "item_kind", content_reports: "target_kind", content_restrictions: "target_kind",
    preservation_claims: "target_kind", handling_copies: "target_kind", share_intents: "item_kind", picture_copy_conversion: "kind", image_provenance: "kind" };
  const WORDS: Record<string, string> = { meme: "overhype", meme_bake: "overhype_bake", meme_live: "overhype_live", meme_private_visibility: "overhype_private_visibility", meme_rate_limit_high: "overhype_rate_limit_high" };
  const to = (v: any) => WORDS[v] ?? v;
  const out = structuredClone(start) as Record<string, Array<Record<string, any>>>;
  const column = (t: string, was: string, now: string) => { for (const r of out[t]!) { r[now] = r[was]; delete r[was]; } };
  for (const [t, col] of Object.entries(KIND_COLUMN)) for (const r of out[t]!) r[col] = to(r[col]);
  column("share_intents", "meme_id", "overhype_id"); column("meme_enlargements", "meme_id", "overhype_id"); column("quarantined_memes", "meme_id", "overhype_id");
  column("image_provenance", "meme_slug", "overhype_slug"); column("facts", "ai_meme_images", "legacy_ai_images");
  for (const r of out["memes"]!) { r["file_path"] = r["baked_at"] ? oldFile(r["permalink_slug"]) : null; r["image_url"] = `/api/overhypes/${r["permalink_slug"]}/image`; }
  for (const r of out["content_reports"]!) for (const c of r["known_copies"]) c.kind = to(c.kind);
  for (const r of out["quarantined_memes"]!) r["request_metadata"].targetKind = to(r["request_metadata"].targetKind);
  for (const r of out["meme_enlargements"]!) if (r["failure_code"]) r["failure_code"] = "overhype_enlargement_gone";
  for (const r of out["feature_flags"]!) r["key"] = to(r["key"]);
  for (const r of out["tier_feature_permissions"]!) r["feature_key"] = to(r["feature_key"]);
  for (const r of out["async_jobs"]!) if (r["queue"] === "meme_enlargement") {
    r["queue"] = "overhype_enlargement"; r["payload"] = { overhypeEnlargementId: r["payload"].memeEnlargementId };
    if (r["dedupe_key"]) r["dedupe_key"] = `overhype-enlargement:${r["payload"].overhypeEnlargementId}`;
  }
  for (const r of out["activity_feed"]!) {
    if (r["event_key"]) r["event_key"] = r["event_key"].split(":").map(to).join(":");
    if (r["metadata"]?.itemKind) r["metadata"].itemKind = to(r["metadata"].itemKind);
    if (r["metadata"]?.href?.startsWith("/m/")) r["metadata"].href = `/o/${r["metadata"].href.slice(3)}`;
  }
  return out;
}
/** Rows in one order whatever their kind is called. */
const sorted = (all: Record<string, unknown[]>) => Object.fromEntries(Object.entries(all).map(([t, rows]) => [t, rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r as object).sort(([a], [b]) => a.localeCompare(b))))).sort()]));

/** A copy of the seeded database just before 0254. */
async function copy<T>(use: (c: pg.Client) => Promise<T>): Promise<T> {
  const name = `${template}_${made.length}`;
  await control.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
  made.push(name);
  const c = new pg.Client({ connectionString: urlOf(name) });
  await c.connect();
  try { return await use(c); } finally { await c.end(); }
}

describe("migration 0254: the finished thing is stored as an Overhype", { concurrency: false }, () => {
  before(async () => {
    control = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "before-0254-"));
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
      for (const line of [/reactions\.target_type overhype: 1 converted, 0 already converted, 0 left/, /file_path: 2 recorded, 0 left/, /image_url: 4 converted, 0 left/]) assert.ok(said.some((s) => line.test(s)), `${line}\n${said.join("\n")}`);
      const doneRules = await rules(c);
      assert.deepEqual(doneRules.filter((r) => /meme/i.test(r)), [], "no table, column, rule, index, sequence, default or function still says it");
      await run(c, forward);
      assert.deepEqual([await everything(c), await rules(c)], [done, doneRules], "run again");
      await run(c, reverse);
      assert.deepEqual(sorted(await everything(c)), sorted(start));
      assert.deepEqual(await rules(c), startRules);
    });
  });

  it("a publish cancelled before the new release started: the reverse gives back the old names and the runner applies the change again", async () => {
    await copy(async (c) => {
      const client = c as unknown as pg.PoolClient;
      const ledger = async () => (await c.query(`SELECT hash FROM drizzle.__drizzle_migrations ORDER BY hash`)).rows.map((r) => r.hash);
      const held = async () => (await c.query(`SELECT target_kind FROM content_restrictions WHERE target_key = $1 ORDER BY 1`, [String(N)])).rows.map((r) => r.target_kind);
      const [start, applied] = [await everything(c), await ledger()];
      await applyMigrations(client);
      const done = await everything(c);
      assert.deepEqual(sorted(done), sorted(expected(start)));
      assert.deepEqual([(await ledger()).length, await held()], [applied.length + 1, ["ai_image", "overhype"]]);
      await run(c, reverse);
      assert.deepEqual(sorted(await everything(c)), sorted(start));
      assert.deepEqual([await ledger(), await held()], [applied, ["ai_image", "meme"]], "the release being replaced sees every restriction again");
      await applyMigrations(client);
      assert.deepEqual([sorted(await everything(c)), await held()], [sorted(done), ["ai_image", "overhype"]]);
    });
  });

  it("the reverse refuses once something was made under the new names, and changes nothing", async () => {
    await copy(async (c) => {
      await run(c, forward);
      await c.query(`UPDATE overhypes SET baked_at = now(), file_path = '/objects/overhypes/ab/MemeSlug02.jpg' WHERE id = $1`, [N + 1]);
      const done = await everything(c);
      await assert.rejects(run(c, reverse), /1 finished item.*fix forward/);
      assert.deepEqual(await everything(c), done);
    });
  });

  it("a kind, a reference or a shape it cannot read stops it, and nothing is changed", async () => {
    for (const [why, plant, says] of [
      ["an unknown kind in a column", `INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ('mystery', '1', 'hold')`, /preservation_claims\.target_kind holds 1 row.*mystery/],
      ["an unknown known copy", `UPDATE content_reports SET known_copies = known_copies || '[{"kind": "mystery", "key": "1"}]' WHERE target_kind = 'meme'`, /1 report.* known copy/],
      ["an unknown case", `INSERT INTO quarantined_memes (evidence_object_path, source, request_metadata) VALUES ('/x', 'human_report', '{"targetKind": "mystery"}')`, /1 child-safety case/],
      ["an activity key of another shape", `INSERT INTO activity_feed (user_id, action_type, event_key) VALUES ('bo', 'reactions_received', 'later:meme:5')`, /1 activity key/],
      ["a picture address of another shape", `UPDATE memes SET image_url = 'https://overhype.me/api/memes/MemeSlug01/image' WHERE permalink_slug = 'MemeSlug01'`, /1 picture address/],
      ["both tables, as a publish's own guess could leave them", `CREATE TABLE overhypes (id integer)`, /both memes and overhypes exist/],
      ["both columns", `ALTER TABLE share_intents ADD COLUMN overhype_id integer`, /share_intents has both/],
    ] as const) {
      await copy(async (c) => {
        await c.query(plant);
        const start = [await everything(c), await rules(c)];
        await assert.rejects(run(c, forward), says, why);
        assert.deepEqual([await everything(c), await rules(c)], start, why);
      });
    }
  });

  it("the rules hold in the new words: a stored kind, a share's one item, a baked file's place, and a report's link to its case", async () => {
    await copy(async (c) => {
      await run(c, forward);
      await assert.rejects(c.query(`INSERT INTO reactions (user_id, target_type, target_id) VALUES ('ana', 'meme', 5)`), /reactions_target_type_check/);
      await assert.rejects(c.query(`INSERT INTO share_intents (user_id, platform, overhype_id, ai_image_id) VALUES ('cy', 'whatsapp', $1, $1)`, [N]), /share_intents_target_check/);
      await c.query(`INSERT INTO share_intents (user_id, platform, overhype_id) VALUES ('cy', 'whatsapp', $1)`, [N]);
      await assert.rejects(c.query(`UPDATE overhypes SET baked_at = now() WHERE id = $1`, [N + 1]), /overhypes_baked_file_check/);
      const cases = (await c.query(`SELECT id FROM quarantined_overhypes ORDER BY id LIMIT 1`)).rows[0].id;
      const linked = await c.query(`INSERT INTO ncmec_reports (match_source, evidence_uri, request_metadata) VALUES ('human_report', '/x', $1) RETURNING quarantine_id`, [JSON.stringify({ quarantineId: String(cases) })]).catch((err: Error) => err);
      if (linked instanceof Error) throw linked;
      assert.equal(String(linked.rows[0].quarantine_id), String(cases));
    });
  });
});
