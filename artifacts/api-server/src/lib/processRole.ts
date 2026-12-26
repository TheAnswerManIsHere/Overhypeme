/**
 * @purpose What this process does, by its start argument (docs/plans/PLAN_AWS_HOSTING.md, *One image, four roles*): `api` answers requests, `worker` runs the scheduled tasks and the job lanes, `migrate` brings the database up to the release and exits, and with no argument one process does all of it, as Replit runs it. The fourth role, `web`, is another program (overhype-me/server/serve.mjs).
 * @subsystem hosting
 *
 * Imports only `./env`: `roleChecks.ts` reads the settings a role needs before
 * anything that reaches the database may load.
 */
import { appEnvironment, type AppEnvironment } from "./env";

export type ProcessRole = "api" | "worker" | "migrate" | "all";

const START_ARGUMENTS: readonly string[] = ["api", "worker", "migrate"];

export function roleFrom(startArgument: string | undefined): ProcessRole {
  if (startArgument === undefined) return "all";
  if (START_ARGUMENTS.includes(startArgument)) return startArgument as ProcessRole;
  throw new Error(`${JSON.stringify(startArgument)} is not a role this server has (expected ${START_ARGUMENTS.join(", ")}, or nothing for all of them)`);
}

let current: ProcessRole = "all";

/** Set once, by `roleChecks.ts`, as the server starts. A script or a test is `all`. */
export function setProcessRole(role: ProcessRole): void {
  current = role;
}

export const processRole = (): ProcessRole => current;
/** Whether this process answers requests. */
export const servesRequests = (): boolean => current === "api" || current === "all";
/** Whether this process runs the scheduled tasks and the job lanes. */
export const runsBackgroundWork = (): boolean => current === "worker" || current === "all";

interface NeededSetting {
  /** The setting, or the names any one of which will do. */
  names: readonly string[];
  roles: readonly ProcessRole[];
  /** The environments that need it; every one when absent. */
  in?: readonly AppEnvironment[];
  unless?: (env: NodeJS.ProcessEnv) => boolean;
}

const OPEN_SITES = ["production", "staging"] as const;
const isDoubled = (selector: string) => (env: NodeJS.ProcessEnv) => /-double$/.test((env[selector] ?? "").trim());

/**
 * What each role cannot do its work without. A setting whose absence only
 * switches a vendor off, and says so where it is used, is not here.
 */
const NEEDED: readonly NeededSetting[] = [
  { names: ["APP_ENVIRONMENT"], roles: ["api", "worker", "migrate"] },
  { names: ["DATABASE_URL"], roles: ["api", "worker", "migrate"] },
  { names: ["PORT"], roles: ["api"] },
  { names: ["PRIVATE_OBJECT_DIR"], roles: ["api", "worker"] },
  { names: ["PUBLIC_OBJECT_SEARCH_PATHS"], roles: ["api", "worker"] },
  // Links in emails and share previews: without it they would name overhype.me from staging too.
  { names: ["SITE_BASE_URL"], roles: ["api", "worker"], in: OPEN_SITES },
  // Every role, because bootChecks.ts asks it of every production start.
  { names: ["IP_HASH_SALT"], roles: ["api", "worker", "migrate"], in: OPEN_SITES },
  { names: ["ALLOWED_ORIGINS"], roles: ["api"], in: OPEN_SITES },
  { names: ["CRON_SECRET"], roles: ["api"], in: OPEN_SITES },
  { names: ["TURNSTILE_SECRET_KEY"], roles: ["api"], in: OPEN_SITES },
  { names: ["FAL_AI_API_KEY", "FAL_KEY"], roles: ["api", "worker"], in: OPEN_SITES, unless: isDoubled("AI_BACKEND") },
  { names: ["OPENAI_API_KEY"], roles: ["api", "worker"], in: OPEN_SITES, unless: isDoubled("AI_BACKEND") },
  { names: ["RESEND_API_KEY_PROD", "RESEND_API_KEY"], roles: ["worker"], in: ["production"] },
];

/** The settings `role` needs and `env` does not have, each as the name or names to set. */
export function missingSettings(role: ProcessRole, env: NodeJS.ProcessEnv): string[] {
  const environment = appEnvironment(env);
  return NEEDED
    .filter((s) => s.roles.includes(role) && (!s.in || s.in.includes(environment)) && !s.unless?.(env))
    .filter((s) => s.names.every((name) => (env[name] ?? "").trim() === ""))
    .map((s) => s.names.join(" or "));
}
