/**
 * @purpose Heat, what is hot now, as a property of a fact with one definition: the sum, over the fact's retained credited events, of each event kind's current weight decayed by the current half-life from the event's time. Credits an event once per person per item per kind and brings the fact's stored value (a cache: a value and the time it was brought up to date) forward in the same transaction; recomputes stored values from events when a weight or the half-life changes or an admin removal takes events away; and supplies the decayed-heat orderings the readers use (Trending, the home page's random fact, Trending Topics).
 * @subsystem community
 *
 * Plan: docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 4 ("Heat is a
 * property of a fact", "The stored value is a cache", "Credit is once per
 * person per item per kind", "Readers", "Config").
 *
 * Why incremental upkeep equals a rebuild. A stored (H, T) means
 * H = Σ wᵢ·½^((T − tᵢ)/h). Bringing it to any time T′ multiplies by
 * ½^((T′ − T)/h), which is exact for T′ earlier or later than T, so adding an
 * event at its own time keeps the identity. Three things keep it true under
 * concurrency:
 *   - every credit holds the fact's row before it inserts its event and
 *     updates the value, so two events on one fact cannot lose an update.
 *     The row is held FOR NO KEY UPDATE, the repository's rule for fact rows
 *     (lib/reviewLocks.ts): it serialises writers to the fact and does not
 *     conflict with the KEY SHARE a foreign-key check takes, so a meme,
 *     Overhype, picture attempt or share record referring to the fact never
 *     waits on a credit, and no credit can deadlock with a transaction that
 *     holds an account row and then inserts a row referring to the fact
 *     (picture admission, PR #1523 round 1);
 *   - every credit holds the heat lock shared, and a weight or half-life change
 *     holds it exclusively while it saves the setting and recomputes every fact,
 *     so no credit can apply an old weight after the recompute ran, nor a
 *     recompute miss a credit committed before it;
 *   - an admin removal holds the heat lock shared and each affected fact's row
 *     before it deletes events and recomputes those facts.
 * Lock order, everywhere: the heat lock, then fact rows, then any other row
 * the same transaction locks for update.
 * The settings are read inside the statement that applies them, never through
 * the 60-second config cache, so a write and a recompute see the same values.
 */
import { and, desc, eq, isNull, like, not, or, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, type Fact, type HeatEventKind, type HeatItemKind } from "@workspace/db/schema";
import { ADVISORY_LOCK_KEYS } from "./advisoryLockKeys";
import { factPublic, factPublicRaw } from "./reports/restrictions";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Anything that can run a statement: the pool, or a transaction. */
type SqlRunner = Pick<Tx, "execute">;
/** Anything that can open a savepoint (a transaction) or a transaction (the pool). */
type TxOpener = Pick<Tx, "transaction">;

/** The four `admin_config` rows (seeded by migration 0200), and the value each falls back to if its row is absent. */
export const HEAT_CONFIG = {
  reaction: { key: "heat_weight_reaction", fallback: 1 },
  share: { key: "heat_weight_share", fallback: 3 },
  made: { key: "heat_weight_made", fallback: 5 },
  halfLifeDays: { key: "heat_half_life_days", fallback: 90 },
} as const;

/** Whether saving this config key changes what heat means, so every fact's value must be recomputed with it. */
export function isHeatConfigKey(key: string): boolean {
  return Object.values(HEAT_CONFIG).some((c) => c.key === key);
}

/** A setting as the statement reading it sees it: the stored row, or its fallback. */
function setting(c: { key: string; fallback: number }): SQL {
  return sql`COALESCE((SELECT NULLIF(value, '')::float8 FROM admin_config WHERE key = ${c.key}), ${c.fallback}::float8)`;
}

const halfLifeSeconds = sql`(${setting(HEAT_CONFIG.halfLifeDays)} * 86400.0)`;

/** An event kind's current weight. */
function weightOf(kind: SQL): SQL {
  return sql`(CASE ${kind}
    WHEN 'reaction' THEN ${setting(HEAT_CONFIG.reaction)}
    WHEN 'share' THEN ${setting(HEAT_CONFIG.share)}
    WHEN 'made' THEN ${setting(HEAT_CONFIG.made)}
    ELSE 0 END)`;
}

/** ½ raised to the number of half-lives between two times. */
function decay(from: SQL, to: SQL): SQL {
  return sql`power(0.5, extract(epoch from (${to} - ${from}))::float8 / ${halfLifeSeconds})`;
}

/**
 * A fact's heat now, read from its stored value: what every reader orders by.
 * `alias` names the facts relation when the query aliases it.
 */
export function decayedHeat(alias?: string): SQL {
  const heat = alias ? sql.raw(`${alias}.heat`) : sql`${factsTable.heat}`;
  const heatAt = alias ? sql.raw(`${alias}.heat_at`) : sql`${factsTable.heatAt}`;
  return sql`(${heat} * ${decay(heatAt, sql`now()`)})`;
}

