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
 * It reuses `structure()` from `lib/productionAdopt.ts` — the comparison the
 * adoption proved production with — and never its adopt or reset paths. The
 * reference is built by the migration runner and nothing else, in a scratch
 * database on dev's server that is dropped afterwards. Production is only ever
 * read, inside `BEGIN TRANSACTION READ ONLY`, and the transaction is rolled back.
 *
 * The ledger comparison says whether the reference was built from the code
 * production is running: a migration only one side has applied is named by its
 * journal tag. A difference of either kind is a stop until explained.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

import { ncmecAuditBoundaryStatus } from "@workspace/db";

import { databaseUrl } from "./devRebuild.js";
import { connect, defaultMigrate, structure } from "./productionAdopt.js";

const LEDGER = "drizzle.__drizzle_migrations";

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
  const here = path.dirname(fileURLToPath(import.meta.url));
  const journal = path.resolve(here, "../../../../lib/db/migrations/meta/_journal.json");
  try {
    const j = JSON.parse(fs.readFileSync(journal, "utf8")) as { entries: Array<{ when: number; tag: string }> };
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

function onlyIn(a: string[], b: string[]): string[] {
  const sb = new Set(b);
  return a.filter((l) => !sb.has(l));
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
        try {
          // The status query takes a pool; a client's `query` is the same call.
          const b = await ncmecAuditBoundaryStatus(prod as unknown as pg.Pool);
          auditBoundary = {
            status: "ok",
            triggersEnabled: b.triggersEnabled,
            guardFunctionIntact: b.guardFunctionIntact,
            tableOwner: b.tableOwner,
            connectedAs: b.applicationRole,
            boundaryEnforced: b.boundaryEnforced,
          };
        } catch (err) {
          auditBoundary = { status: "unreadable", error: String((err as Error)?.message ?? err).slice(0, 300) };
          // A failed statement aborts the transaction; the reads above are already taken.
        }
      } finally {
        await prod.query("ROLLBACK").catch(() => {});
      }

      const tags = journalTags();
      const name = (e: { hash: string; createdAt: string }) => tags.get(e.createdAt) ?? `unknown migration (created_at ${e.createdAt}, hash ${e.hash.slice(0, 12)})`;
      const prodHashes = (prodLedger ?? []).map((e) => e.hash);
      const refHashes = refLedger.map((e) => e.hash);
      const ledgerOnlyProd = (prodLedger ?? []).filter((e) => onlyIn([e.hash], refHashes).length > 0).map(name).sort();
      const ledgerOnlyRef = refLedger.filter((e) => onlyIn([e.hash], prodHashes).length > 0).map(name).sort();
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
