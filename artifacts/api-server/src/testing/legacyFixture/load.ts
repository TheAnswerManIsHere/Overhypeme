/**
 * The legacy-fixture loader (plan D7). Loads a committed fixture into an
 * EMPTY, marked test database, then:
 *
 * - resets every sequence past the fixture's rows, the two standalone
 *   membership sequences included (membershipEntitlements.ts:46-53);
 * - writes each media placeholder through the real storage service (the local
 *   double) with the ACL its producing writer sets (plan D5);
 * - restores the three freshness predicates with the real readers and
 *   re-checks them, failing the load on any row whose outcome differs from the
 *   source's (predicates.ts).
 *
 * The CLI (`scripts/load-legacy-fixture.ts`) refuses before this module is
 * imported: an unmarked database, a production environment, or a storage
 * backend other than the local double. A failed load is not resumed; the
 * target is disposable and is recreated.
 *
 * Order (plan D7): migrations (from the schema baseline) → THIS → the E2E account seed →
 * boot. The account seed comes after because `applyAdminGrant` inserts
 * identity-keyed rows that would collide with the fixture's ids.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { createCanvas } from "@napi-rs/canvas";

import { logger } from "../../lib/logger";
import { legacyOverhypePaths } from "../../lib/storageKeys";
import { includedTables, primaryKey, quoteIdent, sqlColumnRules, sqlName } from "./allowlist";
import type { ExportManifest, Row } from "./export";
import { journalHead, migrationSql } from "./journal";
import { sqlAsOf0155 } from "../stageLabelsAsOf0155";
import { RETIRED_ADMIN_CONFIG_KEYS } from "../../lib/retirementLosses";
import { objectPathOf, type MediaPlaceholder } from "./media";
import { fixtureRetirement, retireRows, withoutRetired, type FixtureRetirement } from "./retired";

/** Tables whose rows are product configuration: upserted over the migration seed rather than inserted. */
const CONFIG_TABLES = new Set([
  "feature_flags",
  "tier_feature_permissions",
  "entitlement_grid_revision",
  "look_styles",
  "fal_pricing_cache",
  "admin_config",
]);

const CHUNK = 200;

/**
 * The single reaction before 0223, which 0225 dropped (Issue #1625, increment
 * 2) and the committed fixture still carries: the loader adds it back for the
 * load, inserts the fixture's values into it, and the replays of 0199, 0223
 * and 0225 below convert them to sets and drop it again.
 */
const ERA_REACTION_TYPE = "reaction_type";

/**
 * The names before 0254 (docs/plans/PLAN_OVERHYPE_RENAME.md). The committed fixture and the migrations replayed below
 * are written in them, so the target goes back to them for the load (0254's own reverse, on tables still empty) and
 * 0254 runs again at its end. A fixture taken since carries today's names: its rows are put in the old ones here.
 */
const RENAME = "0254_overhype_kind";
const ERA_TABLES: Readonly<Record<string, string>> = { overhypes: "memes" };
const ERA_COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = { facts: { legacy_ai_images: "ai_meme_images" } };
/** Columns the old shape does not have. */
const SINCE_THE_RENAME: Readonly<Record<string, readonly string[]>> = { overhypes: ["file_path"] };
const eraTable = (table: string): string => ERA_TABLES[table] ?? table;
const eraColumn = (table: string, column: string): string => ERA_COLUMNS[table]?.[column] ?? column;

export function eraRow(table: string, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (!SINCE_THE_RENAME[table]?.includes(k)) out[eraColumn(table, k)] = v;
  if (table === "reactions" && out["target_type"] === "overhype") out["target_type"] = "meme";
  if (table === "overhypes" && typeof out["image_url"] === "string") out["image_url"] = out["image_url"].replace(/^\/api\/overhypes\//, "/api/memes/");
  for (const key of ["key", "feature_key"]) if (typeof out[key] === "string") out[key] = out[key].replace(/^overhype_(private_visibility|rate_limit_high)$/, "meme_$1");
  return out;
}

export interface LoadReport {
  rowCounts: Record<string, number>;
  placeholdersWritten: number;
  predicateProblems: string[];
  migrationHeads: { fixture: number; code: number };
}

export function readManifest(fixtureDir: string): ExportManifest {
  return JSON.parse(fs.readFileSync(path.join(fixtureDir, "manifest.json"), "utf8")) as ExportManifest;
}

export function readRows(fixtureDir: string, table: string): Row[] {
  const file = [table, eraTable(table)].map((t) => path.join(fixtureDir, `${t}.ndjson`)).find((f) => fs.existsSync(f));
  if (!file) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Row);
}

