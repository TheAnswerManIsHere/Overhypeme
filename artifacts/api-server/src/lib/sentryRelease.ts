/**
 * @purpose The release name the API gives Sentry, and shows on the admin card. The builds work out the same name for their source maps (build.mjs, overhype-me/vite.config.ts).
 * @subsystem operations
 *
 * Imports nothing: instrument.ts reads it before any other module loads.
 */
export function sentryRelease(): string {
  return (
    process.env.REPLIT_DEPLOYMENT_ID ??
    process.env.REPLIT_GIT_COMMIT_SHA?.slice(0, 7) ??
    // The commit the bundle was built from (build.mjs); absent when run from source.
    (process.env.OVERHYPE_SOURCE_COMMIT?.slice(0, 7) || "dev")
  );
}
