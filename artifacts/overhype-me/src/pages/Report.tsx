/**
 * @purpose Report something (launch Phase 9, increments 2 and 3; a copyright notice asks for the postal address and telephone the published policy lists): one page for every report, reachable from the footer by anyone. A signed-in member can report spam, harassment or hate, sexual or violent content, or something else; anyone, signed in or not, can report something involving a minor, a picture of themselves (or about them) without permission, or copyright, each with the statements the law and our published policy require. The item is named by its link; `?link=` prefills it, and `?category=` the category (the Report control on each item sends its legal reports here, Issue #1634).
 * @subsystem community
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useFocusWhenLost } from "@/lib/dialogFocus";
import { Link, useSearch } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Flag } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { Turnstile, type TurnstileHandle } from "@/components/ui/Turnstile";
import { parseReportLink, reportDetailsLimit, type ReportTarget } from "@/lib/reportLink";
import { LEGAL_CATEGORIES, REPORT_CATEGORIES, isLegalCategory, type ReportCategory } from "@/lib/reportCategories";
import { loginHrefHere } from "@/lib/safe-return-to";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useWriting } from "@/hooks/use-writing";
import { WritingElsewhereNote } from "@/components/upgrade/WritingElsewhereNote";
import { failureCopy, failureOf } from "@/lib/failure-copy";

/** Phase 17, increment 1: a refused report names the answer to correct, in this form's own words (Codex, PR #1846 round 1). */
const REPORT_FAILED = {
  fallback: "Your report could not be sent. Check each answer, then try again.",
  fields: {
    category: "Choose what this report is about.",
    details: "Shorten what you wrote.",
    name: "Check your name.",
    email: "Check your email address.",
    onBehalfOf: "Check who you're reporting on behalf of.",
    signature: "Type your full name as your signature.",
    goodFaith: "Tick the statement that you're reporting in good faith.",
    accurate: "Tick the statement that the notice is accurate.",
    work: "Say which work you say is copied.",
    address: "Check your postal address: it needs to be complete.",
    phone: "Check your telephone number.",
    intimate: "Say whether it's intimate or sexual.",
  },
};

/** The copyright statements, in the published Copyright Policy's words (docs/legal/copyright.md). */
const COPYRIGHT_GOOD_FAITH = "I have a good-faith belief that the use is not authorised by the copyright owner, its agent, or the law.";
const COPYRIGHT_ACCURATE = "The information in this notice is accurate and, under penalty of perjury, I am the owner or am authorised to act for the owner.";

