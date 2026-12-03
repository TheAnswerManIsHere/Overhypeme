/**
 * @purpose The one client read of a member's credit statement (`GET /api/me/credits`), shared by Profile's Credits card and the header's credits chip (#1502): the query key family every re-read shares, so one invalidation after a spend or a purchase refreshes both, and how often each re-reads while on screen.
 * @subsystem membership
 */
import type { MemberCreditStatement } from "@workspace/api-zod";

/** The query key every Credits re-read shares, so a spend or a purchase can ask for a fresh one everywhere. */
export const MY_CREDITS_QUERY_KEY = ["my-credits"] as const;

/** How often a credits read re-reads while it is on screen (scope C4 of PLAN_MEMBER_CREDIT_HISTORY.md). */
export const CREDITS_REFRESH_MS = 30_000;

export async function fetchCreditStatement(limit: number): Promise<MemberCreditStatement> {
  const res = await fetch(`/api/me/credits?limit=${limit}`, { credentials: "include" });
  const body = (await res.json().catch(() => ({}))) as MemberCreditStatement & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

/** One statement of `limit` lines: its balance and its lines are one reading of the ledger. */
export const creditStatementQuery = (limit: number) => ({
  queryKey: [...MY_CREDITS_QUERY_KEY, limit] as const,
  queryFn: () => fetchCreditStatement(limit),
});

/** "1 credit", "−1 credit", "5 credits": the one pluralisation rule for a credit count. */
export const creditsWord = (n: number): string => (Math.abs(n) === 1 ? "credit" : "credits");
