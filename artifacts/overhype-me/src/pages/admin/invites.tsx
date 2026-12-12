/**
 * @purpose The Invites screen (launch Phase 13, increment 4; Q8: 1): send one emailed, single-use invite per address, from one address or a pasted list; admit an account registered before the invite gate (issue #1828), which sends nothing; see every invite's state in words with its sent-or-admitted, opened and joined dates and the address it joined as; resend or revoke.
 * @subsystem admin-console
 */
import { useCallback, useEffect, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { ResponsiveTable, type ResponsiveColumn } from "@/components/admin/ResponsiveTable";
import { Button } from "@/components/ui/Button";
import { Loader2, RefreshCw } from "lucide-react";
import { readError } from "@/components/admin/readError";
import {
  type AdmitOutcome,
  type InviteRow,
  ADMIT_CONNECTION_LOST,
  admitOutcomeWords,
  type SendResultRow,
  canResend,
  canRevoke,
  inviteStateWords,
  sendOutcomeWords,
  sendSummary,
  shortDate,
} from "./invitesModel";

// A typed alias, not an inline JSX generic (see emailQueue.tsx: the dev
// plugin breaks `<ResponsiveTable<T>`).
const InvitesTable = ResponsiveTable<InviteRow>;

function SendForm({ onSent }: { onSent: () => void }) {
  const [addresses, setAddresses] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<SendResultRow[] | null>(null);

  const send = async () => {
    setSending(true);
    setError(null);
    setResults(null);
    try {
      const r = await fetch("/api/admin/invites", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addresses }),
      });
      if (!r.ok) { setError(await readError(r)); return; }
      const body = (await r.json()) as { results: SendResultRow[] };
      setResults(body.results);
      if (body.results.some((x) => x.outcome === "sent")) setAddresses("");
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
        One address, or a list separated by commas or new lines, up to 50 at a time. Each person gets their own email with a link that works once.
      </p>
      <textarea
        value={addresses}
        onChange={(e) => setAddresses(e.target.value)}
        rows={4}
        maxLength={20000}
        placeholder={"name@example.com\nfriend@example.com"}
        aria-label="Addresses to invite"
        className="w-full rounded-md border border-border bg-background p-3 text-sm font-mono mb-3"
        data-testid="invites-addresses"
      />
      <Button variant="primary" onClick={send} disabled={sending || addresses.trim() === ""} data-testid="invites-send-button">
        {sending ? <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Sending…</> : "Send invites"}
      </Button>
      {error && <p className="text-sm text-destructive mt-3" role="alert">{error}</p>}
      {results && (
        <div className="mt-4" data-testid="invites-results">
          <p className="text-sm font-semibold mb-2">{sendSummary(results)}</p>
          <ul className="text-sm divide-y divide-border border border-border rounded-md">
            {results.map((r, i) => (
              <li key={`${r.address}-${i}`} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span className="font-mono break-all">{r.address}</span>
                <span className={r.outcome === "sent" ? "text-green-500" : r.outcome === "failed" || r.outcome === "invalid" ? "text-destructive" : "text-muted-foreground"}>
                  {sendOutcomeWords(r.outcome)}
                </span>
              </li>
            ))}
          </ul>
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
      const body = (await r.json().catch(() => null)) as { inviteId?: number; outcome?: AdmitOutcome; error?: string } | null;
      if (r.ok) {
        setNote({ tone: "ok", text: admitOutcomeWords("admitted", body?.inviteId ?? null) });
        setAddress("");
        onAdmitted();
        return;
      }
      setNote({ tone: "bad", text: body?.outcome ? admitOutcomeWords(body.outcome) : body?.error ?? `Admit failed (HTTP ${r.status}).` });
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
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const act = async (action: "resend" | "revoke") => {
    setBusy(action);
    setNote(null);
    try {
      const r = await fetch(`/api/admin/invites/${row.id}/${action}`, { method: "POST", credentials: "include" });
      if (!r.ok) { setNote({ tone: "bad", text: await readError(r) }); return; }
      setNote({ tone: "ok", text: action === "resend" ? "Sent again with a new link." : "Revoked." });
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
      {resendable && (
        <Button variant="outline" size="sm" disabled={busy != null} onClick={() => act("resend")}>
          {busy === "resend" ? <Loader2 className="w-3 h-3 animate-spin" /> : "Resend"}
        </Button>
      )}
      {revocable && !confirmRevoke && (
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
