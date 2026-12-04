/**
 * @purpose The two containers Profile is built from (plan PLAN_PROFILE_REDESIGN.md): a group — one of You, Account, Membership and credits, Email and notifications, Delete account — which carries the section's landing id, and a card inside it. A small save status line for a save unit lives here too, so every unit reports saving, saved and failed the same way.
 * @subsystem accounts-auth
 */
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle, Loader2 } from "lucide-react";
import { PROFILE_SECTION_ANCHOR, type ProfileSection } from "@/lib/profileLanding";

/**
 * One of Profile's five groups: its heading, and the landing target `/profile#<id>` lands on.
 * The top padding keeps a landed heading clear of the sticky bars below the header
 * (the desktop navigation row, the phone's name pill), which the anchor's scroll margin does not cover.
 */
export function ProfileGroup({ id, title, children }: { id: ProfileSection; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className={`pt-6 mb-8 ${PROFILE_SECTION_ANCHOR}`} data-testid={`profile-group-${id}`}>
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
  children,
}: {
  title: string;
  icon?: ReactNode;
  /** A control at the card's top right, such as Get more credits. */
  action?: ReactNode;
  tone?: "danger";
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`bg-card border-2 ${tone === "danger" ? "border-destructive/40" : "border-border"} p-5 md:p-6 rounded-sm shadow`}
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

/** Where a save unit stands, said beside its Save. */
export type SaveStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message?: string }
  | { kind: "failed"; message: string }
  /** Part saved, part held back (a pause, or a re-read that did not land): a note, not an error. */
  | { kind: "note"; message: string };

export function SaveStatusLine({ status, testId }: { status: SaveStatus; testId: string }) {
  if (status.kind === "idle") return null;
  if (status.kind === "saving") {
    return (
      <p className="text-xs text-muted-foreground flex items-center gap-1.5" role="status" data-testid={testId}>
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…
      </p>
    );
  }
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
