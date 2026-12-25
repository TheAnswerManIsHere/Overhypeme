/**
 * @purpose The loop's one button (launch Phase 6, increment 3; Q4: 1): "Make your own", with "about you or a friend" beneath, shown on a shared Overhype or AI Image to anyone who is not its owner; a link when its destination is known, a button while the page still waits for it.
 * @subsystem public-site
 */
import { ArrowRight } from "lucide-react";
import { Link } from "wouter";
import { MAKE_YOUR_OWN_LABEL, MAKE_YOUR_OWN_SUBLINE } from "@/lib/loop-journey";
import { BusyLabel } from "@/components/ui/BusyLabel";

const BASE =
  "inline-flex w-full flex-col items-center justify-center gap-0.5 rounded-[14px] bg-primary px-5 py-2.5 text-white transition";

function Words({ waiting }: { waiting: boolean }) {
  return (
    <>
      <span className="inline-flex items-center gap-2 font-display text-[13px] font-bold uppercase tracking-wider">
        {waiting ? <BusyLabel>Loading…</BusyLabel> : MAKE_YOUR_OWN_LABEL} {!waiting && <ArrowRight className="h-4 w-4" />}
      </span>
      <span className="text-[11px] font-medium normal-case opacity-90">{MAKE_YOUR_OWN_SUBLINE}</span>
    </>
  );
}

/**
 * `href` null means the destination is not known yet (the fact is still
 * loading): the button shows it is waiting and goes nowhere.
 */
export function MakeYourOwnButton({ href, testId = "make-your-own" }: { href: string | null; testId?: string }) {
  if (!href) {
    return (
      <button type="button" disabled aria-disabled className={`${BASE} cursor-not-allowed opacity-50`} data-testid={testId}>
        <Words waiting />
      </button>
    );
  }
  return <MakeLink href={href} testId={testId} />;
}

/** Signed out, the destination is Create account, which says why and returns to the builder (Issue #1731, version 3). */
function MakeLink({ href, testId }: { href: string; testId: string }) {
  return (
    <Link href={href} className={`${BASE} hover:brightness-110`} data-testid={testId}>
      <Words waiting={false} />
    </Link>
  );
}