/**
 * How many credited events of one kind a fact has, in an outer query over
 * `facts`. Nested in a second fragment on purpose, as `factHasUnpublishedChanges`
 * (lib/factLifecycle.ts) explains: a bare top-level column of a single-table
 * select renders its references unqualified, and the outer "id" would bind to
 * heat_events' own id.
 */
function creditedCount(kind: HeatEventKind): SQL<number> {
  return sql<number>`(${sql`(SELECT count(*) FROM heat_events e WHERE e.fact_id = ${factsTable.id} AND e.kind = ${kind})::int`})`.mapWith(Number);
}

/**
 * The admin facts list's view of heat (Issue #1616, increment 1): the fact's
 * heat now, and how many credited events of each kind earned it, counted from
 * `heat_events` — never from reaction totals or `share_count`, which count
 * every tap by anyone rather than one credit per person per item. `heat` is
 * also the list's hottest-first sort key.
 */
export const HEAT_ADMIN_COLUMNS = {
  heat: sql<number>`(${decayedHeat()})::float8`.mapWith(Number),
  heatReactions: creditedCount("reaction"),
  heatShares: creditedCount("share"),
  heatMakes: creditedCount("made"),
} as const;

/** Hold the heat lock for the transaction: shared by every credit and admin removal, exclusive for a settings change. */
export async function holdHeatLock(tx: SqlRunner, mode: "shared" | "exclusive"): Promise<void> {
  if (mode === "shared") await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${ADVISORY_LOCK_KEYS.heat})`);
  else await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.heat})`);
}

/**
 * Hold a fact's row for the transaction, FOR NO KEY UPDATE (see the header):
 * writers to the fact wait for each other; foreign-key inserts referring to
 * it do not. Returns false when the fact does not exist.
 */
export async function lockFact(tx: SqlRunner, factId: number): Promise<boolean> {
  const rows = await tx.execute(sql`SELECT 1 FROM facts WHERE id = ${factId} FOR NO KEY UPDATE`);
  return rows.rows.length > 0;
}

/**
 * The heat lock (shared), then the fact's row: the first two locks of every
 * credit, in the order every holder keeps. A caller that must hold other rows
 * too calls this before taking them. Returns false when the fact does not exist.
 */
export async function holdHeatFact(tx: SqlRunner, factId: number): Promise<boolean> {
  await holdHeatLock(tx, "shared");
  return lockFact(tx, factId);
}

export interface HeatCredit {
  userId: string;
  factId: number;
  kind: HeatEventKind;
  itemKind: HeatItemKind;
  itemId: number;
}

/**
 * Credit one event to its fact, inside the caller's transaction: once per
 * person, kind and item (a repeat is a no-op), and the fact's stored value
 * decayed to the event's time and the weight added, under the fact's row.
 * Takes the heat lock and the fact's row itself; a caller that must hold
 * other rows too takes these two first (see the lock order above). Returns
 * whether the event was new.
 */
export async function creditHeat(tx: SqlRunner, e: HeatCredit): Promise<boolean> {
  // Most calls repeat an event already credited (a switch, a tenth share, a
  // second meme): answered without taking a lock. A race past this read is
  // still caught by the unique index below.
  const seen = await tx.execute(sql`SELECT 1 FROM heat_events
    WHERE user_id = ${e.userId} AND kind = ${e.kind} AND item_kind = ${e.itemKind} AND item_id = ${e.itemId}`);
  if (seen.rows.length > 0) return false;
  if (!(await holdHeatFact(tx, e.factId))) return false;
  const rows = await tx.execute(sql`
    WITH ins AS (
      INSERT INTO heat_events (user_id, fact_id, kind, item_kind, item_id)
      VALUES (${e.userId}, ${e.factId}, ${e.kind}, ${e.itemKind}, ${e.itemId})
      ON CONFLICT DO NOTHING
      RETURNING kind, created_at
    )
    UPDATE facts f
       SET heat = f.heat * ${decay(sql`f.heat_at`, sql`ins.created_at`)} + ${weightOf(sql`ins.kind`)},
           heat_at = ins.created_at
      FROM ins
     WHERE f.id = ${e.factId}
    RETURNING f.id`);
  return rows.rows.length > 0;
}

/**
 * Credit an event in its own savepoint, so a failure costs only the credit
 * and never the action that earned it (a meme saved, an Overhype delivered, a
 * share recorded). The savepoint rolls back the event and the value together,
 * so the cache still equals a rebuild.
 */
export async function creditHeatBestEffort(tx: TxOpener, e: HeatCredit, log: (err: unknown) => void): Promise<void> {
  try {
    await tx.transaction((sp) => creditHeat(sp, e));
  } catch (err) {
    log(err);
  }
}

/**
 * Recompute stored values from events under the current settings: the given
 * facts, or every fact. The caller holds the heat lock (exclusive for a
 * settings change; shared, with the facts' rows held first, for an admin
 * removal). Returns how many facts were rewritten.
 */
