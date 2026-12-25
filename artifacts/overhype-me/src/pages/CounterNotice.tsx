/**
 * @purpose A copyright counter-notice (launch Phase 9, increment 3): reached only by the link in the removal email, whose token rides in the URL fragment so no request line or log carries it. Works signed in or out, a suspended account included. Shows which removal it answers (never who complained), and asks for every element the published Copyright Policy lists, in its words.
 * @subsystem community
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useFocusWhenLost } from "@/lib/dialogFocus";
import { Link } from "wouter";
import { Scale } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { tokenFromHash } from "@/lib/linkToken";
import { useWriting } from "@/hooks/use-writing";
import { useHeldLinkToken } from "@/hooks/use-held-link-token";
import { WritingElsewhereNote } from "@/components/upgrade/WritingElsewhereNote";
import { failureCopy, failureOf } from "@/lib/failure-copy";

/** Phase 17, increment 1: worded here and by the failure-copy table, never by the server's own text. */
const COUNTER_NOTICE_FAILED = {
  fallback: "It couldn't be sent. Check each answer, then try again.",
  // The answer the server names, in this form's own words (Codex, PR #1846 round 1).
  fields: {
    material: "Say what was removed and where it appeared.",
    name: "Check your full name.",
    address: "Check your postal address: it needs to be complete.",
    phone: "Check your telephone number.",
    email: "Check your email address.",
    signature: "Type your full name as your signature.",
    mistake: "Tick all three statements: a counter-notice needs each of them.",
    jurisdiction: "Tick all three statements: a counter-notice needs each of them.",
    service: "Tick all three statements: a counter-notice needs each of them.",
    token: "This link doesn't name a notice. Use the link in your email exactly as it was sent.",
  },
  codes: {
    "status:404": "This link doesn't name a notice. Use the link in your email exactly as it was sent.",
    "status:409": "This notice can't take a counter-notice: nothing was removed under it, or it has already been restored.",
  },
};

interface Context {
  reference: string;
  kind: "overhype" | "ai_image" | "photo" | "fact" | "comment";
  removedOn: string | null;
  what: string | null;
  work: string | null;
  open: boolean;
}

const NOUN = { overhype: "Overhype", ai_image: "AI Image", photo: "photo", fact: "fact", comment: "comment" } as const;

/** The counter-notice's statements, in the published Copyright Policy's words (docs/legal/copyright.md). */
export const COUNTER_MISTAKE = "Under penalty of perjury, I have a good-faith belief that the material was removed as a result of mistake or misidentification.";
export const COUNTER_JURISDICTION = "I consent to the jurisdiction of the federal district court for my address (or, if I am outside the United States, any district in which Overhype.me may be found).";
export const COUNTER_SERVICE = "I will accept service of process from the person who sent the original notice or that person's agent.";

/** The fragment token's reader, shared with the other emailed-link pages; exported here for this page's tests. */
export { tokenFromHash };

