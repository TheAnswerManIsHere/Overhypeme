/**
 * @purpose The Profile page (plan PLAN_PROFILE_REDESIGN.md): the account's one settings page, in five groups — You, Account, Membership and credits, Email and notifications, Delete account — each a landing target for `/profile#<group>`. Everything is edited where it sits, with no edit mode: a Save per server operation, switches and the photo saving at once, and one guard that asks before any way of leaving would lose unsaved typing. It also handles the return states other flows send here: checkout, email verification and sign-in-method linking.
 * @subsystem accounts-auth
 */
import { useState, useEffect, useRef } from "react";
import { scrollBehavior } from "@/lib/motion";
import { HandleCard } from "@/components/creators/HandleCard";
import { useAuth } from "@workspace/replit-auth-web";
import { WritingElsewhereNote } from "@/components/upgrade/WritingElsewhereNote";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { Layout } from "@/components/layout/Layout";
import { useGoToPricing } from "@/components/pricing/PricingLink";
import { Button } from "@/components/ui/Button";
import { SubscriptionPanel } from "@/components/SubscriptionPanel";
import { DeleteAccountSection } from "@/components/account/DeleteAccountSection";
import { EmailChoicesSection } from "@/components/account/EmailChoicesSection";
import { Star, X, Pencil, AlertTriangle, CheckCircle, Camera, Loader2, Clock, Crown, ShieldCheck } from "lucide-react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { CreditsCard } from "@/components/account/CreditsCard";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import { AccessGate } from "@/components/AccessGate";
import { VoiceLine } from "@/components/VoiceLine";
import { Sentry } from "@/lib/sentry";
import { trackUpgradeOnce } from "@/lib/analytics";
import { hasUploadedProfilePhoto } from "@/lib/profile-photo";
import { PROFILE_SECTIONS, useProfileSectionLanding } from "@/lib/profileLanding";
import { STRIPE_UNVERIFIED_CODE, STRIPE_UNVERIFIED_CONFIRM_MESSAGE } from "@workspace/api-zod";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { UnsavedChangesGuard } from "@/lib/unsavedChanges";
import { ProfileGroup } from "@/components/profile/ProfileGroup";
import { ProfilePhotoCard, ProfilePicture, useProfilePhoto } from "@/components/profile/ProfilePhotoCard";
import { IdentityPromptLine, identityPromptHeading } from "@/components/profile/identityPrompt";
import { IdentityCard } from "@/components/profile/IdentityCard";
import { EmailAddressCard } from "@/components/profile/EmailAddressCard";
import { SignInCard } from "@/components/profile/SignInCard";
import { SessionCard } from "@/components/profile/SessionCard";
import { AdminNotificationsCard } from "@/components/profile/AdminNotificationsCard";
import { connectedElsewhereMessage, takeLinkRefusedAddress } from "@/lib/linkRefusal";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

function ProfileSkeleton() {
  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 py-12 animate-pulse space-y-8">
        <div className="h-32 bg-card border-2 border-border rounded-sm" />
        <div className="h-12 bg-card border-2 border-border rounded-sm w-full max-w-md" />
        <div className="h-64 bg-card border-2 border-border rounded-sm" />
      </div>
    </Layout>
  );
}

