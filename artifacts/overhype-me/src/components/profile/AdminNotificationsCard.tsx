/**
 * @purpose The admin-only notification switches in the Email and notifications group (plan PLAN_PROFILE_REDESIGN.md): moderation and dispute alert emails. Each switch saves the moment it is flipped and says "Saved", or puts itself back and says why; it leaves every typed draft on the page as it was.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, type UserProfile } from "@workspace/api-client-react";
import { Bell } from "lucide-react";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { ProfileCard, SaveStatusLine, type SaveStatus } from "@/components/profile/ProfileGroup";

const BASE_URL = import.meta.env.BASE_URL ?? "/";
type Field = "adminNotifications" | "disputeNotifications";

const SWITCHES: ReadonlyArray<{ field: Field; name: string; description: string }> = [
  { field: "adminNotifications", name: "Moderation alerts", description: "Emails for new fact submissions awaiting review." },
  { field: "disputeNotifications", name: "Dispute alerts", description: "Emails for new payment disputes that need attention." },
];

export function AdminNotificationsCard({ profile }: { profile: UserProfile }) {
  const queryClient = useQueryClient();
  const data = profile as unknown as Record<string, unknown>;
  const [values, setValues] = useState<Record<Field, boolean>>({ adminNotifications: true, disputeNotifications: true });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });

  useEffect(() => {
    setValues((v) => ({
      adminNotifications: typeof data["adminNotifications"] === "boolean" ? (data["adminNotifications"] as boolean) : v.adminNotifications,
      disputeNotifications: typeof data["disputeNotifications"] === "boolean" ? (data["disputeNotifications"] as boolean) : v.disputeNotifications,
    }));
  }, [data["adminNotifications"], data["disputeNotifications"]]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (status.kind !== "saved") return;
    const t = window.setTimeout(() => setStatus({ kind: "idle" }), 3000);
    return () => window.clearTimeout(t);
  }, [status]);

  async function flip(field: Field, value: boolean) {
    const prev = values[field];
    setStatus({ kind: "idle" });
    setSaving(true);
    setValues((v) => ({ ...v, [field]: value }));
    try {
      const res = await fetch(`${BASE_URL}api/users/me/notifications`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ [field]: value }),
      });
      const body = (await res.json()) as { error?: string; adminNotifications?: boolean; disputeNotifications?: boolean };
      if (!res.ok) {
        setValues((v) => ({ ...v, [field]: prev }));
        setStatus({ kind: "failed", message: body.error ?? "That didn't save, so it's back as it was." });
        return;
      }
      setValues((v) => ({
        adminNotifications: typeof body.adminNotifications === "boolean" ? body.adminNotifications : v.adminNotifications,
        disputeNotifications: typeof body.disputeNotifications === "boolean" ? body.disputeNotifications : v.disputeNotifications,
      }));
      setStatus({ kind: "saved" });
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
    } catch {
      setValues((v) => ({ ...v, [field]: prev }));
      setStatus({ kind: "failed", message: "Network error, so it's back as it was. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <ProfileCard title="Admin alerts" icon={<Bell className="w-5 h-5 text-primary" />} testId="profile-admin-notifications">
      <p className="text-sm text-muted-foreground mb-5">Control which admin email alerts you receive.</p>
      <div className="space-y-4">
        {SWITCHES.map(({ field, name, description }) => (
          <label key={field} className="flex items-center justify-between gap-4 cursor-pointer group">
            <div>
              <p className="font-bold text-sm text-foreground">{name}</p>
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>
            <PausedWhenReadOnly>
              <button
                role="switch"
                aria-checked={values[field]}
                aria-label={name}
                disabled={saving}
                onClick={() => { void flip(field, !values[field]); }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-card disabled:opacity-60 ${
                  values[field] ? "bg-primary border-primary" : "bg-secondary border-border"
                }`}
              >
                <span
                  className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform mt-0.5 ${
                    values[field] ? "translate-x-5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </PausedWhenReadOnly>
          </label>
        ))}
      </div>
      <div className="mt-4"><SaveStatusLine status={status} testId="profile-admin-notifications-status" /></div>
    </ProfileCard>
  );
}
