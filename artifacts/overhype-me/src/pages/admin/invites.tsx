/**
 * @purpose The Invites screen (launch Phase 13, increment 4; Q8: 1): send one emailed, single-use invite per person, each with a first name, last name and address (#1600), from three fields or a pasted list; admit an account registered before the invite gate (issue #1828), which sends nothing; see every invite's state in words with its sent-or-admitted, opened and joined dates and the address it joined as; resend or revoke.
 * @subsystem admin-console
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { INVITEE_BATCH_MAX as SEED_INVITE_BATCH_MAX, parseInviteeList, type Invitee } from "@workspace/api-zod";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { ResponsiveTable, type ResponsiveColumn } from "@/components/admin/ResponsiveTable";
import { Button } from "@/components/ui/Button";
import { Loader2, RefreshCw } from "lucide-react";
import { readError } from "@/components/admin/readError";
import {
  type InviteRow,
  ADMIT_CONNECTION_LOST,
  admittedWords,
  type SendResultRow,
  canResend,
  canRevoke,
  inviteStateWords,
  inviteeNameWords,
  resendNeedsNames,
  sendOutcomeWords,
  stayInBox,
  sendSummary,
  shortDate,
} from "./invitesModel";

// A typed alias, not an inline JSX generic (see emailQueue.tsx: the dev
// plugin breaks `<ResponsiveTable<T>`).
const InvitesTable = ResponsiveTable<InviteRow>;

interface SendEntry {
  invitee: Invitee;
  /** The pasted line this person came from; null for the three single-person fields. */
  line: string | null;
}

const fieldClass = "w-full rounded-md border border-border bg-background p-2 text-sm";

