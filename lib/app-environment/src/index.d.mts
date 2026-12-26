export type AppEnvironment = "production" | "staging" | "preview" | "development" | "test";

type Env = Record<string, string | undefined>;

export const APP_ENVIRONMENTS: readonly AppEnvironment[];
/** The environment this process is. Throws, naming APP_ENVIRONMENT, when it cannot be told. */
export function appEnvironment(env?: Env): AppEnvironment;
/** Production, and nothing else. */
export function isProductionEnv(env?: Env): boolean;
/** A deployed site people reach over the internet: production, staging or a pull request's test site. */
export function isHostedEnv(env?: Env): boolean;
/** Production or staging: a site open to people who are not testing one change, set up in full. */
export function isOpenSite(env?: Env): boolean;
