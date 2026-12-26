/**
 * @purpose The buttons of an Overhype's page and an AI Image's page (plan docs/plans/PLAN_ITEM_PAGES.md), drawn from the one decision in `itemActions`: one primary, at most one next step under it, and, for its maker only, Download, a "What now?" box, the public/private switch and Delete as a quiet link with one in-place confirmation. Each page supplies its own operations.
 * @subsystem public-site
 */
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Download, Globe, Share2, Sparkles, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { FREE_SIGN_UP_LINE } from "@/lib/makeSignup";
import { MakeYourOwnButton } from "@/components/loop/MakeYourOwnButton";
import { VisibilityToggle } from "@/components/overhype-builder/parts/VisibilityToggle";
import type { VisibilityCopy } from "@/components/overhype-builder/copy";
import { DeleteConfirmDialog } from "@/components/ui/DeleteConfirmDialog";
import { ITEM_NOUN } from "@/lib/itemNoun";
import { MainButtons } from "@/components/layout/MainButtons";
import type { ItemActions } from "./itemActions";

/** The outlined large button's look, for the one next step that is a link. */
const OUTLINE_LINK =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-sm border-2 border-border bg-transparent px-8 font-display text-lg font-bold uppercase tracking-wide text-foreground transition-colors duration-300 hover:border-primary hover:text-primary";

export interface MakerControls {
  /** The "What now?" box's lines. */
  whatNow: ReactNode[];
  onDownload: () => void;
  isPublic: boolean;
  canMakePrivate: boolean;
  onSetPublic: (next: boolean) => void;
  onRequestUpgrade: () => void;
  visibilityCopy?: VisibilityCopy;
  /** Runs the delete, once the one confirmation is answered. */
  onDelete: () => Promise<unknown> | void;
  /** The page's own maker controls, shown after the switch and before Delete, so Delete stays last. */
  moreControls?: ReactNode;
}

interface Props {
  prefix: "overhype" | "ai-image";
  actions: ItemActions;
  /** Make your own's destination; null while it is not known (the Overhype's fact still loading, or gone). */
  makeHref: string | null;
  onShare: () => void;
  /** The maker's "Make it public to share": the visibility change, nothing else. */
  onMakePublic: () => void;
  onTurnIntoOverhype?: () => void;
  /** "Overhype it"'s destination; null hides it (the Overhype's fact is not available). */
  overhypeItHref?: string | null;
  busy: boolean;
  maker?: MakerControls;
  /** The plain notice shown in place of the primary when the item is its maker's alone (`retained`). */
  retainedNotice?: ReactNode;
  /** Shown with the main buttons, under them. */
  underButtons?: ReactNode;
}

