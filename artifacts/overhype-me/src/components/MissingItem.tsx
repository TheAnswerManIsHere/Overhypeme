/**
 * @purpose The one screen a fact, meme or Overhype page shows when its item cannot be shown (Phase 17, increment 2; David's Q18–Q20, Q60: 1; F34, F40): it tells apart a load that failed (try again), a malformed address, no such item, deleted by its maker, under review, and removed after a decision with one of the two public reasons. Plain wording where something is at stake; the maker's own meme delete keeps David's rotating lines. Every screen offers a way back that works.
 * @subsystem public-site
 */
import { useDeadEndScreen } from "@/hooks/use-identity-gate";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft, Ban, CircleHelp, Clock, WifiOff } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { VoiceLine } from "@/components/VoiceLine";
import { readFailure } from "@/lib/failure-copy";

/** Why an item page has nothing to show. */
export type Missing =
  | { kind: "load_failed" }
  | { kind: "bad_address" }
  | { kind: "not_found" }
  | { kind: "deleted" }
  | { kind: "under_review" }
  | { kind: "removed"; reason: "copyright" | "guidelines" | null };

export type MissingItemKind = "fact" | "meme" | "Overhype";

/**
 * Recognises why from a failed request: the server's item-status codes (410), a malformed address (400),
 * no such item (404); anything else, a dropped connection included, is a load that failed and may be retried.
 */
export function missingOf(err: unknown): Missing {
  const f = readFailure(err);
  if (f.status === 410) {
    if (f.code === "ITEM_DELETED") return { kind: "deleted" };
    if (f.code === "ITEM_UNDER_REVIEW") return { kind: "under_review" };
    if (f.code === "ITEM_REMOVED") {
      const reason = f.data?.["reason"];
      return { kind: "removed", reason: reason === "copyright" || reason === "guidelines" ? reason : null };
    }
    return { kind: "not_found" };
  }
  if (f.status === 400 || f.code === "BAD_ADDRESS") return { kind: "bad_address" };
  if (f.status === 404) return { kind: "not_found" };
  return { kind: "load_failed" };
}

function Title({ children }: { children: ReactNode }) {
  return <h1 className="font-display text-3xl uppercase mb-3 text-foreground">{children}</h1>;
}

/** The words for each case. A fact keeps David's own lines (Q18); a meme or an Overhype removed is plain, never a joke (Q19: 1). */
function Words({ item, missing }: { item: MissingItemKind; missing: Missing }) {
  const a = item === "Overhype" ? "an Overhype" : `a ${item}`;
  const The = item === "Overhype" ? "This Overhype" : `This ${item}`;
  switch (missing.kind) {
    case "load_failed":
      return <><Title>Didn't load</Title><p>{The} didn't load. Check your connection and try again.</p></>;
    case "bad_address":
      return (
        <>
          <Title>Link incomplete</Title>
          <p>Looks like you're trying to open {a} but the link is missing some characters. Even the best of us make mistakes.</p>
        </>
      );
    case "not_found":
      return <><Title>Not here anymore</Title><p>The link you're trying to open leads to {a} that doesn't exist anymore.</p></>;
    case "under_review":
      return <><Title>Not available</Title><p>{The} isn't available right now.</p></>;
    case "deleted":
      return (
        <>
          <Title>Deleted by its maker</Title>
          {item === "meme" ? <p><VoiceLine k="memeGone" /></p> : <p>{The} was deleted by the person who made it.</p>}
        </>
      );
    case "removed":
      if (missing.reason === "copyright") return <><Title>Removed</Title><p>{The} was removed in response to a copyright complaint.</p></>;
      if (missing.reason === "guidelines") {
        return (
          <>
            <Title>Removed</Title>
            <p>
              {The} was removed for breaking the{" "}
              <Link href="/guidelines" className="underline text-foreground" data-testid="missing-guidelines-link">Community Guidelines</Link>.
            </p>
          </>
        );
      }
      if (item === "fact") return <><Title>Removed</Title><p>This fact has been removed. Some truths are too dangerous to be told.</p></>;
      return <><Title>Removed</Title><p>{The} was removed.</p></>;
  }
}

const ICON: Record<Missing["kind"], typeof Ban> = {
  load_failed: WifiOff, bad_address: CircleHelp, not_found: CircleHelp, deleted: Ban, under_review: Clock, removed: Ban,
};

export function MissingItem({ item, missing, onRetry }: { item: MissingItemKind; missing: Missing; onRetry?: () => void }) {
  useDeadEndScreen();
  const Icon = ICON[missing.kind];
  return (
    <Layout>
      <div className="max-w-xl mx-auto mt-16 mx-4 sm:mx-auto p-8 bg-card border border-border rounded-[20px] text-center" data-testid="missing-item" data-missing={missing.kind}>
        <Icon className="w-14 h-14 text-muted-foreground mx-auto mb-4" aria-hidden="true" />
        <div className="text-muted-foreground mb-6 space-y-2">
          <Words item={item} missing={missing} />
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          {missing.kind === "load_failed" && onRetry && (
            <Button onClick={onRetry} data-testid="missing-retry">Try again</Button>
          )}
          <Link href="/">
            <Button variant="outline" className="gap-2"><ArrowLeft className="w-4 h-4" /> Back to the facts</Button>
          </Link>
        </div>
      </div>
    </Layout>
  );
}
