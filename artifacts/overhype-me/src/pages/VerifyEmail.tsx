/**
 * @purpose Email-verification landing page: sends the URL token to /api/auth/verify-email, then hard-navigates to onboarding on success (which forwards to the profile once set up) so the new session is picked up, or shows already-verified, the ask to sign in first (a new account's address is verified only for someone signed in to it, Issue #1714), or the error.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { CheckCircle, XCircle, Loader2, Mail } from "lucide-react";
import { resendVerification } from "@/lib/resendVerification";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { onboardAfterVerify, SIGN_IN_PATH } from "@/lib/safe-return-to";

type Status = "loading" | "success" | "already" | "signIn" | "error";

export default function VerifyEmail() {
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");

    if (!token) {
      setStatus("error");
      setMessage("No verification token found. Please use the link from your email.");
      return;
    }

    fetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
      credentials: "include",
    })
      .then(async (res) => {
        const data = (await res.json()) as { success?: boolean; message?: string; error?: string; code?: string; returnTo?: string | null };
        if (res.ok) {
          if (data.message === "Email already verified.") {
            setStatus("already");
            setMessage("Your email is already verified.");
          } else {
            // Hard navigation so the new session cookie is picked up by the auth cache
            // `verified=1` lets onboarding count the verification once (analytics).
            window.location.assign(onboardAfterVerify(data.returnTo));
            return;
          }
        } else if (data.code === "SIGN_IN_TO_VERIFY") {
          setStatus("signIn");
          setMessage(data.error ?? "Sign in to your account on this device, then open the link in your email again.");
        } else {
          setStatus("error");
          setMessage(data.error ?? "Verification failed. Please try again.");
        }
      })
      .catch(() => {
        setStatus("error");
        setMessage("Network error. Please try again.");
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
                <Button variant="primary" className="w-full" onClick={() => setLocation("/")}>
                  Go to Home
                </Button>
              </>
            )}

            {status === "signIn" && (
              <>
                <Mail className="w-14 h-14 text-primary mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Sign In to Verify</h1>
                <p className="text-muted-foreground text-sm mb-6">{message}</p>
                <div className="flex flex-col gap-3">
                  <Button variant="primary" className="w-full" data-testid="verify-sign-in" onClick={() => setLocation(SIGN_IN_PATH)}>
                    Sign In
                  </Button>
                  <Button variant="outline" className="w-full" onClick={() => setLocation("/")}>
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
                  <PausedWhenReadOnly className="w-full">
                  <Button
                    variant="primary"
                    className="w-full gap-2"
                    onClick={async () => {
                      const result = await resendVerification();
                      if (result.sent) setStatus("success");
                      setMessage(result.message);
                    }}
                  >
                    <Mail className="w-4 h-4" /> Resend Verification Email
                  </Button>
                  </PausedWhenReadOnly>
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
