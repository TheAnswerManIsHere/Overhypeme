/**
 * The refusals the production-mode test launcher applies before it imports
 * anything that touches the database or the network.
 *
 * The launcher boots the real server with `NODE_ENV=production` so a browser
 * test can exercise the production authentication path — the secure cookie,
 * the absent dev-admin login, the queued email delivery — with exactly one
 * thing replaced: the email transport. Every condition below exists so that
 * the one replacement cannot be pointed at anything real:
 *
 * - it must actually be a production build's boot, or there is no reason to use it;
 * - it must not be production itself (`lib/env.ts`); the launcher names it `staging`;
 * - no Resend key may be present, so no part of a run can reach the real vendor;
 * - the mail sink directory must be named and absolute;
 * - email links must point at a local frontend, never at overhype.me.
 *
 * The database rule is not here: the launcher also requires a marked test
 * database (`@workspace/db/test-database`), which has to be read from the
 * database itself. These checks are pure — they read only the environment
 * object they are given — so they are unit-tested without booting anything
 * (`__tests__/productionModeGuard.test.ts`).
 */
import { isProductionEnv } from "../lib/env";

const RESEND_KEY_VARS = ["RESEND_API_KEY", "RESEND_API_KEY_PROD", "RESEND_API_KEY_DEV"];

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** Cloudflare's documented Turnstile test secrets (always passes, always fails, token already spent). */
export const CLOUDFLARE_TURNSTILE_TEST_SECRETS: readonly string[] = [
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
];

export function productionModeRefusals(env: NodeJS.ProcessEnv): string[] {
  const refusals: string[] = [];

  if ((env.NODE_ENV ?? "").toLowerCase() !== "production") {
    refusals.push("NODE_ENV must be 'production': this launcher exists to boot production mode; use the dev server otherwise");
  }
  try {
    if (isProductionEnv(env)) refusals.push("this is production (APP_ENVIRONMENT or REPLIT_DEPLOYMENT says so); the test launcher never runs there");
  } catch (err) {
    refusals.push((err as Error).message);
  }

  const presentKeys = RESEND_KEY_VARS.filter((name) => (env[name] ?? "").trim() !== "");
  if (presentKeys.length > 0) {
    refusals.push(`a Resend API key is set (${presentKeys.join(", ")}); unset it so no email can reach the real vendor`);
  }

  const sinkDir = env.E2E_MAIL_SINK_DIR ?? "";
  if (!sinkDir.startsWith("/")) {
    refusals.push("E2E_MAIL_SINK_DIR must be an absolute directory path for the captured email");
  }

  // Onboarding completes behind a Turnstile challenge, which production mode
  // verifies for real (it fails closed with no secret). Only Cloudflare's
  // published test secrets may be given here — the always-pass, always-fail
  // and spent-token ones — never a site's real secret (launch Phase 5).
  const turnstile = (env.TURNSTILE_SECRET_KEY ?? "").trim();
  if (turnstile !== "" && !CLOUDFLARE_TURNSTILE_TEST_SECRETS.includes(turnstile)) {
    refusals.push("TURNSTILE_SECRET_KEY must be one of Cloudflare's published test secrets, never a real one");
  }

  const fakeOAuthPort = (env.E2E_FAKE_OAUTH_PORT ?? "").trim();
  if (fakeOAuthPort !== "" && !/^\d{4,5}$/.test(fakeOAuthPort)) {
    refusals.push("E2E_FAKE_OAUTH_PORT must be a local port number for the fake sign-in page");
  }

  const siteBase = env.SITE_BASE_URL ?? "";
  try {
    const url = new URL(siteBase);
    if (!isLocalHostname(url.hostname)) {
      refusals.push(`SITE_BASE_URL must point at a local frontend (localhost), not ${url.hostname}`);
    }
  } catch {
    refusals.push("SITE_BASE_URL must be set to the local frontend URL the email links should open");
  }

  return refusals;
}
