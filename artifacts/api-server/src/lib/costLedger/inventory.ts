/**
 * @purpose The inventory of every vendor the platform pays: what each bills for, whether it is a running or a building cost, and how its cost reaches the ledger
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 3 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Every other cost of the platform*; Issue #1460). The Costs page lists every
 * row here, with an amount or a missing mark, so a hole in the ledger is
 * visible.
 *
 * How a vendor's cost is read:
 *  - `ai_record`: the per-call record and the provider's daily bill
 *    (increments 1 and 2). An entry on it can only divide that bill.
 *  - `stripe`: this app's fees, read per transaction, plus Overhype.me's share
 *    of the account's own charges (`revenue.ts`).
 *  - `entered`: amounts an admin enters on the page. Checked during this
 *    build: Resend's API has no billing, invoice or cost endpoint (its API
 *    reference, read 2026-12-02); the server holds no Cloudflare API token,
 *    only Turnstile's secret; PostHog's and Sentry's keys here are a public
 *    project key and DSNs, which cannot read a bill; Replit has no billing API
 *    known. So every such row is entered.
 *
 * `scripts/check-cost-inventory.ts` fails the build when the server or the
 * site reads a credential, or depends on a vendor SDK, that this file does not
 * name — either on a vendor below or as `NOT_A_COST` with the reason. It
 * cannot see a subscription absent from the code, which is why the page asks
 * for bills and shows a missing row.
 */
import type { CostCategory } from "@workspace/db/schema";

export type VendorSource = "ai_record" | "stripe" | "entered";

export interface Vendor {
  id: string;
  name: string;
  billsFor: string;
  /** Where its cost sits unless an entry says otherwise. */
  category: CostCategory;
  source: VendorSource;
  /**
   * Known to serve other work too, so its cost counts only through a share
   * David sets; until he does, it counts nothing and shows as missing a share.
   * Any other vendor counts whole unless a share is set.
   */
  shared: boolean;
  /** Present in the environment but not called by the server: listed so it is not mistaken for an omission, never missing. */
  unused?: string;
  /** Credential names it is reached with (`NAME*` matches a prefix). */
  credentials: string[];
  /** SDK packages that reach it. */
  packages: string[];
}