export default function CounterNotice() {
  // The emailed link's token, or, back from Pricing or signing in, the one this tab held meanwhile.
  const [fromLink] = useState(() => tokenFromHash(window.location.hash));
  const token = useHeldLinkToken("counter-notice", fromLink);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [lookup, setLookup] = useState<"loading" | "none" | "failed" | "ready">("loading");
  const [f, setF] = useState({ name: "", email: "", address: "", phone: "", signature: "", material: "" });
  const [mistake, setMistake] = useState(false);
  const [jurisdiction, setJurisdiction] = useState(false);
  const [service, setService] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // The receipt replaces the form, so focus moves to it (Issue #1596).
  const doneRef = useRef<HTMLDivElement>(null);
  useFocusWhenLost(doneRef, done);

  useEffect(() => {
    if (token === undefined) return;
    if (!token) { setLookup("none"); return; }
    setLookup("loading");
    fetch("/api/copyright/counter-notice/lookup", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
      .then(async (r) => {
        if (r.status === 404) { setLookup("none"); return; }
        if (!r.ok) { setLookup("failed"); return; }
        const c = (await r.json()) as Context;
        setCtx(c);
        setF((x) => ({ ...x, material: c.what ?? "" }));
        setLookup("ready");
      })
      .catch(() => setLookup("failed"));
  }, [token]);

  // Kept in this tab against this notice, once it has been looked up again: another notice never inherits it.
  const writing = useWriting({
    form: `counter-notice.${ctx?.reference ?? ""}`,
    value: { f, mistake, jurisdiction, service },
    ready: lookup === "ready",
    enabled: !done,
    isEmpty: (v) => v.f.material === (ctx?.what ?? "") && !v.mistake && !v.jurisdiction && !v.service
      && [v.f.name, v.f.email, v.f.address, v.f.phone, v.f.signature].every((t) => !t),
    onRestore: (v) => { setF(v.f); setMistake(v.mistake); setJurisdiction(v.jurisdiction); setService(v.service); },
  });

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!mistake || !jurisdiction || !service) { setError("Tick all three statements: a counter-notice needs each of them."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/copyright/counter-notice", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...f, mistake, jurisdiction, service }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) { setError("Too many tries from here. Please try again later."); return; }
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), COUNTER_NOTICE_FAILED)); return; }
      writing.clear();
      setDone(true);
    } catch (err) {
      setError(failureCopy(err, COUNTER_NOTICE_FAILED));
    } finally {
      setBusy(false);
    }
  }

  const wrap = (body: React.ReactNode) => (
    <Layout><div className="max-w-xl mx-auto px-4 py-12 space-y-4">{body}</div></Layout>
  );

  if (lookup === "loading") return wrap(<p className="text-muted-foreground" aria-busy="true"><BusyLabel>Loading…</BusyLabel></p>);
  if (lookup === "failed") return wrap(<p role="alert">This page could not be loaded. Check your connection and reload it.</p>);
  if (lookup === "none" || !ctx) {
    return wrap(<>
      <h1 className="text-2xl font-display font-bold uppercase">Counter-notice</h1>
      <WritingElsewhereNote ifClosed="If that tab is closed, open the link in our email again." />
      <p>This link doesn't name a removal. Open the link in the email we sent you exactly as it was sent, or write to our agent as our <Link href="/copyright" className="underline">Copyright Policy</Link> explains.</p>
    </>);
  }
  if (done) {
    return wrap(<div ref={doneRef} data-testid="counter-done" className="space-y-3">
      <h1 className="text-2xl font-display font-bold uppercase">Received</h1>
      <p>We've received your counter-notice about copyright notice {ctx.reference}. We'll check it and email you at {f.email}. If we accept it, we send it to the person who sent the notice, and restore your {NOUN[ctx.kind]} between 10 and 14 business days after today, unless they tell us they have filed a court action.</p>
    </div>);
  }
  if (!ctx.open) {
    return wrap(<>
      <h1 className="text-2xl font-display font-bold uppercase">Counter-notice</h1>
      <p>Copyright notice {ctx.reference} is no longer open to a counter-notice: the {NOUN[ctx.kind]} was not removed under it, or it has already been restored.</p>
    </>);
  }

  return (
    <Layout>
      <form onSubmit={submit} className="max-w-xl mx-auto px-4 py-12 space-y-5" noValidate>
        <div className="space-y-2">
          <h1 className="text-2xl font-display font-bold uppercase flex items-center gap-2"><Scale className="w-6 h-6" />Counter-notice</h1>
          <p className="text-sm">
            We removed your {NOUN[ctx.kind]} under copyright notice {ctx.reference}{ctx.removedOn ? ` on ${new Date(ctx.removedOn).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` : ""}.
            {ctx.work ? ` The notice says it copies: ${ctx.work}` : ""}
          </p>
          <p className="text-sm text-muted-foreground">
            Send this only if you believe it was removed by mistake or misidentification. It is made under penalty of perjury, and we send it, with your name and contact details, to the person who sent the notice. See our <Link href="/copyright" className="underline">Copyright Policy</Link>.
          </p>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium">The material that was removed, and where it appeared</span>
          <Textarea value={f.material} onChange={set("material")} rows={3} maxLength={2000} />
        </label>
        <label className="block space-y-1"><span className="text-sm font-medium">Your full name</span><Input value={f.name} onChange={set("name")} autoComplete="name" /></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Your postal address</span><Textarea value={f.address} onChange={set("address")} rows={2} maxLength={500} autoComplete="street-address" /></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Your telephone number</span><Input type="tel" value={f.phone} onChange={set("phone")} maxLength={40} autoComplete="tel" /></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Your email (we'll tell you what happens)</span><Input type="email" value={f.email} onChange={set("email")} autoComplete="email" /></label>

        <div className="space-y-2 rounded-sm border-2 border-border p-4">
          {([[mistake, setMistake, COUNTER_MISTAKE], [jurisdiction, setJurisdiction, COUNTER_JURISDICTION], [service, setService, COUNTER_SERVICE]] as const).map(([v, setV, text]) => (
            <label key={text} className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={v} onChange={(e) => setV(e.target.checked)} className="mt-1" />
              <span>{text}</span>
            </label>
          ))}
          <label className="block space-y-1"><span className="text-sm font-medium">Signature: type your full name</span><Input value={f.signature} onChange={set("signature")} /></label>
        </div>

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" variant="outlinePrimary" disabled={busy} data-testid="counter-submit">{busy ? <BusyLabel>Sending…</BusyLabel> : "Send counter-notice"}</Button>
      </form>
    </Layout>
  );
}
