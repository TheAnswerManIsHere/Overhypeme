/**
 * @purpose The admin-only notification switches in the Email and notifications group (plan PLAN_PROFILE_REDESIGN.md): moderation and dispute alert emails. Each switch saves the moment it is flipped and says "Saved", or puts itself back and says why; it leaves every typed draft on the page as it was.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, type UserProfile } from "@workspace/api-client-react";
import { Bell } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { ProfileCard, SaveStatusLine, useSaveStatus } from "@/components/profile/ProfileGroup";

const BASE_URL = import.meta.env.BASE_URL ?? "/";
type Field = "adminNotifications" | "disputeNotifications";

const SWITCHES: ReadonlyArray<{ field: Field; name: string; description: string }> = [
  { field: "adminNotifications", name: "Moderation alerts", description: "Emails for new fact submissions awaiting review." },
  { field: "disputeNotifications", name: "Dispute alerts", description: "Emails for new payment disputes that need attention." },
];

export function AdminNotificationsCard({ profile }: { profile: UserProfile }) {
  const queryClient = useQueryClient();
  // A flipped switch shows its new position while its save is in flight; the
  // profile is the truth before and after.
  const [flipping, setFlipping] = useState<{ field: Field; value: boolean } | null>(null);
  const [status, setStatus] = useSaveStatus(3000);
  const on = (field: Field) => (flipping?.field === field ? flipping.value : profile[field] ?? true);

  async function flip(field: Field, value: boolean) {
    setStatus({ kind: "saving" });
    setFlipping({ field, value });
    try {
      const res = await fetch(`${BASE_URL}api/users/me/notifications`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ [field]: value }),
      });
      const body = (await res.json()) as { error?: string; adminNotifications?: boolean; disputeNotifications?: boolean };
      if (!res.ok) {
        setStatus({ kind: "failed", message: body.error ?? "That didn't save, so it's back as it was." });
        return;
      }
      // The response carries both settings: written into the profile, not re-read.
      queryClient.setQueryData<UserProfile>(getGetMyProfileQueryKey(), (p) => p && {
        ...p,
        ...(typeof body.adminNotifications === "boolean" && { adminNotifications: body.adminNotifications }),
        ...(typeof body.disputeNotifications === "boolean" && { disputeNotifications: body.disputeNotifications }),
      });
      setStatus({ kind: "saved" });
    } catch {
      setStatus({ kind: "failed", message: "Network error, so it's back as it was. Try again." });
    } finally {
      setFlipping(null);
    }
  }

  return (
    <ProfileCard title="Admin alerts" icon={<Bell className="w-5 h-5 text-primary" />} testId="profile-admin-notifications">
      <p className="text-sm text-muted-foreground mb-5">Control which admin email alerts you receive.</p>
      <div className="space-y-4">
        {SWITCHES.map(({ field, name, description }) => (
          <div key={field} className="flex items-center justify-between gap-4">
            <div>
              <p className="font-bold text-sm text-foreground" id={`admin-alert-${field}-label`}>{name}</p>
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>
            <PausedWhenReadOnly>
              <Switch
                checked={on(field)}
                onCheckedChange={(next) => { void flip(field, next); }}
                aria-labelledby={`admin-alert-${field}-label`}
                disabled={status.kind === "saving"}
                data-testid={`admin-alert-${field}`}
              />
            </PausedWhenReadOnly>
          </div>
        ))}
      </div>
      <div className="mt-4"><SaveStatusLine status={status} testId="profile-admin-notifications-status" /></div>
    </ProfileCard>
  );
}
