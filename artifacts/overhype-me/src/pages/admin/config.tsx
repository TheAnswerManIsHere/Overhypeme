import { Link } from "wouter";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Settings, Loader2, AlertCircle, CreditCard, Clock } from "lucide-react";
import {
  ConfigPageContext,
  ConfigPageCtx,
  ConfigCard,
  useConfigPageState,
} from "./_configShared";

/**
 * The short settings page (launch Phase 13, increment 6): only the levers an
 * admin pulls during an incident, listed by the server from its code registry
 * (lib/settingsRegistry.ts) with their bounds. Every other setting lives in
 * code and changes with a release; the running switches (the AI pause,
 * read-only mode, NCMEC filing) keep their own screens.
 */

/** Stripe live mode is switched on Billing, where the switch verifies the Stripe account first. */
const SWITCHED_ON_BILLING = "stripe_live_mode";

export default function AdminConfig() {
  const state = useConfigPageState();
  const { rows, loading, loadError, stdEdits, setStdEdits, saveStd, stdDirty, load } = state;

  const ctxValue: ConfigPageCtx = { rows, stdEdits, setStdEdits, saveStd, stdDirty, load };
  const editable = rows.filter((r) => r.key !== SWITCHED_ON_BILLING);
  const liveMode = rows.find((r) => r.key === SWITCHED_ON_BILLING);

  return (
    <AdminLayout title="Configuration">
      <ConfigPageContext.Provider value={ctxValue}>
        <div className="max-w-3xl space-y-4">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p className="flex items-center gap-2 text-foreground">
              <Settings className="w-4 h-4 shrink-0" />
              <span>The settings you may need to change quickly when something goes wrong.</span>
            </p>
            <p>
              Each one takes effect within a minute of saving: the server you are using applies it at once, and the
              others pick it up within 60 seconds. Every other setting is part of the site's code and changes only with
              a release. The AI pause is on the Costs page, read-only mode on the Operations page, and child-safety
              filing on the Safety page.
            </p>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-8" role="status">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading the settings…</span>
            </div>
          ) : loadError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 space-y-3" role="alert">
              <p className="flex items-center gap-2 text-destructive text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>The settings could not be loaded. {loadError} Nothing has been changed.</span>
              </p>
              <button
                onClick={load}
                className="px-3 py-1.5 rounded text-sm font-medium border border-border hover:bg-muted transition-colors"
              >
                Try again
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {editable.map((row) => (
                <div key={row.key} className="space-y-1">
                  <ConfigCard row={row} />
                  <p className="text-xs text-muted-foreground flex items-center gap-1 pl-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    Takes effect within a minute.
                    {row.minValue !== null && row.maxValue !== null && ` Allowed: ${row.minValue} to ${row.maxValue}.`}
                  </p>
                </div>
              ))}

              {liveMode && (
                <div className="bg-card border border-border rounded-lg p-5 space-y-2">
                  <h3 className="font-semibold text-foreground">{liveMode.label}</h3>
                  <p className="text-sm text-muted-foreground">{liveMode.description}</p>
                  <p className="text-sm text-foreground">
                    Now: <strong>{liveMode.value === "true" ? "on — real cards are charged" : "off — test mode, no real charges"}</strong>
                  </p>
                  <Link
                    href="/admin/billing"
                    className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
                  >
                    <CreditCard className="w-4 h-4" />
                    Switch it on the Billing page, which checks the Stripe account first
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </ConfigPageContext.Provider>
    </AdminLayout>
  );
}
