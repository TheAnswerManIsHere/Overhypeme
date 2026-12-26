/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): the address the Reels page had. Video gags are made on the fact's own gags screen now, so it leads there: to Facts for an approved fact, to Moderation for one still in review.
 * @subsystem admin-console
 */
import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { messageOf, reelsApi } from "@/components/admin/reels/api";
import { BusyLabel } from "@/components/ui/BusyLabel";

export default function AdminReels() {
  const [, navigate] = useLocation();
  // Read once: the address changes under this page as it leaves.
  const search = useSearch();
  const [factId] = useState(() => Number(new URLSearchParams(search).get("fact")));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!Number.isInteger(factId) || factId <= 0) { navigate("/admin/facts", { replace: true }); return; }
    let live = true;
    reelsApi.place(factId).then((path) => { if (live) navigate(path, { replace: true }); }, (err: unknown) => { if (live) setError(messageOf(err)); });
    return () => { live = false; };
  }, [factId, navigate]);
  return (
    <AdminLayout title="Facts">
      {error
        ? <p className="text-sm text-destructive" role="alert">{error} <Link href="/admin/facts" className="text-primary hover:underline">Go to Facts</Link></p>
        : <p className="text-sm text-muted-foreground"><BusyLabel>Opening the fact…</BusyLabel></p>}
    </AdminLayout>
  );
}
