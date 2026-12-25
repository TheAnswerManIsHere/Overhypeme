/**
 * @purpose The post-publish structure check: reads production's live structure in a read-only transaction and compares it, object by object, with what the code builds — tables, columns, constraints, indexes, functions (the child-safety guard among them), triggers and their firing modes, sequences, extensions and the migration ledger — naming every difference, with the audit boundary's state as context.
 * @subsystem data-lifecycle
 *
 * Launch Phase 18, increment 2 (Issue #1705; plan docs/plans/PLAN_PHASE18_SEED.md,
 * "The post-publish structure check", carried from Phase 3). A publish copies
 * dev's structure into production and can silently drop or disable a trigger,
 * the NCMEC ledger's append-only guards included (Phase 3, amendment 4: Replit's
 * copy dropped functions and triggers). This check is how that would be seen.
 *
 * `structure()` is the comparison that proved production's first database equal
 * to the code's build on 2026-10-30 (Phase 3, increment 8). The reference is built by the migration runner and nothing else, in a scratch
 * database on dev's server that is dropped afterwards. Production is only ever
 * read, inside `BEGIN TRANSACTION READ ONLY`, and the transaction is rolled back.
 *
 * The ledger comparison says whether the reference was built from the code
 * production is running: a migration only one side has applied is named by its
 * journal tag. A difference of either kind is a stop until explained.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

import { ncmecAuditBoundaryStatus } from "@workspace/db";
import { catalogFingerprint } from "@workspace/db/baseline";
import { getMigrationsFolder, type JournalEntry } from "@workspace/db/migrate";

import { databaseUrl } from "./devRebuild.js";

const LEDGER = "drizzle.__drizzle_migrations";
/** The application's schema and the ledger's. */
const COMPARED_SCHEMAS = ["public", "drizzle"] as const;

/** A client whose stray connection errors never crash the process. */
async function connect(url: string): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url });
  c.on("error", () => {});
  await c.connect();
  return c;
}

/** The migration runner on a database URL: the code's build, and nothing else. */
function defaultMigrate(url: string): void {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..");
  execFileSync("npx", ["tsx", "lib/db/src/migrate-cli.ts"], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: url, PGOPTIONS: "" },
    stdio: "pipe",
  });
}

/** Installed extensions: name -> version, plus `name@schema` lines for the comparison. */
async function extensions(c: pg.ClientBase): Promise<{ versions: Record<string, string>; lines: string[] }> {
  const { rows } = await c.query<{ n: string; v: string; s: string }>(
    "SELECT extname AS n, extversion AS v, extnamespace::regnamespace::text AS s FROM pg_extension ORDER BY 1",
  );
  return { versions: Object.fromEntries(rows.map((r) => [r.n, r.v])), lines: rows.map((r) => `extension ${r.n} in ${r.s}`) };
}

/**
 * One schema's structure as comparable lines: `catalogFingerprint`, plus what it
 * cannot see — the relation inventory with persistence, trigger firing modes,
 * and sequences' full definitions and ownership.
 */
