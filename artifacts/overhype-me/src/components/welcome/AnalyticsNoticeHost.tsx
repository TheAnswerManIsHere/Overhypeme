/**
 * @purpose Mounts the analytics notice (Issue #1731): at the very foot of the welcome screen and of its loading screen, which have no bottom bar, and just above the bottom bar everywhere else.
 * @subsystem public-site
 */
import { AnalyticsNotice } from "@/components/legal/AnalyticsNotice";
import { useIdentityGate } from "@/hooks/use-identity-gate";

export function AnalyticsNoticeHost() {
  return <AnalyticsNotice bare={useIdentityGate().welcomeScreen !== "hide"} />;
}