export const VENDORS: readonly Vendor[] = [
  {
    id: "fal", name: "fal", billsFor: "Image engines and safety classifiers", category: "running_variable", source: "ai_record", shared: false,
    credentials: ["FAL_KEY", "FAL_AI_API_KEY", "FAL_BILLING_API_KEY", "FAL_CLEANUP_KEY"], packages: ["@fal-ai/client"],
  },
  {
    id: "openai", name: "OpenAI", billsFor: "Text, vision, embeddings and web search", category: "running_variable", source: "ai_record", shared: false,
    credentials: ["OPENAI_API_KEY", "OPENAI_ADMIN_KEY"], packages: ["openai"],
  },
  {
    id: "replit", name: "Replit", billsFor: "The published server, the production database, object storage, and the Replit Agent",
    category: "running_fixed", source: "entered", shared: false,
    credentials: ["REPLIT_*"], packages: ["@replit/*", "@google-cloud/storage", "google-auth-library"],
  },
  {
    id: "aws", name: "Amazon Web Services", billsFor: "The testing sites, and the servers, database and picture storage the site is moving to",
    category: "running_fixed", source: "entered", shared: false,
    credentials: ["AWS_*"], packages: ["@aws-sdk/*"],
  },
  {
    id: "stripe", name: "Stripe", billsFor: "Payment, Billing and Radar fees, net of fee credits", category: "running_variable", source: "stripe", shared: true,
    credentials: ["STRIPE_*"], packages: ["stripe", "stripe-replit-sync"],
  },
  { id: "resend", name: "Resend", billsFor: "Email", category: "running_fixed", source: "entered", shared: false, credentials: ["RESEND_*"], packages: ["resend"] },
  {
    id: "cloudflare", name: "Cloudflare", billsFor: "DNS, the edge, Turnstile and the sharing-preview worker", category: "running_fixed", source: "entered", shared: false,
    credentials: ["TURNSTILE_SECRET_KEY", "VITE_TURNSTILE_SITE_KEY"], packages: ["wrangler", "@cloudflare/*"],
  },
  {
    id: "sentry", name: "Sentry", billsFor: "Error tracking", category: "running_fixed", source: "entered", shared: false,
    credentials: ["SENTRY_*", "VITE_SENTRY_*"], packages: ["@sentry/*"],
  },
  { id: "posthog", name: "PostHog", billsFor: "Analytics", category: "running_fixed", source: "entered", shared: false, credentials: ["VITE_POSTHOG_KEY"], packages: ["posthog-js"] },
  { id: "pushover", name: "Pushover", billsFor: "Phone alerts (a one-off licence)", category: "running_fixed", source: "entered", shared: true, credentials: [], packages: [] },
  { id: "domain", name: "Domain registrar", billsFor: "overhype.me", category: "running_fixed", source: "entered", shared: false, credentials: [], packages: [] },
  {
    id: "apple", name: "Apple", billsFor: "The developer membership behind Sign in with Apple", category: "running_fixed", source: "entered", shared: true,
    credentials: ["APPLE_*"], packages: [],
  },
  {
    id: "arachnid", name: "Project Arachnid (Shield)", billsFor: "Known child-abuse image matching on uploads", category: "running_fixed", source: "entered", shared: false,
    credentials: ["ARACHNID_SHIELD_*"], packages: [],
  },
  // The two agent subscriptions are separate vendors, each with its own share (David, UAT of PR #1463, 2026-12-02).
  // The fleet's paid AI runs are not here: they are billed on the fal and OpenAI accounts, and divided there by allocation.
  {
    id: "claude", name: "Claude", billsFor: "The Claude subscription that builds the platform", category: "building",
    source: "entered", shared: true, credentials: [], packages: [],
  },
  {
    id: "chatgpt", name: "ChatGPT (with Codex)", billsFor: "The ChatGPT subscription, which includes Codex, that builds and reviews the platform", category: "building",
    source: "entered", shared: true, credentials: [], packages: [],
  },
  { id: "github", name: "GitHub", billsFor: "The repository and its CI", category: "building", source: "entered", shared: true, credentials: [], packages: [] },
  {
    id: "anthropic", name: "Anthropic", billsFor: "Nothing today", category: "running_variable", source: "entered", shared: false,
    unused: "Its credentials are in the environment, but no server code calls Anthropic.",
    credentials: ["AI_INTEGRATIONS_ANTHROPIC_*"], packages: ["@anthropic-ai/sdk"],
  },
];

/** Credentials and packages that are not a cost of a vendor, each with the reason. */
export const NOT_A_COST: ReadonlyArray<{ name: string; why: string }> = [
  { name: "CRON_SECRET", why: "our own secret for scheduled calls" },
  { name: "GOOGLE_CLIENT_*", why: "Google sign-in, which Google does not charge for" },
  { name: "NCMEC_ISPWS_*", why: "NCMEC's reporting service, which does not charge" },
  { name: "VITE_GA_MEASUREMENT_ID", why: "Google Analytics, free" },
  { name: "VITE_ADSENSE_*", why: "AdSense pays the platform; it is revenue, not a cost" },
];

/** Whether `name` is matched by a `NAME*` prefix or an exact entry. */
function matchesName(pattern: string, name: string): boolean {
  return pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
}

export function vendorById(id: string): Vendor | undefined {
  return VENDORS.find((v) => v.id === id);
}

/** Which vendor (or not-a-cost entry) names a credential or a package, or null. */
function ownerOf(field: "credentials" | "packages", name: string): string | null {
  const v = VENDORS.find((x) => x[field].some((p) => matchesName(p, name)));
  if (v) return v.id;
  const n = NOT_A_COST.find((x) => matchesName(x.name, name));
  return n ? `not a cost: ${n.why}` : null;
}

export const ownerOfCredential = (name: string) => ownerOf("credentials", name);
export const ownerOfPackage = (pkg: string) => ownerOf("packages", pkg);
