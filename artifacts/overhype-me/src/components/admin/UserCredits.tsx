/**
 * @purpose An account's credits on the admin Users page (launch Phase 7, plan PLAN_PHASE7_IMAGE_OFFERING.md §1; PLAN_ADMIN_USERS_SUPPORT.md increment 2): the balance, the whole ledger newest first, paged with Show more, each entry with its kind, who made it and its note, and an adjustment with a required note. The server decides; this only shows what it said.
 * @subsystem membership
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { creditLineWords, type CreditLineFacts } from "@workspace/api-zod";

export interface CreditEntry {
  id: number;
  kind: string;
  credits: number;
  note: string | null;
  actorLabel: string | null;
  createdAt: string;
  /** What the entry names (Issue #1921): its purchase's plan or packs, and why Hypium moved. */
  facts?: CreditLineFacts | null;
}

/** The server's `ADMIN_ADJUSTMENT_NOTE_MAX`; the server enforces it, this only stops typing past it. */
const NOTE_MAX = 1000;

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * `onDirtyChange` hears whether an adjustment is typed and not yet saved, so a
 * container can ask before leaving it (the member sheet's unsaved-change guard).
 */
export function UserCredits({ userId, onDirtyChange }: { userId: string; onDirtyChange?: (dirty: boolean) => void }) {
  const [data, setData] = useState<{ balance: number; entries: CreditEntry[]; total: number } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // One id per intended adjustment, kept across a retry so the server applies it once.
  const [requestId, setRequestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ type: "success" | "error"; message: string } | null>(null);

  /** The first page (offset 0), or the next one appended to what is shown. */
  async function load(signal?: AbortSignal, offset = 0) {
    setLoadError(null);
    if (offset > 0) setLoadingMore(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}/credits?offset=${offset}`, { credentials: "include", signal });
      const body = (await res.json()) as { balance?: number; entries?: CreditEntry[]; total?: number; error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      const entries = body.entries ?? [];
      setData((prev) => ({
        balance: body.balance ?? 0,
        entries: offset === 0 || !prev ? entries : [...prev.entries, ...entries],
        total: body.total ?? entries.length,
      }));
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(err instanceof Error ? err.message : "Could not load Hypium");
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setResult(null);
    void load(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const dirty = amount !== "" || note.trim() !== "";
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const credits = Number(amount);
  const canSubmit = Number.isInteger(credits) && credits !== 0 && note.trim() !== "" && !saving;

  async function submit() {
    if (!canSubmit) return;
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/credits`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits, note: note.trim(), requestId }),
      });
      const body = (await res.json()) as { applied?: boolean; balance?: number; error?: string };
      if (!res.ok) throw new Error(body.error ?? "The adjustment could not be saved.");
      setResult({
        type: "success",
        message: body.applied ? `Saved. The balance is now ${body.balance}.` : `Already saved. The balance is ${body.balance}.`,
      });
      setAmount("");
      setNote("");
      setRequestId(newRequestId());
      await load();
    } catch (err) {
      setResult({ type: "error", message: err instanceof Error ? err.message : "The adjustment could not be saved." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="admin-user-credits">
      {loadError ? (
        <p className="text-sm text-destructive">Hypium could not be loaded: {loadError}</p>
      ) : !data ? (
        <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading Hypium…</p>
      ) : (
        <>
          <p className="text-sm">
            Balance: <span className="font-bold" data-testid="admin-user-credits-balance">{data.balance}</span> Hy
          </p>
          {data.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No Hypium yet. The free Hypium arrives when the email is verified.</p>
          ) : (
            <>
            <p className="text-xs text-muted-foreground" data-testid="admin-user-credits-count">Showing {data.entries.length} of {data.total}</p>
            <ul className="text-xs divide-y divide-border border border-border rounded-sm">
              {data.entries.map((e) => (
                <li key={e.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
                  <span className="text-muted-foreground">{new Date(e.createdAt).toLocaleString()}</span>
                  <span className={e.credits > 0 ? "text-green-500 font-bold" : "text-destructive font-bold"}>{e.credits > 0 ? `+${e.credits}` : e.credits}</span>
                  <span>{creditLineWords(e.kind, e.facts ?? null)}</span>
                  {e.actorLabel && <span className="text-muted-foreground">by {e.actorLabel}</span>}
                  {e.note && <span className="w-full text-muted-foreground">“{e.note}”</span>}
                </li>
              ))}
            </ul>
            {data.entries.length < data.total && (
              <Button type="button" variant="outline" size="sm" onClick={() => void load(undefined, data.entries.length)} disabled={loadingMore} data-testid="admin-user-credits-more">
                {loadingMore ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Show more
              </Button>
            )}
            </>
          )}
        </>
      )}
      <div className="grid gap-2">
        <Input
          type="number"
          step={1}
          value={amount}
          onChange={(ev) => setAmount(ev.target.value)}
          placeholder="Hypium to add, or a minus number to remove"
          aria-label="Hypium to add or remove"
        />
        <Textarea
          value={note}
          onChange={(ev) => setNote(ev.target.value)}
          placeholder="Why (required; kept on the ledger)"
          aria-label="Why this adjustment is made"
          rows={2}
          maxLength={NOTE_MAX}
        />
        <Button type="button" onClick={() => void submit()} disabled={!canSubmit}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Adjust Hypium
        </Button>
        {result && (
          <p className={result.type === "success" ? "text-sm text-green-500" : "text-sm text-destructive"} role="status">{result.message}</p>
        )}
      </div>
    </div>
  );
}