async function schemaStructure(c: pg.ClientBase, schema: string): Promise<string[]> {
  const { rows: present } = await c.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [schema]);
  if (present.length === 0) return [`${schema}: schema absent`];
  const lines = (await catalogFingerprint(c, schema)).map((l) => `${schema}: ${l}`);
  const rel = await c.query<{ n: string; k: string; p: string }>(
    "SELECT relname AS n, relkind AS k, relpersistence AS p FROM pg_class WHERE relnamespace = $1::regnamespace",
    [schema],
  );
  for (const r of rel.rows) lines.push(`${schema}: relation ${r.n} kind ${r.k} persistence ${r.p}`);
  const trg = await c.query<{ t: string; n: string; m: string }>(
    `SELECT c.relname AS t, t.tgname AS n, t.tgenabled AS m FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = $1::regnamespace AND NOT t.tgisinternal`,
    [schema],
  );
  for (const r of trg.rows) lines.push(`${schema}: trigger-mode ${r.t}.${r.n} ${r.m}`);
  const seq = await c.query<Record<string, string>>(
    `SELECT sequencename AS n, data_type::text AS dt, start_value::text AS st, min_value::text AS mn, max_value::text AS mx,
            increment_by::text AS inc, cycle::text AS cy, cache_size::text AS ca
     FROM pg_sequences WHERE schemaname = $1`,
    [schema],
  );
  for (const r of seq.rows) {
    lines.push(`${schema}: sequence-def ${r.n} ${r.dt} start ${r.st} min ${r.mn} max ${r.mx} inc ${r.inc} cycle ${r.cy} cache ${r.ca}`);
  }
  const own = await c.query<{ s: string; t: string | null; col: string | null; d: string }>(
    `SELECT s.relname AS s, t.relname AS t, a.attname AS col, d.deptype AS d
     FROM pg_class s
     LEFT JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a','i')
     LEFT JOIN pg_class t ON t.oid = d.refobjid
     LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE s.relkind = 'S' AND s.relnamespace = $1::regnamespace`,
    [schema],
  );
  for (const r of own.rows) lines.push(`${schema}: sequence-owner ${r.s} ${r.t ? `${r.t}.${r.col} (${r.d})` : "none"}`);
  return lines;
}

/** The compared schemas and the extensions, as sorted lines. */
export async function structure(
  c: pg.ClientBase,
  compared: readonly string[] = COMPARED_SCHEMAS,
): Promise<{ lines: string[]; versions: Record<string, string> }> {
  const lines: string[] = [];
  for (const s of compared) lines.push(...(await schemaStructure(c, s)));
  const ext = await extensions(c);
  lines.push(...ext.lines);
  return { lines: lines.sort(), versions: ext.versions };
}

export interface StructureCheckReport {
  /** "clean": no difference. "different": at least one, each named below. */
  verdict: "clean" | "different";
  checkedAt: string;
  structure: { productionLines: number; referenceLines: number; onlyInProduction: string[]; onlyInReference: string[] };
  ledger: { productionEntries: number | null; referenceEntries: number; onlyInProduction: string[]; onlyInReference: string[] };
  extensions: { production: Record<string, string>; reference: Record<string, string> };
  /**
   * Context, not part of the verdict: the NCMEC ledger guard as production
   * holds it. `connectedAs` is this check's own login (the operator
   * connection), not the application's, so `boundaryEnforced` describes that
   * login; the guard's damage is `triggersEnabled` and `guardFunctionIntact`.
   */
  auditBoundary:
    | { status: "ok"; triggersEnabled: boolean; guardFunctionIntact: boolean; tableOwner: string; connectedAs: string; boundaryEnforced: boolean }
    | { status: "unreadable"; error: string };
}

export interface StructureCheckOptions {
  /** Production, read only. */
  productionUrl: string;
  /** Dev's database; its server hosts the scratch reference. Nothing in dev is read or changed. */
  devUrl: string;
  /** Builds the reference on a database URL; the migration runner by default. */
  migrate?: (url: string) => void;
}

const q = (s: string) => `"${s.replaceAll('"', '""')}"`;

/** The journal's tags by their `when`, which the runner stores as a ledger row's `created_at`. */
function journalTags(): Map<string, string> {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(getMigrationsFolder(), "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] };
    return new Map(j.entries.map((e) => [String(e.when), e.tag]));
  } catch {
    return new Map();
  }
}

async function ledger(c: pg.ClientBase): Promise<Array<{ hash: string; createdAt: string }> | null> {
  const { rows } = await c.query<{ p: boolean }>("SELECT to_regclass($1) IS NOT NULL AS p", [LEDGER]);
  if (!rows[0].p) return null;
  return (await c.query<{ hash: string; createdAt: string }>(`SELECT hash, created_at::text AS "createdAt" FROM ${LEDGER}`)).rows;
}

