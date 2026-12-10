/**
 * @purpose Which inventory entries the keyboard walk covers now and which wait for increment 2b (Issue #1596, plan PLAN_ACCESSIBILITY.md, Implementation Steps 2 and 3). A screen still being rebuilt is walked once its rebuild merges, after #1566's walk-through trigger; every other entry, and every entry added later, is walked from the day it lands. Each deferral names the open work that will change the screen. Increment 2b empties this list.
 */

export const DEFERRED_TO_2B: Record<string, string> = {
  // Customer
  "search": "#1609 rethinks search (a filter on the Facts page, a global search in the top nav)",
  "overhype-builder": "#1521 increment 4 adds the Someone Else path's unavailable state and the reported-photo refusal",
  // Admin
  "admin-config": "#1707 removed the settings page; the address now opens Billing, deferred with admin-billing",
  "admin-features": "#1507 increment 6 makes Features read-only",
  "admin-ai": "#1507 increment 6 and #1607 change AI Settings",
  "admin-moderation": "#1607 removes the AI triage card; #1594 adds Previous and Next (moderationKeyboard.spec.ts covers its shortcuts meanwhile)",
  "admin-comments": "#1607 and #1594 change the moderation screens",
  "admin-reviews": "#1607 and #1594 change the moderation screens",
  "admin-users": "#1521 increment 4 adds the abuse indication and restore action",
  "admin-reports": "#1521 increment 4 says what upholding will do before the button",
  "admin-billing": "#1610 adds the missed-events and repaired lists",
};
