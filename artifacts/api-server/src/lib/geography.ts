/**
 * @purpose The one list of places Overhype.me does not serve (launch Phase 14, increment 3; plan S9 and product intent 6): the EEA, the UK, and OFAC's broadly sanctioned jurisdictions — whole countries by ISO code, and three Ukrainian regions by Cloudflare region code. cloudflareRedirectExpression prints it as the Cloudflare redirect rule's expression, which David pastes into the dashboard.
 * @subsystem security
 *
 * The EU list is Cloudflare's own `ip.src.is_in_european_union` membership
 * (its field reference, read 2026-11-18), which counts the outermost regions
 * Cloudflare geolocates under their own codes (French Guiana, Réunion, …) and
 * the Åland Islands; then Iceland, Liechtenstein and Norway for the EEA, and
 * the UK. Syria is no longer on OFAC's list (plan, product intent 6).
 *
 * Region codes: Cloudflare's `ip.src.region_code` is the ISO 3166-2
 * subdivision without its country prefix (its reference example: "TX").
 * Crimea UA-43, Sevastopol UA-40, Donetsk UA-14, Luhansk UA-09; Q7 blocks
 * the whole of Donetsk and Luhansk. Unverified against live traffic: no exit
 * point in those regions is available (plan, *Testing plan*); Crimea may also
 * geolocate as Russia (plan, *Risks*), which the Terms' representation covers.
 */

/** EU member states and the territories Cloudflare reports as EU under their own codes. */
const EU = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "AX", "GF", "GP", "MF", "MQ", "RE", "YT",
] as const;

/** The rest of the EEA, and the UK. */
const EEA_NON_EU_AND_UK = ["IS", "LI", "NO", "GB"] as const;

/** OFAC's broadly sanctioned countries. */
const OFAC = ["CU", "IR", "KP"] as const;

export const BLOCKED_COUNTRIES: ReadonlySet<string> = new Set([...EU, ...EEA_NON_EU_AND_UK, ...OFAC]);

/** Ukrainian regions refused whole: Crimea, Sevastopol, Donetsk, Luhansk. */
export const BLOCKED_UA_REGIONS: ReadonlySet<string> = new Set(["43", "40", "14", "09"]);

/** The explanation page every refused visitor is sent to. */
export const EXPLANATION_PATH = "/unavailable";

/**
 * The standalone unsubscribe page and its token endpoints (launch Phase 12):
 * their one definition, read by lib/emailLinks.ts. Kept here, in a module
 * that imports nothing, because scripts/check-cloudflare.mjs imports this
 * file directly. Same paths as overhype-me server/serve.mjs.
 */
export const UNSUBSCRIBE_PAGE_PATH = "/unsubscribe";
export const UNSUBSCRIBE_API_PATH = "/api/email/unsubscribe";
/** The standalone page an invite's "Don't send me these" link opens (launch Phase 12, increment 4); its endpoint is under UNSUBSCRIBE_API_PATH. */
export const INVITE_BLOCK_PAGE_PATH = "/stop-invites";
/** Resend's bounce and complaint reports (launch Phase 12, increment 4): a report from any place must still be applied. Same path as lib/emailWebhook.ts. */
export const RESEND_WEBHOOK_PATH = "/api/email/resend-webhook";

/**
 * The addresses a refused visitor still reaches: the explanation page, and
 * the unsubscribe page and its token endpoints (launch Phase 12, increment
 * 1), so someone who travelled or moved into a blocked place can still stop
 * our email. The unsubscribe page is standalone, so these are its whole
 * dependency set. Same paths as lib/emailLinks.ts.
 */
export const EXCEPTED_PATHS: readonly string[] = [EXPLANATION_PATH, UNSUBSCRIBE_PAGE_PATH, INVITE_BLOCK_PAGE_PATH, UNSUBSCRIBE_API_PATH, RESEND_WEBHOOK_PATH];

/** The unsubscribe page is one address, excepted exactly; the others are prefixes (the endpoints are two routes under one). */
const EXACT_PATHS: ReadonlySet<string> = new Set([UNSUBSCRIBE_PAGE_PATH, INVITE_BLOCK_PAGE_PATH]);

/**
 * The Cloudflare redirect rule's expression for the same list: every address
 * but the excepted ones, from a blocked country or region.
 */
export function cloudflareRedirectExpression(): string {
  const set = (values: Iterable<string>) => `{${[...values].map((v) => `"${v}"`).join(" ")}}`;
  return [
    `(ip.src.country in ${set(BLOCKED_COUNTRIES)}`,
    ` or (ip.src.country eq "UA" and ip.src.region_code in ${set(BLOCKED_UA_REGIONS)}))`,
    ...EXCEPTED_PATHS.map((p) => EXACT_PATHS.has(p)
      ? ` and http.request.uri.path ne "${p}"`
      : ` and not starts_with(http.request.uri.path, "${p}")`),
  ].join("");
}
