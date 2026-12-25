/**
 * @purpose Admin → Reports → Copyright (launch Phase 9, increment 3): every copyright notice with when it truly arrived, where it stands, the poster's strike and strike standing ("third strike" at three in twelve months, for David to act on), and its counter-notices — accept (sends it to the complainant and schedules restoration 10 to 14 business days after it arrived), reject, record it sent by post, or record a court action, which cancels the restoration. David can enter a notice or a counter-notice that came by email or post, with the date it arrived. Nothing here deletes anything.
 * @subsystem community
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { CalendarClock, Gavel, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmedAction, KIND, ThirdStrike, post, type Kind, type StrikeStanding } from "@/components/admin/reportControls";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useFocusWhenLost, useRevealFocus } from "@/lib/dialogFocus";

interface Counter {
  id: number;
  receivedAt: string;
  channel: "form" | "email" | "post";
  name: string | null; email: string | null; address: string | null; phone: string | null; signature: string | null;
  material: string | null;
  status: "received" | "accepted" | "rejected";
  decidedAt: string | null;
  decisionNote: string | null;
  forwardedAt: string | null;
  forwardedHow: "email" | "post" | null;
  restoreAfter: string | null;
  restoreBy: string | null;
  courtActionAt: string | null;
  courtActionNote: string | null;
  restoredAt: string | null;
  restoreNote: string | null;
}

interface Notice {
  id: number;
  reportId: number;
  reference: string;
  receivedAt: string;
  channel: "form" | "email" | "post";
  enteredByAdmin: boolean;
  targetKind: Kind;
  existed: boolean;
  preview: { text: string | null; slug: string | null } | null;
  complainant: { name: string | null; email: string | null; address: string | null; phone: string | null };
  work: string | null;
  signature: string | null;
  status: "awaiting" | "accepted" | "rejected";
  decidedAt: string | null;
  strike: { struckAt: string; voidedAt: string | null } | null;
  owner: ({ id: string } & StrikeStanding) | null;
  counterNotices: Counter[];
}

const CHANNEL = { form: "the form", email: "email", post: "post" } as const;
const STATUS = { awaiting: "Waiting for you (on the Waiting tab)", accepted: "Accepted: removed", rejected: "Rejected: left up" } as const;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", year: "numeric" });
/** `restoreBy` is midnight after the window's last day. */
const lastDay = (iso: string) => day(new Date(new Date(iso).getTime() - 3_600_000).toISOString());

