/**
 * @purpose Email-verification landing page: sends the URL token to /api/auth/verify-email, then hard-navigates to onboarding on success (which forwards to the profile once set up) so the new session is picked up, or shows already-verified, the error, or — where nobody is signed in to the account (a new account's address is verified only for the person who made it, Issue #1714) — a password field that finishes verifying in one step, or the ask to sign in first for an account with no password.
 * @subsystem accounts-auth
 */
import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { CheckCircle, XCircle, Loader2, Mail } from "lucide-react";
import { resendVerification } from "@/lib/resendVerification";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { onboardAfterVerify, SIGN_IN_PATH } from "@/lib/safe-return-to";

type Status = "loading" | "success" | "already" | "password" | "signIn" | "error";

type VerifyAnswer = { success?: boolean; message?: string; error?: string; code?: string; hasPassword?: boolean; returnTo?: string | null };

export default function VerifyEmail() {
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  /** What the server answered, the GET's or the password POST's. */
  const handleAnswer = async (res: Response) => {
    const data = (await res.json()) as VerifyAnswer;
    if (res.ok) {
      if (data.message === "Email already verified.") {
        setStatus("already");
        setMessage("Your email is already verified.");
      } else {
        // Hard navigation so the new session cookie is picked up by the auth cache
        // `verified=1` lets onboarding count the verification once (analytics).
        window.location.assign(onboardAfterVerify(data.returnTo));
      }
    } else if (data.code === "PASSWORD_TO_VERIFY") {
      setStatus(data.hasPassword ? "password" : "signIn");
      setMessage(data.error ?? "Enter the password you chose when you signed up to finish verifying.");
    } else {
      setStatus("error");
      setMessage(data.error ?? "Verification failed. Please try again.");
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linkToken = params.get("token");

    if (!linkToken) {
      setStatus("error");
      setMessage("No verification token found. Please use the link from your email.");
      return;
    }
    setToken(linkToken);

    fetch(`/api/auth/verify-email?token=${encodeURIComponent(linkToken)}`, {
      credentials: "include",
    })
      .then(handleAnswer)
      .catch(() => {
        setStatus("error");
        setMessage("Network error. Please try again.");
      });
  }, []);

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !password || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      await handleAnswer(res);
    } catch {
      setMessage("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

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

            {status === "password" && (
              <form onSubmit={submitPassword}>
                <Mail className="w-14 h-14 text-primary mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">One Last Step</h1>
                <p className="text-muted-foreground text-sm mb-6" role="status">{message}</p>
                <label htmlFor="verify-password" className="block text-left text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                  Password
                </label>
                <Input
                  id="verify-password"
                  data-testid="verify-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                  className="mb-4"
                />
                <div className="flex flex-col gap-3">
                  <Button type="submit" variant="primary" className="w-full" data-testid="verify-password-submit" disabled={submitting || !password}>
                    {submitting ? <BusyLabel>Verifying…</BusyLabel> : "Verify My Email"}
                  </Button>
                  <Button type="button" variant="outline" className="w-full" onClick={() => setLocation("/forgot-password")}>
                    Forgot Password
                  </Button>
                </div>
              </form>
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
