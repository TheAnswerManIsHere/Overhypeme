/**
 * @purpose The Report control on each fact, Overhype, AI Image and comment (launch Phase 9, Issue #1634; plan PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, Product Intent 3 and its *Report control* line): a quiet "Report" button that opens a window with the seven categories (Q2: 1). A member sends spam, harassment or hate, sexual or violent content, or something else from the window itself and sees it received, already reported, rate-limited or failed; the three legal categories (involves a minor, a picture of me, copyright) are open to anyone, signed in or not (Q4: 2), and continue to the fuller form at `/report` with the item and category filled in, where the statements the law needs and the bot check are.
 * @subsystem community
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { Flag } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button, cn } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/textarea";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { focusReadingPosition } from "@/lib/dialogFocus";
import { loginHrefHere } from "@/lib/safe-return-to";
import { reportDetailsLimit, reportPath, type ReportKind } from "@/lib/reportLink";
import { LEGAL_CATEGORIES, REPORT_CATEGORIES, type ReportCategory } from "@/lib/reportCategories";
import { failureCopy, failureOf } from "@/lib/failure-copy";
import { ITEM_NOUN } from "@/lib/itemNoun";

type Reportable = Exclude<ReportKind, "photo">;

const NOUN: Record<Reportable, string> = { fact: "fact", ...ITEM_NOUN, comment: "comment" };

type Props = ({ kind: "overhype" | "ai_image" | "fact"; targetKey: string } | { kind: "comment"; targetKey: string; factId: number }) & {
  /** `sm` for a comment's row; `md` beside an item. */
  size?: "sm" | "md";
  className?: string;
};

/** What a member's report came to. Rate-limited and failed keep the form, with the reason. */
type Outcome = { state: "received"; reference: string } | { state: "already" };

export function ReportControl(props: Props) {
  const { kind, targetKey, size = "md", className } = props;
  const path = reportPath(props.kind === "comment" ? { kind: "comment", key: targetKey, factId: props.factId } : { kind: props.kind, key: targetKey });
  const [open, setOpen] = useState(false);
  // The window is mounted on the first click only: a list of comments carries one button per
  // row, not one dialog per row. Once mounted it stays, so closing gives focus back to the
  // button; its content unmounts on close, so every opening starts a fresh form.
  const [used, setUsed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => { setUsed(true); setOpen(true); }}
        aria-label={`Report this ${NOUN[kind]}`}
        aria-haspopup="dialog"
        className={cn(
          "inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground",
          size === "sm" ? "text-[10px]" : "text-xs",
          className,
        )}
        data-testid={`report-${kind.replace("_", "-")}`}
      >
        <Flag className="h-3 w-3" aria-hidden="true" />
        Report
      </button>
      {used && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            scrolls
            className="sm:max-w-md"
            data-testid="report-window"
            onCloseAutoFocus={(e) => { e.preventDefault(); buttonRef.current?.focus(); }}
          >
            <ReportWindow kind={kind} targetKey={targetKey} path={path} onClose={() => setOpen(false)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function ReportWindow({ kind, targetKey, path, onClose }: { kind: Reportable; targetKey: string; path: string; onClose: () => void }) {
  const { user } = useAuth();
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The result replaces the form, so focus moves to it (Issue #1596).
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (outcome && resultRef.current) focusReadingPosition(resultRef.current); }, [outcome]);

  const available = REPORT_CATEGORIES.filter((c) => user || !c.membersOnly);
  const legal = category !== null && LEGAL_CATEGORIES.has(category);
  // A member's report: the four ordinary categories all take the same length.
  const limit = reportDetailsLimit(category);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!category || legal) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, key: targetKey, category, details: details.trim() || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { reference?: string; code?: string };
      if (res.status === 409 && data.code === "already_reported") { setOutcome({ state: "already" }); return; }
      if (res.status === 429) { setError("You've sent a lot of reports in the last hour. Try again later."); return; }
      if (res.status === 401) { setError("Your session has ended. Sign in again to report this."); return; }
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), { fallback: "Your report could not be sent. Please try again." })); return; }
      setOutcome({ state: "received", reference: data.reference ?? "" });
    } catch {
      setError("Your report could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display text-3xl uppercase tracking-wide">Report this {NOUN[kind]}</DialogTitle>
        <DialogDescription>
          {outcome ? "Thanks for telling us." : "Tell us what's wrong with it. We review every report."}
        </DialogDescription>
      </DialogHeader>

      {outcome ? (
        <div ref={resultRef} className="space-y-4" data-testid="report-result" role="status">
          {outcome.state === "received" ? (
            <p>We've received your report{outcome.reference ? <> (reference <span className="font-mono">{outcome.reference}</span>)</> : null}. You won't hear back about this one.</p>
          ) : (
            <p>You've already reported this {NOUN[kind]} for that reason. We'll look at it.</p>
          )}
          <Button variant="outline" className="w-full" onClick={onClose}>Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5" noValidate>
          {!user && (
            <p className="text-sm text-muted-foreground" data-testid="report-signed-out-note">
              Anyone can report something involving a minor, a picture of themselves, or copyright.{" "}
              <Link href={loginHrefHere()} className="underline">Sign in</Link> to report anything else.
            </p>
          )}
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">What's wrong with it?</legend>
            {available.map((c) => (
              <label key={c.id} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="report-category"
                  value={c.id}
                  checked={category === c.id}
                  onChange={() => { setCategory(c.id); setError(null); }}
                  className="mt-1"
                />
                <span>{c.label}</span>
              </label>
            ))}
          </fieldset>

          {legal ? (
            <div className="space-y-3 rounded-sm border-2 border-border p-4" data-testid="report-legal-next">
              <p className="text-sm">
                {category === "copyright"
                  ? "A copyright notice needs your contact details, the work you say is copied, a signature and two statements the law requires."
                  : category === "about_me"
                    ? "This needs your name, email and a signature, so we can act on it and tell you what we decided."
                    : "The next page asks for a short statement, and your email if you'd like to hear the outcome."}
              </p>
              <Link
                href={`/report?${new URLSearchParams({ link: `${window.location.origin}${path}`, category: category! })}`}
                className="inline-flex h-11 w-full items-center justify-center rounded-sm border-2 border-border px-6 font-display text-base font-bold uppercase tracking-wide text-foreground transition-colors hover:border-primary hover:text-primary"
                data-testid="report-continue"
              >
                Continue to the form
              </Link>
            </div>
          ) : (
            <>
              {category && (
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Anything we should know (optional)</span>
                  <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={limit} rows={3} />
                </label>
              )}
              {error && <p className="text-sm text-destructive" role="alert" data-testid="report-error">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy || !category} data-testid="report-send">
                {busy ? <BusyLabel>Sending…</BusyLabel> : "Send report"}
              </Button>
            </>
            )}
          </form>
        )}
    </>
  );
}
