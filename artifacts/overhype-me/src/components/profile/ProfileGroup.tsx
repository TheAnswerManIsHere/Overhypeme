/**
 * @purpose The containers Profile is built from (plan PLAN_PROFILE_REDESIGN.md): a group — one of You, Account, Membership and credits, Email and notifications, Delete account — which carries the section's landing id, and the card every part of a group is drawn in. Each save unit's status lives here too (where it stands, a "Saved." that fades, and the words for a failure), so every unit reports saving, saved and failed the same way.
 * @subsystem accounts-auth
 */
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle } from "lucide-react";
import { PROFILE_SECTION_ANCHOR, type ProfileSection } from "@/lib/profileLanding";
import { isReadOnlyRefusal, READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyNotice";

/** One of Profile's five groups: its heading, and the landing target `/profile#<id>` lands on. */
export function ProfileGroup({ id, title, children }: { id: ProfileSection; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className={`mb-14 ${PROFILE_SECTION_ANCHOR}`} data-testid={`profile-group-${id}`}>
      <h2
        id={`${id}-heading`}
        className="font-display uppercase tracking-tight leading-none text-foreground text-3xl md:text-4xl mb-5 pb-3 border-b-2 border-primary/60"
      >
        {title}
      </h2>
      <div className="space-y-6">{children}</div>
    </section>
  );
}

/** A card inside a group. `tone="danger"` for the deletion card. */
export function ProfileCard({
  title,
  icon,
  action,
  tone,
  testId,
  anchorId,
  children,
}: {
  title: string;
  icon?: ReactNode;
  /** A control at the card's top right, such as Get more credits. */
  action?: ReactNode;
  tone?: "danger";
  testId?: string;
  /** An id to scroll to, for a card a sign-in returns the member to. */
  anchorId?: string;
  children: ReactNode;
}) {
  return (
    <div
      id={anchorId}
      className={`scroll-mt-28 bg-card border-2 ${tone === "danger" ? "border-destructive/40" : "border-border"} p-5 md:p-6 rounded-sm shadow`}
      data-testid={testId}
    >
      <div className="flex items-center justify-between gap-3 mb-4 border-b border-border pb-4">
        <h3 className="font-display text-xl uppercase tracking-wide text-foreground flex items-center gap-2">
          {icon}
          {title}
        </h3>
        {action}
      </div>
      {children}
    </div>
  );
}

/**
 * Bring a card into view on the page a sign-in returned to, which loads at
 * its top. Once on the next frame, and again once the cards above it have
 * had a moment to load and push it down.
 */
export function scrollToCard(anchorId: string): () => void {
  const go = () => document.getElementById(anchorId)?.scrollIntoView?.({ block: "start" });
  const frame = requestAnimationFrame(go);
  const later = window.setTimeout(go, 500);
  return () => { cancelAnimationFrame(frame); window.clearTimeout(later); };
}

/** Where a save unit stands, said beside its Save. */
export type SaveStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message?: string }
  | { kind: "failed"; message: string }
  /** Part saved, part held back (a pause, or a re-read that did not land): a note, not an error. */
  | { kind: "note"; message: string };

/** A save unit's status; a "Saved." goes back to idle after `fadeMs`, anything else stays until the next change. */
export function useSaveStatus(fadeMs = 4000): [SaveStatus, (status: SaveStatus) => void] {
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  useEffect(() => {
    if (status.kind !== "saved") return;
    const t = window.setTimeout(() => setStatus({ kind: "idle" }), fadeMs);
    return () => window.clearTimeout(t);
  }, [status, fadeMs]);
  return [status, setStatus];
}

/** A failed save in the server's own words, never the client's "HTTP 503 …:" wrapper around them (#1109 D8). */
export function saveFailureMessage(err: unknown): string {
  if (isReadOnlyRefusal(err)) return READ_ONLY_REFUSED_FULL;
  const e = err as { data?: { error?: string }; message?: string } | null;
  return e?.data?.error ?? e?.message ?? "That didn't save. Try again.";
}

/** The status beside a Save. Saving shows on the Save itself, so it shows nothing here. */
export function SaveStatusLine({ status, testId }: { status: SaveStatus; testId: string }) {
  if (status.kind === "idle" || status.kind === "saving") return null;
  if (status.kind === "saved") {
    return (
      <p className="text-xs text-green-400 flex items-center gap-1.5" role="status" data-testid={testId}>
        <CheckCircle className="w-3.5 h-3.5 text-green-500" /> {status.message ?? "Saved."}
      </p>
    );
  }
  if (status.kind === "note") {
    return <p className="text-sm text-foreground" role="status" data-testid={testId}>{status.message}</p>;
  }
  return (
    <p className="text-sm text-destructive font-medium flex items-start gap-1.5" role="alert" data-testid={testId}>
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {status.message}
    </p>
  );
}
