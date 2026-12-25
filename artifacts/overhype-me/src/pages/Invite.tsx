/**
 * @purpose The Seed invite landing page (launch Phase 13, increment 4): reads the invite's token from the link's fragment, removes it from the address bar, and asks the API what the invite is. A working invite is kept in this browser for the sign-up that follows; a used, withdrawn, expired or unknown one explains itself and offers normal sign-in. Never shows whom the invite was sent to.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Loader2, PartyPopper, XCircle } from "lucide-react";
import { loginHrefFrom, signupHrefFrom } from "@/lib/safe-return-to";

/** What the server can answer; the page adds its own loading and error. */
const SERVER_STATES = ["valid", "used", "revoked", "expired", "unknown"] as const;
type ServerState = (typeof SERVER_STATES)[number];
type EndedState = Exclude<ServerState, "valid">;
type InviteState = "loading" | "error" | ServerState;

/** The token from `#t=…`, read once; the fragment is then removed so it is never shown, bookmarked or copied on. */
function takeTokenFromFragment(): string | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = params.get("t");
  if (window.location.hash) {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }
  return token && token.length > 0 ? token : null;
}

const ENDED: Record<EndedState, { title: string; body: string }> = {
  used: {
    title: "This invite has already been used",
    body: "Each invite works once, and this one has been used to join. If it was you, sign in.",
  },
  revoked: {
    title: "This invite was withdrawn",
    body: "It no longer works. If you already have an account, you can sign in.",
  },
  expired: {
    title: "This invite has expired",
    body: "Invites work for a limited time, and this one has run out. If you already have an account, you can sign in.",
  },
  unknown: {
    title: "We couldn't find this invite",
    body: "Check that you opened the whole link from the email. If you already have an account, you can sign in.",
  },
};

export default function Invite() {
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const tokenRef = useRef<string | null | undefined>(undefined);
  const [state, setState] = useState<InviteState>("loading");

  const check = useCallback(() => {
    if (tokenRef.current === undefined) tokenRef.current = takeTokenFromFragment();
    const token = tokenRef.current;
    if (!token) { setState("unknown"); return; }
    setState("loading");
    fetch("/api/invite/open", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        if (!res.ok) { setState("error"); return; }
        const data = (await res.json()) as { state?: string };
        setState((SERVER_STATES as readonly string[]).includes(data.state ?? "") ? (data.state as ServerState) : "error");
      })
      .catch(() => setState("error"));
  }, []);

  useEffect(() => { check(); }, [check]);

  const ended = state in ENDED ? ENDED[state as EndedState] : null;

  return (
    <Layout>
      <div className="min-h-[80vh] flex items-center justify-center px-4">
        <div className="w-full max-w-md">
          <div className="bg-card border border-primary/25 rounded-2xl p-10 text-center shadow-[0_0_40px_rgba(249,115,22,0.12),inset_0_1px_0_rgba(255,255,255,0.06)]">
            {state === "loading" && (
              <>
                <Loader2 className="w-14 h-14 text-primary animate-spin mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Checking your invite…</h1>
                <p className="text-muted-foreground text-sm">One moment.</p>
              </>
            )}

            {state === "valid" && !isAuthenticated && (
              <>
                <PartyPopper className="w-14 h-14 text-primary mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">You&apos;re invited</h1>
                <p className="text-muted-foreground text-sm mb-2">
                  Overhype.me is a community-built collection of impossible facts about real people, and the Overhypes that go with them.
                </p>
                <p className="text-muted-foreground text-sm mb-6">
                  Create your account in this browser to accept your invite. It works once.
                </p>
                <div className="flex flex-col gap-3">
                  <Button variant="primary" className="w-full" onClick={() => setLocation(signupHrefFrom("/"))}>
                    Create my account
                  </Button>
                  <Button variant="outline" className="w-full" onClick={() => setLocation(loginHrefFrom("/"))}>
                    I already have an account
                  </Button>
                </div>
              </>
            )}

            {state === "valid" && isAuthenticated && (
              <>
                <PartyPopper className="w-14 h-14 text-primary mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">You&apos;re already in</h1>
                <p className="text-muted-foreground text-sm mb-6">
                  You&apos;re signed in, so there&apos;s nothing to accept. This invite is for creating a new account.
                </p>
                <Button variant="primary" className="w-full" onClick={() => setLocation("/")}>
                  Go to Home
                </Button>
              </>
            )}

            {ended && (
              <>
                <XCircle className="w-14 h-14 text-muted-foreground mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">{ended.title}</h1>
                <p className="text-muted-foreground text-sm mb-6">{ended.body}</p>
                <div className="flex flex-col gap-3">
                  <Button variant="primary" className="w-full" onClick={() => setLocation(loginHrefFrom("/"))}>
                    Sign in
                  </Button>
                  <Button variant="outline" className="w-full" onClick={() => setLocation("/")}>
                    Go to Home
                  </Button>
                </div>
              </>
            )}

            {state === "error" && (
              <>
                <XCircle className="w-14 h-14 text-destructive mx-auto mb-5" />
                <h1 className="font-display text-2xl font-bold tracking-wider mb-2">Your invite couldn&apos;t be checked</h1>
                <p className="text-muted-foreground text-sm mb-6">Something went wrong on our side or with the connection. Try again in a moment.</p>
                <Button variant="primary" className="w-full" onClick={check}>
                  Try again
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
