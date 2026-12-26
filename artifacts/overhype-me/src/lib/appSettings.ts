/**
 * @purpose The settings the web server hands the page as it serves it (server/serve.mjs, SERVED_SETTINGS), so one build runs on every site. A build that was given a value itself (the dev server, a Replit publish) is read where the page brought none.
 * @subsystem public-site
 */
declare global {
  interface Window {
    /** Filled in by server/serve.mjs in index.html's `app-settings` script. */
    __APP_SETTINGS__?: Record<string, string>;
  }
}

export type AppSetting =
  | "VITE_ADSENSE_PUBLISHER_ID"
  | "VITE_ADSENSE_SLOT_FACT_FOOTER"
  | "VITE_ADSENSE_SLOT_LEADERBOARD"
  | "VITE_DROP_DEBUG_EVENTS"
  | "VITE_GA_MEASUREMENT_ID"
  | "VITE_POSTHOG_KEY"
  | "VITE_SENTRY_DSN"
  | "VITE_TURNSTILE_SITE_KEY";

export function appSetting(name: AppSetting): string | undefined {
  return window.__APP_SETTINGS__?.[name] ?? (import.meta.env[name] as string | undefined);
}

/** Which site this page is on, as the server that sent it says (its APP_ENVIRONMENT). */
export function siteEnvironment(): string {
  return window.__APP_SETTINGS__?.["APP_ENVIRONMENT"] ?? (import.meta.env.PROD ? "production" : "development");
}
