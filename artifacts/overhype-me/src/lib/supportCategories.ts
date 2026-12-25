/**
 * @purpose The contact page's categories (launch Phase 16, increment 5), in one place so the contact form, the member help pages' "Still stuck? Contact us" links (launch Phase 13, increment 5) and the help generator's check that every page names a real category all read the same list.
 * @subsystem public-site
 */
export const SUPPORT_CATEGORIES = [
  { value: "account", label: "My account" },
  { value: "billing", label: "Billing or membership" },
  { value: "bug", label: "Something isn't working" },
  { value: "content", label: "A fact, Overhype or comment" },
  { value: "other", label: "Something else" },
] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number]["value"];

export function isSupportCategory(value: string): value is SupportCategory {
  return SUPPORT_CATEGORIES.some((o) => o.value === value);
}