export default function Report() {
  const { user, isLoading: authLoading } = useAuth();
  const search = useSearch();
  const [link, setLink] = useState(() => new URLSearchParams(search).get("link") ?? "");
  // The Report control on an item sends a legal report here with its category chosen (Issue #1634).
  // Only a legal category is taken from the address: those are open to anyone, so the
  // choice is never one this visitor cannot make.
  const [category, setCategory] = useState<ReportCategory | null>(() => {
    const c = new URLSearchParams(search).get("category");
    return isLegalCategory(c) ? c : null;
  });
  const [details, setDetails] = useState("");
  const [intimate, setIntimate] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // A signed-in member's name and email start filled in from their account, still
  // editable (David, UAT of PR #1648, step T6). Only an empty field is filled, so
  // nothing typed is overwritten when the account arrives after the page. The
  // signature is never filled: it is typed, as the statement it signs.
  // Filled once for each: a field they then clear stays cleared.
  const accountName = user ? [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.displayName?.trim() || "" : "";
  const accountEmail = user?.email?.trim() ?? "";
  const filled = useRef({ name: "", email: "" });
  useEffect(() => { if (accountName) { filled.current.name = accountName; setName((n) => n || accountName); } }, [accountName]);
  useEffect(() => { if (accountEmail) { filled.current.email = accountEmail; setEmail((e) => e || accountEmail); } }, [accountEmail]);
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [work, setWork] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [signature, setSignature] = useState("");
  const [goodFaith, setGoodFaith] = useState(false);
  const [accurate, setAccurate] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  // As on Support: nobody signed in meets the challenge unless the server asks for it after all.
  const [challenged, setChallenged] = useState(false);
  const needsCaptcha = challenged || (!authLoading && !user?.onboardingCompleted);
  const captchaRef = useRef<TurnstileHandle>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; legal: boolean } | null>(null);
  // The thank-you replaces the form, so focus moves to it (Issue #1596).
  const doneRef = useRef<HTMLDivElement>(null);
  useFocusWhenLost(doneRef, done);

  // Kept in this tab while they are on Pricing or signing in; a report opened on another item is its own. The challenge is never kept.
  const [opened] = useState(() => ({ link, category }));
  const writing = useWriting({
    form: opened.link ? `report.${opened.link}` : "report",
    value: { link, category, details, intimate, name, email, onBehalfOf, work, address, phone, signature, goodFaith, accurate },
    // The name and email as the page filled them in are nothing written.
    isEmpty: (v) => v.name === filled.current.name && v.email === filled.current.email && v.link === opened.link && v.category === opened.category && !v.intimate && !v.goodFaith && !v.accurate
      && [v.details, v.onBehalfOf, v.work, v.address, v.phone, v.signature].every((t) => !t),
    enabled: done === null,
    onRestore: (v) => {
      setLink(v.link); setCategory(v.category); setDetails(v.details); setIntimate(v.intimate); setName(v.name); setEmail(v.email); setOnBehalfOf(v.onBehalfOf);
      setWork(v.work); setAddress(v.address); setPhone(v.phone); setSignature(v.signature); setGoodFaith(v.goodFaith); setAccurate(v.accurate);
    },
  });

  const target: ReportTarget | null = parseReportLink(link);
  const legal = category !== null && LEGAL_CATEGORIES.has(category);
  const available = REPORT_CATEGORIES.filter((c) => user || !c.membersOnly);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!target) { setError("Paste the link to the Overhype, AI Image, fact or photo."); return; }
    if (!category) { setError("Choose what is wrong with it."); return; }
    // Text kept from another category can be longer than this one takes (Codex, PR #1517 round 8).
    const limit = reportDetailsLimit(category);
    if (details.trim().length > limit) { setError(`Shorten what you wrote to ${limit.toLocaleString("en-US")} characters or fewer.`); return; }
    if (legal && needsCaptcha && !captchaToken) { setError("Complete the challenge first."); return; }
    setBusy(true);
    try {
      const body = legal
        ? {
            kind: target.kind, key: target.key, category, details: details || undefined, ...(needsCaptcha ? { captchaToken } : {}),
            name: name || undefined, email: email || undefined, goodFaith,
            ...(category === "about_me" ? { intimate, onBehalfOf: onBehalfOf || undefined, signature } : {}),
            ...(category === "copyright" ? { work, signature, accurate, address, phone } : {}),
          }
        : { kind: target.kind, key: target.key, category, details: details || undefined };
      const res = await fetch(legal ? "/api/reports/legal" : "/api/reports", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { reference?: string; code?: string };
      if (res.status === 409 && data.code === "already_reported") { setError("You've already reported this. We'll look at it."); return; }
      if (res.status === 429) { setError("Too many reports from here. Please try again later."); return; }
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), REPORT_FAILED)); if (data.code === "CAPTCHA_FAILED") setChallenged(true); captchaRef.current?.reset(); setCaptchaToken(""); return; }
      writing.clear();
      setDone({ reference: data.reference ?? "", legal });
    } catch {
      setError("Your report could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Layout>
        <div ref={doneRef} className="max-w-xl mx-auto px-4 py-12 space-y-4" data-testid="report-done">
          <h1 className="text-2xl font-display font-bold uppercase">Thank you</h1>
          <p>We've received your report{done.reference ? ` (reference ${done.reference})` : ""}.</p>
          {done.legal && email
            ? <p className="text-muted-foreground">We'll email you at {email} when we've decided.</p>
            : <p className="text-muted-foreground">We review every report. You won't hear back about this one.</p>}
          <Link href="/" className="text-primary underline">Back to Overhype.me</Link>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <form onSubmit={submit} className="max-w-xl mx-auto px-4 py-12 space-y-6" noValidate>
        <div className="space-y-2">
          <h1 className="text-2xl font-display font-bold uppercase flex items-center gap-2"><Flag className="w-6 h-6" />Report something</h1>
          {!user && (
            <p className="text-sm text-muted-foreground">
              Anyone can report something involving a minor, a picture of themselves, or copyright. <Link href={loginHrefHere()} className="underline">Sign in</Link> to report anything else.
            </p>
          )}
        </div>

        <WritingElsewhereNote />
        <label className="block space-y-1">
          <span className="text-sm font-medium">Link to what you're reporting</span>
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://overhype.me/o/…" aria-invalid={link !== "" && !target} />
          {link !== "" && !target && <span className="text-xs text-destructive">That isn't a link to an Overhype, AI Image, fact or photo here.</span>}
        </label>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">What's wrong with it?</legend>
          {available.map((c) => (
            <label key={c.id} className="flex items-start gap-2 text-sm">
              <input type="radio" name="category" value={c.id} checked={category === c.id} onChange={() => setCategory(c.id)} className="mt-1" />
              <span>{c.label}</span>
            </label>
          ))}
        </fieldset>

        {category === "about_me" && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={intimate} onChange={(e) => setIntimate(e.target.checked)} className="mt-1" />
            <span>It's intimate or sexual. <span className="text-muted-foreground">We hide it at once and decide within 48 hours.</span></span>
          </label>
        )}

        <label className="block space-y-1">
          <span className="text-sm font-medium">Anything we should know {category === "copyright" ? "(where the original is)" : "(optional)"}</span>
          <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={reportDetailsLimit(category)} rows={4} />
        </label>

        {legal && (
          <div className="space-y-4 rounded-sm border-2 border-border p-4">
            <label className="block space-y-1">
              <span className="text-sm font-medium">Your name{category === "minor" ? " (optional)" : ""}</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">Your email{category === "minor" ? " (optional; we'll tell you the outcome)" : " (we'll tell you the outcome)"}</span>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
            {category === "about_me" && (
              <label className="block space-y-1">
                <span className="text-sm font-medium">If you're reporting for someone else, who (optional)</span>
                <Input value={onBehalfOf} onChange={(e) => setOnBehalfOf(e.target.value)} />
              </label>
            )}
            {category === "copyright" && (
              <>
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Your postal address</span>
                  <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} maxLength={500} autoComplete="street-address" />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Your telephone number</span>
                  <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} autoComplete="tel" />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-medium">The work you say is copied</span>
                  <Textarea value={work} onChange={(e) => setWork(e.target.value)} rows={3} maxLength={2000} />
                </label>
              </>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={goodFaith} onChange={(e) => setGoodFaith(e.target.checked)} className="mt-1" />
              <span>
                {category === "copyright"
                  ? COPYRIGHT_GOOD_FAITH
                  : category === "about_me"
                    ? "I believe in good faith that this shows me, or the person I act for, without permission, and what I've said is true."
                    : "I believe in good faith that this involves a minor, and what I've said is true."}
              </span>
            </label>
            {category === "copyright" && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={accurate} onChange={(e) => setAccurate(e.target.checked)} className="mt-1" />
                <span>{COPYRIGHT_ACCURATE}</span>
              </label>
            )}
            {(category === "about_me" || category === "copyright") && (
              <label className="block space-y-1">
                <span className="text-sm font-medium">Signature: type your full name</span>
                <Input value={signature} onChange={(e) => setSignature(e.target.value)} />
              </label>
            )}
            {needsCaptcha && <Turnstile ref={captchaRef} theme="dark" onVerify={setCaptchaToken} onExpire={() => setCaptchaToken("")} />}
          </div>
        )}

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" disabled={busy || !category || !target} data-testid="report-submit">
          {busy ? <BusyLabel>Sending…</BusyLabel> : "Send report"}
        </Button>
      </form>
    </Layout>
  );
}