/** The items of `a` whose key is not among `b`'s. */
function onlyIn<T>(a: readonly T[], b: readonly T[], key: (t: T) => string = String): T[] {
  const kb = new Set(b.map(key));
  return a.filter((t) => !kb.has(key(t)));
}

/** The NCMEC ledger guard as `c` sees it; a failure is reported, never thrown. */
async function readAuditBoundary(c: pg.ClientBase): Promise<StructureCheckReport["auditBoundary"]> {
  try {
    // The status query takes a pool; a client's `query` is the same call.
    const b = await ncmecAuditBoundaryStatus(c as unknown as pg.Pool);
    return {
      status: "ok",
      triggersEnabled: b.triggersEnabled,
      guardFunctionIntact: b.guardFunctionIntact,
      tableOwner: b.tableOwner,
      connectedAs: b.applicationRole,
      boundaryEnforced: b.boundaryEnforced,
    };
  } catch (err) {
    return { status: "unreadable", error: String((err as Error)?.message ?? err).slice(0, 300) };
  }
}

export async function checkProductionStructure(opts: StructureCheckOptions): Promise<StructureCheckReport> {
  const migrate = opts.migrate ?? defaultMigrate;
  const refName = `structure_reference_${crypto.randomBytes(3).toString("hex")}`;
  const control = await connect(opts.devUrl);
  let refCreated = false;
  try {
    await control.query(`CREATE DATABASE ${q(refName)} TEMPLATE template0`);
    refCreated = true;
    migrate(databaseUrl(opts.devUrl, refName));
    const ref = await connect(databaseUrl(opts.devUrl, refName));
    const prod = await connect(opts.productionUrl);
    try {
      const r = await structure(ref);
      const refLedger = (await ledger(ref)) ?? [];

      // Production: read only, one snapshot, rolled back.
      await prod.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      let p: Awaited<ReturnType<typeof structure>>;
      let prodLedger: Awaited<ReturnType<typeof ledger>>;
      let auditBoundary: StructureCheckReport["auditBoundary"];
      try {
        p = await structure(prod);
        prodLedger = await ledger(prod);
        // Last: a failed statement aborts the transaction, and the reads above are already taken.
        auditBoundary = await readAuditBoundary(prod);
      } finally {
        await prod.query("ROLLBACK").catch(() => {});
      }

      const tags = journalTags();
      const name = (e: { hash: string; createdAt: string }) => tags.get(e.createdAt) ?? `unknown migration (created_at ${e.createdAt}, hash ${e.hash.slice(0, 12)})`;
      const prodRows = prodLedger ?? [];
      const byHash = (e: { hash: string }) => e.hash;
      const ledgerOnlyProd = onlyIn(prodRows, refLedger, byHash).map(name).sort();
      const ledgerOnlyRef = onlyIn(refLedger, prodRows, byHash).map(name).sort();
      if (prodLedger === null) ledgerOnlyRef.unshift("production has no migration ledger");

      const onlyInProduction = onlyIn(p.lines, r.lines);
      const onlyInReference = onlyIn(r.lines, p.lines);
      const clean = onlyInProduction.length === 0 && onlyInReference.length === 0 && ledgerOnlyProd.length === 0 && ledgerOnlyRef.length === 0;
      return {
        verdict: clean ? "clean" : "different",
        checkedAt: new Date().toISOString(),
        structure: { productionLines: p.lines.length, referenceLines: r.lines.length, onlyInProduction, onlyInReference },
        ledger: { productionEntries: prodLedger?.length ?? null, referenceEntries: refLedger.length, onlyInProduction: ledgerOnlyProd, onlyInReference: ledgerOnlyRef },
        extensions: { production: p.versions, reference: r.versions },
        auditBoundary,
      };
    } finally {
      await prod.end();
      await ref.end();
    }
  } finally {
    if (refCreated) await control.query(`DROP DATABASE IF EXISTS ${q(refName)} WITH (FORCE)`).catch(() => {});
    await control.end();
  }
}