export default function Profile() {
  const [currentPath, setLocation] = useLocation();
  const goToPricing = useGoToPricing();
  const { isAuthenticated, isLoading: authLoading, role, realRole, refreshUser } = useAuth();
  // `/profile#<section>` lands at that section once it exists (Issue #1531).
  useProfileSectionLanding();
  // `realRole` is the toggle-INDEPENDENT admin status; `role` is the
  // preview-aware effective one. The header's Admin Panel button reads
  // `realRole`, so an admin whose session is still previewing as a user
  // (the toggle endpoint and AdminLayout's Resume admin remain) can reach the
  // console and switch back there. Round 6 of PR #425 found this page reading
  // `role`, which hid every admin control during preview.
  const isRealAdmin = realRole === "admin";
  const queryClient = useQueryClient();
  const { data: profile, isLoading } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, retry: false }
  });

  const [checkoutBanner, setCheckoutBanner] = useState<"success" | "cancel" | null>(null);
  /**
   * The server's client-safe reason when the payment provider connection could
   * not be verified. Held separately from the generic states below because the
   * generic ones all say "still processing, check back" — advice that is wrong
   * for this condition and leaves the customer waiting on something that is not
   * going to happen on its own.
   */
  const [checkoutUnverifiedReason, setCheckoutUnverifiedReason] = useState<string | null>(null);
  const [checkoutPolling, setCheckoutPolling] = useState(false);
  const [checkoutConfirmed, setCheckoutConfirmed] = useState(false);
  // session_id captured from the Stripe success_url redirect — used for sync confirm
  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(null);
  const [emailVerifiedBanner, setEmailVerifiedBanner] = useState(false);
  const [linkSuccess, setLinkSuccess] = useState("");
  const [linkError, setLinkError] = useState("");

  const photo = useProfilePhoto();
  const displayNameRef = useRef<HTMLInputElement>(null);

  // Deliberately still role-derived: the badge and the upsell button describe
  // MEMBERSHIP STATUS ("are you a Legendary member?"), which is not a feature
  // entitlement and does not belong in the grid. Only gates moved.
  const isLegendaryMember = role === "legendary" || role === "admin";

  // Drops a handled return parameter and keeps the fragment, so the landing
  // at a section (Issue #1531) survives it.
  const clearReturnParams = () => setLocation(currentPath + window.location.hash, { replace: true });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "success") {
      // Capture session_id BEFORE stripping the query string — Stripe injects it via
      // {CHECKOUT_SESSION_ID} in the success_url and we use it for synchronous confirmation.
      const sid = params.get("session_id");
      if (sid?.startsWith("cs_")) setCheckoutSessionId(sid);
      setCheckoutBanner("success");
      clearReturnParams();
    }
    if (params.get("emailVerified") === "1") {
      setEmailVerifiedBanner(true);
      clearReturnParams();
    }
    if (params.get("linked") === "1") {
      setLinkSuccess("Sign-in method linked successfully.");
      queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }).catch(() => {});
      clearReturnParams();
    }
    const linkErr = params.get("link_error");
    if (linkErr) {
      const messages: Record<string, string> = {
        already_linked: "That account is already connected here.",
        reauth_required: "Confirm it's you first, then connect it within 10 minutes.",
        session_changed: "You signed in as someone else while connecting. Please try again.",
        account_state: "Finish setting up your account before connecting a sign-in method.",
        read_only: "Connecting sign-in methods is paused for a short while. Please try again shortly.",
        user_not_found: "Account not found. Please try again.",
        account_suspended: "This account is suspended.",
        provider_unavailable: "That sign-in method isn't available right now. Try again later.",
      };
      // Connected elsewhere names the refused address, which the server left for this browser (Issue #2069).
      setLinkError(linkErr === "connected_elsewhere"
        ? connectedElsewhereMessage(takeLinkRefusedAddress())
        : messages[linkErr] ?? "Failed to link sign-in method. Please try again.");
      clearReturnParams();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After checkout redirect: attempt synchronous confirmation via POST /api/stripe/checkout/confirm
  // (fast, ~500ms). Falls back to polling /api/stripe/membership if the confirm endpoint is
  // unavailable (network blip, Stripe API down) so we never strand a paying user.
  useEffect(() => {
    if (checkoutBanner !== "success") return;

    let cancelled = false;

    function sleep(ms: number) {
      return new Promise<void>(resolve => setTimeout(resolve, ms));
    }

    async function grantConfirmed() {
      if (cancelled) return;
      setCheckoutPolling(false);
      setCheckoutConfirmed(true);
      trackUpgradeOnce(checkoutSessionId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }),
        // Membership credits arrive with the invoice, maybe later than this; the card also re-reads on its own (scope C4).
        queryClient.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY }),
        refreshUser(),
      ]);
    }

    async function startPolling() {
      if (cancelled) return;
      setCheckoutPolling(true);
      let attempts = 0;
      const maxAttempts = 15; // ~30 seconds at 2s intervals

      const poll = setInterval(async () => {
        if (cancelled) { clearInterval(poll); return; }
        attempts++;
        try {
          const res = await fetch(`${BASE_URL}api/stripe/membership`, { credentials: "include" });
          if (!cancelled && res.ok) {
            const data = (await res.json()) as { tier?: string };
            if (data.tier === "legendary") {
              clearInterval(poll);
              await grantConfirmed();
              return;
            }
          }
        } catch {
          // Network error — keep polling
        }
        if (attempts >= maxAttempts) {
          clearInterval(poll);
          setCheckoutPolling(false);
          // checkoutConfirmed stays false — timeout banner tells user to check back
          Sentry.captureMessage("Checkout confirm and webhook polling both timed out", "warning");
        }
      }, 2000);

      return () => clearInterval(poll);
    }

    async function runConfirmFlow() {
      if (!checkoutSessionId) {
        // No session_id in URL (old in-flight checkout, or manual navigation) — fall through to polling.
        await startPolling();
        return;
      }

      // Primary: synchronous confirm with exponential-backoff retries.
      // Retry on 5xx / network errors only — 4xx means permanent rejection (wrong user, unpaid).
      const retryDelays = [0, 1000, 2000, 4000]; // attempt 1 immediate, then 1s / 2s / 4s
      let confirmedSync = false;

      for (let i = 0; i < retryDelays.length; i++) {
        if (cancelled) return;
        if (retryDelays[i] > 0) await sleep(retryDelays[i]);
        if (cancelled) return;

        try {
          const res = await fetch(`${BASE_URL}api/stripe/checkout/confirm`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ sessionId: checkoutSessionId }),
          });

          if (res.ok) {
            const data = (await res.json()) as { tier?: string };
            if (data.tier === "legendary") {
              confirmedSync = true;
              await grantConfirmed();
              return;
            }
          }

          // The account guard refused: our Stripe credentials have not verified
          // against the account this deployment declares. Treated as terminal
          // rather than transient even though it arrives as a 5xx — retrying,
          // and then falling through to webhook polling, would show this
          // customer the generic "still processing" message for a condition
          // that needs an operator. The server's message is client-safe and
          // carries no account identifiers.
          if (res.status === 503) {
            const body = (await res.json().catch(() => null)) as { code?: string } | null;
            if (body?.code === STRIPE_UNVERIFIED_CODE) {
              // The confirm-path message, not the general one: this branch only ever
              // runs after Stripe redirected the customer back from a completed
              // session, so the fallback must not claim no charge was made either.
              setCheckoutUnverifiedReason(STRIPE_UNVERIFIED_CONFIRM_MESSAGE);
              setCheckoutPolling(false);
              Sentry.addBreadcrumb({
                category: "stripe",
                message: "checkout/confirm refused — Stripe account unverified",
                level: "error",
              });
              return;
            }
          }

          // 4xx = permanent rejection (ownership mismatch, session unpaid, bad sessionId).
          // No retry — fall through to polling as last resort.
          if (res.status >= 400 && res.status < 500) {
            Sentry.addBreadcrumb({
              category: "stripe",
              message: `checkout/confirm rejected with ${res.status}`,
              level: "warning",
            });
            break;
          }
          // 5xx = transient — will retry on next loop iteration
        } catch {
          // Network error — will retry on next loop iteration
        }
      }

      // Last-resort: webhook polling. Catches the rare case where Stripe's API is down
      // to us but their webhook delivery infrastructure is still working independently.
      if (!confirmedSync && !cancelled) {
        Sentry.addBreadcrumb({
          category: "stripe",
          message: "checkout/confirm exhausted retries — falling back to webhook polling",
          level: "warning",
        });
        await startPolling();
      }
    }

    void runConfirmFlow();

    return () => { cancelled = true; };
  }, [checkoutBanner, checkoutSessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The identity prompt's Add Name: the display-name field is right there, so it is focused, not opened. */
  function focusDisplayName() {
    const input = displayNameRef.current;
    if (!input) return;
    input.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    input.focus({ preventScroll: true });
  }

  if (authLoading) return <ProfileSkeleton />;

  if (!isAuthenticated) {
    return (
      <Layout>
        <AccessGate variant="page" reason="login" returnTo={`/profile${window.location.hash}`} description={<VoiceLine k="wallProfile" />} />
      </Layout>
    );
  }

  if (isLoading || !profile) return <ProfileSkeleton />;

  // An uploaded photo is the only picture (#848); anything else still asks.
  const hasCustomPhoto = hasUploadedProfilePhoto(profile.profileImageUrl);
  const hasDisplayName = Boolean(profile.displayName && profile.displayName.trim().length > 0);
  const missingIdentity = { photo: !hasCustomPhoto, name: !hasDisplayName };
  const identityIncomplete = missingIdentity.photo || missingIdentity.name;

  return (
    <Layout>
      <UnsavedChangesGuard>
      <div className="max-w-5xl mx-auto px-4 py-12 md:py-20">

        {/* Checkout Success Banner */}
        {checkoutBanner === "success" && (
          <div className="flex items-center justify-between gap-4 bg-primary/20 border-2 border-primary rounded-sm p-4 mb-8">
            <div className="flex items-center gap-3">
              {checkoutPolling ? (
                <>
                  <Loader2 className="w-5 h-5 text-primary shrink-0 animate-spin" />
                  <p className="font-bold text-foreground">Payment received — upgrading your account&hellip;</p>
                </>
              ) : checkoutConfirmed ? (
                <>
                  <Star className="w-5 h-5 text-primary shrink-0" />
                  <p className="font-bold text-foreground">You're now Legendary! Your membership is active.</p>
                </>
              ) : checkoutUnverifiedReason ? (
                <>
                  <AlertTriangle className="w-5 h-5 text-primary shrink-0" />
                  <p className="font-bold text-foreground" data-testid="checkout-unverified">{checkoutUnverifiedReason}</p>
                </>
              ) : (
                <>
                  <Clock className="w-5 h-5 text-primary shrink-0" />
                  <p className="font-bold text-foreground">Payment received — your account upgrade is still processing. Check back in a moment.</p>
                </>
              )}
            </div>
            {!checkoutPolling && (
              <button onClick={() => setCheckoutBanner(null)} className="text-muted-foreground hover:text-foreground shrink-0">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Email Verified Banner */}
        {emailVerifiedBanner && (
          <div className="flex items-center justify-between gap-4 bg-green-500/20 border-2 border-green-500 rounded-sm p-4 mb-8">
            <div className="flex items-center gap-3">
              <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
              <p className="font-bold text-foreground">Email address verified successfully!</p>
            </div>
            <button onClick={() => setEmailVerifiedBanner(false)} className="text-muted-foreground hover:text-foreground shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* The page's own header: who this is, and the standing way into Pricing for a non-member (#1502). */}
        <header className="flex flex-col sm:flex-row sm:items-end gap-5 sm:gap-8 pb-8 mb-10 border-b border-border">
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-display uppercase tracking-[0.18em] text-primary mb-2 flex items-center gap-3">
              Your profile
              {isLegendaryMember && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary/15 border border-primary/30 text-[10px] font-bold tracking-[0.14em] uppercase text-primary font-display">
                  <Star className="w-3 h-3" /> Legendary
                </span>
              )}
            </p>
            <h1
              className="font-display font-bold uppercase tracking-tight leading-[0.9] text-foreground break-words"
              style={{ fontSize: "clamp(36px, 6vw, 56px)" }}
            >
              {profile.displayName ?? profile.email}
            </h1>
            {/* The email identifies the account, so it sits under the name (David, 2026-12-15). */}
            {profile.displayName && profile.email && (
              <p className="mt-3 text-base sm:text-lg text-muted-foreground break-all" data-testid="profile-header-email">
                {profile.email}
              </p>
            )}
          </div>
          {(isRealAdmin || !isLegendaryMember) && (
            <div className="flex flex-wrap gap-2 self-start sm:self-auto shrink-0">
              {/* An admin's way into the console, at the top so it needs no scroll (David, 2026-12-15). */}
              {isRealAdmin && (
                <Button variant="outline" onClick={() => setLocation("/admin")} className="gap-2 border-primary/40 text-primary hover:text-primary hover:border-primary" data-testid="profile-admin-panel">
                  <ShieldCheck className="w-4 h-4" /> Admin Panel
                </Button>
              )}
              {!isLegendaryMember && (
                <Button onClick={() => goToPricing()} className="gap-2" data-testid="profile-go-legendary">
                  <Crown className="w-4 h-4" /> Go Legendary
                </Button>
              )}
            </div>
          )}
        </header>
        <WritingElsewhereNote />

        <ProfileGroup id={PROFILE_SECTIONS.you} title="You">
          {/* ── Identity-first card ─────────────────────────────────────
              The profile photo + display name are the user's reusable
              identity asset. Every photo Overhype reuses them, so prompt the user to set them up the moment
              they land here. Free for everyone — no upgrade gate. This card is
              Profile's only ask for a photo: a separate "Add a real photo of
              you" banner above it asked the same thing twice (David, 2026-11-24). */}
          {identityIncomplete && (
            <div className="bg-card border-2 border-primary/40 rounded-sm p-5 md:p-6 shadow-[0_0_24px_rgba(249,115,22,0.12)]" data-testid="profile-identity-prompt">
              <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-6">
                <div className="flex items-center gap-4 md:shrink-0">
                  <div className="relative shrink-0">
                    <ProfilePicture
                      url={profile.profileImageUrl}
                      name={profile.displayName}
                      className="w-16 h-16 md:w-20 md:h-20 rounded-sm border-2 border-primary/60 object-cover bg-secondary text-2xl"
                    />
                    {!hasCustomPhoto && (
                      <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center shadow">!</span>
                    )}
                  </div>
                  <div className="md:hidden flex-1 min-w-0">
                    <div className="text-[10px] font-display uppercase tracking-[0.18em] text-primary mb-0.5">Complete your identity</div>
                    <p className="text-base font-display uppercase tracking-wide text-foreground leading-tight">{identityPromptHeading(missingIdentity)}</p>
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="hidden md:block text-[11px] font-display uppercase tracking-[0.18em] text-primary mb-1">Complete your identity</div>
                  <p className="hidden md:block text-xl font-display uppercase tracking-wide text-foreground mb-1">{identityPromptHeading(missingIdentity)}</p>
                  <p className="text-xs md:text-sm text-muted-foreground leading-snug">
                    <IdentityPromptLine missing={missingIdentity} />
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!hasCustomPhoto && (
                      <PausedWhenReadOnly>
                        <Button onClick={photo.choose} disabled={photo.uploading} size="sm" className="gap-2">
                          {photo.uploading ? <><Loader2 className="w-4 h-4 animate-spin" /> {photo.busyLabel}</> : <><Camera className="w-4 h-4" /> Add Photo</>}
                        </Button>
                      </PausedWhenReadOnly>
                    )}
                    {!hasDisplayName && (
                      <Button onClick={focusDisplayName} variant={hasCustomPhoto ? "primary" : "outline"} size="sm" className="gap-2">
                        <Pencil className="w-4 h-4" /> Add Name
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <ProfilePhotoCard photo={photo} imageUrl={profile.profileImageUrl ?? null} name={profile.displayName ?? profile.email ?? null} />
          <IdentityCard ref={displayNameRef} profile={profile} />
          <HandleCard />
        </ProfileGroup>

        <ProfileGroup id={PROFILE_SECTIONS.account} title="Account">
          <EmailAddressCard profile={profile} onAccountChanged={() => { void refreshUser(); }} />
          <SignInCard profile={profile} linkSuccess={linkSuccess} linkError={linkError} />
          <SessionCard email={profile.email} />
        </ProfileGroup>

        <ProfileGroup id={PROFILE_SECTIONS.membership} title="Membership and Hypium">
          <SubscriptionPanel refetchTrigger={checkoutConfirmed || undefined} hasBillingAccount={profile.hasBillingAccount} />
          <CreditsCard />
        </ProfileGroup>

        <ProfileGroup id={PROFILE_SECTIONS.email} title="Email and notifications">
          {/* Email choices (launch Phase 12): Fact of the Day and Product news */}
          <EmailChoicesSection />
          {isRealAdmin && <AdminNotificationsCard profile={profile} />}
        </ProfileGroup>

        {/* Delete your account — last, and deliberately hard to reach by accident */}
        <ProfileGroup id={PROFILE_SECTIONS.deleteAccount} title="Delete account">
          <DeleteAccountSection hasPassword={profile.hasPassword ?? false} linkedProviders={profile.linkedProviders ?? []} />
        </ProfileGroup>

      </div>
      </UnsavedChangesGuard>
    </Layout>
  );
}
