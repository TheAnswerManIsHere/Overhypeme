/**
 * @purpose The Activity page's filter (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3): an entry matches on what its card shows — the message, the quoted excerpt, and on a rejection the reason as labelled and the team's note — by the shared rule, so a word only the server stores (a reason's code, an id) never matches.
 * @subsystem public-site
 */
import { sql, type SQL } from "drizzle-orm";
import { activityFeedTable } from "@workspace/db";
import { REJECTION_REASON_LABELS } from "@workspace/api-zod";
import { allTermsMatch, queryTerms } from "./textMatch";

const e = activityFeedTable;

/** A rejection's reason as the card labels it; an unknown code shows as itself (`ActivityFeed.tsx`). */
function reasonLabel(): SQL {
  const code = sql`(${e.metadata}->>'rejectionReason')`;
  const whens = Object.entries(REJECTION_REASON_LABELS).map(([value, label]) => sql`WHEN ${value} THEN ${label}`);
  return sql`(CASE ${code} ${sql.join(whens, sql` `)} ELSE ${code} END)`;
}

/** The entries matching a filter; undefined with none. */
export function activityMatches(q: string | undefined): SQL | undefined {
  const rejected = sql`${e.actionType} = 'review_rejected'`;
  return allTermsMatch(queryTerms(q), (p) => [
    sql`${e.message} ILIKE ${p}`,
    sql`(${e.metadata}->>'text') ILIKE ${p}`,
    sql`(${rejected} AND ${reasonLabel()} ILIKE ${p})`,
    sql`(${rejected} AND (${e.metadata}->>'adminNote') ILIKE ${p})`,
  ]);
}
