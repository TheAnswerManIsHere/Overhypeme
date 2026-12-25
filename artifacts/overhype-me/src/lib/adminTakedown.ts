/**
 * @purpose An admin's takedown of a member's Overhype or photo, sent the one way (image-surface audit R9, #875; the member sheet's profile picture, PLAN_ADMIN_USERS_SUPPORT.md increment 3): POST /api/admin/content/takedown with the reason, answering whether it was their profile photo, or throwing the server's refusal in words. Shared by the trace page and the member sheet.
 * @subsystem moderation
 */

/** Take it down; answers whether it was the owner's profile photo, or throws the refusal in words. */
export async function takeDownContent(kind: "overhype" | "photo", key: string, reason: string): Promise<{ wasProfile: boolean }> {
  const res = await fetch("/api/admin/content/takedown", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, key, reason }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; wasProfile?: boolean };
  if (!res.ok) throw new Error(body.error ?? "The takedown failed.");
  return { wasProfile: body.wasProfile === true };
}
