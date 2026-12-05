/**
 * @purpose The fact share dialog: first who it is for (their name and pronouns, the pronouns guessed in the browser by `inferPronounsFromName`), then the one set of share options (`share/ShareOptions`) with a link personalised for them. Launch Phase 6, increment 2 replaced its own buttons and its AI pronoun call (plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2).
 * @subsystem studio
 */
import { withShareMarker } from "@/lib/shareMarker";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { useState, useRef, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { isCustomPronouns, parseCustom, displayPronouns, DEFAULT_PRONOUNS } from "@/lib/pronouns";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { ArrowRight } from "lucide-react";

/** What the dialog shows when the name gives no guess. */
const UNSURE_PRONOUNS = "they/them";
import { ShareOptions } from "@/components/share/ShareOptions";

function canApply(draftPronouns: string): boolean {
  if (!isCustomPronouns(draftPronouns)) return true;
  const p = parseCustom(draftPronouns);
  if (!p) return false;
  return !!(p.subj.trim() && p.obj.trim() && p.poss.trim() && p.possPro.trim() && p.refl.trim());
}

// ── URL builder ─────────────────────────────────────────────────────────────

function buildShareUrl(name: string, pronouns: string, path: string = "/"): string {
  const base = `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const params = new URLSearchParams({ displayName: name, pronouns });
  return withShareMarker(`${base}${normalizedPath}?${params.toString()}`);
}

const DEFAULT_SHARE_TEXT = (name: string) =>
  `Someone thinks ${name || "you"}'re legendary. See your personalized facts on Overhype.me →`;

// ── Component ────────────────────────────────────────────────────────────────

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  /** Path on this site that the generated link should point to (e.g.
      "/facts/123" for a fact share). Defaults to "/" for the site-wide
      invite from the account menu. The personalization query params
      (?displayName=...&pronouns=...) are appended automatically. */
  path?: string;
  /** When the share is of a fact, its id: the share is recorded against it
      and its public share counter ticks (`logShareIntent`). */
  factId?: number;
  /** Suggested copy override for the share text — falls back to a
      generic "you're legendary" sentence if omitted. */
  shareText?: string;
}

type Step = "identity" | "share";

export function ShareModal({ open, onClose, path = "/", factId, shareText }: ShareModalProps) {
  const [step, setStep] = useState<Step>("identity");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPronouns, setRecipientPronouns] = useState(DEFAULT_PRONOUNS);
  // Once the sender picks pronouns, the guess from the name stops replacing them.
  const userChosenRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // The recipient's name follows the shared name rule too (identity-flow Phase 2).
  const nameField = useNameField(recipientName, handleNameValue);
  const applyEnabled = canApply(recipientPronouns) && recipientName.trim().length > 0 && !nameField.tooLong;
  const shareUrl = buildShareUrl(recipientName.trim(), recipientPronouns, path);
  const displayPron = displayPronouns(recipientPronouns);
  const computedShareText = shareText ?? DEFAULT_SHARE_TEXT(recipientName);

  // Reset state on open
  useEffect(() => {
    if (open) {
      setStep("identity");
      setRecipientName("");
      setRecipientPronouns(DEFAULT_PRONOUNS);
      userChosenRef.current = false;
    }
  }, [open]);

  // Focus name input when identity step shows
  useEffect(() => {
    if (open && step === "identity") {
      setTimeout(() => nameInputRef.current?.focus(), 100);
    }
  }, [open, step]);

  /**
   * The name, and a guess at the pronouns from it, made in the browser: the
   * name never leaves the page to be guessed at. A name it cannot guess gets
   * they/them, as the AI suggestion it replaced answered when unsure, so a
   * guess never outlives the name it came from. The sender's own choice wins.
   */
  function handleNameValue(val: string) {
    setRecipientName(val);
    if (userChosenRef.current) return;
    setRecipientPronouns(inferPronounsFromName(val) ?? UNSURE_PRONOUNS);
  }

  function handlePronounsChange(val: string) {
    userChosenRef.current = true;
    setRecipientPronouns(val);
  }

  function handleNext() {
    if (!applyEnabled) return;
    setStep("share");
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md bg-background border-border max-h-[90vh] overflow-y-auto max-sm:top-4 max-sm:translate-y-0 max-sm:max-h-[calc(100dvh-2rem)]">
        {step === "identity" ? (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-1 h-6 bg-primary rounded-full" />
                <DialogTitle className="font-display text-xl font-bold uppercase tracking-wider text-foreground">
                  Who are you sharing with?
                </DialogTitle>
              </div>
              <p className="text-sm text-muted-foreground pl-3">
                We'll personalise the facts for them before you share.
              </p>
            </DialogHeader>

            <div className="space-y-4 py-2">
              {/* Name field */}
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1.5">
                  Their Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={nameInputRef}
                    {...nameField.inputProps}
                    onKeyDown={(e) => e.key === "Enter" && applyEnabled && handleNext()}
                    placeholder="e.g. David, Raena, Sam…"
                    className="flex-1 bg-secondary border border-border rounded-[14px] px-3 py-2 text-sm font-bold text-foreground outline-none focus:border-primary transition-colors placeholder:text-muted-foreground placeholder:font-normal"
                  />
                </div>
                <NameFieldHint hint={nameField.hint} />
              </div>

              {/* Pronouns */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <label className="block text-xs font-bold text-muted-foreground uppercase tracking-wider">
                    Their Pronouns
                  </label>
                </div>
                <PronounEditor value={recipientPronouns} onChange={handlePronounsChange} />
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                className="flex-1 gap-2 font-bold uppercase tracking-wider"
                disabled={!applyEnabled}
                onClick={handleNext}
              >
                Next <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-1 h-6 bg-primary rounded-full" />
                <DialogTitle className="font-display text-xl font-bold uppercase tracking-wider text-foreground">
                  Share with {recipientName}
                </DialogTitle>
              </div>
              <p className="text-sm text-muted-foreground pl-3">
                Personalised for <strong className="text-foreground">{recipientName}</strong>{displayPron ? ` (${displayPron})` : ""}. Their name loads automatically when they open the link.
              </p>
            </DialogHeader>

            <ShareOptions
              item={factId ? { kind: "fact", id: String(factId) } : null}
              url={shareUrl}
              title={`${recipientName.trim()} on Overhype.me`}
              text={computedShareText}
              recipientName={recipientName.trim()}
            />

            <div className="flex items-center justify-between pt-1">
              <button
                onClick={() => setStep("identity")}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                ← Change name / pronouns
              </button>
              <Button variant="secondary" size="sm" onClick={onClose}>Done</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
