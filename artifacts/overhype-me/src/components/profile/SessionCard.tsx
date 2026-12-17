/**
 * @purpose The Account group's session card (plan PLAN_PROFILE_REDESIGN.md): Sign Out. It leaves the page and ends the session, so it asks about unsaved changes before it acts. An admin's way into the console is the Admin Panel button in Profile's header, not here (David, 2026-12-15).
 * @subsystem accounts-auth
 */
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useSignOut } from "@/hooks/use-sign-out";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { ProfileCard } from "@/components/profile/ProfileGroup";

export function SessionCard({ email }: { email: string | null | undefined }) {
  const signOut = useSignOut();
  const { guard } = useUnsavedChanges();

  return (
    <ProfileCard title="Signed in" icon={<LogOut className="w-5 h-5 text-primary" />} testId="profile-session">
      {email && <p className="text-sm text-muted-foreground mb-4">You're signed in as <span className="text-foreground break-all">{email}</span>.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => guard(() => { void signOut(); })} className="gap-2" data-testid="profile-sign-out">
          <LogOut className="w-4 h-4" /> Sign Out
        </Button>
      </div>
    </ProfileCard>
  );
}
