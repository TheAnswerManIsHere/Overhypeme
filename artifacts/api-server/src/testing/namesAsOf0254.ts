/**
 * @purpose Run a migration written before 0254 against today's schema: the finished thing's old names rewritten as 0254 renamed them.
 * @subsystem studio
 *
 * Migration 0254 (docs/plans/PLAN_OVERHYPE_RENAME.md, increment 2) renamed the `memes` table, its columns and its stored
 * kind, so SQL that names them cannot run on a migrated database. The tests that run such SQL again on purpose read it
 * through this, never through a copy. The legacy fixture's loader does not: it takes its empty tables back to the old names.
 */
export function sqlAsOf0254(sql: string): string {
  return sql
    .replace(/\bquarantined_memes\b/g, "quarantined_overhypes")
    .replace(/\bmeme_enlargements\b/g, "overhype_enlargements")
    .replace(/\bmemes\b/g, "overhypes")
    .replace(/\bmeme_id\b/g, "overhype_id")
    .replace(/'meme'/g, "'overhype'");
}
