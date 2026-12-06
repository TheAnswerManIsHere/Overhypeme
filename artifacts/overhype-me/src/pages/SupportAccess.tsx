/**
 * @purpose The member's two pages of sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): Allow, reached by the request email's link, which names who asked and what they could see, and grants 24 hours of look-only access only when its button is pressed (opening the page approves nothing); and Stop, reached by the confirmation email's link, which ends that access at once. The token rides in the address's fragment so no request line or log carries it. Works signed in or out, a suspended account included; an expired, used or unknown link says so in the same words.
 * @subsystem accounts-auth
 */
import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useFocusWhenLost } from "@/lib/dialogFocus";

type LinkState =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "pending"; adminName: string | null; requestExpiresAt: string }
  | { state: "active"; accessExpiresAt: string }
  | { state: "allowed"; accessExpiresAt: string }
  | { state: "stopped" }
  | { state: "used" }
  | { state: "unavailable" };

/** The token from `#t=…`; empty when there is none. */
export function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("t") ?? "";
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function useLink(kind: "allow" | "stop") {
  const [token] = useState(() => tokenFromHash(window.location.hash));
  const [link, setLink] = useState<LinkState>(token ? { state: "loading" } : { state: "unavailable" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async (act: boolean) => {
    const res = await fetch(`/api/support-access/${kind}`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(act ? { token, [kind === "allow" ? "approve" : "stop"]: true } : { token }),
    });
    if (res.status === 429) throw new Error("Too many tries. Wait a minute and try again.");
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? "That didn't work. Try again.");
    }
    return (await res.json()) as LinkState;
  };
  useEffect(() => {
    if (!token) return;
    post(false).then(setLink).catch(() => setLink({ state: "failed" }));
    // The token never changes while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const act = async () => {
    setBusy(true);
    setError(null);
    try { setLink(await post(true)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { link, busy, error, act };
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Layout>
      <div className="max-w-xl mx-auto px-4 py-12 space-y-4">
        <h1 className="text-2xl font-display font-bold uppercase flex items-center gap-2"><ShieldCheck className="w-6 h-6" aria-hidden="true" />{title}</h1>
        {children}
      </div>
    </Layout>
  );
}

const GONE = "This link has expired, was replaced by a newer one, or isn't complete. Nothing was changed. If you were expecting it, open the newest email we sent you exactly as it was sent.";

export function SupportAccessAllow() {
  const { link, busy, error, act } = useLink("allow");
  const doneRef = useRef<HTMLDivElement>(null);
  useFocusWhenLost(doneRef, link.state === "allowed");
  if (link.state === "loading") return <Frame title="Look at your account?"><p aria-busy="true">Loading the request</p></Frame>;
  if (link.state === "failed") return <Frame title="Look at your account?"><p role="alert">We couldn't load this request. Reload the page to try again.</p></Frame>;
  if (link.state === "allowed") {
    return (
      <Frame title="You allowed it">
        <div ref={doneRef} tabIndex={-1} className="space-y-3" data-testid="support-allowed">
          <p>The Overhype.me team can look at your account, without changing anything, until {when(link.accessExpiresAt)}.</p>
          <p>We've emailed you a link to stop it at any time. Stopping takes anyone looking out at once.</p>
        </div>
      </Frame>
    );
  }
  if (link.state === "used") return <Frame title="Already answered"><p>You've already allowed this request. To stop it, use the link in the email we sent when you allowed it.</p></Frame>;
  if (link.state !== "pending") return <Frame title="This link has ended"><p>{GONE}</p></Frame>;
  const who = link.adminName ? `${link.adminName}, from the Overhype.me team,` : "Someone from the Overhype.me team";
  return (
    <Frame title="Look at your account?">
      <p>{who} would like to see your account the way you see it, to help with a question or problem.</p>
      <ul className="list-disc pl-5 space-y-1 text-sm">
        <li>They can look for 24 hours from when you allow it: your pages, your pictures and memes, your credits and your membership.</li>
        <li>They can't change anything, post, buy, or see your password.</li>
        <li>You can stop it at any time with the link in the email we send when you allow it.</li>
      </ul>
      <p className="text-sm text-muted-foreground">This request ends on {when(link.requestExpiresAt)}. If you don't press Allow, nothing happens.</p>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button onClick={act} disabled={busy} data-testid="support-allow">{busy ? <BusyLabel>Allowing</BusyLabel> : "Allow for 24 hours"}</Button>
    </Frame>
  );
}

export function SupportAccessStop() {
  const { link, busy, error, act } = useLink("stop");
  const doneRef = useRef<HTMLDivElement>(null);
  useFocusWhenLost(doneRef, link.state === "stopped");
  if (link.state === "loading") return <Frame title="Stop access"><p aria-busy="true">Loading</p></Frame>;
  if (link.state === "failed") return <Frame title="Stop access"><p role="alert">We couldn't load this. Reload the page to try again.</p></Frame>;
  if (link.state === "stopped") {
    return <Frame title="Stopped"><div ref={doneRef} tabIndex={-1} data-testid="support-stopped"><p>Done. Nobody from the Overhype.me team can look at your account now, and anyone who was looking has been taken out.</p></div></Frame>;
  }
  if (link.state === "used") return <Frame title="Already stopped"><p>You've already stopped this. Nobody from the team can look at your account under it.</p></Frame>;
  if (link.state !== "active") return <Frame title="This link has ended"><p>The access this link stops has already ended, so nobody can look at your account under it. Nothing was changed.</p></Frame>;
  return (
    <Frame title="Stop access">
      <p>The Overhype.me team can look at your account, without changing anything, until {when(link.accessExpiresAt)}.</p>
      <p>Stop it now? Anyone looking is taken out at once.</p>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button variant="danger" onClick={act} disabled={busy} data-testid="support-stop">{busy ? <BusyLabel>Stopping</BusyLabel> : "Stop access now"}</Button>
    </Frame>
  );
}