export async function recomputeHeat(tx: SqlRunner, factIds: number[] | "all"): Promise<number> {
  if (Array.isArray(factIds) && factIds.length === 0) return 0;
  // "all" rewrites only facts that hold heat or have events; the rest are zero and stay so.
  const where = factIds === "all" ? sql`(f.heat <> 0 OR EXISTS (SELECT 1 FROM heat_events e WHERE e.fact_id = f.id))` : sql`f.id IN (${sql.join(factIds.map((id) => sql`${id}`), sql`, `)})`;
  const rows = await tx.execute(sql`
    UPDATE facts f
       SET heat = COALESCE((
             SELECT sum(${weightOf(sql`e.kind`)} * ${decay(sql`e.created_at`, sql`now()`)})
               FROM heat_events e WHERE e.fact_id = f.id), 0),
           heat_at = now()
     WHERE ${where}
    RETURNING f.id`);
  return rows.rows.length;
}

/** The fact a meme or an Overhype credits, or null when it is gone. */
export async function factOfItem(tx: SqlRunner, itemKind: HeatItemKind, itemId: number): Promise<number | null> {
  if (itemKind === "fact") return itemId;
  const table = itemKind === "meme" ? sql`memes` : sql`user_ai_images`;
  const rows = await tx.execute<{ fact_id: number | null }>(sql`SELECT fact_id FROM ${table} WHERE id = ${itemId}`);
  return rows.rows[0]?.fact_id ?? null;
}

/** The hero pool's size: the home page's random fact is drawn from this many. */
export const HERO_POOL_SIZE = 50;

export interface HeroCandidate {
  fact: Fact;
  /** Decayed heat at the moment the pool was read. */
  heat: number;
}

/**
 * The hero pool: the top 50 live facts by decayed heat, Wilson breaking ties
 * (so an all-zero pool is today's Wilson order), the same 50 for everyone,
 * whatever they have seen. Facts submitted by test users (`t…` ids) are left
 * out so a running test suite never surfaces in the dev hero.
 */
export async function heroPool(executor: Pick<typeof db, "select"> = db): Promise<HeroCandidate[]> {
  const rows = await executor
    .select({ fact: factsTable, heat: sql<number>`${decayedHeat()}::float8`.as("pool_heat") })
    .from(factsTable)
    .where(and(
      // Live and not hidden by a report (launch Phase 9, increment 2).
      factPublic(),
      or(isNull(factsTable.submittedById), not(like(factsTable.submittedById, "t%"))),
    ))
    .orderBy(sql`pool_heat DESC`, desc(factsTable.wilsonScore), desc(factsTable.id))
    .limit(HERO_POOL_SIZE);
  return rows.map((r) => ({ fact: r.fact, heat: Number(r.heat) }));
}

/**
 * Draw the random fact from the pool: weighted random, heat the weight, among
 * the facts the visitor has not seen, or among all 50 when they have seen
 * every one. Where every candidate's heat is zero the weight is Wilson, as
 * before heat existed. A small floor keeps a zero-weight fact drawable.
 * `random` is injectable for tests.
 */
export function pickHero(pool: HeroCandidate[], seen: ReadonlySet<number>, random: () => number = Math.random): Fact {
  const unseen = pool.filter((c) => !seen.has(c.fact.id));
  const candidates = unseen.length > 0 ? unseen : pool;
  const byHeat = candidates.some((c) => c.heat > 0);
  const epsilon = 0.001;
  const weights = candidates.map((c) => Math.max(byHeat ? c.heat : c.fact.wilsonScore, 0) + epsilon);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return candidates[i]!.fact;
  }
  return candidates[candidates.length - 1]!.fact;
}

/**
 * Trending Topics: hashtags ordered by the summed decayed heat of their live
 * facts, then by fact count, which was the order before heat (so an all-zero
 * list is unchanged). `search` filters by name, as before.
 */
export async function trendingHashtags(limit: number, search?: string): Promise<{ id: number; name: string; factCount: number }[]> {
  const rows = await db.execute<{ id: number; name: string; fact_count: number }>(sql`
    WITH live AS (SELECT f.id, ${decayedHeat("f")} AS heat FROM facts f WHERE ${factPublicRaw("f")} AND f.heat > 0)
    SELECT h.id, h.name, h.fact_count
      FROM hashtags h
      LEFT JOIN fact_hashtags fh ON fh.hashtag_id = h.id
      LEFT JOIN live ON live.id = fh.fact_id
     ${search ? sql`WHERE h.name ILIKE ${`%${search}%`}` : sql``}
     GROUP BY h.id
     ORDER BY COALESCE(sum(live.heat), 0) DESC, h.fact_count DESC, h.id ASC
     LIMIT ${limit}`);
  return rows.rows.map((r) => ({ id: Number(r.id), name: r.name, factCount: Number(r.fact_count) }));
}