function SendForm({ onSent }: { onSent: () => void }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [list, setList] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Array<SendResultRow & { name: string }> | null>(null);

  const lines = useMemo(() => parseInviteeList(list), [list]);
  const unreadable = lines.filter((l) => l.invitee == null);
  const oneStarted = [firstName, lastName, email].some((v) => v.trim() !== "");
  const oneComplete = [firstName, lastName, email].every((v) => v.trim() !== "");
  const entries: SendEntry[] = [
    ...(oneComplete ? [{ invitee: { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() }, line: null }] : []),
    ...lines.flatMap((l) => (l.invitee ? [{ invitee: l.invitee, line: l.line }] : [])),
  ];
  const tooMany = entries.length > SEED_INVITE_BATCH_MAX;
  const blocked = sending || entries.length === 0 || (oneStarted && !oneComplete) || tooMany;

  const send = async () => {
    setSending(true);
    setError(null);
    setResults(null);
    try {
      const r = await fetch("/api/admin/invites", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ people: entries.map((e) => e.invitee) }),
      });
      if (!r.ok) { setError(await readError(r)); return; }
      const body = (await r.json()) as { results: SendResultRow[] };
      // Results come back one per person, in the order sent.
      setResults(body.results.map((x, i) => ({ ...x, name: entries[i] ? `${entries[i].invitee.firstName} ${entries[i].invitee.lastName}` : "" })));
      const retry = new Set(entries.filter((_, i) => body.results[i] && stayInBox(body.results[i].outcome)));
      const single = entries.find((e) => e.line == null);
      if (single && !retry.has(single)) { setFirstName(""); setLastName(""); setEmail(""); }
      // What wasn't sent stays in the box to be corrected: unreadable lines, and people the server could not send.
      setList([...unreadable.map((l) => l.line), ...entries.filter((e) => e.line != null && retry.has(e)).map((e) => e.line!)].join("\n"));
      onSent();
    } catch {
      setError("The invites could not be sent: the connection failed. Nothing you can see below was changed by this attempt; try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="bg-card border border-border rounded-lg p-4 sm:p-5 mb-5" data-testid="invites-send">
      <h2 className="font-display uppercase tracking-wide text-lg mb-1">Send invites</h2>
      <p className="text-sm text-muted-foreground mb-3">
        Every invite needs a first name, a last name and an email address. The email greets them by first name, and the names fill in their sign-up form. Each person gets their own email with a link that works once.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
        <label className="text-xs text-muted-foreground">
          First name
          <input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={400} autoComplete="off" className={fieldClass} data-testid="invites-first-name" />
        </label>
        <label className="text-xs text-muted-foreground">
          Last name
          <input value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={400} autoComplete="off" className={fieldClass} data-testid="invites-last-name" />
        </label>
        <label className="text-xs text-muted-foreground">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} autoComplete="off" className={`${fieldClass} font-mono`} data-testid="invites-email" />
        </label>
      </div>
      {oneStarted && !oneComplete && (
        <p className="text-xs text-destructive mb-3" role="status">Fill in all three: first name, last name and email.</p>
      )}
      <label className="block text-xs text-muted-foreground mb-1" htmlFor="invites-people">
        Or a list of up to {SEED_INVITE_BATCH_MAX} people, one per line as first name, last name, email. Rows copied from a spreadsheet work too.
      </label>
      <textarea
        id="invites-people"
        value={list}
        onChange={(e) => setList(e.target.value)}
        rows={4}
        maxLength={64000}
        placeholder={"Sam, Lee, sam@example.com"}
        className="w-full rounded-md border border-border bg-background p-3 text-sm font-mono mb-2"
        data-testid="invites-people"
      />
      {unreadable.length > 0 && (
        <div className="text-xs text-destructive mb-2" role="status" data-testid="invites-unreadable">
          {unreadable.length === 1 ? "This line can't be read" : `These ${unreadable.length} lines can't be read`} and won't be sent; each needs a first name, a last name and an email, separated by commas or tabs:
          <ul className="font-mono mt-1">
            {unreadable.map((l, i) => <li key={i} className="break-all">{l.line}</li>)}
          </ul>
        </div>
      )}
      {tooMany && (
        <p className="text-xs text-destructive mb-2" role="status">That's {entries.length} people; send up to {SEED_INVITE_BATCH_MAX} at a time.</p>
      )}
      <Button variant="primary" onClick={send} disabled={blocked} data-testid="invites-send-button">
        {sending
          ? <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Sending…</>
          : entries.length > 1 ? `Send ${entries.length} invites` : "Send invite"}
      </Button>
      {error && <p className="text-sm text-destructive mt-3" role="alert">{error}</p>}
      {results && (
        <div className="mt-4" data-testid="invites-results">
          <p className="text-sm font-semibold mb-2">{sendSummary(results)}</p>
          <ul className="text-sm divide-y divide-border border border-border rounded-md">
            {results.map((r, i) => (
              <li key={`${r.address}-${i}`} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span className="break-all">{r.name} <span className="font-mono text-muted-foreground">{r.address}</span></span>
                <span className={r.outcome === "sent" ? "text-green-500" : stayInBox(r.outcome) ? "text-destructive" : "text-muted-foreground"}>
                  {sendOutcomeWords(r.outcome)}{r.error ? `: ${r.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
          {results.some((r) => stayInBox(r.outcome)) && (
            <p className="text-xs text-muted-foreground mt-2">The people not sent are back in the list above to correct.</p>
          )}
        </div>
      )}
    </section>
  );
}

function AdmitForm({ onAdmitted }: { onAdmitted: () => void }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const admit = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/admin/invites/admit", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: address.trim() }),
      });
      if (!r.ok) { setNote({ tone: "bad", text: await readError(r) }); return; }
      const body = (await r.json()) as { inviteId?: number };
      setNote({ tone: "ok", text: admittedWords(body.inviteId) });
      setAddress("");
      onAdmitted();
    } catch {
      setNote({ tone: "bad", text: ADMIT_CONNECTION_LOST });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-card border border-border rounded-lg p-4 sm:p-5 mb-5" data-testid="invites-admit">
      <h2 className="font-display uppercase tracking-wide text-lg mb-1">Admit an existing account</h2>
      <p className="text-sm text-muted-foreground mb-3">
        For someone who made an account before invites, and should keep it. Admitting records an invite for their account so they can take part. No email is sent, and there is no undo yet.
      </p>
      <div className="flex flex-wrap gap-2 items-center">
        <input
          type="email"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          maxLength={320}
          placeholder="name@example.com"
          aria-label="Email address of the account to admit"
          className="flex-1 min-w-0 rounded-md border border-border bg-background p-2 text-sm font-mono"
          data-testid="invites-admit-address"
        />
        <Button variant="primary" onClick={admit} disabled={busy || address.trim() === ""} data-testid="invites-admit-button">
          {busy ? <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Admitting…</> : "Admit"}
        </Button>
      </div>
      {note && (
        <p className={`text-sm mt-3 ${note.tone === "ok" ? "text-green-500" : "text-destructive"}`} role={note.tone === "bad" ? "alert" : "status"} data-testid="invites-admit-note">
          {note.text}
        </p>
      )}
    </section>
  );
}

function RowActions({ row, onChanged }: { row: InviteRow; onChanged: () => void }) {
  const [busy, setBusy] = useState<"resend" | "revoke" | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [askNames, setAskNames] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const act = async (action: "resend" | "revoke", names?: { firstName: string; lastName: string }) => {
    setBusy(action);
    setNote(null);
    try {
      const r = await fetch(`/api/admin/invites/${row.id}/${action}`, {
        method: "POST",
        credentials: "include",
        ...(names ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(names) } : {}),
      });
      if (!r.ok) {
        const body = (await r.clone().json().catch(() => null)) as { code?: string } | null;
        // An invite sent before invites had names can't be resent until it has them.
        if (action === "resend" && body?.code === "NAMES_REQUIRED") setAskNames(true);
        setNote({ tone: "bad", text: await readError(r) });
        return;
      }
      setNote({ tone: "ok", text: action === "resend" ? "Sent again with a new link." : "Revoked." });
      setAskNames(false);
      onChanged();
    } catch {
      setNote({ tone: "bad", text: "The connection failed; nothing changed. Try again." });
    } finally {
      setBusy(null);
      setConfirmRevoke(false);
    }
  };

  const resendable = canResend(row);
  const revocable = canRevoke(row);
  if (!resendable && !revocable) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {resendable && !askNames && (
        <Button variant="outline" size="sm" disabled={busy != null} onClick={() => (resendNeedsNames(row) ? setAskNames(true) : act("resend"))}>
          {busy === "resend" ? <Loader2 className="w-3 h-3 animate-spin" /> : "Resend"}
        </Button>
      )}
      {resendable && askNames && (
        <div className="flex flex-wrap items-center gap-2 w-full" data-testid="invites-resend-names">
          <span className="text-xs text-muted-foreground w-full">This invite was sent before invites had names. Give their name to resend it.</span>
          <input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={400} placeholder="First name" aria-label="First name" className="rounded-md border border-border bg-background p-1.5 text-xs" />
          <input value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={400} placeholder="Last name" aria-label="Last name" className="rounded-md border border-border bg-background p-1.5 text-xs" />
          <Button variant="outline" size="sm" disabled={busy != null || firstName.trim() === "" || lastName.trim() === ""} onClick={() => act("resend", { firstName: firstName.trim(), lastName: lastName.trim() })}>
            {busy === "resend" ? <Loader2 className="w-3 h-3 animate-spin" /> : "Resend"}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy != null} onClick={() => setAskNames(false)}>
            Cancel
          </Button>
        </div>
      )}
      {revocable && !confirmRevoke && !askNames && (
        <Button variant="outline" size="sm" disabled={busy != null} onClick={() => setConfirmRevoke(true)}>
          Revoke
        </Button>
      )}
      {revocable && confirmRevoke && (
        <>
          <Button variant="danger" size="sm" disabled={busy != null} onClick={() => act("revoke")}>
            {busy === "revoke" ? <Loader2 className="w-3 h-3 animate-spin" /> : "Confirm revoke"}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy != null} onClick={() => setConfirmRevoke(false)}>
            Keep it
          </Button>
        </>
      )}
      {note && <span className={`text-xs ${note.tone === "ok" ? "text-green-500" : "text-destructive"}`} role="status">{note.text}</span>}
    </div>
  );
}

export default function AdminInvites() {
  const [rows, setRows] = useState<InviteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/admin/invites", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(await readError(r));
        return (await r.json()) as { invites: InviteRow[] };
      })
      .then((b) => { setRows(b.invites); setError(null); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => { load(); }, [load]);

  const columns: ResponsiveColumn<InviteRow>[] = [
    { key: "name", header: "Name", cell: (r) => <span className="break-words">{inviteeNameWords(r)}</span> },
    { key: "email", header: "Invited", cell: (r) => <span className="font-mono break-all">{r.email ?? "(address deleted)"}</span> },
    { key: "state", header: "State", cell: (r) => inviteStateWords(r) },
    { key: "joinedAs", header: "Joined as", cell: (r) => <span className="font-mono break-all">{r.joinedEmail ?? "—"}</span> },
    { key: "sent", header: "Sent or admitted", cell: (r) => shortDate(r.sentAt) },
    { key: "opened", header: "Opened", cell: (r) => shortDate(r.openedAt), mobileSecondary: true },
    { key: "joined", header: "Joined", cell: (r) => shortDate(r.joinedAt), mobileSecondary: true },
    { key: "actions", header: "", cell: (r) => <RowActions row={r} onChanged={load} />, hideOnMobile: true },
  ];

  return (
    <AdminLayout title="Invites">
      <SendForm onSent={load} />
      <AdmitForm onAdmitted={load} />
      <section className="bg-card border border-border rounded-lg p-4 sm:p-5 mb-5" data-testid="invites-list">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 className="font-display uppercase tracking-wide text-lg">Every invite</h2>
          <button onClick={load} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
        {error && (
          <p className="text-sm text-destructive mb-3" role="alert">
            Couldn't load the invites ({error}).{rows ? " Showing the last list read." : ""}
          </p>
        )}
        {!rows && !error && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
        {rows && (
          <InvitesTable
            columns={columns}
            rows={rows}
            getKey={(r) => r.id}
            mobilePrimary={(r) => (
              <div>
                <div className="text-sm font-semibold break-words">{inviteeNameWords(r)}</div>
                <div className="font-mono text-sm break-all">{r.email ?? "(address deleted)"}</div>
                <div className="text-xs text-muted-foreground">{inviteStateWords(r)}</div>
              </div>
            )}
            mobileFooter={(r) => <RowActions row={r} onChanged={load} />}
            emptyState={<p className="text-sm text-muted-foreground py-4">No invites sent yet.</p>}
          />
        )}
      </section>
    </AdminLayout>
  );
}
