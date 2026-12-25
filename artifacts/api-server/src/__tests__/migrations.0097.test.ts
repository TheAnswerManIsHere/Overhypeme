/**
 * The child-safety audit ledger and report table as migration 0097 left them
 * standing (NCMEC CyberTipline submission, phase 1):
 *
 *   1. `ncmec_safety_audit_log` is append-only in the database: UPDATE, DELETE
 *      and TRUNCATE all raise for a role that is not a member of
 *      `overhype_audit_maintenance`, by every bypass known, and
 *      `ncmecAuditBoundaryStatus()` says so when a guard is weakened.
 *   2. A report row is linked to its preserved case by the database when the
 *      writer did not link it.
 *   3. The report table has the columns, indexes and statuses the filing uses.
 *
 * The assertions on roles run under an explicitly non-superuser role: a
 * superuser is an implicit member of every role, which would make them vacuous.
 *
 * The tests that replayed 0097 itself are gone (Issue #1971). It sits behind
 * the schema baseline, so no database will ever run it again.
 */

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import {
  NCMEC_SUBMISSION_STATUSES,
  NCMEC_FINAL_STATUSES,
  NCMEC_NONFINAL_STATUSES,
} from "@workspace/db/schema";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_DB = path.resolve(__dirname, "../../../../lib/db");
const MIGRATION_PATH = path.join(REPO_DB, "migrations/0097_ncmec_submission.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf-8");

/** Every column 0097 adds. */
const NCMEC_REPORT_COLUMNS_0097 = [
  "finished_at", "finish_started_at", "attempt_count", "last_error", "last_error_code",
  "submission_environment", "uploaded_files", "retracted_at", "submission_lease_owner",
  "submission_lease_until", "manually_filed_at", "test_submitted_at",
  "test_submission_started_at", "test_report_id", "quarantine_id", "failed_at",
  "last_attempt_failed_at", "alert_notified_at", "content_origin", "reporter_snapshot",
  "backlog_audited_at", "backlog_audit_note", "identity_omission_approved_at",
  "manual_report_id",
];

const QUARANTINE_COLUMNS_0097 = [
  "content_origin", "report_intent", "reporter_snapshot", "request_metadata",
];

const GUARD_START = "-- >>> ncmec-0097 audit guard block (start)";
const GUARD_END = "-- <<< ncmec-0097 audit guard block (end)";

function sliceBetween(startMarker: string, endMarker: string): string {
  const start = MIGRATION_SQL.indexOf(startMarker);
  const end = MIGRATION_SQL.indexOf(endMarker);
  assert.ok(start >= 0 && end > start, `sentinels ${startMarker} / ${endMarker} missing from 0097`);
  return MIGRATION_SQL.slice(start + startMarker.length, end);
}

/** Just the ownership-aware audit-guard DO block. */
function auditGuardBlock(): string {
  return sliceBetween(GUARD_START, GUARD_END);
}

/**
 * The `fn_body` literal 0097 declares (a dollar-quoted string bounded by a repeated
 * `$body_src$` tag) — extracted so its exact text can be compared against
 * `NCMEC_AUDIT_LOG_GUARD_FN_BODY` in lib/db/src/index.ts, the copy `ncmecAuditBoundaryStatus()`
 * compares against `pg_proc.prosrc`. The two are hand-kept identical rather than shared
 * (a SQL migration and a TypeScript module can't literally import from each other); this is
 * what makes drift between them a test failure instead of a silent, weaker runtime check.
 */
function guardFnBodyLiteral(): string {
  const tag = "$body_src$";
  const start = MIGRATION_SQL.indexOf(tag);
  assert.ok(start >= 0, "fn_body's $body_src$ opening tag missing from 0097");
  const end = MIGRATION_SQL.indexOf(tag, start + tag.length);
  assert.ok(end > start, "fn_body's $body_src$ closing tag missing from 0097");
  return MIGRATION_SQL.slice(start + tag.length, end);
}

