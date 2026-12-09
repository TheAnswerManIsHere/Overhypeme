/**
 * @purpose Mounts the analytics notice as a thin strip while the welcome screen shows (Issue #1731), and in its usual place otherwise.
 * @subsystem public-site
 */
import { AnalyticsNotice } from "@/components/legal/AnalyticsNotice";
import { useIdentityGate } from "@/hooks/use-identity-gate";

export function AnalyticsNoticeHost() {
  return <AnalyticsNotice strip={useIdentityGate().welcomeScreen === "show"} />;
}
