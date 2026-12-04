/**
 * @purpose The "?" beside a confusing control (launch Phase 13, increment 5, amendment): opens on tap, click or keyboard (hover alone does nothing on a phone), shows the opening paragraph of the member help section it names, and "Read more" opens that section in the help panel. The tip's words load only when it is opened; generation fails if `passage` names no such section.
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import { HelpCircle, Loader2 } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { loadMemberTip, type MemberTip, type MemberTipId } from "@/generated/memberHelp/tipIds";
import { useMemberHelp } from "./MemberHelpContext";

type TipState = { kind: "idle" } | { kind: "loading" } | { kind: "error" } | { kind: "ready"; tip: MemberTip };

export function HelpTip({ passage, label, className }: {
  /** `<help page>#<section anchor>`; checked against docs/manual/help/ at generation. */
  passage: MemberTipId;
  /** What the control is, for screen readers: "Help: <label>". */
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TipState>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);
  const { openMemberHelp } = useMemberHelp();

  useEffect(() => {
    if (!open || state.kind === "ready") return;
    let cancelled = false;
    setState({ kind: "loading" });
    loadMemberTip(passage).then(
      (tip) => { if (!cancelled) setState(tip ? { kind: "ready", tip } : { kind: "error" }); },
      () => { if (!cancelled) setState({ kind: "error" }); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads on open or retry only
  }, [open, attempt, passage]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Help: ${label}`}
          data-testid="help-tip"
          data-passage={passage}
          className={cn(
            "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground align-middle hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            className,
          )}
        >
          <HelpCircle className="h-4 w-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[70] w-72 text-sm" data-testid="help-tip-content">
        {state.kind === "ready" ? (
          <div className="space-y-2">
            <p className="font-semibold text-foreground">{state.tip.title}</p>
            <p className="text-muted-foreground">{state.tip.text}</p>
            <button
              type="button"
              className="text-primary underline underline-offset-2"
              data-testid="help-tip-read-more"
              onClick={() => { setOpen(false); openMemberHelp(state.tip.page, state.tip.section); }}
            >
              Read more
            </button>
          </div>
        ) : state.kind === "error" ? (
          <div className="space-y-2" role="alert">
            <p>This tip couldn't load.</p>
            <button type="button" className="text-primary underline underline-offset-2" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
