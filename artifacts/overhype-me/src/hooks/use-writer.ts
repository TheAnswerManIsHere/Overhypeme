/**
 * @purpose Whose work this page holds: the account signed in, or the last one that was when its session lapsed, so that what is typed after the lapse is still kept as theirs (docs/plans/PLAN_UPGRADE_RETURN.md). Null when nobody has been. Another account never takes over an open page: the auth provider loads it afresh first.
 * @subsystem accounts-auth
 */
import { useAuth } from "@workspace/replit-auth-web";

export function useWriter(): string | null {
  const { user, accountId } = useAuth();
  return user?.id ?? accountId ?? null;
}
