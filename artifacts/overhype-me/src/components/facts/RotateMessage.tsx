/**
 * @purpose What the Facts page shows in the list's place on a phone held sideways (Issue #1738; plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md, Q6: 1): "Hold your phone vertically for the best Overhype.me viewing experience", with an icon of a phone turning from sideways (dotted) to upright (solid), and "I'm stubborn. I want to view it horizontally!" beneath it (David's words, UAT of PR #1766, T1; "it" for "them" 2026-12-10, so it reads on the welcome screen too) — the way past it, which WCAG 2.1 SC 1.3.4 (Orientation) asks for. A button, since it changes the page rather than going anywhere. No animation.
 * @subsystem public-site
 */
/** A phone turning from sideways (dotted outline) to upright (solid), an arrow between them. */
function TurnUprightIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <rect x="3" y="38" width="32" height="20" rx="3" strokeDasharray="3 3.5" />
      <rect x="40" y="5" width="20" height="34" rx="3" />
      <line x1="47" y1="34" x2="53" y2="34" />
      <path d="M12 33 Q12 13 33 13" />
      <polyline points="28.5 8.5 33 13 28.5 17.5" />
    </svg>
  );
}

export function RotateMessage({ onShowAnyway }: { onShowAnyway: () => void }) {
  return (
    <div className="flex flex-col items-center text-center gap-3 py-10 px-4" data-testid="rotate-message">
      <TurnUprightIcon className="w-14 h-14 text-primary" />
      <p className="font-display font-bold uppercase tracking-tight text-foreground text-xl leading-tight">
        Hold your phone vertically for the best Overhype.me viewing experience
      </p>
      <button
        type="button"
        onClick={onShowAnyway}
        className="text-sm font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground"
        data-testid="rotate-show-anyway"
      >
        I&apos;m stubborn. I want to view it horizontally!
      </button>
    </div>
  );
}
