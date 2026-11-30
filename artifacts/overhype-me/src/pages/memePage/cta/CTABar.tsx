/**
 * Phase-5 CTA bars — one variant per ViewerCell.
 *
 * Each variant is a pure presentation component that takes the page-level
 * actions as props. The page wires them up; the component knows nothing
 * about routing or auth state directly.
 *
 * Visual treatment matches the existing MemePage screenshots: dark cinematic
 * background, brand-orange accents, Bebas Neue display, JetBrains Mono
 * metadata. The structure is "primary card / secondary row / tertiary row"
 * for every variant so the visual rhythm reads consistently.
 */
import { ArrowRight, Crown, Download, Globe, Library, Lock, Share2, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { loginHrefHere } from "@/lib/safe-return-to";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";

/* ─── shared atoms ───────────────────────────────────────────────────────── */

function PrimaryButton({
  children,
  onClick,
  href,
  testId,
  disabled,
  type,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  testId?: string;
  disabled?: boolean;
  type?: "submit" | "button";
}) {
  const base =
    "inline-flex items-center justify-center gap-2 h-[52px] px-5 rounded-[14px] bg-primary text-white font-display font-bold text-[13px] uppercase tracking-wider transition w-full";
  const cls = disabled
    ? `${base} opacity-50 cursor-not-allowed`
    : `${base} hover:brightness-110`;
  if (href && !disabled) {
    return (
      <Link href={href} data-testid={testId} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={disabled}
      aria-disabled={disabled}
      data-testid={testId}
      className={cls}
    >
      {children}
    </button>
  );
}

function SecondaryButton({
  children,
  onClick,
  href,
  testId,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const base =
    "inline-flex items-center justify-center gap-2 h-[44px] px-4 rounded-[12px] bg-card border border-border text-foreground font-display font-bold text-[12px] uppercase tracking-wider transition w-full";
  const cls = disabled
    ? `${base} opacity-50 cursor-not-allowed`
    : `${base} hover:border-primary/60`;
  if (href && !disabled) {
    return (
      <Link href={href} data-testid={testId} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-disabled={disabled}
      data-testid={testId}
      className={cls}
    >
      {children}
    </button>
  );
}

function TertiaryLink({
  children,
  href,
  testId,
}: {
  children: React.ReactNode;
  href: string;
  testId?: string;
}) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
    >
      {children}
    </Link>
  );
}

function TierLadderTeasers() {
  return (
    <div className="grid grid-cols-2 gap-2 mt-2">
      <Link
        href={loginHrefHere()}
        data-testid="tier-ladder-signup"
        className="flex items-center gap-2 p-3 rounded-[10px] bg-card border border-border hover:border-primary/40 transition"
      >
        <Upload className="w-4 h-4 text-muted-foreground" />
        <div className="text-left">
          <div className="font-display text-[10px] uppercase tracking-wider text-foreground">
            Free
          </div>
          <div className="text-[10px] text-muted-foreground leading-tight">
            Upload your photo
          </div>
        </div>
      </Link>
      <Link
        href="/pricing"
        data-testid="tier-ladder-legendary"
        className="flex items-center gap-2 p-3 rounded-[10px] bg-card border border-primary/40 hover:border-primary transition"
      >
        <Crown className="w-4 h-4 text-primary" />
        <div className="text-left">
          <div className="font-display text-[10px] uppercase tracking-wider text-primary">
            Legendary
          </div>
          <div className="text-[10px] text-muted-foreground leading-tight">
            Keep memes private
          </div>
        </div>
      </Link>
    </div>
  );
}

/* ─── anon-other ─────────────────────────────────────────────────────────── */

export function CTABarAnonOther({ onSignup }: { onSignup: () => void }) {
  // A signed-out visitor has no background to build on (stock photos went with
  // Pexels, Phase 4, removal 6, and Phase 7 dropped the free hero renders), so
  // the card asks for the sign-up a meme needs and names what an account gets:
  // their own photo, and one free Overhype (launch Phase 7, increment 3). The
  // name-and-pronoun form it replaced is at the tag `pre-cut/stock-pexels`.
  return (
    <div className="space-y-4" data-testid="cta-anon-other">
      <div className="rounded-[16px] bg-card border border-primary/40 p-4 space-y-3">
        <p className="text-[11px] font-display font-bold tracking-[0.18em] text-primary uppercase">
          Make this meme about you
        </p>
        <p className="text-sm text-muted-foreground leading-snug">
          Sign up free to put your own photo and name behind this fact. Your first Overhype is on us.
        </p>
        <PrimaryButton onClick={onSignup} testId="anon-signup-make">
          Sign up free <ArrowRight className="w-4 h-4" />
        </PrimaryButton>
      </div>
      <SecondaryButton href="/" testId="browse-more-facts">
        <Library className="w-4 h-4" /> Browse more facts
      </SecondaryButton>
      <TierLadderTeasers />
    </div>
  );
}

/* ─── own ──────────────────────────────────────────────────────────────── */

export function CTABarOwn({
  onDownload,
  onCustomShare,
  isPublic,
  canMakePrivate,
  onSetPublic,
  onDelete,
  busy = false,
}: {
  onDownload: () => void;
  onCustomShare: () => void;
  /** #875 R3: the owner manages a meme's visibility and deletes it here. */
  isPublic?: boolean;
  /** Making a meme private is the Legendary perk (`meme_private_visibility`). */
  canMakePrivate?: boolean;
  onSetPublic?: (isPublic: boolean) => void;
  onDelete?: () => void;
  busy?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="space-y-3" data-testid="cta-own">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <PrimaryButton onClick={onDownload} testId="own-download">
          <Download className="w-4 h-4" /> Download
        </PrimaryButton>
        <PrimaryButton onClick={onCustomShare} testId="own-custom-share">
          <Share2 className="w-4 h-4" /> Custom share
        </PrimaryButton>
      </div>
      {onSetPublic && onDelete && isPublic !== undefined && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <PausedWhenReadOnly className="w-full">
            {isPublic ? (
              canMakePrivate ? (
                <SecondaryButton onClick={() => onSetPublic(false)} disabled={busy} testId="own-make-private">
                  <Lock className="w-4 h-4" /> Public · make private
                </SecondaryButton>
              ) : (
                <SecondaryButton href="/pricing" testId="own-private-upsell">
                  <Crown className="w-4 h-4" /> Public · private is Legendary
                </SecondaryButton>
              )
            ) : (
              <SecondaryButton onClick={() => onSetPublic(true)} disabled={busy} testId="own-make-public">
                <Globe className="w-4 h-4" /> Private · make public
              </SecondaryButton>
            )}
          </PausedWhenReadOnly>
          <PausedWhenReadOnly className="w-full">
            <SecondaryButton
              onClick={() => (confirming ? onDelete() : setConfirming(true))}
              disabled={busy}
              testId={confirming ? "own-delete-confirm" : "own-delete"}
            >
              <Trash2 className="w-4 h-4" /> {confirming ? "Confirm delete" : "Delete"}
            </SecondaryButton>
          </PausedWhenReadOnly>
          {confirming && (
            <p className="sm:col-span-2 text-xs text-muted-foreground" data-testid="own-delete-message">
              It leaves Overhype.me now and moves to Recently deleted in your Library, where you can restore it. {CACHED_COPY_NOTICE}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── registered-other ───────────────────────────────────────────────────── */

export function CTABarRegisteredOther({
  onMakeAboutMe,
  factTemplateReady,
}: {
  onMakeAboutMe: () => void;
  factTemplateReady: boolean;
}) {
  return (
    <div className="space-y-3" data-testid="cta-registered-other">
<PausedWhenReadOnly className="w-full">
      <PrimaryButton
        onClick={factTemplateReady ? onMakeAboutMe : undefined}
        disabled={!factTemplateReady}
        testId="make-this-about-me"
      >
        {factTemplateReady ? "Make this fact about me" : "Loading…"} <ArrowRight className="w-4 h-4" />
      </PrimaryButton>
      </PausedWhenReadOnly>
      <SecondaryButton href="/" testId="browse-more-facts">
        <Library className="w-4 h-4" /> Browse more facts
      </SecondaryButton>
    </div>
  );
}

/* ─── legendary-other ────────────────────────────────────────────────────── */

export function CTABarLegendaryOther({
  onMakeAboutMe,
  factTemplateReady,
}: {
  onMakeAboutMe: () => void;
  factTemplateReady: boolean;
}) {
  return (
    <div className="space-y-3" data-testid="cta-legendary-other">
<PausedWhenReadOnly className="w-full">
      <PrimaryButton
        onClick={factTemplateReady ? onMakeAboutMe : undefined}
        disabled={!factTemplateReady}
        testId="make-this-about-me"
      >
        <Crown className="w-4 h-4" /> {factTemplateReady ? "Make this fact about me" : "Loading…"}
      </PrimaryButton>
      </PausedWhenReadOnly>
      <SecondaryButton href="/library" testId="browse-more-facts">
        <Library className="w-4 h-4" /> Browse more facts
      </SecondaryButton>
    </div>
  );
}
