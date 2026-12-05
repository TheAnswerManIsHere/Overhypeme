/**
 * @purpose Admin → Users, the support desk (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 1): three tabs. Find a member opens to a search box, focused, and lists nobody until something is typed; results show name, email, handle, tier and state, 25 at a time with Show more, and a result opens the member sheet. Account deletions is the deletion panel, its tab counting the requests in progress. Administrators lists them with their two notification switches, each saved at once. Members sign up themselves: there is no Add User. `?search=` pre-fills and runs a search; `?member=<id>` opens the sheet, `&tab=` on a tab of it.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Bell, BellOff, Crown, Gem, Loader2, Search, Shield, UserX } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { AccountDeletionsPanel } from "@/components/admin/AccountDeletionsPanel";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/switch";
import { MemberSheet } from "@/components/admin/memberSheet/MemberSheet";
import {
  isMemberSheetTab,
  memberName,
  searchMembers,
  type AdminMember,
  type MemberSheetTab,
} from "@/components/admin/memberSheet/memberSheetView";

const PAGE_TABS = [
  { id: "find", label: "Find a member" },
  { id: "deletions", label: "Account deletions" },
  { id: "administrators", label: "Administrators" },
] as const;
type PageTab = (typeof PAGE_TABS)[number]["id"];

interface Administrator {
  id: string;
  displayName: string | null;
  email: string | null;
  adminNotifications: boolean;
  disputeNotifications: boolean;
  isActive: boolean;
}

/** The page's address, kept in step with what is open, so it can be shared or reloaded. */
function writeUrl(params: { search?: string; member?: string | null; tab?: MemberSheetTab | null }) {
  const url = new URL(window.location.href);
  if (params.search !== undefined) {
    if (params.search) url.searchParams.set("search", params.search);
    else url.searchParams.delete("search");
  }
  if (params.member !== undefined) {
    if (params.member) url.searchParams.set("member", params.member);
    else { url.searchParams.delete("member"); url.searchParams.delete("tab"); }
  }
  if (params.tab !== undefined) {
    if (params.tab && params.tab !== "overview") url.searchParams.set("tab", params.tab);
    else url.searchParams.delete("tab");
  }
  window.history.replaceState(window.history.state, "", url);
}

/** A member's state, as small tags on a result. */
function StateTags({ m }: { m: AdminMember }) {
  const tag = (text: string, tone: "danger" | "warning" | "muted") => (
    <span key={text} className={`text-[10px] font-bold px-1 py-0.5 rounded shrink-0 ${tone === "danger" ? "text-destructive bg-destructive/15" : tone === "warning" ? "text-amber-600 bg-amber-500/15" : "text-muted-foreground bg-muted"}`}>{text}</span>
  );
  return (
    <>
      {m.isAdmin && <Shield className="w-3 h-3 text-primary shrink-0" aria-label="Admin" />}
      {m.membershipTier === "legendary" && <Gem className="w-3 h-3 text-yellow-500 shrink-0" aria-label="Legendary" />}
      {m.membershipTier === "registered" && <Crown className="w-3 h-3 text-yellow-500 shrink-0" aria-label="Registered" />}
      {m.suspendedAt && tag("SUSPENDED", "danger")}
      {m.deletionPending && tag("DELETION PENDING", "danger")}
      {!m.emailVerifiedAt && tag("UNVERIFIED", "warning")}
      {!m.onboardingCompletedAt && tag("SET-UP UNFINISHED", "muted")}
    </>
  );
}

type SearchState =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "done"; users: AdminMember[]; total: number; more: boolean }
  | { kind: "error"; message: string };