function CounterCard({ c, onDone }: { c: Counter; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const run = (path: string) => async (note: string) => {
    const { ok, data } = await post(`/api/admin/copyright/counter-notices/${c.id}/${path}`, { note: note || undefined });
    if (ok) onDone(); else setError(String(data.error ?? "That failed."));
  };
  const scheduled = c.status === "accepted" && !c.restoredAt && !c.courtActionAt;
  return (
    <div className="rounded-sm border border-border p-2 space-y-2 text-xs" data-testid="counter-card">
      <p className="font-bold">Counter-notice · arrived {day(c.receivedAt)} by {CHANNEL[c.channel]}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        <dt className="text-muted-foreground">From</dt><dd>{c.name ?? "(cleared)"}{c.email ? ` (${c.email})` : ""}</dd>
        <dt className="text-muted-foreground">Address</dt><dd>{c.address ?? "—"}</dd>
        <dt className="text-muted-foreground">Telephone</dt><dd>{c.phone ?? "—"}</dd>
        <dt className="text-muted-foreground">Signature</dt><dd>{c.signature ?? "—"}</dd>
        <dt className="text-muted-foreground">Material</dt><dd>{c.material ?? "—"}</dd>
      </dl>
      {c.status === "received" && (
        <div className="flex flex-wrap gap-2">
          <ConfirmedAction label="Accept: send on and schedule" variant="primary" testId={`counter-accept-${c.id}`}
            confirmText="Accept only a counter-notice with a signature, the material, the perjury statement, name, address and telephone, and consent to the court and to service. It is emailed to the complainant (or you post it), and the material comes back 10 to 14 business days after it arrived unless they report a court action. Restoring removes the strike."
            onRun={run("accept")} />
          <ConfirmedAction label="Reject" testId={`counter-reject-${c.id}`}
            confirmText="Nothing is scheduled. The sender is emailed that it could not be accepted, with your note as the reason."
            onRun={run("reject")} />
        </div>
      )}
      {c.status === "rejected" && <p className="text-muted-foreground">Rejected {c.decidedAt ? day(c.decidedAt) : ""}{c.decisionNote ? `: ${c.decisionNote}` : ""}</p>}
      {c.status === "accepted" && (
        <>
          {c.forwardedAt
            ? <p className="flex items-center gap-1"><Mail className="w-3 h-3" />Sent to the complainant by {c.forwardedHow} on {day(c.forwardedAt)}</p>
            : (
              <div className="space-y-1">
                <p className="font-bold text-destructive">The complainant left no email: post them a copy of this counter-notice, then record it.</p>
                <ConfirmedAction label="Record it sent by post" testId={`counter-posted-${c.id}`} confirmText="Records that you posted the counter-notice to the complainant today." onRun={run("posted")} />
              </div>
            )}
          {c.restoreAfter && c.restoreBy && scheduled && (
            <p className="flex items-center gap-1"><CalendarClock className="w-3 h-3" />Restores automatically from {day(c.restoreAfter)}, by {lastDay(c.restoreBy)} at the latest</p>
          )}
          {c.courtActionAt && <p className="flex items-center gap-1"><Gavel className="w-3 h-3" />Court action reported {day(c.courtActionAt)}: restoration cancelled{c.courtActionNote ? ` (${c.courtActionNote})` : ""}</p>}
          {c.restoredAt && <p>Restored {day(c.restoredAt)}; strike removed.{c.restoreNote ? ` ${c.restoreNote}` : ""}</p>}
          {scheduled && (
            <ConfirmedAction label="Court action reported" variant="danger" testId={`counter-court-${c.id}`}
              confirmText="The complainant says they filed a court action to stop the infringement. The restoration is cancelled and the strike stays. Say who filed and where in the note (required)."
              onRun={run("court-action")} />
          )}
        </>
      )}
      {error && <p className="text-destructive" role="alert">{error}</p>}
    </div>
  );
}

/** A counter-notice that came by email or post, with the date it arrived. */
function EnterCounter({ noticeId, onDone }: { noticeId: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ channel: "email", receivedAt: "", name: "", email: "", address: "", phone: "", signature: "", material: "" });
  const [error, setError] = useState<string | null>(null);
  const { panel, opener } = useRevealFocus<HTMLFormElement>(open);
  if (!open) return <Button ref={opener} size="sm" variant="outline" onClick={() => setOpen(true)}>Enter a counter-notice that came by email or post</Button>;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { ok, data } = await post(`/api/admin/copyright/notices/${noticeId}/counter-notices`, { ...f, email: f.email || undefined });
    if (ok) { setOpen(false); onDone(); } else setError(String(data.error ?? "It could not be recorded."));
  }
  return (
    <form ref={panel} onSubmit={submit} className="rounded-sm border border-border p-2 space-y-2 text-xs">
      <Fields f={f} set={set} who="sender" />
      <label className="block space-y-1"><span>The material, as they identify it</span><Textarea value={f.material} onChange={set("material")} rows={2} /></label>
      <p className="text-muted-foreground">Record it only if it has the perjury statement and the consent to the court and to service, in their words.</p>
      {error && <p className="text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2"><Button size="sm" type="submit">Record it</Button><Button size="sm" variant="outline" type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

function Fields<T extends { channel: string; receivedAt: string; name: string; email: string; address: string; phone: string; signature: string }>(
  { f, set, who }: { f: T; set: (k: keyof T) => (e: { target: { value: string } }) => void; who: string },
) {
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <label className="space-y-1"><span className="block">It came by</span>
          <select value={f.channel} onChange={set("channel")} className="h-9 rounded-sm border border-border bg-background px-2">
            <option value="email">Email</option><option value="post">Post</option>
          </select>
        </label>
        <label className="space-y-1"><span className="block">The date it arrived</span><Input type="date" value={f.receivedAt} onChange={set("receivedAt")} required /></label>
      </div>
      <label className="block space-y-1"><span>The {who}'s name</span><Input value={f.name} onChange={set("name")} required /></label>
      <label className="block space-y-1"><span>Their email (if they gave one)</span><Input type="email" value={f.email} onChange={set("email")} /></label>
      <label className="block space-y-1"><span>Their postal address</span><Textarea value={f.address} onChange={set("address")} rows={2} required /></label>
      <label className="block space-y-1"><span>Their telephone</span><Input value={f.phone} onChange={set("phone")} /></label>
      <label className="block space-y-1"><span>Their signature, as written</span><Input value={f.signature} onChange={set("signature")} required /></label>
    </>
  );
}

/** A notice that came by email or post. */
function EnterNotice({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ kind: "overhype", key: "", channel: "email", receivedAt: "", name: "", email: "", address: "", phone: "", signature: "", work: "" });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { panel, opener } = useRevealFocus<HTMLFormElement>(open);
  if (!open) return <Button ref={opener} size="sm" variant="outline" onClick={() => { setOpen(true); setDone(null); }}>Enter a notice that came by email or post</Button>;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { ok, data } = await post("/api/admin/copyright/notices", { ...f, email: f.email || undefined, phone: f.phone || undefined });
    if (ok) { setOpen(false); setDone(String(data.reference ?? "")); onDone(); } else setError(String(data.error ?? "It could not be recorded."));
  }
  return (
    <form ref={panel} onSubmit={submit} className="rounded-sm border border-border p-3 space-y-2 text-xs" data-testid="enter-notice">
      <p className="font-bold">A copyright notice that came by email or post</p>
      <div className="flex flex-wrap gap-2">
        <label className="space-y-1"><span className="block">What it names</span>
          <select value={f.kind} onChange={set("kind")} className="h-9 rounded-sm border border-border bg-background px-2">
            {(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
          </select>
        </label>
        <label className="space-y-1 grow"><span className="block">Its address: the part after /o/ or /i/, the photo's path, or the fact or comment number</span><Input value={f.key} onChange={set("key")} required /></label>
      </div>
      <Fields f={f} set={set} who="complainant" />
      <label className="block space-y-1"><span>The work they say is copied</span><Textarea value={f.work} onChange={set("work")} rows={2} required /></label>
      <p className="text-muted-foreground">Enter it only if it has both statements the Copyright Policy lists, in their words. It then waits on the Waiting tab, like a notice from the form, for you to accept or reject.</p>
      {error && <p className="text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2"><Button size="sm" type="submit">Record the notice</Button><Button size="sm" variant="outline" type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

function itemLink(n: Notice): string | null {
  if (!n.preview?.slug) return null;
  if (n.targetKind === "overhype") return `/o/${n.preview.slug}`;
  if (n.targetKind === "ai_image") return `/i/${n.preview.slug}`;
  return null;
}

export function CopyrightNotices() {
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const [failed, setFailed] = useState(false);
  /** The first `n` pages, newest first: after an action, every page already open is read again. */
  const load = useCallback(async (n: number) => {
    setFailed(false);
    try {
      const all: Notice[] = [];
      let before: string | null = null;
      for (let i = 0; i < n; i++) {
        const r = await fetch(`/api/admin/copyright${before ? `?before=${encodeURIComponent(before)}` : ""}`, { credentials: "include" });
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { notices: Notice[]; nextBefore: string | null };
        all.push(...d.notices);
        before = d.nextBefore;
        if (!before) break;
      }
      setNotices(all);
      setNextBefore(before);
    } catch {
      setFailed(true);
    }
  }, []);
  const acted = useRef(false);
  const reload = useCallback(() => { acted.current = true; void load(pages); }, [load, pages]);
  useEffect(() => { void load(1); }, [load]);
  // After an action, a control that had focus can leave its card: the list then takes focus (Issue #1618).
  const root = useRef<HTMLDivElement>(null);
  useFocusWhenLost(root, acted.current ? notices : null);

  return (
    <div ref={root} className="space-y-4" data-testid="copyright-notices">
      <EnterNotice onDone={reload} />
      {failed && <div className="text-sm text-destructive" role="alert">The notices could not be loaded. <Button size="sm" variant="outline" onClick={reload}>Try again</Button></div>}
      {!failed && notices === null && <p className="text-sm text-muted-foreground" aria-busy="true"><BusyLabel>Loading notices…</BusyLabel></p>}
      {notices?.length === 0 && <p className="text-sm text-muted-foreground">No copyright notices yet.</p>}
      {notices?.map((n) => {
        const link = itemLink(n);
        return (
          <div key={n.id} className="rounded-sm border border-border p-3 space-y-2" data-testid="notice-card">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">Copyright notice {n.reference}</span>
              <span className="text-xs text-muted-foreground">{KIND[n.targetKind]} · arrived {day(n.receivedAt)} by {CHANNEL[n.channel]}{n.enteredByAdmin ? " (entered by hand)" : ""}</span>
            </div>
            <p className="text-xs font-bold">{STATUS[n.status]}{n.decidedAt && n.status !== "awaiting" ? ` ${day(n.decidedAt)}` : ""}</p>
            {!n.existed && <p className="text-xs text-muted-foreground">Nothing by that address existed when it arrived.</p>}
            {n.preview?.text && <blockquote className="border-l-2 border-border pl-2 text-sm whitespace-pre-wrap">{n.preview.text}</blockquote>}
            {link && <Link href={link} className="text-xs text-primary underline">Where it was shown</Link>}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
              <dt className="text-muted-foreground">Complainant</dt><dd>{n.complainant.name ?? "(cleared)"}{n.complainant.email ? ` (${n.complainant.email})` : ""}</dd>
              <dt className="text-muted-foreground">Address</dt><dd>{n.complainant.address ?? "—"}</dd>
              <dt className="text-muted-foreground">Telephone</dt><dd>{n.complainant.phone ?? "—"}</dd>
              <dt className="text-muted-foreground">Work</dt><dd>{n.work ?? "—"}</dd>
              <dt className="text-muted-foreground">Signature</dt><dd>{n.signature ?? "—"}</dd>
            </dl>
            {n.strike && <p className="text-xs">{n.strike.voidedAt ? `Strike removed ${day(n.strike.voidedAt)}` : `Strike recorded ${day(n.strike.struckAt)}`}</p>}
            {n.owner && <ThirdStrike ownerId={n.owner.id} standing={n.owner} />}
            {n.counterNotices.map((c) => <CounterCard key={c.id} c={c} onDone={reload} />)}
            {n.status === "accepted" && !n.counterNotices.some((c) => c.restoredAt) && <EnterCounter noticeId={n.id} onDone={reload} />}
          </div>
        );
      })}
      {nextBefore && (
        <Button size="sm" variant="outline" data-testid="older-notices"
          onClick={() => { const n = pages + 1; setPages(n); void load(n); }}>
          Show older notices
        </Button>
      )}
    </div>
  );
}
