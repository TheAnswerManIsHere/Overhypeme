/**
 * Single source of truth for whether the dev-admin-login backdoor is enabled.
 *
 * `POST /api/auth/dev-admin-login` mints a bootstrap-admin session for ANY
 * caller (unauthenticated privilege escalation), so it MUST be fail-closed:
 *
 *   - OFF by default (no env → disabled everywhere).
 *   - Opt-in ONLY via `ENABLE_DEV_ADMIN_LOGIN=true`, for a development machine or workspace.
 *   - NEVER enabled on a deployed site (production, staging, a test site), even
 *     if the flag is somehow set there.
 *
 * The handler (routes/localAuth.ts) gates on this predicate at request time.
 * The route has no CORS or origin-check exemption (launch Phase 15, increment
 * 2): it passes the same origin and CSRF checks as every other mutation. The UI
 * trigger (Navbar.tsx) cannot call it and gates separately on
 * `import.meta.env.DEV`. Finding C1 — see docs/ai-context/security-model.md.
 *
 * @purpose isDevAdminLoginEnabled: true only when ENABLE_DEV_ADMIN_LOGIN is "true" and the process is not a deployed site (isHostedEnv: production, staging, preview); the dev-admin-login handler gates on it.
 * @subsystem security
 */
import { isHostedEnv } from "./env";

export function isDevAdminLoginEnabled(): boolean {
  if (isHostedEnv()) return false;
  return process.env.ENABLE_DEV_ADMIN_LOGIN === "true";
}
