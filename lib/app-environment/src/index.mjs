/**
 * @purpose Which environment a process is: APP_ENVIRONMENT, one of production, staging, preview, development or test, read here and nowhere else (docs/plans/PLAN_AWS_HOSTING.md, *Environment identity*). The API reads it through lib/env.ts; the web server, the database package and the scripts read it directly.
 * @subsystem security
 *
 * Only `production` reaches live Stripe, real NCMEC filing, production's
 * backups and production's alert, email and Sentry identities. `staging` and
 * `preview` are built for production (`NODE_ENV=production`) and are never
 * production: the test doubles a test site needs are allowed there.
 *
 * `NODE_ENV` says how the code was built, not where it runs. It is read here
 * for one thing: a process built for production that names no environment has
 * no identity, and is refused rather than guessed at.
 *
 * Plain JavaScript that imports nothing. The web server starts it with no
 * build step, and lib/bootChecks.ts reads it before any other module of the
 * API may load.
 */

export const APP_ENVIRONMENTS = Object.freeze(["production", "staging", "preview", "development", "test"]);

const EXPECTED = `expected one of ${APP_ENVIRONMENTS.join(", ")}`;

/** The environment this process is. Throws, naming APP_ENVIRONMENT, when it cannot be told. */
export function appEnvironment(env = process.env) {
  const named = (env.APP_ENVIRONMENT ?? "").trim();
  if (named !== "" && !APP_ENVIRONMENTS.includes(named)) {
    throw new Error(`APP_ENVIRONMENT=${JSON.stringify(named)} is not an environment (${EXPECTED})`);
  }
  // Replit's published deployment, until the move to AWS retires it (increment
  // 6 deletes these lines). It is production and nothing else can claim it.
  if (env.REPLIT_DEPLOYMENT === "1") {
    if (named !== "" && named !== "production") {
      throw new Error(`APP_ENVIRONMENT=${named} contradicts REPLIT_DEPLOYMENT=1, which is production`);
    }
    return "production";
  }
  if (named !== "") return named;
  if (env.NODE_ENV === "test") return "test";
  if (env.NODE_ENV === "production") {
    throw new Error(`APP_ENVIRONMENT is not set, and a production build does not guess where it runs (${EXPECTED})`);
  }
  return "development";
}

/** Production, and nothing else. */
export function isProductionEnv(env = process.env) {
  return appEnvironment(env) === "production";
}

/** A deployed site people reach over the internet: production, staging or a pull request's test site. */
export function isHostedEnv(env = process.env) {
  const name = appEnvironment(env);
  return name === "production" || name === "staging" || name === "preview";
}

/** Production or staging: a site open to people who are not testing one change, set up in full. */
export function isOpenSite(env = process.env) {
  const environment = appEnvironment(env);
  return environment === "production" || environment === "staging";
}
