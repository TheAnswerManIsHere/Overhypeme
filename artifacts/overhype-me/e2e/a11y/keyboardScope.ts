/**
 * @purpose Which inventory entries the keyboard walk covers now and which wait for the rest of increment 2b (Issue #1618, plan PLAN_ACCESSIBILITY.md, Implementation Steps 2 and 3). A screen still being rebuilt is walked once its rebuild merges, after #1566's walk-through trigger; every other entry, and every entry added later, is walked from the day it lands. Each deferral names the open work that will change the screen. The admin screens left this list in 2b's first pull request (their journeys: a11yAdminJourneys.spec.ts); the member-facing entries below leave it in 2b's second, after Phase 17's member-screen increments merge, which empties it.
 */

export const DEFERRED_TO_2B: Record<string, string> = {
  // Customer
  "search": "#1609 rethinks search (a filter on the Facts page, a global search in the top nav); Phase 17 (#1566) is changing member screens",
  "overhype-builder": "#1521 increment 4 adds the Someone Else path's unavailable state and the reported-photo refusal; Phase 17 (#1566) is changing member screens",
};
