/**
 * @purpose The API's one reading of which environment it runs in: a re-export of `@workspace/app-environment`, whose rule is APP_ENVIRONMENT (production, staging, preview, development, test).
 * @subsystem security
 *
 * It imports only that package, which imports nothing: `lib/bootChecks.ts`
 * runs before the rest of the server's modules are evaluated, and anything
 * reachable from here would be pulled forward with it.
 */
import { isProductionEnv } from "@workspace/app-environment";

export { appEnvironment, isHostedEnv, isOpenSite, isProductionEnv, type AppEnvironment } from "@workspace/app-environment";

/** `isProductionEnv` under its older name, which a locked acceptance helper imports (virtualOutfitsKit.ts). New code uses `isProductionEnv`. */
export const isPublishedDeployment = isProductionEnv;
