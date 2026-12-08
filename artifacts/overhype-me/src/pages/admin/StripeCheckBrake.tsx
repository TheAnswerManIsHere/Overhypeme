/**
 * @purpose The payment check's brake on Billing, under the check it governs (Issue #1707): how many members one daily run may remove access or credits from before it holds every removal for a person. It is the one setting an admin changes here; the Configuration page that held it is gone.
 * @subsystem payments
 *
 * Reads and saves through the incident-lever routes (`GET /api/admin/config`,
 * `PATCH /api/admin/config/stripe_check_removal_brake`), which validate the
 * value against its bounds in code. Stripe live mode, the other lever, is the
 * mode switch at the top of Billing.
 */
import { AlertCircle, Clock, Loader2 } from "lucide-react";
import { ConfigInput, ConfigPageContext, type ConfigPageCtx, useConfigPageState } from "./_configShared";

const STRIPE_CHECK_BRAKE_KEY = "stripe_check_removal_brake";

export function StripeCheckBrake() {
  const { rows, loading, loadError, stdEdits, setStdEdits, saveStd, stdDirty, load } = useConfigPageState();
  const ctx: ConfigPageCtx = { rows, stdEdits, setStdEdits, saveStd, stdDirty, load };
  const row = rows.find((r) => r.key === STRIPE_CHECK_BRAKE_KEY);

  if (loading) {
    return (
      <p className="text-sm text-muted-foreground flex items-center gap-2" role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading the payment check's limit…
      </p>
    );
  }
  if (loadError || !row) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 space-y-3" role="alert">
        <p className="flex items-center gap-2 text-destructive text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>The payment check's limit could not be loaded. {loadError ?? ""} Nothing has been changed.</span>
        </p>
        <button
          onClick={load}
          className="px-3 py-1.5 rounded text-sm font-medium border border-border hover:bg-muted transition-colors"
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <ConfigPageContext.Provider value={ctx}>
      <section className="bg-card border border-border rounded-lg p-5 space-y-3" data-testid="stripe-check-brake-setting">
        <div className="space-y-1">
          <h3 className="font-semibold text-foreground">{row.label}</h3>
          {row.description && <p className="text-sm text-muted-foreground">{row.description}</p>}
        </div>
        <ConfigInput configKey={row.key} />
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Clock className="w-3 h-3 shrink-0" />
          <span>
            Takes effect within a minute.{" "}
            {row.updatedAt
              ? `Last changed ${new Date(row.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.`
              : "Never changed: this is the default."}
          </span>
        </p>
      </section>
    </ConfigPageContext.Provider>
  );
}
