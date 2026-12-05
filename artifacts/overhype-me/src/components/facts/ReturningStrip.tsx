/**
 * @purpose The returning-visitor strip (Issue #1616, increment 3; Q6, Q8: 1): for a named visitor whose previous recorded visit is a week or more old, once per session, a slim two-line strip above the list offering the hottest fact they have not seen and that is not on the open tab's first screen; one tap opens it, one dismisses it. No candidate, no strip.
 * @subsystem public-site
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "wouter";
import { X } from "lucide-react";
import { getReturningFactPick, type FactSummary } from "@workspace/api-client-react";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { browserSeen, displayedThisLoad, getVisit, markStripDone, MAX_BROWSER_SEEN, stripDone, subscribeVisit } from "@/lib/seenFacts";
import { HighlightedFactText } from "./HighlightedFactText";

/** How long away makes a visitor a returning one (Q8: 1). */
const RETURNING_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Whether a session whose previous visit was at `prevVisitAt` is a returning one at `now`. */
function isReturning(prevVisitAt: number | null, now: number): boolean {
  return prevVisitAt != null && now - prevVisitAt >= RETURNING_AFTER_MS;
}

export function ReturningStrip({ firstScreenIds }: {
  /** The open tab's first screen, never offered; null until the list has loaded. */
  firstScreenIds: readonly number[] | null;
}) {
  const visit = useSyncExternalStore(subscribeVisit, getVisit);
  const [fact, setFact] = useState<FactSummary | null>(null);
  // The list the page shows now, read when an answer arrives.
  const current = useRef(firstScreenIds);
  current.current = firstScreenIds;
  // Which ask is the latest: a tab or filter change asks again, and an earlier
  // answer is dropped without using the session's turn (PR #1652, round 1).
  const asking = useRef(0);
  const shown = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (shown.current || !visit.ready || firstScreenIds == null) return;
    if (stripDone() || !isReturning(visit.prevVisitAt, Date.now())) return;
    const mine = ++asking.current;
    // The first screen and everything this page load displayed come first —
    // a member's displays may not have reached the server yet (round 2) —
    // then the browser's history, newest first, within the server's bound.
    const local = [...new Set([...firstScreenIds, ...displayedThisLoad()])];
    const exclude = [...local, ...browserSeen().reverse().filter((id) => !local.includes(id))].slice(0, MAX_BROWSER_SEEN);
    getReturningFactPick({ exclude })
      .then((res) => {
        if (!mounted.current || mine !== asking.current || !res.fact || stripDone()) return;
        // Judged against what the page knows now, not when it asked.
        const now = current.current;
        if (now == null || now.includes(res.fact.id) || displayedThisLoad().includes(res.fact.id)) return;
        shown.current = true;
        markStripDone();
        setFact(res.fact);
      })
      .catch(() => { /* no strip */ });
  }, [visit, firstScreenIds]);

  // Shown, the strip retires if its fact reaches the first screen; the
  // session's turn is used, so nothing replaces it.
  useEffect(() => {
    if (fact && firstScreenIds?.includes(fact.id)) setFact(null);
  }, [fact, firstScreenIds]);

  if (!fact) return null;
  return <Strip fact={fact} onDismiss={() => setFact(null)} />;
}

function Strip({ fact, onDismiss }: { fact: FactSummary; onDismiss: () => void }) {
  const { name, pronouns } = useRenderIdentity();
  const textRef = useRef<HTMLSpanElement>(null);
  useRecordDisplay(textRef, fact.id);
  return (
    <div data-testid="returning-strip" className="mb-4 flex items-center gap-2 rounded-[14px] border border-primary/30 bg-primary/5 pl-4 pr-1 py-2">
      <Link href={`/facts/${fact.id}`} className="flex-1 min-w-0">
        <span className="block text-[11px] font-bold uppercase tracking-[0.14em] text-primary font-display">Welcome back. One you haven't seen</span>
        <span ref={textRef} className="block truncate text-sm font-semibold text-foreground">
          <HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />
        </span>
      </Link>
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="flex-shrink-0 p-2 rounded-full text-muted-foreground hover:text-foreground">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
