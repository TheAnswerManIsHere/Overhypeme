/**
 * @purpose Which member help page answers "what can I do on THIS page?" (launch Phase 13, increment 5): every non-admin route mapped to a page of docs/manual/help/, by hand because it is a product judgement. Holds string literals only and imports nothing generated, so the app shell that reads it carries no help text; memberHelpMap.test.ts asserts it against the router.
 * @subsystem public-site
 */
import { LEGAL_SLUGS } from "@/generated/legal";

/** A member help page's slug: `docs/manual/help/<slug>.md`, shown at `/help/<slug>`. */
export type MemberHelpSlug =
  | "home" | "getting-started" | "finding-facts" | "facts" | "making-overhypes" | "ai-images"
  | "submitting-facts" | "your-profile" | "hypium-and-membership" | "signing-in" | "invites"
  | "account-status" | "contacting-us" | "reporting" | "privacy-and-terms";

/** Each route's first path segment (or whole path) and the page that answers it. Order matters only for /facts. */
const BY_ROOT: Record<string, MemberHelpSlug> = {
  // The Facts page, at its bare address and its four tabs (Issue #1616).
  "": "home",
  hot: "home",
  goat: "home",
  fresh: "home",
  discover: "home",
  onboard: "getting-started",
  search: "finding-facts",
  library: "finding-facts",
  activity: "finding-facts",
  o: "making-overhypes",
  i: "ai-images",
  submit: "submitting-facts",
  profile: "your-profile",
  pricing: "hypium-and-membership",
  checkout: "hypium-and-membership",
  login: "signing-in",
  signup: "signing-in",
  "sign-in": "signing-in",
  "forgot-password": "signing-in",
  "reset-password": "signing-in",
  "check-email": "signing-in",
  "verify-email": "signing-in",
  invite: "invites",
  account: "account-status",
  support: "contacting-us",
  report: "reporting",
  copyright: "reporting",
  ...Object.fromEntries(LEGAL_SLUGS.map((s) => [s, "privacy-and-terms" as const])),
};

/** The fact page's own sub-surfaces (`/facts/:id/:sub?`). */
const FACT_SUBS: Record<string, MemberHelpSlug> = {
  overhype: "making-overhypes",
  "ai-image": "ai-images",
  picture: "ai-images",
};

/** A path's segments, without its query or fragment. */
function segmentsOf(path: string): string[] {
  return path.split(/[?#]/)[0].split("/").filter(Boolean);
}

/** Routes that carry their own help, or are help: no member help control there. */
export function hasMemberHelpControl(path: string): boolean {
  const first = segmentsOf(path)[0] ?? "";
  return first !== "admin" && first !== "help";
}

/**
 * The help page for a path. A creator page (`/@handle`) is the profile page;
 * anything unrouted (the not-found page) is Home's help.
 */
export function memberHelpPageFor(path: string): MemberHelpSlug {
  const segs = segmentsOf(path);
  const first = segs[0] ?? "";
  if (first.startsWith("@")) return "your-profile";
  if (first === "facts") return FACT_SUBS[segs[2] ?? ""] ?? "facts";
  return BY_ROOT[first] ?? "home";
}
