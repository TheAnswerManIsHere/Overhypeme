/**
 * @purpose Email-verification landing page: sends the URL token to /api/auth/verify-email, which for a sign-up link verifies the address and signs its holder in on any browser (Issue #2104), then hard-navigates to onboarding (which forwards on once set up) so the new session is picked up. A link whose address is already verified carries on where its account is signed in and offers Sign in elsewhere; anything else shows the error.
 * @subsystem accounts-auth
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { CheckCircle, XCircle, Loader2, Mail } from "lucide-react";
import { resendVerification } from "@/lib/resendVerification";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { clearBearerToken } from "@/lib/bearerToken";
import { ONBOARD_AFTER_EMAIL_CHANGE, onboardAfterVerify, onboardAlreadyVerified, SIGN_IN_PATH } from "@/lib/safe-return-to";
import { useAuth } from "@workspace/replit-auth-web";
import { failureCopy, failureOf } from "@/lib/failure-copy";

type Status = "loading" | "success" | "already" | "error";

type VerifyAnswer = { success?: boolean; signedIn?: boolean; status?: string; signedInHere?: boolean; returnTo?: string | null };

/** Phase 17, increment 1: every failure here is worded by the failure-copy table, never the server's own error text. */
const VERIFY_FAILED = { fallback: "This link didn't work. Open the newest link in your email, or ask for a new one." };

export default function VerifyEmail() {
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState("");
  const [offerSignIn, setOfferSignIn] = useState(false);
  const followed = useRef(false);
  // F54: the error view offers only a next step that can work for this viewer.
  const { isAuthenticated } = useAuth();

  /** What the server answered. */
  const handleAnswer = async (res: Response) => {
    const data = (await res.json().catch(() => null)) as VerifyAnswer | null;
    if (res.ok && data) {
      if (data.status === "already_verified" && data.signedInHere) {
        window.location.replace(onboardAlreadyVerified(data.returnTo));
      } else if (data.status === "already_verified") {
        // `false` is a sign-up link's answer to anyone not signed in to its account.
        setOfferSignIn(data.signedInHere === false);
        setStatus("already");
        setMessage("Your email is already verified.");
      } else {
        // Signed in by the link: a stored token would outrank the new cookie.
        // An email-change link keeps the sign-in it was followed with.
        if (data.signedIn) clearBearerToken();
        // Hard navigation so the new session cookie is picked up by the auth cache
        // `verified=1` lets onboarding count the verification once (analytics).
        // Replaced, so the link, spent now, is left in no address bar or history.
        window.location.replace(data.signedIn ? onboardAfterVerify(data.returnTo) : ONBOARD_AFTER_EMAIL_CHANGE);
      }
      return;
    }
    const failure = failureOf(res.status, data);
    setStatus("error");
    setMessage(failureCopy(failure, VERIFY_FAILED));
  };

  useEffect(() => {
    // Once per page: a link redeemed twice would answer the second time as already verified.
    if (followed.current) return;
    followed.current = true;
    const params = new URLSearchParams(window.location.search);
    const linkToken = params.get("token");

    if (!linkToken) {
      setStatus("error");
      setMessage("This address is missing the code from your email. Open the link in your email exactly as it was sent.");
      return;
    }

    fetch(`/api/auth/verify-email?token=${encodeURIComponent(linkToken)}`, {
      credentials: "include",
    })
      .then(handleAnswer)
      .catch((err: unknown) => {
        setStatus("error");
        setMessage(failureCopy(err, VERIFY_FAILED));
      });
  }, []);

  return (
    <Layout>
      <div className="min-h-[80vh] flex items-center justify-center px-4">
        <div className="w-full max-w-md">
          <div className="bg-card border border-primary/25 rounded-2xl p-10 text-center shadow-[0_0_40px_rgba(249,115,22,0.12),inset_0_1px_0_rgba(255,255,255,0.06)]">
            {status === "loading" && (
              <>
                <Loader2 className="w-14 h-14 text-primary animate-spin mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Verifying your email…</h1>
                <p className="text-muted-foreground text-sm">Please wait a moment.</p>
              </>
            )}

            {status === "success" && (
              <>
                <CheckCircle className="w-14 h-14 text-green-500 mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2 text-green-400">Email Verified!</h1>
                <p className="text-muted-foreground text-sm mb-6">{message}</p>
                <Button variant="primary" className="w-full" onClick={() => setLocation("/")}>
                  Go to Home
                </Button>
              </>
            )}

            {status === "already" && (
              <>
                <CheckCircle className="w-14 h-14 text-green-500 mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Already Verified</h1>
                <p className="text-muted-foreground text-sm mb-6">{message}</p>
                <div className="flex flex-col gap-3">
                  {offerSignIn && (
                    <Button variant="primary" className="w-full" data-testid="verify-already-sign-in" onClick={() => setLocation(SIGN_IN_PATH)}>
                      Sign In
                    </Button>
                  )}
                  <Button variant={offerSignIn ? "outline" : "primary"} className="w-full" onClick={() => setLocation("/")}>
                    Go to Home
                  </Button>
                </div>
              </>
            )}

            {status === "error" && (
              <>
                <XCircle className="w-14 h-14 text-destructive mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Verification Failed</h1>
                <p className="text-muted-foreground text-sm mb-6">{message}</p>
                <div className="flex flex-col gap-3">
                  {/* F54: resending needs a signed-in account; signed out, the step that works is signing in. */}
                  {isAuthenticated ? (
                    <PausedWhenReadOnly className="w-full">
                    <Button
                      variant="primary"
                      className="w-full gap-2"
                      data-testid="verify-resend"
                      onClick={async () => {
                        const result = await resendVerification();
                        if (result.sent) setStatus("success");
                        setMessage(result.message);
                      }}
                    >
                      <Mail className="w-4 h-4" /> Resend Verification Email
                    </Button>
                    </PausedWhenReadOnly>
                  ) : (
                    <Button variant="primary" className="w-full" data-testid="verify-error-sign-in" onClick={() => setLocation(SIGN_IN_PATH)}>
                      Sign In
                    </Button>
                  )}
                  <Button variant="outline" className="w-full" onClick={() => setLocation("/")}>
                    Go to Home
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
