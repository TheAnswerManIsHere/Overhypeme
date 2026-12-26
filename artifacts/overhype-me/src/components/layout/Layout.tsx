import { appSetting } from "@/lib/appSettings";
import { useState, useEffect } from "react";
import { Navbar } from "./Navbar";
import { PrimaryNav } from "./PrimaryNav";
import { AdSlot } from "@/components/AdSlot";
import { AccessRevocationBanner } from "@/components/AccessRevocationBanner";
import { Link } from "wouter";
import { PricingLink } from "@/components/pricing/PricingLink";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { useAuth } from "@workspace/replit-auth-web";
import { Mail, X, CheckCircle, Loader2 } from "lucide-react";
import { resendVerification } from "@/lib/resendVerification";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useHeightVar } from "@/hooks/use-height-var";

function EmailVerificationBanner() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [verified, setVerified] = useState<boolean | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendDone, setResendDone] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || authLoading) return;
    fetch("/api/auth/email-status", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { verified: boolean; email: string | null };
        setVerified(data.verified);
        setEmail(data.email);
      })
      .catch(() => {});
  }, [isAuthenticated, authLoading]);

  if (!isAuthenticated || authLoading || verified !== false || dismissed) return null;

  const handleResend = async () => {
    setResending(true);
    setResendError(null);
    try {
      const result = await resendVerification();
      if (result.sent) setResendDone(true);
      else setResendError(result.message);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="w-full bg-amber-500/10 border-b border-amber-500/30 px-4 py-2.5">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Mail className="w-4 h-4 text-amber-500 shrink-0" />
          <p className={`text-sm text-amber-700 dark:text-amber-400 ${resendError ? "" : "truncate"}`}>
            {resendDone
              ? "Verification email sent — check your inbox."
              : resendError
                ? resendError
                : email
                ? `Please verify your email address (${email}) to unlock all features.`
                : "Please verify your email address to unlock all features."}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!resendDone && (
            <PausedWhenReadOnly>
            <button
              onClick={handleResend}
              disabled={resending}
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 disabled:opacity-60"
            >
              {resending ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle className="w-3 h-3" />}
              Resend email
            </button>
            </PausedWhenReadOnly>
          )}
          <button
            onClick={() => setDismissed(true)}
            className="text-amber-500 hover:text-amber-700 dark:hover:text-amber-300"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  // What follows the page's own content: an item page keeps its buttons in view over it (ItemPageFrame.tsx).
  const ad = useHeightVar("--page-ad-h");
  const foot = useHeightVar("--page-footer-h");
  return (
    <>
      <Navbar />
      <PrimaryNav />
      <EmailVerificationBanner />
      <AccessRevocationBanner />
      {/* Extra bottom padding on mobile to clear the fixed tab bar */}
      <main id="main-content" className="flex-1 w-full pb-20 md:pb-0">
        {children}
      </main>
      {/* Leaderboard ad above footer — hidden on mobile (tab bar) */}
      <div ref={ad} className="hidden md:block w-full max-w-7xl mx-auto px-4 py-4">
        <AdSlot slot={appSetting("VITE_ADSENSE_SLOT_LEADERBOARD") ?? "0987654321"} format="horizontal" />
      </div>
      {/* Every page and screen size: the legal links must be reachable on a phone
          (launch Phase 14). pb-24 on mobile clears the fixed tab bar. */}
      <footer ref={foot} className="w-full bg-black border-t border-border pt-10 pb-24 md:py-12 mt-auto">
        <div className="max-w-7xl mx-auto px-4 text-center">
          <div className="hidden md:block font-display text-4xl text-muted-foreground/70 mb-4 uppercase tracking-widest">Overhype.me</div>
          <p className="hidden md:block text-muted-foreground text-sm max-w-md mx-auto">
            The world's most personalized facts database. Enter your name. Become legendary.
          </p>
          <LegalLinks className="md:mt-8 text-sm text-muted-foreground" />
          <div className="mt-3 text-sm">
            <PricingLink className="text-muted-foreground hover:text-primary" data-testid="footer-pricing">Pricing</PricingLink>
            <span className="mx-2 text-border" aria-hidden="true">·</span>
            <Link href="/support" className="text-muted-foreground hover:text-primary" data-testid="footer-support">Contact support</Link>
            <span className="mx-2 text-border" aria-hidden="true">·</span>
            <Link href="/report" className="text-muted-foreground hover:text-primary" data-testid="footer-report">Report something</Link>
          </div>
          <div className="mt-6 text-xs text-muted-foreground tracking-wider">
            © {new Date().getFullYear()} Availeron Consulting, Inc. ALL RIGHTS RESERVED.
          </div>
        </div>
      </footer>
    </>
  );
}
