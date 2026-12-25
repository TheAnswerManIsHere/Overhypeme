/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): the Reels page, dev site only: find any fact, active or not, and direct its Overhype Reel in parts.
 * @subsystem admin-console
 */
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useSearch } from "wouter";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { inputClass } from "@/components/admin/reels/fields";
import { ReelBuilder } from "@/components/admin/reels/ReelBuilder";
import { messageOf, reelsApi } from "@/components/admin/reels/api";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Button } from "@/components/ui/Button";
import type { ReelFactView, ReelOutfitOption } from "@workspace/api-zod/reelDirection";

function FactFinder({ onPick }: { onPick: (f: ReelFactView) => void }) {
  const [q, setQ] = useState("");
  const [facts, setFacts] = useState<ReelFactView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const find = async (words: string) => {
    setBusy(true);
    setError(null);
    try { setFacts(await reelsApi.facts(words)); } catch (err) { setError(messageOf(err)); } finally { setBusy(false); }
  };
  useEffect(() => { void find(""); }, []);
  const submit = (e: FormEvent) => { e.preventDefault(); void find(q); };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Pick a fact to direct its Reel. Any fact works, live or not.</p>
      <form onSubmit={submit} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} aria-label="Words in the fact, or its number" placeholder="Words in the fact, or its number" className={inputClass} data-testid="reel-search" />
        <Button type="submit" size="sm" disabled={busy}>{busy ? <BusyLabel>Finding…</BusyLabel> : "Find"}</Button>
      </form>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {facts?.length === 0 && !busy && <p className="text-sm text-muted-foreground">No fact has those words.</p>}
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {facts?.map((f) => (
          <li key={f.id}>
            <button type="button" onClick={() => onPick(f)} className="flex w-full items-baseline gap-3 p-3 text-left hover:bg-muted" data-testid="reel-fact">
              <span className="font-mono text-xs text-muted-foreground">#{f.id}</span>
              <span className="flex-1 text-sm text-foreground">{f.text}</span>
              {!f.isActive && <span className="text-xs text-muted-foreground">Not live</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AdminReels() {
  const [, navigate] = useLocation();
  const factId = new URLSearchParams(useSearch()).get("fact");
  const [fact, setFact] = useState<ReelFactView | null>(null);
  const [outfits, setOutfits] = useState<ReelOutfitOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { reelsApi.options().then(setOutfits, (err: unknown) => setError(messageOf(err))); }, []);
  useEffect(() => {
    if (!factId) { setFact(null); return; }
    let live = true;
    reelsApi.facts(factId).then((list) => {
      if (!live) return;
      const found = list.find((f) => String(f.id) === factId) ?? null;
      setFact(found);
      setError(found ? null : "That fact is gone.");
    }, (err: unknown) => { if (live) setError(messageOf(err)); });
    return () => { live = false; };
  }, [factId]);

  return (
    <AdminLayout title="Reels">
      <div className="mx-auto max-w-6xl space-y-5">
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {!outfits ? (!error && <p className="text-sm text-muted-foreground"><BusyLabel>Loading…</BusyLabel></p>)
          : !factId ? <FactFinder onPick={(f) => { setFact(f); navigate(`/admin/reels?fact=${f.id}`); }} />
            : (
              <>
                <div className="space-y-1">
                  <button type="button" onClick={() => { setError(null); navigate("/admin/reels"); }} className="min-h-[36px] text-sm text-primary hover:underline">Pick another fact</button>
                  {fact && <p className="text-lg text-foreground" data-testid="reel-fact-text"><span className="font-mono text-xs text-muted-foreground">#{fact.id}</span> {fact.text}{!fact.isActive && <span className="text-sm text-muted-foreground"> (not live)</span>}</p>}
                </div>
                {fact && String(fact.id) === factId && <ReelBuilder key={fact.id} fact={fact} outfits={outfits} />}
              </>
            )}
      </div>
    </AdminLayout>
  );
}