function FindTab({ onOpen, rowUpdate }: { onOpen: (id: string) => void; rowUpdate: { member: AdminMember | null; id: string; seq: number } | null }) {
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("search") ?? "");
  const [state, setState] = useState<SearchState>({ kind: "idle" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const run = useCallback((q: string) => {
    const mine = ++seq.current;
    const trimmed = q.trim();
    writeUrl({ search: trimmed });
    if (!trimmed) { setState({ kind: "idle" }); return; }
    setState({ kind: "searching" });
    searchMembers(trimmed, 0)
      .then((page) => { if (mine === seq.current) setState({ kind: "done", users: page.users, total: page.total, more: page.users.length < page.total }); })
      .catch((err: unknown) => { if (mine === seq.current) setState({ kind: "error", message: err instanceof Error ? err.message : "Search failed." }); });
  }, []);

  // Typing searches after a short pause.
  useEffect(() => {
    const t = setTimeout(() => run(query), 300);
    return () => clearTimeout(t);
  }, [query, run]);

  // A change made in the sheet shows on its result; a deleted member leaves the list.
  useEffect(() => {
    if (!rowUpdate) return;
    setState((s) => {
      if (s.kind !== "done") return s;
      if (rowUpdate.member === null) {
        const users = s.users.filter((u) => u.id !== rowUpdate.id);
        return users.length === s.users.length ? s : { ...s, users, total: s.total - 1 };
      }
      const updated = rowUpdate.member;
      return { ...s, users: s.users.map((u) => (u.id === updated.id ? { ...updated, deletionPending: updated.deletionPending ?? u.deletionPending } : u)) };
    });
  }, [rowUpdate]);

  async function showMore() {
    if (state.kind !== "done") return;
    const mine = seq.current;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await searchMembers(query.trim(), state.users.length);
      if (mine !== seq.current) return;
      setState((s) => {
        if (s.kind !== "done") return s;
        const seen = new Set(s.users.map((u) => u.id));
        const users = [...s.users, ...page.users.filter((u) => !seen.has(u.id))];
        return { kind: "done", users, total: page.total, more: page.users.length > 0 && users.length < page.total };
      });
    } catch (err) {
      if (mine === seq.current) setMoreError(err instanceof Error ? err.message : "Couldn't load more.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden" data-testid="member-find">
      <div className="p-3 sm:p-4 border-b border-border">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, email, @handle, member id or Stripe customer id"
            aria-label="Find a member"
            className="pl-9 h-11"
            data-testid="member-search"
          />
        </div>
      </div>
      <div className="divide-y divide-border" aria-live="polite">
        {state.kind === "idle" ? (
          <p className="p-8 text-center text-sm text-muted-foreground" data-testid="member-search-prompt">
            Type a name, email address, @handle, member id or Stripe customer id. Nobody is listed until you search.
          </p>
        ) : state.kind === "searching" ? (
          <p className="p-8 text-center text-sm text-muted-foreground flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Searching…</p>
        ) : state.kind === "error" ? (
          <p className="p-6 text-center text-sm text-destructive flex items-center justify-center gap-2" role="alert">
            <AlertTriangle className="w-4 h-4" /> {state.message}
            <Button size="sm" variant="outline" onClick={() => run(query)}>Retry</Button>
          </p>
        ) : state.users.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground" data-testid="member-search-empty">No member matches “{query.trim()}”.</p>
        ) : (
          <>
            <p className="px-4 py-2 text-xs text-muted-foreground" data-testid="member-search-count">
              Showing {state.users.length} of {state.total}
            </p>
            {state.users.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onOpen(m.id)}
                className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-muted/40 transition-colors"
                data-testid="member-result"
              >
                {m.profileImageUrl ? (
                  <img src={m.profileImageUrl} alt="" className="w-8 h-8 rounded-full shrink-0 object-cover" />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0 text-xs font-bold text-muted-foreground">
                    {(m.displayName?.[0] ?? m.email?.[0] ?? "?").toUpperCase()}
                  </div>
                )}
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-medium text-foreground truncate">{memberName(m)}</span>
                    <StateTags m={m} />
                  </span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {m.email ?? m.id}{m.handle ? ` · @${m.handle}` : ""}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground hidden sm:block shrink-0">{new Date(m.createdAt).toLocaleDateString()}</span>
              </button>
            ))}
            {(state.more || moreError) && (
              <div className="p-3 flex items-center justify-center gap-3">
                {moreError && <span className="text-xs text-destructive" role="alert">{moreError}</span>}
                <Button variant="outline" size="sm" onClick={() => void showMore()} isLoading={loadingMore} data-testid="member-search-more">
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function AdministratorsTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [admins, setAdmins] = useState<Administrator[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    setLoadError("");
    fetch("/api/admin/administrators", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Couldn't load the administrators.");
        setAdmins(((await r.json()) as { administrators: Administrator[] }).administrators);
      })
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : "Couldn't load the administrators."));
  }, []);
  useEffect(() => { load(); }, [load]);

  // Each switch saves the moment it moves, and returns to the stored position if refused.
  async function toggle(admin: Administrator, field: "adminNotifications" | "disputeNotifications") {
    const key = `${admin.id}:${field}`;
    const next = !admin[field];
    setSaving(key);
    setErrors((e) => { const { [key]: _gone, ...rest } = e; return rest; });
    setAdmins((prev) => prev?.map((a) => (a.id === admin.id ? { ...a, [field]: next } : a)) ?? prev);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(admin.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: next }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't save. Nothing was changed.");
    } catch (err) {
      setAdmins((prev) => prev?.map((a) => (a.id === admin.id ? { ...a, [field]: !next } : a)) ?? prev);
      setErrors((e) => ({ ...e, [key]: err instanceof Error ? err.message : "Couldn't save." }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden" data-testid="administrators">
      <div className="px-5 py-4 border-b border-border flex items-center gap-3">
        <Shield className="w-4 h-4 text-destructive shrink-0" />
        <h2 className="font-display font-bold uppercase tracking-wide text-sm text-foreground">Administrators</h2>
        <span className="text-xs text-muted-foreground">— email notifications, saved as you switch them</span>
      </div>
      {loadError ? (
        <p className="px-5 py-4 text-sm text-destructive flex items-center gap-2" role="alert">{loadError} <Button size="sm" variant="outline" onClick={load}>Retry</Button></p>
      ) : !admins ? (
        <p className="px-5 py-6 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
      ) : admins.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">No administrators.</p>
      ) : (
        <div className="divide-y divide-border">
          {admins.map((admin) => (
            <div key={admin.id} className="px-5 py-3 space-y-1">
              <div className="flex items-center gap-4 flex-wrap">
                <button type="button" onClick={() => onOpen(admin.id)} className="flex-1 min-w-0 text-left hover:underline">
                  <span className="block text-sm font-medium text-foreground truncate">{admin.displayName ?? admin.email ?? `${admin.id.slice(0, 12)}…`}</span>
                  {admin.email && admin.displayName && <span className="block text-xs text-muted-foreground truncate">{admin.email}</span>}
                </button>
                {(["adminNotifications", "disputeNotifications"] as const).map((field) => {
                  const on = admin[field];
                  const label = field === "adminNotifications" ? "Moderation" : "Disputes";
                  const id = `admin-${admin.id}-${field}`;
                  return (
                    <label key={field} htmlFor={id} className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      {saving === `${admin.id}:${field}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : on ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                      {label}
                      <Switch id={id} checked={on} onCheckedChange={() => { void toggle(admin, field); }} disabled={saving === `${admin.id}:${field}`} data-testid={`admin-notify-${field}`} />
                    </label>
                  );
                })}
              </div>
              {(["adminNotifications", "disputeNotifications"] as const).map((field) =>
                errors[`${admin.id}:${field}`] ? <p key={field} className="text-xs text-destructive" role="alert">{errors[`${admin.id}:${field}`]}</p> : null,
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminUsers() {
  const { user } = useAuth();
  const [pageTab, setPageTab] = useState<PageTab>("find");
  const [deletionCount, setDeletionCount] = useState<number | null>(null);
  const [open, setOpen] = useState<{ id: string; tab: MemberSheetTab } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("member");
    if (!id) return null;
    const tab = params.get("tab");
    return { id, tab: isMemberSheetTab(tab) ? tab : "overview" };
  });
  const [rowUpdate, setRowUpdate] = useState<{ member: AdminMember | null; id: string; seq: number } | null>(null);
  const updateSeq = useRef(0);

  const openMember = useCallback((id: string) => {
    setOpen({ id, tab: "overview" });
    writeUrl({ member: id, tab: null });
  }, []);
  const closeMember = useCallback(() => {
    setOpen(null);
    writeUrl({ member: null });
  }, []);
  const openId = useRef<string | null>(open?.id ?? null);
  openId.current = open?.id ?? null;
  const onChanged = useCallback((m: AdminMember | null) => {
    const id = m?.id ?? openId.current;
    if (id) setRowUpdate({ member: m, id, seq: ++updateSeq.current });
  }, []);
  const onTabChange = useCallback((tab: MemberSheetTab) => writeUrl({ tab }), []);

  return (
    <AdminLayout title="Users">
      <div role="tablist" aria-label="Users" className="flex flex-wrap gap-x-1 border-b border-border mb-4">
        {PAGE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={pageTab === t.id}
            data-testid={`users-tab-${t.id}`}
            onClick={() => setPageTab(t.id)}
            className={`px-3 py-2 text-xs font-bold uppercase tracking-wide whitespace-nowrap border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${pageTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.id === "deletions" && <UserX className="w-3.5 h-3.5" />}
            {t.label}
            {t.id === "deletions" && deletionCount !== null && deletionCount > 0 && (
              <span className="ml-0.5 px-1.5 rounded-full bg-destructive/15 text-destructive text-[10px]" data-testid="users-tab-deletions-count">{deletionCount}</span>
            )}
          </button>
        ))}
      </div>

      {/* Each tab stays mounted, so a search survives a look at the other two, and the deletion count is known before its tab opens. */}
      <div hidden={pageTab !== "find"}>
        <FindTab onOpen={openMember} rowUpdate={rowUpdate} />
      </div>
      <div hidden={pageTab !== "deletions"}>
        <AccountDeletionsPanel onCount={setDeletionCount} />
      </div>
      <div hidden={pageTab !== "administrators"}>
        <AdministratorsTab onOpen={openMember} />
      </div>

      {open && (
        <MemberSheet
          key={open.id}
          memberId={open.id}
          initialTab={open.tab}
          viewerId={user?.id ?? null}
          onClose={closeMember}
          onChanged={onChanged}
          onTabChange={onTabChange}
        />
      )}
    </AdminLayout>
  );
}
