/**
 * @purpose What the admin Reports page and its Copyright tab share (launch Phase 9, increments 2 and 3): a JSON post, an action that asks for a recorded note and a second press, and the third-strike prompt — three active copyright strikes within twelve months, surfaced for David to end the account himself; nothing ends it automatically.
 * @subsystem community
 */
import { useState } from "react";
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useRevealFocus } from "@/lib/dialogFocus";

export async function post(path: string, body: unknown = {}): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

/** An action that asks for a note and a second press before it runs. Focus moves into the confirmation and back to the button (Issue #1618). */
export function ConfirmedAction(props: { label: string; confirmText: string; variant?: "danger" | "outline" | "primary"; onRun: (note: string) => Promise<void>; testId: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { panel, opener } = useRevealFocus<HTMLDivElement>(open);
  if (!open) return <Button ref={opener} size="sm" variant={props.variant ?? "outline"} onClick={() => setOpen(true)} data-testid={`${props.testId}-open`}>{props.label}</Button>;
  return (
    <div ref={panel} className="w-full rounded-sm border border-border p-2 space-y-2">
      <p className="text-xs text-foreground">{props.confirmText}</p>
      <Input aria-label="Note (recorded)" placeholder="Note (recorded, optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2">
        <Button size="sm" variant={props.variant ?? "primary"} disabled={busy} data-testid={`${props.testId}-confirm`}
          onClick={async () => { setBusy(true); try { await props.onRun(note.trim()); } finally { setBusy(false); setOpen(false); } }}>
          {busy ? <BusyLabel>Working…</BusyLabel> : props.label}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}

export type Kind = "overhype" | "ai_image" | "photo" | "fact" | "comment";

/** What a reported item is, in words. */
export const KIND: Record<Kind, string> = { overhype: "Overhype", ai_image: "AI Image", photo: "Photo", fact: "Fact", comment: "Comment" };

export interface StrikeStanding { recent: number; thirdStrike: boolean }

/** "Third strike": shown wherever the account's item appears; ending the account is David's, on the account's own page. */
export function ThirdStrike({ ownerId, standing }: { ownerId: string; standing: StrikeStanding | null }) {
  if (!standing?.thirdStrike) {
    return standing && standing.recent > 0
      ? <p className="text-xs text-muted-foreground">{standing.recent} copyright strike{standing.recent === 1 ? "" : "s"} on this account in the last twelve months</p>
      : null;
  }
  return (
    <div className="rounded-sm border border-destructive p-2 text-xs space-y-1" data-testid="third-strike">
      <p className="font-bold text-destructive flex items-center gap-1"><AlertTriangle className="w-3 h-3" />Third strike: end this account?</p>
      <p>This account has three copyright strikes within twelve months. The Copyright Policy says such an account is ended. Nothing ends it automatically: it is your decision.</p>
      <Link href={`/admin/users?search=${encodeURIComponent(ownerId)}`} className="text-primary underline">Open the account</Link>
    </div>
  );
}