export function ItemActionsPanel({ prefix, actions, makeHref, onShare, onMakePublic, onTurnIntoOverhype, overhypeItHref, busy, maker, retainedNotice, underButtons }: Props) {
  const share = (primary: boolean) => (
    <Button variant={primary ? "primary" : "outline"} size="lg" className="w-full gap-2" onClick={onShare} data-testid={`${prefix}-share`}>
      <Share2 className="h-4 w-4" /> Share
    </Button>
  );

  const makePublic = (primary: boolean) => (
    <PausedWhenReadOnly className="w-full">
      <Button variant={primary ? "primary" : "outline"} size="lg" className="w-full gap-2" onClick={onMakePublic} disabled={busy} data-testid={`${prefix}-make-public`}>
        <Globe className="h-4 w-4" /> Make it public to share
      </Button>
    </PausedWhenReadOnly>
  );

  let primary: ReactNode;
  if (actions.primary === "retained") {
    primary = (
      <p role="status" className="rounded-md border border-white/10 bg-white/5 p-4 text-sm leading-snug" data-testid={`${prefix}-retained`}>
        {retainedNotice}
      </p>
    );
  } else if (actions.primary === "share") primary = share(true);
  else if (actions.primary === "make-public") primary = makePublic(true);
  else if (actions.primary === "turn-into-overhype") {
    primary = (
      <PausedWhenReadOnly className="w-full">
        <Button variant="primary" size="lg" className="w-full gap-2" onClick={onTurnIntoOverhype} data-testid={`${prefix}-turn-into-overhype`}>
          <Wand2 className="h-4 w-4" /> Turn this into an Overhype
        </Button>
      </PausedWhenReadOnly>
    );
  } else {
    const make = (
      <PausedWhenReadOnly className="w-full">
        <MakeYourOwnButton href={makeHref} />
      </PausedWhenReadOnly>
    );
    primary = actions.signUpLine ? (
      // A card with its line beside the picture; pinned on a phone, the button alone, the line staying in the page (below).
      <div className="contents md:block md:space-y-3 md:rounded-[16px] md:border md:border-primary/40 md:bg-card md:p-4" data-testid={`${prefix}-sign-up`}>
        {make}
        <p className="hidden text-center text-sm leading-snug text-muted-foreground md:block">{FREE_SIGN_UP_LINE}</p>
      </div>
    ) : make;
  }

  let next: ReactNode = null;
  if (actions.nextStep === "share") next = share(false);
  else if (actions.nextStep === "make-public") next = makePublic(false);
  else if (actions.nextStep === "overhype-it" && overhypeItHref) {
    next = (
      <PausedWhenReadOnly className="w-full">
        <Link href={overhypeItHref} className={OUTLINE_LINK} data-testid={`${prefix}-overhype-it`}>
          <Sparkles className="h-4 w-4" /> Overhype it
        </Link>
      </PausedWhenReadOnly>
    );
  }

  return (
    // Beside the picture its parts belong to the column itself, whose whole height the buttons may travel.
    <div className="flex flex-col gap-3 md:contents">
      {actions.primary === "retained" ? primary : <MainButtons place="beside">{primary}{next}{underButtons}</MainButtons>}
      {actions.signUpLine && <p className="text-center text-sm leading-snug text-muted-foreground md:hidden">{FREE_SIGN_UP_LINE}</p>}
      {actions.makerExtras && maker && <MakerExtras prefix={prefix} busy={busy} visibilitySwitch={actions.visibilitySwitch} {...maker} />}
    </div>
  );
}

/** The stored kind behind each page's test-id prefix. */
const KIND_OF = { overhype: "overhype", "ai-image": "ai_image" } as const;

function MakerExtras({ prefix, busy, visibilitySwitch, whatNow, onDownload, isPublic, canMakePrivate, onSetPublic, onRequestUpgrade, visibilityCopy, onDelete, moreControls }: MakerControls & { prefix: "overhype" | "ai-image"; busy: boolean; visibilitySwitch: boolean }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="space-y-4 pt-2 md:pt-0" data-testid={`${prefix}-owner`}>
      <section className="space-y-1 rounded-md border border-white/10 bg-white/5 p-4 text-sm" aria-labelledby={`${prefix}-what-now`} data-testid={`${prefix}-what-now`}>
        <h2 id={`${prefix}-what-now`} className="font-display text-lg uppercase tracking-wide">What now?</h2>
        <ul className="list-disc space-y-1 pl-5">
          {whatNow.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </section>
      <Button variant="outline" size="md" className="w-full gap-2" onClick={onDownload} data-testid={`${prefix}-download`}>
        <Download className="h-4 w-4" /> Download
      </Button>
      {visibilitySwitch && <PausedWhenReadOnly className="w-full">
        <VisibilityToggle
          isPublic={isPublic}
          onChange={(next) => { if (!busy) onSetPublic(next); }}
          canSetPrivate={canMakePrivate}
          onRequestUpgrade={onRequestUpgrade}
          copy={visibilityCopy}
          stored
        />
      </PausedWhenReadOnly>}
      {moreControls}
      <PausedWhenReadOnly className="w-full">
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(true)}
          className="flex items-center gap-2 text-sm text-destructive underline disabled:opacity-50"
          data-testid={`${prefix}-delete`}
        >
          <Trash2 className="h-4 w-4" /> Delete
        </button>
      </PausedWhenReadOnly>
      {/* The one delete confirmation (Phase 17, increment 4). */}
      <DeleteConfirmDialog open={confirming} onOpenChange={setConfirming} kind={KIND_OF[prefix]} noun={ITEM_NOUN[KIND_OF[prefix]]} onConfirm={onDelete} />
    </div>
  );
}
