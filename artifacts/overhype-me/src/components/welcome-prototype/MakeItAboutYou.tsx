/**
 * @purpose The welcome-screen prototype's shared-link prompt and name ask (Issue #1731): "Make it about you" on a fact's, a meme's and an Overhype's page for a signed-out visitor whose name is not their own yet (none, or one a friend's link carried), and the small dialog it opens — name, pronouns that pick themselves (he/him when the name gives no clue), save — which "Make your own" also opens before going on to its destination.
 * @subsystem public-site
 */
import { useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { Sparkles } from "lucide-react";
import { usePersonName } from "@/hooks/use-person-name";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { trackPersonaliseOnce } from "@/lib/analytics";
import { pronounsReady, suggestPronouns } from "./welcomeIdentity";

/** Whether the prompt shows: signed out, auth known, and the name is not the visitor's own. */
export function useNeedsOwnName(): boolean {
  const { isAuthenticated, isLoading } = useAuth();
  const { nameIsOwn } = usePersonName();
  return !isLoading && !isAuthenticated && !nameIsOwn;
}

export function NamePromptDialog({ open, onClose, onSaved, title = "Make it about you" }: {
  open: boolean;
  onClose: () => void;
  /** Runs after the name and pronouns are saved. */
  onSaved?: () => void;
  title?: string;
}) {
  const { nameIsOwn, name, setName, setPronouns } = usePersonName();
  // A friend's name from a link is not offered as the visitor's own.
  const [draftName, setDraftName] = useState(nameIsOwn ? name : "");
  const [draftPronouns, setDraftPronouns] = useState(suggestPronouns(nameIsOwn ? name : ""));
  const pickedRef = useRef(false);
  const nameField = useNameField(draftName, (val) => {
    setDraftName(val);
    if (!pickedRef.current) setDraftPronouns(suggestPronouns(val));
  });
  const typed = draftName.trim();
  const canSave = !!typed && !nameField.tooLong && pronounsReady(draftPronouns);

  function save() {
    if (!canSave) return;
    setName(typed);
    setPronouns(draftPronouns);
    trackPersonaliseOnce();
    onClose();
    onSaved?.();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-[440px]" data-testid="name-prompt">
        <DialogTitle className="font-display text-2xl uppercase tracking-tight">{title}</DialogTitle>
        <DialogDescription>Type your name and every fact becomes about you.</DialogDescription>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor="name-prompt-input" className="sr-only">Your name</label>
          <div className="relative">
            <input
              id="name-prompt-input"
              type="text"
              {...nameField.inputProps}
              placeholder="Your name"
              autoComplete="name"
              autoFocus
              data-testid="name-prompt-input"
              className="h-[52px] w-full rounded-[14px] border border-border bg-secondary px-4 text-[17px] font-medium text-foreground focus:border-primary placeholder:text-muted-foreground/50"
            />
            <NameFieldHint hint={nameField.hint} />
          </div>
          <div className="mt-3">
            <PronounEditor
              value={draftPronouns}
              onChange={(v) => {
                pickedRef.current = true;
                setDraftPronouns(v);
              }}
            />
          </div>
          <button
            type="submit"
            disabled={!canSave}
            data-testid="name-prompt-save"
            className="mt-4 h-[52px] w-full rounded-[14px] bg-primary font-display text-base font-bold uppercase tracking-[0.15em] text-white hover:brightness-110 disabled:opacity-40"
          >
            Hype me
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The small prompt under shared content; renders nothing once the name is the visitor's own. */
export function MakeItAboutYou({ className = "" }: { className?: string }) {
  const needs = useNeedsOwnName();
  const [open, setOpen] = useState(false);
  if (!needs) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-2 rounded-full border border-primary/50 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/10 ${className}`}
        data-testid="make-it-about-you"
      >
        <Sparkles className="h-4 w-4" aria-hidden /> Make it about you
      </button>
      {open && <NamePromptDialog open onClose={() => setOpen(false)} />}
    </>
  );
}
