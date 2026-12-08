/**
 * @purpose The loop's one button (launch Phase 6, increment 3; Q4: 1): "Make your own", with "about you or a friend" beneath, shown on a shared meme or Overhype to anyone who is not its owner; a link when its destination is known, a button while the page still waits for it.
 * @subsystem public-site
 */
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { usePersonName } from "@/hooks/use-person-name";
import { useAuth } from "@workspace/replit-auth-web";
import { NamePromptDialog } from "@/components/welcome-prototype/MakeItAboutYou";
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

/**
 * A visitor with no name is asked for it first, then goes on to the same
 * destination, Create account included (welcome-screen prototype, Issue #1731:
 * every "make" button asks a nameless visitor the same way).
 */
function MakeLink({ href, testId }: { href: string; testId: string }) {
  const { name } = usePersonName();
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Link
        href={href}
        className={`${BASE} hover:brightness-110`}
        data-testid={testId}
        onClick={(e) => {
          if (user || name.trim()) return;
          e.preventDefault();
          setAsking(true);
        }}
      >
        <Words waiting={false} />
      </Link>
      {asking && <NamePromptDialog open title="First, your name" onClose={() => setAsking(false)} onSaved={() => setLocation(href)} />}
    </>
  );
}
