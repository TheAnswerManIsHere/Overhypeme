import { useCallback, useEffect, useMemo, useState, Component, type ReactNode, type ErrorInfo } from "react";
import { emailQueueStatusLabel, isSkippedRow } from "@/lib/email-queue-status";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { ResponsiveTable, type ResponsiveColumn } from "@/components/admin/ResponsiveTable";
import { Button } from "@/components/ui/Button";
import { FocusedDialog } from "@/components/FocusedDialog";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Inbox,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { Scroller } from "@/components/ui/Scroller";

interface ErrorBoundaryState { hasError: boolean; message: string }

class EmailQueueErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }
  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[EmailQueue] Render error:", error, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="font-semibold text-sm">Email queue failed to render</span>
          </div>
          <p className="text-xs text-muted-foreground">{this.state.message}</p>
          <p className="text-xs text-muted-foreground">
            Try clearing accumulated rows via the API:{" "}
            <code className="font-mono bg-muted px-1 py-0.5 rounded">
              DELETE FROM email_outbox WHERE status IN ('abandoned','pending')
            </code>
          </p>
          <button
            className="self-start text-xs underline"
            onClick={() => this.setState({ hasError: false, message: "" })}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface ModalErrorBoundaryProps { children: ReactNode; onClose: () => void }

class ModalErrorBoundary extends Component<ModalErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ModalErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }
  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[EmailQueue] Modal render error:", error, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
          onClick={this.props.onClose}
        >
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <FocusedDialog aria-label="Email detail" onEscape={this.props.onClose}
            className="relative z-10 w-full max-w-2xl bg-card border border-border rounded-xl shadow-2xl p-6 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span className="font-semibold text-sm">Email detail failed to render</span>
              </div>
              <button
                onClick={this.props.onClose}
                className="text-muted-foreground hover:text-foreground rounded p-0.5"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{this.state.message}</p>
            <button
              className="self-start text-xs underline text-muted-foreground"
              onClick={this.props.onClose}
            >
              Close
            </button>
          </FocusedDialog>
        </div>
      );
    }
    return this.props.children;
  }
}

// The server's job vocabulary (async_jobs; migration 0063 retired the outbox's
// own "sending" / "delivered" / "abandoned"). Issue #1000 increment 3: a
// held-back email is `failed`, and its Retry must be reachable from here.
type OutboxStatus = "pending" | "recovering" | "processing" | "done" | "failed";
const OUTBOX_STATUSES: readonly OutboxStatus[] = ["pending", "recovering", "processing", "done", "failed"];
export function statusFromSearch(search: string): "" | OutboxStatus {
  const s = new URLSearchParams(search).get("status");
  return OUTBOX_STATUSES.includes(s as OutboxStatus) ? (s as OutboxStatus) : "";
}

/** A row whose life is over until a person acts: no next attempt to show. */
const isFinished = (status: string): boolean => status === "done" || status === "failed";

interface EmailQueueRow {
  id: number;
  to: string;
  subject: string;
  text: string;
  html: string | null;
  kind: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  /** Set when the row finished without sending on purpose (Issue #1212). */
  skipReason?: string | null;
}

interface ApiResponse {
  rows: EmailQueueRow[];
  total: number;
  page: number;
  limit: number;
  validStatuses: OutboxStatus[];
  /** How long a finished email is kept, set in code (launch Phase 13, increment 6). */
  retentionDays?: number;
}

const PAGE_SIZE = 50;

// Bind ResponsiveTable's row type via a TypeScript instantiation expression so
// we don't need inline JSX generics (`<ResponsiveTable<EmailQueueRow>`) at the
// call site. Inline JSX generics break in dev because
// @replit/vite-plugin-cartographer injects `data-component-name` attributes
// between the component name and the type argument, producing invalid JSX
// that babel rejects with an "Unexpected token" parser error.
const EmailQueueTable = ResponsiveTable<EmailQueueRow>;

