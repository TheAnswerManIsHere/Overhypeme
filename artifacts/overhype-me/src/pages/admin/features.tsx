import { useEffect, useState, useCallback } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Loader2, CheckSquare, Square, AlertCircle, ToggleLeft } from "lucide-react";

interface FeatureFlag {
  key: string;
  displayName: string;
  description: string | null;
}

interface Permission {
  tier: string;
  featureKey: string;
  enabled: boolean;
}

interface MatrixState {
  features: FeatureFlag[];
  permissions: Permission[];
}

const TIER_LABELS: Record<string, string> = {
  unregistered: "Unregistered",
  registered: "Registered",
  legendary: "Legendary",
  admin: "Admin",
};

const TIER_ORDER = ["unregistered", "registered", "legendary", "admin"];

const cellKey = (tier: string, featureKey: string) => `${tier}\u0000${featureKey}`;

export default function AdminFeatures() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [features, setFeatures] = useState<FeatureFlag[]>([]);
  const [tiers, setTiers] = useState<string[]>([]);
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set());

  const fetchMatrix = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/feature-flags", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load feature flags");
      const data = (await res.json()) as MatrixState;

      const sortedTiers = [...new Set(data.permissions.map((p) => p.tier))].sort(
        (a, b) => {
          const ai = TIER_ORDER.indexOf(a);
          const bi = TIER_ORDER.indexOf(b);
          if (ai !== -1 && bi !== -1) return ai - bi;
          if (ai !== -1) return -1;
          if (bi !== -1) return 1;
          return a.localeCompare(b);
        },
      );

      setFeatures(data.features);
      setTiers(sortedTiers);

      setIncluded(
        new Set(data.permissions.filter((p) => p.enabled).map((p) => cellKey(p.tier, p.featureKey))),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMatrix();
  }, [fetchMatrix]);

  if (loading) {
    return (
      <AdminLayout title="Features">
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      </AdminLayout>
    );
  }

  if (error) {
    return (
      <AdminLayout title="Features">
        <div className="flex items-center gap-2 text-destructive p-4 bg-destructive/10 rounded-lg border border-destructive/20">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span className="text-sm">{error}</span>
        </div>
      </AdminLayout>
    );
  }

  const tierLabel = (tier: string) => TIER_LABELS[tier] ?? tier;
  const cellTitle = (feat: FeatureFlag, tier: string, enabled: boolean) =>
    `${feat.displayName}: ${enabled ? "included" : "not included"} for ${tierLabel(tier)}`;
  const mark = (enabled: boolean) =>
    enabled ? (
      <CheckSquare className="w-5 h-5 text-primary" aria-label="Included" />
    ) : (
      <Square className="w-5 h-5 text-muted-foreground/40" aria-label="Not included" />
    );

  return (
    <AdminLayout title="Features">
      <section className="bg-card border border-border rounded-lg p-5 space-y-5">
        <div className="flex items-start gap-3">
          <ToggleLeft className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 className="font-semibold text-foreground">Feature Permission Grid</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Which features each kind of member gets. Set in the site's code.
            </p>
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          A ticked box means everyone of that kind gets the feature. An admin also gets everything in the Admin column,
          on top of what their own membership gives them. This grid is part of the site's code: it changes only with
          a release, so nothing here can be switched, and nothing here can lock an admin out of this console.
        </p>

        {/* Desktop table: one row per feature, one column per tier — hidden on small screens */}
        {/* Scrolls sideways when the grid is wider than the window: a focusable region, so a keyboard can scroll it. */}
        <div className="hidden md:block overflow-x-auto rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="region" aria-label="Feature permission grid">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-muted/60">
                <th className="border-b border-r border-border px-4 py-3 text-left font-semibold text-foreground whitespace-nowrap min-w-[220px]">
                  Feature
                </th>
                {tiers.map((tier) => (
                  <th
                    key={tier}
                    className="border-b border-r border-border px-4 py-3 text-center font-medium text-foreground whitespace-nowrap last:border-r-0"
                  >
                    <div className="space-y-0.5">
                      <div>{tierLabel(tier)}</div>
                      <div className="font-mono text-[10px] text-muted-foreground font-normal">{tier}</div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {features.map((feat, rowIdx) => (
                <tr key={feat.key} className={rowIdx % 2 === 0 ? "bg-card" : "bg-muted/20"}>
                  <td
                    className="border-b border-r border-border px-4 py-3 font-medium text-foreground"
                    title={feat.description ?? feat.displayName}
                  >
                    <div className="space-y-0.5">
                      <div>{feat.displayName}</div>
                      <div className="font-mono text-[10px] text-muted-foreground font-normal">{feat.key}</div>
                    </div>
                  </td>
                  {tiers.map((tier) => {
                    const enabled = included.has(cellKey(tier, feat.key));
                    return (
                      <td key={tier} className="border-b border-r border-border px-4 py-3 text-center last:border-r-0">
                        <span
                          className="inline-flex items-center justify-center w-8 h-8"
                          title={cellTitle(feat, tier, enabled)}
                        >
                          {mark(enabled)}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Phone: one card per feature, its tiers in a row */}
        <div className="md:hidden space-y-3">
          {features.map((feat) => (
            <div key={feat.key} className="rounded-lg border border-border bg-card overflow-hidden">
              <div className="px-4 py-3 bg-muted/40 border-b border-border">
                <div className="text-sm font-semibold text-foreground">{feat.displayName}</div>
                <div className="font-mono text-[10px] text-muted-foreground break-all">{feat.key}</div>
              </div>
              <ul
                className="grid divide-x divide-border"
                style={{ gridTemplateColumns: `repeat(${tiers.length}, minmax(0, 1fr))` }}
              >
                {tiers.map((tier) => {
                  const enabled = included.has(cellKey(tier, feat.key));
                  return (
                    <li
                      key={tier}
                      className="flex flex-col items-center gap-1 px-1 py-2.5"
                      title={cellTitle(feat, tier, enabled)}
                    >
                      <span className="text-[11px] text-muted-foreground text-center leading-tight">{tierLabel(tier)}</span>
                      {mark(enabled)}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </AdminLayout>
  );
}
