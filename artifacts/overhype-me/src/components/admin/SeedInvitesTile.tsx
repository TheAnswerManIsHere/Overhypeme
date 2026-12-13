/**
 * @purpose The dashboard's Seed invites tile (launch Phase 13, increment 4): invites sent, joined, not yet opened, and joined-and-submitted, with a link to the Invites screen. Temporary: it goes after launch, by deleting this file and its one line in pages/admin/index.tsx.
 * @subsystem admin-console
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";

interface Summary {
  sent: number;
  joined: number;
  notYetOpened: number;
  joinedAndSubmitted: number;
}

const TILES: Array<[keyof Summary, string]> = [
  ["sent", "Sent or admitted"],
  ["joined", "Joined"],
  ["notYetOpened", "Not yet opened"],
  ["joinedAndSubmitted", "Joined and submitted a fact"],
];

export function SeedInvitesTile() {
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/invites/summary", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as Summary;
      })
      .then((d) => { if (live) setData(d); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  return (
    <section className="bg-card border border-border rounded-lg p-4 sm:p-5 mb-5" data-testid="dashboard-seed-invites">
      <h2 className="font-display uppercase tracking-wide text-lg mb-3 flex flex-wrap items-baseline gap-x-3">
        Seed invites
        <Link href="/admin/invites" className="font-sans normal-case tracking-normal text-xs text-primary hover:underline">
          Open Invites
        </Link>
      </h2>
      {!data && !failed && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
      {!data && failed && <span className="text-amber-500 text-sm">Couldn't load the invites.</span>}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {TILES.map(([key, label]) => (
            <div key={key} data-testid={`seed-invites-${key}`}>
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="font-display text-2xl">{data[key]}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