/** Refuses a fixture whose files do not match the digests its manifest records. */
export function verifyFixtureFiles(fixtureDir: string, manifest: ExportManifest): string[] {
  const problems: string[] = [];
  for (const [name, digest] of Object.entries(manifest.files)) {
    const file = path.join(fixtureDir, name);
    if (!fs.existsSync(file)) {
      problems.push(`${name}: missing`);
      continue;
    }
    const actual = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    if (actual !== digest) problems.push(`${name}: sha256 ${actual} does not match the manifest's ${digest}`);
  }
  return problems;
}

export async function loadFixtureRows(
  fixtureDir: string,
  targetUrl: string,
): Promise<{ manifest: ExportManifest; rowCounts: Record<string, number>; migrationHeads: LoadReport["migrationHeads"]; retirement: FixtureRetirement; retiredFiles: Set<string> }> {
  const manifest = readManifest(fixtureDir);
  const bad = verifyFixtureFiles(fixtureDir, manifest);
  if (bad.length) throw new Error(`[legacy-fixture] the fixture's files do not match its manifest:\n  ${bad.join("\n  ")}`);

  const client = new pg.Client({ connectionString: targetUrl });
  await client.connect();
  const rowCounts: Record<string, number> = {};
  let retiredFiles = new Set<string>();
  const journal = journalHead();
  // Each table's rows are read once: the retirement and the insert loop share them.
  const cache = new Map<string, Row[]>();
  const rowsOf = (table: string): Row[] => cache.get(table) ?? cache.set(table, readRows(fixtureDir, table)).get(table)!;
  const retirement = fixtureRetirement(rowsOf);
  const retiredAt = new Date().toISOString();
  try {
    // The target must be empty of people, facts and Overhypes: the loader inserts the fixture's own ids.
    for (const t of ["users", "facts", "overhypes"]) {
      const { rows } = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${quoteIdent(t)}`);
      if (Number(rows[0]!.n) > 0) throw new Error(`[legacy-fixture] refusing to load: public.${t} already holds rows (load into a fresh database, before the account seed)`);
    }
    // The target must carry every migration this code knows (load order: push, migrate, then this).
    const targetHashes = new Set(
      (await client.query<{ hash: string }>(`SELECT hash FROM drizzle.__drizzle_migrations`).catch(() => ({ rows: [] as Array<{ hash: string }> }))).rows.map((r) => r.hash),
    );
    const missing = journal.hashes.filter((h) => !targetHashes.has(h)).length;
    if (missing > 0) throw new Error(`[legacy-fixture] refusing to load: the target lacks ${missing} of this code's ${journal.entries} migrations (run migrate first)`);
    if (journal.entries !== manifest.migrationHead.journalEntries) {
      logger.warn(
        { fixtureMigrations: manifest.migrationHead.journalEntries, fixtureLatestTag: manifest.migrationHead.latestTag, codeMigrations: journal.entries },
        "[legacy-fixture] the fixture predates this code's migrations; a failed insert below means: re-extract",
      );
    }

    await client.query("BEGIN");
    // The reverse takes 0254 off the ledger; the ledger is right again once it has run again below.
    const { rows: ledger } = await client.query<{ hash: string; created_at: string }>("SELECT hash, created_at FROM drizzle.__drizzle_migrations");
    await client.query(migrationSql(`reverse/${RENAME}`));
    // The fixture predates the approval record (0152) and the published and
    // draft sets (0157): its rows load in their own era's shape, with 0157's
    // rule off, and the two migrations run over them below, as a migrated
    // database's history did. Re-running 0157 re-creates its trigger, on.
    await client.query("ALTER TABLE fact_gags DISABLE TRIGGER fact_gags_published_needs_approved_fact");
    await client.query(`ALTER TABLE public.reactions ADD COLUMN ${quoteIdent(ERA_REACTION_TYPE)} varchar(16)`);
    for (const entry of includedTables()) {
      const table = sqlName(entry.table);
      // A setting a migration retired is not restored over its deletion (0149),
      // and nor are the refresh and resubmission reviews 0151 retired.
      const allRows = retireRows(table, rowsOf(table), retirement, retiredAt);
      const rows = table === "admin_config"
        ? allRows.filter((r) => !RETIRED_ADMIN_CONFIG_KEYS.includes(String((r as Record<string, unknown>)["key"])))
        : allRows.map((r) => eraRow(table, r));
      rowCounts[table] = rows.length;
      if (rows.length === 0) continue;
      const columns = sqlColumnRules(entry).filter((c) => c.rule !== "drop" && !SINCE_THE_RENAME[table]?.includes(c.column)).map((c) => eraColumn(table, c.column));
      if (table === "reactions") columns.push(ERA_REACTION_TYPE);
      const colList = columns.map(quoteIdent).join(", ");
      const pk = primaryKey(table);
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        let sql = `INSERT INTO public.${quoteIdent(eraTable(table))} (${colList}) OVERRIDING SYSTEM VALUE
                   SELECT ${colList} FROM json_populate_recordset(NULL::public.${quoteIdent(eraTable(table))}, $1::json)`;
        if (CONFIG_TABLES.has(table)) {
          const updates = columns.filter((c) => !pk.includes(c)).map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`);
          sql += ` ON CONFLICT (${pk.map(quoteIdent).join(", ")}) DO ${updates.length ? `UPDATE SET ${updates.join(", ")}` : "NOTHING"}`;
        }
        await client.query(sql, [JSON.stringify(chunk)]);
      }
    }

    // Sequences past the fixture's rows (Astra round 1: "subsequent inserts work").
    // The sequences a column owns, serial ('a') or identity ('i') — what pg_get_serial_sequence answers, in one query.
    const { rows: owned } = await client.query<{ tbl: string; col: string; seq: string }>(
      `SELECT c.relname AS tbl, a.attname AS col, s.oid::regclass::text AS seq
         FROM pg_class s
         JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
         JOIN pg_class c ON c.oid = d.refobjid
         JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
        WHERE s.relkind = 'S' AND c.relname = ANY($1::text[])`,
      [includedTables().map((e) => eraTable(sqlName(e.table)))],
    );
    for (const { tbl, col, seq } of owned) {
      await client.query(
        `SELECT setval($1, GREATEST(COALESCE((SELECT max(${quoteIdent(col)}) FROM public.${quoteIdent(tbl)}), 0), 1), (SELECT count(*) > 0 FROM public.${quoteIdent(tbl)}))`,
        [seq],
      );
    }
    // 0152 again, whole: the fixture predates its columns, so its facts get the
    // "ever approved" backfill a migrated database would hold (allowlist:
    // "drop"). Every other statement in it is a no-op on a migrated database.
    // Its stage label is read as 0155 renamed it (the fixture's reviews were
    // mapped the same way on load, retired.ts).
    // Its ALTERs refuse a table with pending trigger events, and the rows just
    // loaded queued the deferred live-fact trigger: those checks run first.
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query(sqlAsOf0155(migrationSql("0152_admin_actions_and_ever_approved")));
    // 0157 again, whole: a never-approved fact's approved gag versions become
    // its draft, as on a migrated database (the fixture predates it).
    await client.query(migrationSql("0157_published_and_draft_gags"));
    // 0160 again, whole: each fact's stored taxonomy becomes its first history
    // row (legacy_current), as on a migrated database. The fixture's legacy
    // enrichment versions are not loaded: 0160 dropped their table, and with it
    // the history rows 0159 made from them are not reproduced here.
    await client.query(migrationSql("0160_taxonomy_drops"));
    // 0199 again, whole: the fixture's reactions are in the retired vocabulary
    // (up, heart, down); they convert, and every target's stored counts are
    // derived from them, as on a migrated database.
    await client.query(migrationSql("0199_reactions_row"));
    // 0223 again, whole: each converted reaction becomes a one-element set,
    // and every target's stored numbers are derived from the sets.
    await client.query(migrationSql("0223_reactions_set"));
    // 0225 again, whole: the era column added above is dropped, as on a
    // migrated database.
    await client.query(migrationSql("0225_reactions_drop_reaction_type"));
    // 0203 again, whole: every onboarded account gets the handle a migrated
    // database would hold, derived from its synthetic display name.
    await client.query(migrationSql("0203_handles"));
    // 0248 again, whole: the old AI pictures no finished item needs are left out, as on
    // a migrated database. Their files are never written, so nothing is queued.
    await client.query(migrationSql("0248_old_ai_pictures"));
    // 0250 again, whole: an AI Image a loaded Overhype names is marked, as on a migrated database.
    await client.query(migrationSql("0250_ai_image_used_in_overhype"));
    // 0253 again, whole: 0199 above put back the rule on reactions in the words of its day.
    await client.query(migrationSql("0253_ai_image_kind"));
    // 0254 again, whole: the loaded rows take today's names, as on a migrated database.
    await client.query(migrationSql(RENAME));
    // 0255 again, whole: the loaded labels of the Features screen take today's words.
    await client.query(migrationSql("0255_feature_labels"));
    await client.query(`INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
      SELECT x.hash, x.created_at::bigint FROM json_to_recordset($1::json) AS x(hash text, created_at text)
       WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations m WHERE m.hash = x.hash)`, [JSON.stringify(ledger)]);
    retiredFiles = new Set((await client.query<{ path: string }>(
      `DELETE FROM stored_file_deletions WHERE reason = 'old_ai_pictures' RETURNING path`)).rows.map((r) => r.path));
    rowCounts["user_ai_images"] = Number((await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM user_ai_images`)).rows[0]!.n);
    rowCounts["upload_image_metadata"] = Number((await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM upload_image_metadata`)).rows[0]!.n);
    await client.query(
      `SELECT setval('membership_source_state_seq', GREATEST(COALESCE((SELECT max(source_state_as_of) FROM public.membership_entitlements), 0), 1), (SELECT count(*) > 0 FROM public.membership_entitlements))`,
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
  return { manifest, rowCounts, migrationHeads: { fixture: manifest.migrationHead.journalEntries, code: journal.entries }, retirement, retiredFiles };
}

function placeholderBytes(p: { ext: string; width: number; height: number }): { buffer: Buffer; contentType: string } {
  const w = Math.max(1, Math.min(2048, Math.round(p.width)));
  const h = Math.max(1, Math.min(2048, Math.round(p.height)));
  const canvas = createCanvas(w, h);
  const g = canvas.getContext("2d");
  g.fillStyle = "#6b6b6b";
  g.fillRect(0, 0, w, h);
  const ext = p.ext.toLowerCase();
  if (ext === "png") return { buffer: canvas.toBuffer("image/png"), contentType: "image/png" };
  if (ext === "webp") return { buffer: canvas.toBuffer("image/webp"), contentType: "image/webp" };
  if (ext === "gif") return { buffer: canvas.toBuffer("image/png"), contentType: "image/png" }; // a still frame is enough to resolve
  return { buffer: canvas.toBuffer("image/jpeg"), contentType: "image/jpeg" };
}

/** Write every placeholder but the retired files' through the real storage service, with its writer's ACL. Requires STORAGE_BACKEND=local-double. */
export async function writePlaceholders(manifest: ExportManifest, retiredFiles: ReadonlySet<string> = new Set()): Promise<number> {
  const { ObjectStorageService } = await import("../../lib/objectStorage");
  const storage = new ObjectStorageService();
  // One encoding per (format, size): the fixture's hundreds of placeholders share about ten.
  const encoded = new Map<string, { buffer: Buffer; contentType: string }>();
  const write = async (objectPath: string, p: { ext: string; width: number; height: number }, acl: MediaPlaceholder["acl"]) => {
    const key = `${p.ext}:${p.width}x${p.height}`;
    let bytes = encoded.get(key);
    if (!bytes) encoded.set(key, (bytes = placeholderBytes(p)));
    const { buffer, contentType } = bytes;
    const subPath = objectPath.replace(/^\/objects\//, "");
    await storage.uploadObjectBuffer({ subPath, buffer, contentType, ...(acl ? { aclPolicy: acl } : {}) });
  };
  let n = 0;
  for (const p of manifest.placeholders) {
    // A reference may carry the route prefix the product stores (`/api/storage/objects/...`, routes/users.ts:326).
    const objectPath = objectPathOf(p.path);
    if (!objectPath) throw new Error(`[legacy-fixture] a placeholder outside /objects/ cannot be written: ${p.kind}`);
    if (retiredFiles.has(objectPath)) continue;
    await write(objectPath, p, p.acl);
    n++;
  }
  // One stored before recipes: under the prefix of its day, where the image route still looks; public, owned by its creator.
  for (const m of manifest.legacyMemeImages) {
    await write(legacyOverhypePaths(m.slug)[0]!, { ext: "jpg", width: 64, height: 64 }, m.owner ? { owner: m.owner, visibility: "public" } : null);
    n++;
  }
  return n;
}

/** The whole load. DATABASE_URL must name the target: the predicate pass runs the app's own readers against it. */
export async function loadLegacyFixture(fixtureDir: string, targetUrl: string): Promise<LoadReport> {
  const { manifest, rowCounts, migrationHeads, retirement, retiredFiles } = await loadFixtureRows(fixtureDir, targetUrl);
  const placeholdersWritten = await writePlaceholders(manifest, retiredFiles);
  const { comparePredicates, evaluatePredicates, restorePredicates } = await import("./predicates");
  // Rows 0151 retired or changed have no recorded outcome to check, on either side.
  const expected = withoutRetired(manifest.predicates, retirement);
  const restoreProblems = await restorePredicates(expected);
  const actual = withoutRetired(await evaluatePredicates(), retirement);
  const predicateProblems = [...restoreProblems, ...comparePredicates(expected, actual)];
  return { rowCounts, placeholdersWritten, predicateProblems, migrationHeads };
}