const STATUS_OPTIONS: { value: "" | OutboxStatus; label: string }[] = [
  { value: "", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "recovering", label: "Picking back up" },
  { value: "processing", label: "Sending" },
  { value: "done", label: "Finished" },
  { value: "failed", label: "Abandoned" },
];

/** A deliberate skip (Issue #1212) is neither delivered nor failed. */
const SKIPPED_BADGE_CLASS = "bg-muted text-muted-foreground border-border";

function statusBadgeClass(status: string): string {
  switch (status) {
    case "pending":
    case "recovering":
      return "bg-blue-500/15 text-blue-500 dark:text-blue-400 border-blue-500/30";
    case "processing":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "done":
      return "bg-green-500/15 text-green-600 dark:text-green-400 border-green-500/30";
    case "failed":
      return "bg-red-500/15 text-red-500 border-red-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

function formatRelative(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "—";
  const now = Date.now();
  const diffMs = now - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);
  if (Math.abs(diffSecs) < 60) return "just now";
  if (Math.abs(diffMins) < 60) return `${diffMins}m ago`;
  if (Math.abs(diffHours) < 24) return `${diffHours}h ago`;
  if (Math.abs(diffDays) === 1) return diffDays > 0 ? "yesterday" : "tomorrow";
  if (Math.abs(diffDays) < 7) return diffDays > 0 ? `${diffDays}d ago` : `in ${-diffDays}d`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatFull(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

interface DetailField {
  label: string;
  value: React.ReactNode;
}

function DetailRow({ label, value }: DetailField) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-0.5 items-start">
      <span className="text-xs font-medium text-muted-foreground pt-0.5">{label}</span>
      <span className="text-xs text-foreground break-all">{value}</span>
    </div>
  );
}

interface EmailDetailModalProps {
  row: EmailQueueRow;
  onClose: () => void;
  onRetry: (id: number) => Promise<void>;
  retrying: boolean;
  retryError: string | null;
}

function EmailDetailModal({ row, onClose, onRetry, retrying, retryError }: EmailDetailModalProps) {
  const [bodyTab, setBodyTab] = useState<"text" | "html">("text");
  const [htmlView, setHtmlView] = useState<"rendered" | "source">("rendered");

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
      <FocusedDialog aria-label={`Email detail #${row.id}`}
        className="relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col bg-card border border-border rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border shrink-0">
          <h2 className="text-sm font-semibold text-foreground">Email Detail #{row.id}</h2>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground transition-colors rounded p-0.5"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <Scroller axis="y" frame="min-h-0 flex-1" className="px-5 py-4 space-y-4">
          <div className="space-y-2">
            <DetailRow label="Recipient" value={<span className="font-mono">{row.to}</span>} />
            <DetailRow label="Subject" value={row.subject} />
            <DetailRow label="Kind" value={row.kind ?? "—"} />
            <DetailRow
              label="Status"
              value={
                <span
                  className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-full border ${isSkippedRow(row) ? SKIPPED_BADGE_CLASS : statusBadgeClass(row.status)}`}
                >
                  {emailQueueStatusLabel(row)}
                </span>
              }
            />
            <DetailRow
              label="Attempts"
              value={`${row.attempts} of ${row.maxAttempts}`}
            />
            {row.lastError && (
              <DetailRow
                label="Last Error"
                value={
                  <span className="font-mono text-red-400 whitespace-pre-wrap">{row.lastError}</span>
                }
              />
            )}
            <DetailRow label="Created" value={formatFull(row.createdAt)} />
            <DetailRow label="Updated" value={formatFull(row.updatedAt)} />
            {!isFinished(row.status) && (
              <DetailRow label="Next Attempt" value={formatFull(row.nextAttemptAt)} />
            )}
          </div>

          <div className="border-t border-border pt-4">
            <div className="flex items-center gap-1 mb-3 flex-wrap">
              <button
                onClick={() => setBodyTab("text")}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm border transition-colors ${
                  bodyTab === "text"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                }`}
              >
                Plain Text
              </button>
              {row.html && (
                <button
                  onClick={() => setBodyTab("html")}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm border transition-colors ${
                    bodyTab === "html"
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                  }`}
                >
                  HTML
                </button>
              )}
              {bodyTab === "html" && row.html && (
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => setHtmlView("rendered")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-sm border transition-colors ${
                      htmlView === "rendered"
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                    }`}
                  >
                    Rendered
                  </button>
                  <button
                    onClick={() => setHtmlView("source")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-sm border transition-colors ${
                      htmlView === "source"
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                    }`}
                  >
                    Source
                  </button>
                </div>
              )}
            </div>

            {bodyTab === "text" && (
              <Scroller axis="y" as="pre" frame="max-h-64 bg-muted/40 rounded-lg border border-border" className="text-xs text-foreground font-mono whitespace-pre-wrap break-words p-3">
                {row.text || "—"}
              </Scroller>
            )}

            {bodyTab === "html" && row.html && htmlView === "rendered" && (
              <div className="rounded-lg border border-border overflow-hidden bg-white" style={{ height: "16rem" }}>
                <iframe
                  srcDoc={row.html}
                  sandbox=""
                  className="w-full h-full"
                  title="Email HTML preview"
                />
              </div>
            )}

            {bodyTab === "html" && row.html && htmlView === "source" && (
              <Scroller axis="y" as="pre" frame="max-h-64 bg-muted/40 rounded-lg border border-border" className="text-xs text-foreground font-mono whitespace-pre-wrap break-words p-3">
                {row.html}
              </Scroller>
            )}
          </div>
        </Scroller>

        {row.status === "failed" && (
          <div className="px-5 py-3 border-t border-border shrink-0 flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-3 text-xs gap-1.5"
              disabled={retrying}
              onClick={() => void onRetry(row.id)}
            >
              {retrying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              Retry
            </Button>
            {retryError && (
              <span className="text-xs text-red-400">{retryError}</span>
            )}
          </div>
        )}
      </FocusedDialog>
    </div>
  );
}

export default function AdminEmailQueue() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // `?status=failed` opens the queue filtered (the dashboard's failed-email links).
  const [statusFilter, setStatusFilter] = useState<"" | OutboxStatus>(() => statusFromSearch(typeof window === "undefined" ? "" : window.location.search));
  const [retrying, setRetrying] = useState<Set<number>>(new Set());
  const [retryErrors, setRetryErrors] = useState<Record<number, string>>({});
  const [clearing, setClearing] = useState<"done" | "failed" | "pending" | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [selectedRow, setSelectedRow] = useState<EmailQueueRow | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);


  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(PAGE_SIZE));
    if (statusFilter) params.set("status", statusFilter);
    try {
      const res = await fetch(`/api/admin/email-queue?${params.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          (body as { error?: string }).error ?? `Failed to load (HTTP ${res.status})`,
        );
      }
      const json = (await res.json()) as ApiResponse;
      setData(json);
      if (typeof json.retentionDays === "number") setRetentionDays(json.retentionDays);
      setSelectedRow((prev) => {
        if (!prev) return null;
        const updated = json.rows.find((r) => r.id === prev.id);
        return updated ?? prev;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, loadKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = useMemo(() => {
    if (!data) return 1;
    return Math.max(1, Math.ceil(data.total / data.limit));
  }, [data]);

  function changeFilter(value: "" | OutboxStatus) {
    setStatusFilter(value);
    setPage(1);
  }

  async function handleRetry(id: number) {
    setRetrying((prev) => new Set(prev).add(id));
    setRetryErrors((prev) => { const next = { ...prev }; delete next[id]; return next; });
    try {
      const res = await fetch(`/api/admin/email-queue/${id}/retry`, {
        method: "POST",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error ?? `Failed (HTTP ${res.status})`);
      }
      await load();
    } catch (e) {
      setRetryErrors((prev) => ({
        ...prev,
        [id]: e instanceof Error ? e.message : "Retry failed",
      }));
    } finally {
      setRetrying((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function handleClear(status: "done" | "failed" | "pending") {
    const label = status === "done" ? "finished (delivered or skipped)" : status === "failed" ? "abandoned" : "pending";
    const confirmed = window.confirm(
      `Delete all ${label} emails from the queue? This cannot be undone.`
    );
    if (!confirmed) return;
    setClearing(status);
    setClearError(null);
    try {
      const res = await fetch(`/api/admin/email-queue?status=${status}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error ?? `Failed (HTTP ${res.status})`);
      }
      setPage(1);
      setLoadKey((k) => k + 1);
    } catch (e) {
      setClearError(e instanceof Error ? e.message : "Clear failed");
    } finally {
      setClearing(null);
    }
  }

  const rows = data?.rows ?? [];

  return (
    <AdminLayout title="Email Queue">
      <EmailQueueErrorBoundary>
      <div className="space-y-4">
        <div className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-center gap-2">
          {STATUS_OPTIONS.map((opt) => {
            const active = statusFilter === opt.value;
            return (
              <button
                key={opt.value || "all"}
                onClick={() => changeFilter(opt.value)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm border transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <span className="ml-auto text-xs text-muted-foreground">
            {data ? `${data.total.toLocaleString()} record${data.total === 1 ? "" : "s"}` : ""}
          </span>
          {retentionDays !== null && (
            <span
              className="flex items-center gap-1 text-xs text-muted-foreground border border-border rounded px-2 py-1"
              title="Delivered and abandoned emails older than this are purged automatically. The period is set in code."
            >
              <Clock className="w-3 h-3 shrink-0" />
              {retentionDays > 0 ? `Auto-purge: ${retentionDays}d` : "Auto-purge: off"}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-8 px-3 text-xs gap-1 text-amber-600 dark:text-amber-400 border-amber-500/40 hover:bg-amber-500/10"
            onClick={() => void handleClear("pending")}
            disabled={clearing !== null || loading}
            title="Delete all pending emails"
          >
            {clearing === "pending" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            Clear pending
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 px-3 text-xs gap-1 text-green-600 dark:text-green-400 border-green-500/40 hover:bg-green-500/10"
            onClick={() => void handleClear("done")}
            disabled={clearing !== null || loading}
            title="Delete all finished emails: delivered and skipped"
          >
            {clearing === "done" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            Clear finished
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 px-3 text-xs gap-1 text-red-600 dark:text-red-400 border-red-500/40 hover:bg-red-500/10"
            onClick={() => void handleClear("failed")}
            disabled={clearing !== null || loading}
            title="Delete all abandoned emails"
          >
            {clearing === "failed" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            Clear abandoned
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 px-3 text-xs gap-1"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Refresh
          </Button>
        </div>

        {error && (
          <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {clearError && (
          <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {clearError}
          </div>
        )}

        <EmailQueueTable
          rows={rows}
          getKey={(row) => row.id}
          loading={loading}
          onRowClick={(row) => setSelectedRow(row)}
          emptyState={
            <div className="flex flex-col items-center gap-2">
              <Inbox className="w-5 h-5 opacity-60" />
              <span>No email queue entries match the current filter.</span>
            </div>
          }
          mobilePrimary={(row) => (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate" title={row.subject}>
                  {row.subject}
                </p>
                <p className="text-xs text-muted-foreground font-mono truncate mt-0.5" title={row.to}>
                  {row.to}
                </p>
              </div>
              <span
                className={`shrink-0 inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded-full border ${isSkippedRow(row) ? SKIPPED_BADGE_CLASS : statusBadgeClass(row.status)}`}
              >
                {emailQueueStatusLabel(row)}
              </span>
            </div>
          )}
          mobileFooter={(row) =>
            row.status === "failed" ? (
              <div onClick={(e) => e.stopPropagation()} className="flex flex-col gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] w-full gap-1.5"
                  disabled={retrying.has(row.id)}
                  onClick={() => void handleRetry(row.id)}
                >
                  {retrying.has(row.id) ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Retry
                </Button>
                {retryErrors[row.id] && (
                  <span className="text-[10px] text-red-400">{retryErrors[row.id]}</span>
                )}
              </div>
            ) : null
          }
          columns={[
            {
              key: "to",
              header: "Recipient",
              hideOnMobile: true,
              className: "max-w-[200px]",
              cell: (row) => (
                <span className="block truncate text-foreground font-mono text-xs" title={row.to}>
                  {row.to}
                </span>
              ),
            },
            {
              key: "subject",
              header: "Subject",
              hideOnMobile: true,
              className: "max-w-[220px]",
              cell: (row) => (
                <span className="block truncate text-foreground text-xs" title={row.subject}>
                  {row.subject}
                </span>
              ),
            },
            {
              key: "kind",
              header: "Kind",
              className: "whitespace-nowrap text-muted-foreground text-xs",
              cell: (row) => row.kind ?? "—",
              mobileSecondary: true,
            },
            {
              key: "status",
              header: "Status",
              hideOnMobile: true,
              className: "whitespace-nowrap",
              cell: (row) => (
                <span
                  className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-full border ${isSkippedRow(row) ? SKIPPED_BADGE_CLASS : statusBadgeClass(row.status)}`}
                >
                  {emailQueueStatusLabel(row)}
                </span>
              ),
            },
            {
              key: "attempts",
              header: "Attempts",
              className: "text-right tabular-nums whitespace-nowrap text-xs text-muted-foreground",
              cell: (row) => `${row.attempts} / ${row.maxAttempts}`,
            },
            {
              key: "lastError",
              header: "Last Error",
              className: "max-w-[240px]",
              cell: (row) =>
                row.lastError ? (
                  <span className="block truncate text-xs text-red-400 font-mono" title={row.lastError}>
                    {row.lastError}
                  </span>
                ) : (
                  <span className="text-muted-foreground text-xs">—</span>
                ),
              mobileValue: (row) =>
                row.lastError ? (
                  <span className="text-xs text-red-400 font-mono break-words">{row.lastError}</span>
                ) : null,
            },
            {
              key: "nextAttempt",
              header: "Next Attempt",
              className: "whitespace-nowrap text-xs text-muted-foreground",
              cell: (row) =>
                isFinished(row.status)
                  ? "—"
                  : formatRelative(row.nextAttemptAt),
              mobileValue: (row) =>
                isFinished(row.status)
                  ? null
                  : formatRelative(row.nextAttemptAt),
            },
            {
              key: "createdAt",
              header: "Created",
              className: "whitespace-nowrap text-xs text-muted-foreground",
              cell: (row) => formatRelative(row.createdAt),
              mobileSecondary: true,
            },
          ] satisfies ResponsiveColumn<EmailQueueRow>[]}
          footer={
            data && data.total > 0 ? (
              <div className="flex items-center justify-between px-3 py-2 border-t border-border bg-muted/20 text-xs">
                <span className="text-muted-foreground">
                  Page {data.page} of {totalPages} · {data.total.toLocaleString()} total
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 min-w-[40px] px-2"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 min-w-[40px] px-2"
                    disabled={page >= totalPages || loading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ) : null
          }
        />
      </div>

      {selectedRow && (
        <ModalErrorBoundary onClose={() => setSelectedRow(null)}>
          <EmailDetailModal
            row={selectedRow}
            onClose={() => setSelectedRow(null)}
            onRetry={handleRetry}
            retrying={retrying.has(selectedRow.id)}
            retryError={retryErrors[selectedRow.id] ?? null}
          />
        </ModalErrorBoundary>
      )}
      </EmailQueueErrorBoundary>
    </AdminLayout>
  );
}