describe("the report statuses", () => {
  it("final and non-final statuses partition the vocabulary exactly", () => {
    assert.deepEqual(
      [...NCMEC_FINAL_STATUSES, ...NCMEC_NONFINAL_STATUSES].sort(),
      [...NCMEC_SUBMISSION_STATUSES].sort(),
      "every status must be exactly one of final or non-final",
    );
    for (const s of NCMEC_FINAL_STATUSES) {
      assert.ok(
        !(NCMEC_NONFINAL_STATUSES as readonly string[]).includes(s),
        `${s} is listed as both final and non-final`,
      );
    }
  });
});

describe("the audit ledger and the report table (skipped when DATABASE_URL is unset)", () => {
  // Structural, rather than `import type { PoolClient } from "pg"`: `pg` is a dependency of
  // `@workspace/db`, not of this package, and adding it here to type four calls would be a
  // dependency edge bought for a test. Naming exactly the surface used also documents it.
  interface QueryResult<R> {
    rows: R[];
    rowCount: number | null;
  }
  interface PoolClient {
    query<R = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<R>>;
    release(): void;
  }
  interface Pool {
    connect(): Promise<PoolClient>;
    query<R = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<R>>;
  }

  let pool: Pool | null = null;
  let ncmecAuditBoundaryStatus:
    | typeof import("@workspace/db")["ncmecAuditBoundaryStatus"]
    | null = null;
  let NCMEC_AUDIT_LOG_GUARD_FN_BODY: string | null = null;

  before(async () => {
    // Only an ABSENT database is a reason to skip. Swallowing an import failure here would
    // turn a broken workspace artifact into `pool = null`, after which every assertion below
    // reports the misleading skip reason "DATABASE_URL not set" — and the whole migration
    // and privilege-boundary suite goes green without executing a single statement.
    if (!process.env.DATABASE_URL) return;
    const mod = await import("@workspace/db");
    // `pg`'s Pool carries callback overloads the structural type above deliberately omits.
    pool = mod.pool as unknown as Pool;
    ncmecAuditBoundaryStatus = mod.ncmecAuditBoundaryStatus;
    NCMEC_AUDIT_LOG_GUARD_FN_BODY = mod.NCMEC_AUDIT_LOG_GUARD_FN_BODY;
  });

  /** Run `fn` on a dedicated client inside a transaction that always rolls back. */
  async function inRolledBackTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    assert.ok(pool, "pool unavailable");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      return await fn(client);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  }

  /** Assert that `sql` raises, without poisoning the surrounding transaction. */
  async function expectRaises(client: PoolClient, sql: string, messageLike: RegExp): Promise<void> {
    const sp = `sp_${randomUUID().replace(/-/g, "")}`;
    await client.query(`SAVEPOINT ${sp}`);
    let raised: unknown;
    try {
      await client.query(sql);
    } catch (err) {
      raised = err;
    }
    await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    assert.ok(raised, `expected ${sql} to raise, but it succeeded`);
    assert.match(String((raised as Error).message), messageLike);
  }

  it("adds every ncmec_reports column the later phases write", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    const expected = NCMEC_REPORT_COLUMNS_0097;
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'ncmec_reports' AND column_name = ANY($1)`,
      [expected],
    );
    assert.deepEqual(rows.map((r) => r.column_name).sort(), [...expected].sort());
  });

  it("adds the four quarantined_overhypes provenance columns", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    const expected = QUARANTINE_COLUMNS_0097;
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'quarantined_overhypes' AND column_name = ANY($1)`,
      [expected],
    );
    assert.deepEqual(rows.map((r) => r.column_name).sort(), [...expected].sort());
  });

  it("creates the three timer-query indexes, with their predicates intact", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    const { rows } = await pool.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
        WHERE tablename = 'ncmec_reports'
          AND indexname IN ('IDX_ncmec_nonfinal','IDX_ncmec_failed_unalerted','UQ_ncmec_reports_quarantine')`,
    );
    const byName = new Map(rows.map((r) => [r.indexname, r.indexdef]));
    assert.equal(byName.size, 3, `missing indexes: ${JSON.stringify([...byName.keys()])}`);

    // The alert_notified_at term is what keeps pass 3's result set small — in
    // steady state, empty. Partial on `failed` alone the index would grow with
    // the whole failure history and force every sweep to scan all of it.
    assert.match(byName.get("IDX_ncmec_failed_unalerted") ?? "", /alert_notified_at IS NULL/);
    assert.match(byName.get("IDX_ncmec_nonfinal") ?? "", /pending.*in_progress|in_progress.*pending/s);
    assert.match(byName.get("UQ_ncmec_reports_quarantine") ?? "", /UNIQUE/);
    assert.match(byName.get("UQ_ncmec_reports_quarantine") ?? "", /quarantine_id IS NOT NULL/);
  });

  it("accepts all six statuses and rejects one outside the vocabulary", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    await inRolledBackTx(async (client) => {
      for (const status of NCMEC_SUBMISSION_STATUSES) {
        // 0189: a 'submitted' row must carry a complete filing, so every row
        // here does (harmless on the others).
        await client.query(
          `INSERT INTO ncmec_reports (match_source, evidence_uri, submission_status, report_id, finished_at, filing_time_basis, evidence_retention_until)
           VALUES ('arachnid', 'restricted/quarantine/t.jpg', $1, 'r-1', now(), 'finish', now() + interval '1 year')`,
          [status],
        );
      }
      // `retracted` is deliberately NOT a status: retraction is a step within an
      // attempt, and a status would create a non-final state a crash could
      // strand a row in, outside every reconciler repair.
      await expectRaises(
        client,
        `INSERT INTO ncmec_reports (match_source, evidence_uri, submission_status)
         VALUES ('arachnid', 'restricted/quarantine/t.jpg', 'retracted')`,
        /submission_status_check/,
      );
    });
  });

  describe("ncmec_safety_audit_log is append-only in the database", () => {
    /**
     * Set up a non-superuser role holding exactly the privileges the
     * application has, and return its name. Running these assertions as the
     * suite's own role would make all of them vacuous: the sandbox role is a
     * SUPERUSER, and a superuser is an implicit member of every role — so
     * `pg_has_role(...)` returns true and the trigger lets everything through.
     */
    async function makeAppRole(client: PoolClient): Promise<string> {
      const role = `ncmec_t_${randomUUID().slice(0, 8)}`;
      await client.query(`CREATE ROLE ${role} NOLOGIN`);
      await client.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ncmec_safety_audit_log TO ${role}`,
      );
      await client.query(
        `GRANT USAGE, SELECT ON SEQUENCE ncmec_safety_audit_log_id_seq TO ${role}`,
      );
      return role;
    }

    // First: the tests below that weaken a guard put 0097's back, which would
    // repair one that was weak to begin with before this looked at it.
    it("reports whether the privilege boundary is actually enforced", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus) return t.skip("DATABASE_URL not set");
      const status = await ncmecAuditBoundaryStatus();
      assert.equal(status.triggersEnabled, true, "both append-only triggers must be enabled");
      assert.equal(status.guardFunctionIntact, true, "the guard function's source must match exactly, untampered");
      assert.equal(typeof status.tableOwner, "string");
      assert.equal(typeof status.functionOwner, "string");
      // `boundaryEnforced` is deliberately not asserted true: completing it is a
      // DBA step outside the migration (transfer ownership to
      // overhype_audit_owner, grant the app role no membership), and a
      // migration cannot manufacture a privilege boundary above itself. What
      // this asserts is that the state is OBSERVABLE, so the activation gate
      // can refuse production while the ledger is still bypassable.
      assert.equal(
        status.boundaryEnforced,
        status.triggersEnabled &&
          status.guardFunctionIntact &&
          !status.applicationOwnsTable &&
          !status.applicationOwnsFunction &&
          !status.applicationCanBypassTrigger,
      );
    });

    it("refuses UPDATE, DELETE and TRUNCATE from a non-member role", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      await inRolledBackTx(async (client) => {
        const role = await makeAppRole(client);
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','config_write')`,
        );
        for (const stmt of [
          `SET ROLE ${role}; UPDATE ncmec_safety_audit_log SET reason = 'rewritten'`,
          `SET ROLE ${role}; DELETE FROM ncmec_safety_audit_log`,
          `SET ROLE ${role}; TRUNCATE ncmec_safety_audit_log`,
        ]) {
          await expectRaises(client, stmt, /append-only/);
        }
      });
    });

    it("appending is still permitted from that same role", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      await inRolledBackTx(async (client) => {
        const role = await makeAppRole(client);
        await client.query(`SET ROLE ${role}`);
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','retry')`,
        );
        await client.query("RESET ROLE");
      });
    });

    it("permits each operation for a session holding overhype_audit_maintenance", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      await inRolledBackTx(async (client) => {
        const role = await makeAppRole(client);
        // The role is provisioned HERE, not by the migration — which is the point. This is
        // the state docs/engineering/ncmec-audit-ledger-hardening.md produces, created by a
        // superuser so no membership leaks to the application. Testing the break-glass path
        // therefore means staging the runbook's outcome first.
        //
        // The role is cluster-wide while shards are separate databases on one server, so
        // another suite may already hold it committed (another file on this server may keep it
        // for its whole run, in a parallel shard). Its existing is not an error here: create
        // it under a savepoint and accept a duplicate, so this transaction's own create
        // still rolls back and a role another suite committed is never touched.
        await client.query("SAVEPOINT stage_maintenance_role");
        try {
          await client.query(`CREATE ROLE overhype_audit_maintenance NOLOGIN`);
          await client.query("RELEASE SAVEPOINT stage_maintenance_role");
        } catch (err) {
          // duplicate_object, or unique_violation when another creator commits first.
          if (!["42710", "23505"].includes((err as { code?: string }).code ?? "")) throw err;
          await client.query("ROLLBACK TO SAVEPOINT stage_maintenance_role");
        }
        await client.query(`GRANT overhype_audit_maintenance TO ${role}`);
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','config_write')`,
        );
        await client.query(`SET ROLE ${role}`);
        // These must actually take effect. A BEFORE row trigger that returned
        // NULL on the maintenance path would report success here while
        // cancelling the operation — failing closed while appearing to work,
        // which is worse than failing loudly.
        const upd = await client.query(`UPDATE ncmec_safety_audit_log SET reason = 'corrected'`);
        assert.ok(upd.rowCount && upd.rowCount > 0, "maintenance UPDATE affected no rows");
        const del = await client.query(`DELETE FROM ncmec_safety_audit_log`);
        assert.ok(del.rowCount && del.rowCount > 0, "maintenance DELETE affected no rows");
        await client.query(`TRUNCATE ncmec_safety_audit_log`);
        await client.query("RESET ROLE");
      });
    });

    it("closes the search_path shadowing bypass — pg_roles/pg_has_role resolve to the real catalog regardless of search_path", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      // The guard function has no SECURITY DEFINER and no SET search_path of its own, so it
      // runs under whatever search_path the CALLING session set. A role with CREATE on any
      // schema it can reach (here, one it owns outright) can set
      // search_path = <owned schema>, pg_catalog — naming pg_catalog explicitly defeats
      // Postgres's implicit-first search of it — and create pg_roles/pg_has_role shadow
      // objects that an UNQUALIFIED reference in the guard function would resolve to instead
      // of the real system catalog, letting the permissive shadow answer the privilege check.
      // Verified directly against this repository's PostgreSQL 16 target before the fix:
      // exactly this setup let the UPDATE below succeed. The fix schema-qualifies both
      // references as pg_catalog.pg_roles/pg_catalog.pg_has_role, which always resolve within
      // that namespace regardless of search_path — this test proves the UPDATE is still
      // refused even with the shadow objects and the hostile search_path in place.
      await inRolledBackTx(async (client) => {
        const role = await makeAppRole(client);
        // Resolved with the connection's ordinary, un-hijacked search_path — this is what
        // lets the UPDATE below still find the table by its unqualified name once
        // search_path is overridden to lead with the shadow schema; the shadow attack
        // targets pg_roles/pg_has_role resolution, not the table's own.
        const { rows: schemaRows } = await client.query<{ nspname: string }>(
          `SELECT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE c.oid = to_regclass('ncmec_safety_audit_log')`,
        );
        const ledgerSchema = schemaRows[0]?.nspname;
        assert.ok(ledgerSchema, "could not resolve ncmec_safety_audit_log's schema");
        const shadowSchema = `ncmec_shadow_${randomUUID().slice(0, 8)}`;
        await client.query(`CREATE SCHEMA ${shadowSchema} AUTHORIZATION ${role}`);
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','config_write')`,
        );
        await client.query(`SET ROLE ${role}`);
        // shadowSchema leads (so an unqualified pg_roles/pg_has_role would hit the shadow
        // objects first under the OLD, vulnerable code), pg_catalog is named explicitly
        // (defeating Postgres's implicit-first search of it), and ledgerSchema trails so the
        // UPDATE below can still resolve the table itself by its unqualified name.
        await client.query(`SET search_path = ${shadowSchema}, pg_catalog, ${ledgerSchema}`);
        await client.query(
          `CREATE VIEW ${shadowSchema}.pg_roles AS SELECT 'overhype_audit_maintenance'::name AS rolname`,
        );
        await client.query(
          `CREATE FUNCTION ${shadowSchema}.pg_has_role(name, text, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql`,
        );
        await expectRaises(
          client,
          `UPDATE ncmec_safety_audit_log SET reason = 'shadowed bypass'`,
          /append-only/,
        );
        await client.query("RESET ROLE");
      });
    });

    it("refuses to delete a report whose handling was logged, rather than rewriting the ledger", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      // ON DELETE SET NULL would issue an UPDATE against the append-only ledger: either the
      // delete fails from a trigger nobody would connect to it, or — under the maintenance
      // role — it silently rewrites the history of a legal record. RESTRICT refuses the delete
      // outright, which is both compatible with append-only and correct on its own terms.
      assert.ok(pool, "pool unavailable");
      const { rows: rep } = await pool.query<{ id: string }>(
        `INSERT INTO ncmec_reports (match_source, evidence_uri, submission_status)
         VALUES ('arachnid', 'restricted/quarantine/fk-restrict-test', 'pending') RETURNING id`,
      );
      const reportId = rep[0]!.id;
      await pool.query(
        `INSERT INTO ncmec_safety_audit_log (report_id, actor_label, action)
         VALUES ($1, 'test@example.com', 'retry')`,
        [reportId],
      );
      try {
        await assert.rejects(
          () => pool!.query(`DELETE FROM ncmec_reports WHERE id = $1`, [reportId]),
          /violates foreign key constraint/,
          "deleting a report with audit history must be refused",
        );
        // And the ledger entry is untouched — not nulled, not removed.
        const { rows } = await pool.query<{ report_id: string }>(
          `SELECT report_id FROM ncmec_safety_audit_log WHERE report_id = $1`,
          [reportId],
        );
        assert.equal(rows.length, 1, "the audit entry must survive intact");
      } finally {
        await pool.query(`DELETE FROM ncmec_safety_audit_log WHERE report_id = $1`, [reportId]).catch(() => {});
        await pool.query(`DELETE FROM ncmec_reports WHERE id = $1`, [reportId]).catch(() => {});
      }
    });

    it("does not count a replica-only trigger as an enforced boundary", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus) return t.skip("DATABASE_URL not set");
      // tgenabled 'R' means the trigger fires only under logical replication, so ordinary
      // application statements skip it entirely. Counting it as enabled would report an
      // enforced boundary over a ledger anyone holding UPDATE could still rewrite.
      await inRolledBackTx(async (client) => {
        await client.query(`ALTER TABLE ncmec_safety_audit_log ENABLE REPLICA TRIGGER ncmec_safety_audit_log_no_mutate`);
        const { rows } = await client.query<{ enforced: boolean }>(
          `SELECT (SELECT count(*) = 2
                     FROM pg_trigger t
                    WHERE t.tgrelid = 'ncmec_safety_audit_log'::regclass
                      AND t.tgname IN ('ncmec_safety_audit_log_no_mutate','ncmec_safety_audit_log_no_truncate')
                      AND t.tgenabled = 'A') AS enforced`,
        );
        assert.equal(rows[0]!.enforced, false, "a replica-only trigger must not read as enabled");

        // And it really is bypassed: the same UPDATE that raises with the trigger in its
        // normal ENABLE ALWAYS state now goes through.
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','config_write')`,
        );
        const upd = await client.query(`UPDATE ncmec_safety_audit_log SET reason = 'silently rewritten'`);
        assert.ok(upd.rowCount && upd.rowCount > 0, "expected the replica-only trigger to be skipped");
      });
    });

    it("closes the session_replication_role bypass — ENABLE ALWAYS triggers fire in replica mode", async (t) => {
      if (!pool) return t.skip("DATABASE_URL not set");
      // GRANT SET ON PARAMETER session_replication_role is a real, grantable PostgreSQL 15+
      // privilege, independent of table/function ownership — a role holding it can run
      // SET session_replication_role = replica in its own session, under which an
      // origin-only ('O') trigger simply does not fire. Verified directly against this
      // repository's PostgreSQL 16 target before this fix: the UPDATE below went through
      // uncaught with the default (pre-fix) trigger mode.
      //
      // Must run as a genuinely restricted role via SET ROLE, not this suite's own superuser
      // connection directly — caught the hard way while writing this test: on the superuser
      // connection the trigger DOES fire (tgenabled = 'A' either way), but the guard
      // function's OWN body then passes it through anyway, because
      // pg_has_role(<superuser>, 'overhype_audit_maintenance', 'usage') is unconditionally
      // true regardless of any actual grant — the exact superuser-pool blind spot this whole
      // file's makeAppRole() helper exists to avoid. SET ROLE here isolates what is actually
      // under test: whether the TRIGGER fires under session_replication_role = replica, not
      // whether the function's privilege check also happens to pass.
      await inRolledBackTx(async (client) => {
        const role = await makeAppRole(client);
        await client.query(`GRANT SET ON PARAMETER session_replication_role TO ${role}`);
        await client.query(
          `INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t','config_write')`,
        );
        await expectRaises(
          client,
          `SET ROLE ${role}; SET session_replication_role = replica; UPDATE ncmec_safety_audit_log SET reason = 'bypass attempt'`,
          /append-only/,
        );
      });
    });

    it("does not count an origin-only trigger as an enforced boundary", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus) return t.skip("DATABASE_URL not set");
      // Plain CREATE TRIGGER defaults to origin-only ('O'), not ALWAYS — the state a database
      // hardened by a pre-fix version of this migration would still be in. Committed, not
      // rolled back, for the same reason as the guard-function-tampering test:
      // ncmecAuditBoundaryStatus() queries through the shared pool, which an uncommitted
      // change on a dedicated client is invisible to.
      await pool.query(`DROP TRIGGER IF EXISTS ncmec_safety_audit_log_no_mutate ON ncmec_safety_audit_log`);
      await pool.query(`
        CREATE TRIGGER ncmec_safety_audit_log_no_mutate
          BEFORE UPDATE OR DELETE ON ncmec_safety_audit_log
          FOR EACH ROW EXECUTE FUNCTION ncmec_safety_audit_log_append_only()
      `);
      try {
        const status = await ncmecAuditBoundaryStatus!();
        assert.equal(
          status.triggersEnabled,
          false,
          "an origin-only trigger must not read as sufficient — session_replication_role=replica can skip it",
        );
        assert.equal(status.boundaryEnforced, false);
      } finally {
        // Restore the exact expected (ENABLE ALWAYS) trigger so every test that runs after
        // this one still has a working append-only gate.
        await pool.query(auditGuardBlock());
      }
    });

    it("does not count a trigger recreated with an extra event as an enforced boundary", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus) return t.skip("DATABASE_URL not set");
      // A recovered database that recreated no_mutate as BEFORE INSERT OR UPDATE OR DELETE
      // (an extra INSERT event on top of the intended UPDATE/DELETE) would satisfy a
      // subset check ("these bits are set") while gating every ORDINARY audit-log append
      // behind the maintenance role too — silently breaking normal appends while a
      // subset-only check keeps reporting the boundary correctly wired. Exact tgtype
      // equality is what catches this. Committed, not rolled back, for the same reason as
      // the guard-function-tampering test: ncmecAuditBoundaryStatus() queries through the
      // shared pool, which an uncommitted change on a dedicated client is invisible to.
      await pool.query(`DROP TRIGGER IF EXISTS ncmec_safety_audit_log_no_mutate ON ncmec_safety_audit_log`);
      await pool.query(`
        CREATE TRIGGER ncmec_safety_audit_log_no_mutate
          BEFORE INSERT OR UPDATE OR DELETE ON ncmec_safety_audit_log
          FOR EACH ROW EXECUTE FUNCTION ncmec_safety_audit_log_append_only()
      `);
      try {
        const status = await ncmecAuditBoundaryStatus!();
        assert.equal(status.triggersEnabled, false, "an extra INSERT event must not read as wired correctly");
        assert.equal(status.boundaryEnforced, false);
      } finally {
        // Restore the exact expected trigger so every test that runs after this one still
        // has a working append-only gate.
        await pool.query(auditGuardBlock());
      }
    });

    // No behavioral test here for "applicationOwnsFunction gates enforcement when only the
    // table was transferred": ncmecAuditBoundaryStatus() always queries through this file's
    // shared `pool`, which is a superuser — and pg_has_role(superuser, <any role>, 'usage')
    // is unconditionally true regardless of any actual grant (verified directly against this
    // repository's PostgreSQL 16 target), so applicationOwnsFunction would read true here no
    // matter what the real ownership state is. That is the identical class of gap the round-4
    // ADMIN OPTION fix closed for canAssumeRole/canEffectivelyAssumeRole via an injectable
    // pool; the same fix is now applied one level up (see ncmecAuditBoundaryStatus's new
    // `targetPool` parameter in lib/db/src/index.ts) and exercised from a genuinely
    // restricted, non-superuser connection in lib/db/src/ncmecAuditBoundaryStatus.test.ts —
    // this file still cannot construct that connection itself (no direct `pg` dependency;
    // see the sibling helpers' comments on this constraint), so the real coverage lives there.

    it("reports the guard function as tampered when its source no longer matches", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus) return t.skip("DATABASE_URL not set");
      // Committed, not rolled back: ncmecAuditBoundaryStatus() queries through the shared
      // `pool`, which may hand back any connection — an uncommitted change made inside
      // inRolledBackTx's own dedicated client is invisible to it under READ COMMITTED, and
      // the test would silently observe the untampered function instead. Same permissive-
      // replacement shape as the migration-guard test above: same name and signature,
      // unconditional pass-through body. tgfoid still matches — only the source comparison
      // can catch this.
      await pool.query(`
        CREATE OR REPLACE FUNCTION ncmec_safety_audit_log_append_only() RETURNS trigger AS $$
        BEGIN
          IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END; $$ LANGUAGE plpgsql;
      `);
      try {
        const status = await ncmecAuditBoundaryStatus!();
        assert.equal(status.guardFunctionIntact, false);
        assert.equal(status.boundaryEnforced, false);
      } finally {
        // Restore the real guard function so every test that runs after this one still has
        // a working append-only gate.
        await pool.query(auditGuardBlock());
      }
    });

    it("reports the guard function as tampered when it is SECURITY DEFINER, even with byte-identical source", async (t) => {
      if (!pool || !ncmecAuditBoundaryStatus || !NCMEC_AUDIT_LOG_GUARD_FN_BODY) return t.skip("DATABASE_URL not set");
      // Round 9 finding: prosrc alone is not the whole function definition. Inside a
      // SECURITY DEFINER function, current_user resolves to the FUNCTION OWNER for the
      // duration of the call, not the actual caller — verified directly against this
      // repository's PostgreSQL 16 target. A tampered copy with byte-identical source,
      // marked SECURITY DEFINER and owned by a role that itself holds
      // overhype_audit_maintenance, would pass the guard's own pg_has_role(current_user,
      // 'overhype_audit_maintenance', 'usage') check for EVERY caller — the source text
      // genuinely never changed, so a prosrc-only comparison cannot see this.
      await pool.query(`
        CREATE OR REPLACE FUNCTION ncmec_safety_audit_log_append_only() RETURNS trigger AS $$${NCMEC_AUDIT_LOG_GUARD_FN_BODY}$$
        LANGUAGE plpgsql SECURITY DEFINER;
      `);
      try {
        const status = await ncmecAuditBoundaryStatus!();
        assert.equal(status.guardFunctionIntact, false);
        assert.equal(status.boundaryEnforced, false);
      } finally {
        // Restore the real guard function so every test that runs after this one still has
        // a working append-only gate.
        await pool.query(auditGuardBlock());
      }
    });

    it("keeps NCMEC_AUDIT_LOG_GUARD_FN_BODY (lib/db) byte-identical to 0097's fn_body", (t) => {
      if (!NCMEC_AUDIT_LOG_GUARD_FN_BODY) return t.skip("DATABASE_URL not set");
      // The two copies exist only because a SQL migration and a TypeScript module cannot
      // literally share source text. This is what makes an edit to one without the other a
      // test failure instead of a silently weaker guard-function-integrity check on one side.
      assert.equal(guardFnBodyLiteral(), NCMEC_AUDIT_LOG_GUARD_FN_BODY);
    });
  });

  describe("quarantine_id backfill", () => {
  });

  it("links a report written by pre-0097 code during the rolling-deploy window", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    // 0097 commits before the new code is serving everywhere, so an OLD instance keeps
    // writing the linkage into request_metadata only — after the one-shot backfill has
    // already selected its rows. Those reports would be invisible to the orphan sweep, which
    // would then create a second report for the same hit.
    await inRolledBackTx(async (client) => {
      const { rows: [q] } = await client.query<{ id: string }>(
        `INSERT INTO quarantined_overhypes (evidence_object_path, source)
         VALUES ('restricted/quarantine/rolling.jpg','arachnid') RETURNING id`,
      );
      const qid = Number(q!.id);

      // Exactly what the pre-0097 code writes: no quarantine_id column in the INSERT.
      const { rows: [r] } = await client.query<{ quarantine_id: string | null }>(
        `INSERT INTO ncmec_reports (match_source, evidence_uri, request_metadata)
         VALUES ('arachnid', 'restricted/quarantine/rolling.jpg', $1::jsonb)
         RETURNING quarantine_id`,
        [JSON.stringify({ quarantineId: qid, source: "arachnid" })],
      );
      assert.equal(Number(r!.quarantine_id), qid, "the trigger must link a legacy-shaped insert");
    });
  });

  it("leaves an unusable quarantineId alone rather than failing the caller's transaction", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    await inRolledBackTx(async (client) => {
      for (const metadata of [
        { quarantineId: "not-a-number" },
        // Digit-only but past bigint. An unguarded cast here would raise
        // numeric_value_out_of_range and abort the quarantine transaction — which fails
        // closed on the user-facing upload, so a link that cannot be made must be silent.
        { quarantineId: "999999999999999999999999" },
        { quarantineId: 2147483000 },
        { source: "arachnid" },
      ]) {
        const { rows: [row] } = await client.query<{ quarantine_id: string | null }>(
          `INSERT INTO ncmec_reports (match_source, evidence_uri, request_metadata)
           VALUES ('arachnid', 'restricted/quarantine/x.jpg', $1::jsonb) RETURNING quarantine_id`,
          [JSON.stringify(metadata)],
        );
        assert.equal(row!.quarantine_id, null, `${JSON.stringify(metadata)} must not link`);
      }
    });
  });

  it("never overwrites a quarantine_id the caller supplied", async (t) => {
    if (!pool) return t.skip("DATABASE_URL not set");
    // The reconciler sets this column directly; the trigger must not second-guess a caller
    // that knows the linkage.
    await inRolledBackTx(async (client) => {
      const { rows: [a] } = await client.query<{ id: string }>(
        `INSERT INTO quarantined_overhypes (evidence_object_path, source)
         VALUES ('restricted/quarantine/a.jpg','arachnid') RETURNING id`,
      );
      const { rows: [b] } = await client.query<{ id: string }>(
        `INSERT INTO quarantined_overhypes (evidence_object_path, source)
         VALUES ('restricted/quarantine/b.jpg','arachnid') RETURNING id`,
      );
      const { rows: [row] } = await client.query<{ quarantine_id: string }>(
        `INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id, request_metadata)
         VALUES ('arachnid', 'restricted/quarantine/a.jpg', $1, $2::jsonb) RETURNING quarantine_id`,
        [Number(a!.id), JSON.stringify({ quarantineId: Number(b!.id) })],
      );
      assert.equal(Number(row!.quarantine_id), Number(a!.id));
    });
  });
});
