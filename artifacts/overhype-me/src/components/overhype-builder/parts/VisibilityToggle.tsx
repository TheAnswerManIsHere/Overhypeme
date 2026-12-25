import { Globe, Lock } from "lucide-react";
import { VISIBILITY_COPY, type VisibilityCopy } from "../copy";
import { HelpTip } from "@/components/help/HelpTip";

interface Props {
  /** Current choice. `true` = public (the server-side default). */
  isPublic: boolean;
  onChange: (next: boolean) => void;
  /**
   * The SERVER's answer for `overhype_private_visibility`, passed straight
   * through. Never a tier the client derived.
   */
  canSetPrivate: boolean;
  /** Called instead of `onChange` when a non-Legendary viewer taps "Private". */
  onRequestUpgrade: () => void;
  className?: string;
  /** What is being shared, for the group's label and the private line: an Overhype unless told otherwise. */
  copy?: VisibilityCopy;
  /**
   * `isPublic` is a saved item's audience, not a choice being made (an
   * AI Image's own page; PR #1349 round 2). A saved private item shows as
   * private whatever the entitlement, as the Overhype page's owner bar does, and
   * pressing Private on it does nothing; only becoming private again is
   * entitlement-gated. The builders, which hold a choice, never set this: their
   * lock is the PR #402 fix above.
   */
  stored?: boolean;
}

/**
 * Public / Private choice for an Overhype, shown next to the save action in both
 * builder surfaces (the MBFO wizard's Step 2 and the single-screen builder).
 *
 * This is the control PR #402 broke. The builder derived a tier client-side
 * (`roleToTier`, which collapsed admin into legendary) and offered the Private
 * pill; `createOverhypeRecord` resolved `overhype_private_visibility` from the tier
 * column, found `registered`, and coerced the Overhype public. A privacy choice was
 * silently discarded and the Overhype was world-readable at its permalink.
 *
 * The fix is that the lock and the server's gate are now the SAME expression,
 * evaluated once: `canSetPrivate` is the resolved entitlement, handed down from
 * the server. Granting `overhype_private_visibility` to another tier from
 * Admin → Features now genuinely unlocks this pill, which the old tier-only
 * lock could never do.
 * Locked affordances follow
 * the wizard's established language (dimmed pill + typeset LEGENDARY badge, no
 * emoji) rather than being hidden, so the entitlement is discoverable.
 *
 * The helper line renders only for the private choice: it keeps the control a
 * single compact row in the default (public) case, where it sits directly above
 * a fixed-position CTA and every pixel is viewport the user loses.
 */
export function VisibilityToggle({
  isPublic,
  onChange,
  canSetPrivate,
  onRequestUpgrade,
  className,
  copy = VISIBILITY_COPY,
  stored = false,
}: Props) {
  const storedPrivate = stored && !isPublic;
  const privateLocked = !canSetPrivate && !storedPrivate;
  const privateSelected = !isPublic && (storedPrivate || !privateLocked);
  // Exactly one pill is pressed. A builder's Private choice the account can no
  // longer make reads as Public, which is what its save sends (#432).
  const publicSelected = !privateSelected;

  const pill = (selected: boolean) =>
    [
      "flex flex-1 items-center justify-center gap-1.5 rounded-sm px-3 py-1.5",
      "font-display text-xs font-bold uppercase tracking-wider transition-colors",
      selected
        ? "bg-primary text-background"
        : "text-muted-foreground hover:text-foreground",
    ].join(" ");

  return (
    <div className={className} data-testid="overhype-visibility">
      <div className="flex items-center gap-1.5">
      <div
        role="group"
        aria-label={copy.groupLabel}
        className="flex items-center gap-2 rounded-sm border border-border bg-secondary p-1"
      >
        <button
          type="button"
          aria-pressed={publicSelected}
          onClick={() => onChange(true)}
          data-testid="overhype-visibility-public"
          className={pill(publicSelected)}
        >
          <Globe className="h-3.5 w-3.5" aria-hidden />
          {VISIBILITY_COPY.public}
        </button>
        <button
          type="button"
          aria-pressed={privateSelected}
          aria-disabled={privateLocked}
          onClick={() => (storedPrivate ? undefined : privateLocked ? onRequestUpgrade() : onChange(false))}
          data-testid="overhype-visibility-private"
          className={`${pill(privateSelected)} ${privateLocked ? "opacity-60" : ""}`}
        >
          <Lock className="h-3.5 w-3.5" aria-hidden />
          {VISIBILITY_COPY.private}
          {privateLocked && (
            <span
              aria-hidden
              className="rounded-sm border border-primary/70 px-1 py-0.5 font-mono text-[9px] tracking-wider text-primary"
            >
              {VISIBILITY_COPY.lockBadge}
            </span>
          )}
        </button>
      </div>
      {copy.subject === "ai-image"
        ? <HelpTip passage="ai-images#who-can-see-my-ai-image" label="who can see your AI Image" />
        : <HelpTip passage="making-overhypes#who-can-see-my-overhype" label="who can see your Overhype" />}
      </div>
      {privateSelected && (
        <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
          {copy.privateHelper}
        </p>
      )}
    </div>
  );
}
