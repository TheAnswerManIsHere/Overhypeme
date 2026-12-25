/**
 * @purpose The Seed progress report: counts the facts that count toward Seed's 50 — approved, submitted by an account that joined through an invite on the Seed roster, every offered gag's male example approved, and at least one completed Overhype — and lists them with their submitters, read-only.
 * @subsystem operations
 *
 * Launch Phase 18, increment 3 (Issue #1705; plan docs/plans/PLAN_PHASE18_SEED.md,
 * "The Seed progress report"; Q37: 1 — Seed ends at 50 approved facts, each
 * rendered and with one Overhype made). Run through the Replit connector
 * (`scripts/seed-progress-report.ts`) and shown on the readiness page.
 *
 * The roster is the invite ids sent in waves one and two, written on the
 * workstream issue as they are sent, minus any David marks as his or a test.
 * It lives there, never in the database, and is passed in. "Joined by invite"
 * alone is not enough: David or a test account can join by invite too.
 *
 * A fact counts when, all at once:
 *  - it is approved and live (`facts.is_active`);
 *  - its submitter joined through an invite on the roster
 *    (`seed_invites.joined_user_id`), and is not an admin (the stored tick:
 *    a fact of David's never counts);
 *  - it has at least one offered gag, and every offered gag (not removed, with
 *    an approved version) has its male example approved;
 *  - it has at least one live Overhype: not deleted, and its maker's account not
 *    being deleted (`liveContent`; an Overhype row exists only once its picture is
 *    made).
 *
 * A roster account's fact that does not count yet is listed with what it
 * still lacks, so the weekly read says what stands between it and the 50.
 */
import { sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import { overhypesTable } from "@workspace/db/schema";
import { liveContent } from "./contentVisibility";

/** Seed ends here (Q37: 1). */
export const SEED_TARGET = 50;

export type MissingPart = "not_approved" | "gag_example" | "overhype" | "submitter_is_admin";

export interface SeedProgressReport {
  roster: number[];
  target: number;
  counted: number;
  /** Distinct facts that count, with who submitted them and through which invite. */
  facts: Array<{ factId: number; submitterId: string; inviteId: number }>;
  /** Facts by roster accounts that do not count yet, and what each still lacks. */
  notYet: Array<{ factId: number; submitterId: string; inviteId: number; missing: MissingPart[] }>;
}

type Row = {
  fact_id: number;
  submitter_id: string;
  invite_id: number;
  is_active: boolean;
  is_admin: boolean;
  gag_examples_ok: boolean;
  has_overhype: boolean;
};

/** Parses a roster: invite ids, comma- or space-separated. Refuses anything else, and an empty roster. */
export function parseRoster(text: string): number[] {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const ids = parts.map((p) => {
    if (!/^\d+$/.test(p)) throw new Error(`"${p}" is not an invite id`);
    return Number(p);
  });
  if (ids.length === 0) throw new Error("the roster is empty");
  return [...new Set(ids)].sort((a, b) => a - b);
}

export async function seedProgress(
  roster: readonly number[],
  dbInstance: Pick<typeof defaultDb, "transaction"> = defaultDb,
): Promise<SeedProgressReport> {
  const ids = [...new Set(roster)].sort((a, b) => a - b);
  const rows = ids.length === 0 ? [] : await dbInstance.transaction(async (tx) => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
    const result = await tx.execute<Row>(sql`
      SELECT f.id AS fact_id, u.id AS submitter_id, si.id AS invite_id, f.is_active, u.is_admin,
             -- An offered gag is a published one (lib/factAttention.ts reads the same predicate):
             -- at least one, and each with its male example approved.
             (EXISTS (SELECT 1 FROM fact_gags g
                      WHERE g.fact_id = f.id AND g.removed_at IS NULL AND g.approved_content IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM fact_gags g
                              WHERE g.fact_id = f.id AND g.removed_at IS NULL AND g.approved_content IS NOT NULL
                                AND NOT EXISTS (SELECT 1 FROM fact_gag_examples e
                                                WHERE e.gag_id = g.id AND e.subject_kind = 'male' AND e.stage = 'approved'))) AS gag_examples_ok,
             -- A live overhype, by the one live rule (lib/contentVisibility.ts, Phase 5 S2): not
             -- deleted, and its maker's account not being deleted. It spells the table's
             -- own name, so the subquery takes no alias.
             EXISTS (SELECT 1 FROM overhypes WHERE overhypes.fact_id = f.id AND ${liveContent(overhypesTable)}) AS has_overhype
      FROM seed_invites si
      JOIN users u ON u.id = si.joined_user_id
      JOIN facts f ON f.submitted_by_id = u.id
      WHERE si.id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      ORDER BY f.id
    `);
    return result.rows;
  });

  const facts: SeedProgressReport["facts"] = [];
  const notYet: SeedProgressReport["notYet"] = [];
  for (const r of rows) {
    const missing: MissingPart[] = [];
    if (r.is_admin) missing.push("submitter_is_admin");
    if (!r.is_active) missing.push("not_approved");
    if (!r.gag_examples_ok) missing.push("gag_example");
    if (!r.has_overhype) missing.push("overhype");
    const entry = { factId: Number(r.fact_id), submitterId: r.submitter_id, inviteId: Number(r.invite_id) };
    if (missing.length === 0) facts.push(entry);
    else notYet.push({ ...entry, missing });
  }
  return { roster: ids, target: SEED_TARGET, counted: facts.length, facts, notYet };
}
