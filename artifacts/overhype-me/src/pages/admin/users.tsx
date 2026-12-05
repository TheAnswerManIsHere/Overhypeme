import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { useEffect, useMemo, useRef, useState } from "react";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { suspensionResultMessage, type SuspensionNotice } from "@/lib/suspension-notice";
import { SpendInline } from "@/components/ui/SpendHistory";
import { Shield, ShieldOff, Search, Pencil, X, Save, AlertCircle, CheckCircle, Crown, Star, Gem, UserPlus, MailCheck, Trash2, UserX, CreditCard, Infinity, Loader2, XCircle, Bell, BellOff, AlertTriangle, Ban } from "lucide-react";
import { SubscriptionInfo } from "@/components/SubscriptionInfo";
import { StripeLink } from "@/components/StripeLink";
import { makeAbortController } from "@/lib/makeAbortController";
import { AccountDeletionsPanel } from "@/components/admin/AccountDeletionsPanel";
import { UserCredits } from "@/components/admin/UserCredits";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { FocusedDialog } from "@/components/FocusedDialog";
import { activateOnKey } from "@/lib/dialogFocus";
import { Switch } from "@/components/ui/switch";

interface User {
  id: string;
  email: string | null;
  displayName: string | null;
  profileImageUrl: string | null;
  isAdmin: boolean;
  isActive: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  /** The public handle, `/@handle` (launch Phase 6, increment 5); null before set-up. */
  handle: string | null;
  membershipTier: "unregistered" | "registered" | "legendary";
  pronouns: string | null;
  stripeCustomerId: string | null;
  emailVerifiedAt: string | null;
  onboardingCompletedAt: string | null;
  /** `YYYY-MM-DD`, or null before set-up (and after an under-18 answer, which is not stored). */
  dateOfBirth: string | null;
  /** When the account answered set-up with a date under 18 (launch Phase 14, increment 4). */
  ageRefusedAt: string | null;
  monthlyGenerationLimitOverrideUsd: string | null;
  /** "May make test purchases" as it applies (Issue #1604): an admin's choice, or the admin default. */
  mayTestPurchase: boolean;
  /** True while no admin has chosen, so the value above is the admin default. */
  mayTestPurchaseIsDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UsersResponse {
  users: User[];
  total: number;
  page: number;
  limit: number;
}

type EditDraft = Pick<User, "displayName" | "email" | "isAdmin" | "pronouns" | "monthlyGenerationLimitOverrideUsd">;

interface AppSubscription {
  id: number;
  stripeSubscriptionId: string;
  plan: string;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  createdAt: string;
}

interface HistoryRecord {
  id: number;
  event: string;
  plan: string | null;
  amount: number | null;
  currency: string | null;
  createdAt: string;
  stripePaymentIntentId?: string | null;
  stripeInvoiceId?: string | null;
  stripeDisputeId?: string | null;
}

interface MembershipData {
  isLifetime: boolean;
  lifetimeEntitlement: {
    id: number;
    sourceType: "stripe_lifetime_payment" | "admin_grant";
    status: string;
    stripePaymentIntentId: string | null;
    amount: number | null;
    createdAt: string;
    grantedByAdminId: string | null;
    grantedByAdminLabel: string | null;
    grantReason: string | null;
    revokedByAdminLabel: string | null;
    revokedReason: string | null;
    revokedAt: string | null;
  } | null;
  /**
   * Whether an admin grant is currently active — which is NOT the same question
   * as `isLifetime`. A paid lifetime purchase also qualifies, but the revoke
   * endpoint only ever touches an active `admin_grant`, so gating the action on
   * aggregate qualification offered a button that could only 400.
   */
  hasActiveAdminGrant: boolean;
  appSubscription: AppSubscription | null;
  stripeSub: { id: string; status: string; current_period_end: number | null; cancel_at_period_end: boolean } | null;
  history: HistoryRecord[];
  liveMode: boolean;
}

const LIMIT = 50;

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
      {children}
    </label>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="h-9 px-3 flex items-center bg-muted/40 border border-border rounded-sm text-sm text-muted-foreground font-mono select-all truncate">
        {value || "—"}
      </div>
    </div>
  );
}

function displayName(u: User) {
  return u.displayName ?? u.email ?? u.id.slice(0, 12) + "…";
}

interface Administrator {
  id: string;
  displayName: string | null;
  email: string | null;
  adminNotifications: boolean;
  disputeNotifications: boolean;
  isActive: boolean;
}

interface AddUserForm {
  email: string;
  password: string;
  displayName: string;
  membershipTier: "unregistered" | "registered" | "legendary";
  isAdmin: boolean;
}

const EMPTY_ADD_FORM: AddUserForm = {
  email: "",
  password: "",
  displayName: "",
  membershipTier: "unregistered",
  isAdmin: false,
};

export default function AdminUsers() {
  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  // `?search=` opens the page on one account: the Reports page's third-strike prompt links here (launch Phase 9, increment 3).
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [loading, setLoading] = useState(false);

  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [verifyingEmail, setVerifyingEmail] = useState(false);

  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState<AddUserForm>(EMPTY_ADD_FORM);
  // Admin name fields follow the shared name rule too (identity-flow Phase 2).
  const addNameField = useNameField(addForm.displayName, (v) => setAddForm((f) => ({ ...f, displayName: v })));
  const editNameField = useNameField(draft?.displayName ?? "", (v) => setDraft((d) => (d ? { ...d, displayName: v } : d)));
  const [addError, setAddError] = useState<string | null>(null);
  const [addSaving, setAddSaving] = useState(false);

  const [deleteModal, setDeleteModal] = useState<null | "confirm-hard" | "deleting" | "done" | "error">(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteSummary, setDeleteSummary] = useState<{
    aiImagesDeleted?: number;
    memeImagesDeleted?: number;
    storageErrors?: number;
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteErrorStage, setDeleteErrorStage] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  /**
   * The suspend form's draft, null while the form is closed: the admin-only
   * reason and the optional note to the member (Issue #1110). One value, so
   * closing the form or changing the selected account discards both at once
   * and a note written for one member can never be sent to another
   * (PR #1216 round 1).
   */
  const [suspendDraft, setSuspendDraft] = useState<{ reason: string; memberNote: string } | null>(null);
  const [suspending, setSuspending] = useState(false);
  /** The corrected date of birth being entered, `YYYY-MM-DD`. */
  const [dobCorrection, setDobCorrection] = useState("");
  const [correctingDob, setCorrectingDob] = useState(false);

  const [administrators, setAdministrators] = useState<Administrator[]>([]);
  const administratorsById = useMemo(
    () => new Map(administrators.map((a) => [a.id, a])),
    [administrators],
  );
  const [adminNotifSaving, setAdminNotifSaving] = useState<{ id: string; field: "adminNotifications" | "disputeNotifications" } | null>(null);

  const [membershipData, setMembershipData] = useState<MembershipData | null>(null);
  const [membershipLoading, setMembershipLoading] = useState(false);
  const [lifetimeActionLoading, setLifetimeActionLoading] = useState(false);
  const [lifetimeActionResult, setLifetimeActionResult] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const membershipFetchCtrl = useRef(makeAbortController());
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(search), 300);
  }, [search]);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (showInactive) params.set("inactive", "true");
    fetch(`/api/admin/users?${params}`, { credentials: "include" })
      .then(async (r) => {
        const data = (await r.json()) as Partial<UsersResponse>;
        if (r.ok && Array.isArray(data.users)) {
          setUsers(data.users as User[]);
          setTotal(data.total ?? 0);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [page, debouncedSearch, showInactive]);

  useEffect(() => {
    fetch("/api/admin/administrators", { credentials: "include" })
      .then(async (r) => {
        if (r.ok) {
          const data = (await r.json()) as { administrators: Administrator[] };
          setAdministrators(data.administrators);
        }
      })
      .catch(() => {});
  }, []);

  async function toggleAdminNotif(
    admin: Administrator,
    field: "adminNotifications" | "disputeNotifications",
  ) {
    setAdminNotifSaving({ id: admin.id, field });
    const next = !admin[field];
    try {
      const res = await fetch(`/api/admin/users/${admin.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: next }),
      });
      if (res.ok) {
        setAdministrators((prev) =>
          prev.map((a) => a.id === admin.id ? { ...a, [field]: next } : a),
        );
      }
    } catch {}
    finally { setAdminNotifSaving(null); }
  }

  function fetchMembership(userId: string) {
    const { signal, isLatest } = membershipFetchCtrl.current.next();
    setMembershipLoading(true);
    setMembershipData(null);
    setLifetimeActionResult(null);
    fetch(`/api/admin/users/${userId}/membership`, { credentials: "include", signal })
      .then(async (r) => { if (r.ok) setMembershipData((await r.json()) as MembershipData); })
      .catch(() => {})
      .finally(() => { if (isLatest()) setMembershipLoading(false); });
  }

  /**
   * A finished action on one account: its list entry always takes the result,
   * and the open editor only while it still shows that account. Without the
   * guard, a slow response for A arriving after B was selected put A back in
   * the editor under B's draft, so Save wrote B's edits to A (PR #1608, review
   * round 1).
   */
  function applyUserResult(updated: User) {
    setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    setSelectedUser((prev) => (prev?.id === updated.id ? updated : prev));
  }

  function selectUser(user: User) {
    setSelectedUser(user);
    setTestPurchaseError(null);
    setSuspendDraft(null);
    setDraft({
      displayName: user.displayName ?? "",
      email: user.email ?? "",
      isAdmin: user.isAdmin,
      // Never a default: an account with no pronouns keeps none until it chooses.
      pronouns: user.pronouns ?? "",
      monthlyGenerationLimitOverrideUsd: user.monthlyGenerationLimitOverrideUsd,
    });
    setSaveResult(null);
    setDobCorrection("");
    fetchMembership(user.id);
  }

  function clearSelection() {
    setSelectedUser(null);
    setSuspendDraft(null);
    setDraft(null);
    setSaveResult(null);
    setDobCorrection("");
    setMembershipData(null);
    setLifetimeActionResult(null);
  }

  async function grantLifetime() {
    if (!selectedUser) return;
    setLifetimeActionLoading(true);
    setLifetimeActionResult(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/grant-lifetime`, {
        method: "POST", credentials: "include",
      });
      const data = (await res.json()) as { success?: boolean; user?: User; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Grant failed");
      if (data.user) {
        applyUserResult(data.user);
      }
      setLifetimeActionResult({ type: "success", message: "Legendary for Life granted." });
      fetchMembership(selectedUser.id);
    } catch (err) {
      setLifetimeActionResult({ type: "error", message: err instanceof Error ? err.message : "Grant failed" });
    } finally {
      setLifetimeActionLoading(false);
    }
  }

  async function revokeLifetime() {
    if (!selectedUser) return;
    setLifetimeActionLoading(true);
    setLifetimeActionResult(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/revoke-lifetime`, {
        method: "POST", credentials: "include",
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Revoke failed");
      setLifetimeActionResult({ type: "success", message: "Legendary for Life revoked." });
      fetchMembership(selectedUser.id);
    } catch (err) {
      setLifetimeActionResult({ type: "error", message: err instanceof Error ? err.message : "Revoke failed" });
    } finally {
      setLifetimeActionLoading(false);
    }
  }

  /**
   * Support's correction of a mistyped date of birth (launch Phase 14,
   * increment 4): stores the corrected date, 18 or over, and clears an
   * under-18 refusal, so the person can finish set-up.
   */
  async function correctDateOfBirth() {
    if (!selectedUser || !dobCorrection) return;
    setCorrectingDob(true);
    setSaveResult(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/correct-date-of-birth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ dateOfBirth: dobCorrection }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Correction failed");
      const updated: User = { ...selectedUser, dateOfBirth: dobCorrection, ageRefusedAt: null };
      applyUserResult(updated);
      setDobCorrection("");
      setSaveResult({
        type: "success",
        message: updated.onboardingCompletedAt
          ? "Date of birth corrected."
          : "Date of birth corrected. They can sign in and finish set-up now; it shows this date.",
      });
    } catch (err) {
      setSaveResult({ type: "error", message: err instanceof Error ? err.message : "Correction failed" });
    } finally {
      setCorrectingDob(false);
    }
  }

  async function verifyEmail() {
    if (!selectedUser) return;
    setVerifyingEmail(true);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/verify-email`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as { success?: boolean; user?: User; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Verification failed");
      applyUserResult(data.user!);
    } catch (err) {
      setSaveResult({ type: "error", message: err instanceof Error ? err.message : "Verification failed" });
    } finally {
      setVerifyingEmail(false);
    }
  }

  async function saveUser() {
    if (!selectedUser || !draft) return;
    setSaving(true);
    setSaveResult(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: draft.displayName || null,
          email: draft.email || null,
          isAdmin: draft.isAdmin,
          ...(draft.pronouns ? { pronouns: draft.pronouns } : {}),
          monthlyGenerationLimitOverrideUsd: draft.monthlyGenerationLimitOverrideUsd
            ? parseFloat(draft.monthlyGenerationLimitOverrideUsd)
            : null,
        }),
      });
      const data = (await res.json()) as { success?: boolean; user?: User; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      applyUserResult(data.user!);
      setSaveResult({ type: "success", message: "Saved successfully." });
    } catch (err) {
      setSaveResult({ type: "error", message: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  }

  // Saved on its own, at once, so saving the rest of the form never turns the
  // admin default into an explicit choice nobody made (Issue #1604).
  const [testPurchaseSaving, setTestPurchaseSaving] = useState(false);
  const [testPurchaseError, setTestPurchaseError] = useState<string | null>(null);
  async function toggleMayTestPurchase() {
    if (!selectedUser) return;
    setTestPurchaseSaving(true);
    setTestPurchaseError(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mayTestPurchase: !selectedUser.mayTestPurchase }),
      });
      const data = (await res.json()) as { user?: User; error?: string };
      if (!res.ok || !data.user) throw new Error(data.error ?? "Couldn't save. Try again.");
      applyUserResult(data.user);
    } catch (err) {
      setTestPurchaseError(err instanceof Error ? err.message : "Couldn't save. Try again.");
    } finally {
      setTestPurchaseSaving(false);
    }
  }

  async function addUser() {
    setAddError(null);
    if (!addForm.email.trim()) { setAddError("Email is required"); return; }
    if (!addForm.password) { setAddError("Password is required"); return; }
    if (addForm.password.length < 8) { setAddError("Password must be at least 8 characters"); return; }
    if (!addForm.displayName.trim()) { setAddError("Display name is required"); return; }
    setAddSaving(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: addForm.email.trim(),
          password: addForm.password,
          displayName: addForm.displayName.trim(),
          membershipTier: addForm.membershipTier,
          isAdmin: addForm.isAdmin,
        }),
      });
      const data = (await res.json()) as { success?: boolean; user?: User; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to create user");
      const newUser = data.user!;
      setUsers((prev) => [newUser, ...prev]);
      setTotal((t) => t + 1);
      setShowAddModal(false);
      setAddForm(EMPTY_ADD_FORM);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setAddSaving(false);
    }
  }

  async function deleteUser() {
    if (!selectedUser) return;
    setDeleting(true);
    setDeleteSummary(null);
    setDeleteError(null);
    setDeleteErrorStage(null);
    setDeleteModal("deleting");
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}?hard=true`, { method: "DELETE", credentials: "include" });
      const data = (await res.json()) as {
        error?: string;
        deleted?: boolean;
        message?: string;
        stage?: string;
        summary?: {
          aiImagesDeleted?: number;
          memeImagesDeleted?: number;
          storageErrors?: number;
        };
      };
      if (!res.ok) {
        setDeleteError(data.error ?? "Deletion failed");
        setDeleteErrorStage(data.stage ?? null);
        setDeleteModal("error");
        return;
      }
      // A hard delete the engine could not finish now (a billing dispute holds
      // it) is shown where it stopped; the hourly worker finishes it.
      if (data.deleted === false) {
        setDeleteError(data.message ?? "Not finished yet; the hourly job will complete it.");
        setDeleteErrorStage(data.stage ?? null);
        setDeleteModal("error");
        return;
      }
      setDeleteSummary(data.summary ?? null);
      setDeleteModal("done");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Delete failed");
      setDeleteErrorStage(null);
      setDeleteModal("error");
    } finally {
      setDeleting(false);
    }
  }

  function handleHardDeleteDone() {
    if (selectedUser) {
      setUsers((prev) => prev.filter((u) => u.id !== selectedUser.id));
      setTotal((t) => t - 1);
      clearSelection();
    }
    setDeleteModal(null);
    setDeleteSummary(null);
    setDeleteError(null);
    setDeleteErrorStage(null);
  }

  /**
   * The handle's remedy (launch Phase 6, increment 5): a system-assigned
   * handle replaces one that should not stand. The old one is held 30 days
   * and redirects nowhere; the server records who did it.
   */
  const [reassigning, setReassigning] = useState(false);
  async function reassignHandle() {
    if (!selectedUser?.handle) return;
    if (!window.confirm(`Replace @${selectedUser.handle} with a system-assigned handle? The old one stops working and nobody can take it for 30 days.`)) return;
    setReassigning(true);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/handle/reassign`, { method: "POST", credentials: "include" });
      const data = (await res.json().catch(() => ({}))) as { to?: string; error?: string };
      if (!res.ok || !data.to) throw new Error(data.error ?? "Reassigning the handle failed");
      applyUserResult({ ...selectedUser, handle: data.to });
      setSaveResult({ type: "success", message: `Handle replaced: now @${data.to}.` });
    } catch (err) {
      setSaveResult({ type: "error", message: (err as Error).message });
    } finally {
      setReassigning(false);
    }
  }

  /** Suspension (launch Phase 5, plan *Suspension*): the reason is admins' only; the person sees only that the account is suspended. */
  async function setSuspension(suspend: boolean) {
    if (!selectedUser) return;
    const reason = (suspendDraft?.reason ?? "").trim();
    const memberNote = (suspendDraft?.memberNote ?? "").trim();
    setSuspending(true);
    setSaveResult(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}/${suspend ? "suspend" : "unsuspend"}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(suspend ? { reason, memberNote } : {}),
      });
      const data = (await res.json()) as { error?: string; alreadySuspended?: boolean; wasSuspended?: boolean; notice?: SuspensionNotice };
      if (!res.ok) throw new Error(data.error ?? (suspend ? "Suspension failed" : "Unsuspending failed"));
      const updated: User = suspend
        ? { ...selectedUser, suspendedAt: new Date().toISOString(), suspendedReason: reason }
        : { ...selectedUser, suspendedAt: null, suspendedReason: null };
      applyUserResult(updated);
      setSuspendDraft(null);
      setSaveResult({ type: "success", message: suspensionResultMessage(suspend ? "suspend" : "unsuspend", data) });
    } catch (err) {
      setSaveResult({ type: "error", message: err instanceof Error ? err.message : "Request failed" });
    } finally {
      setSuspending(false);
    }
  }

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <AdminLayout title="Users">
      {/* Delete Modal */}
      {deleteModal && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <FocusedDialog aria-label="Delete user" onEscape={deleting || deleteModal === "deleting" ? undefined : deleteModal === "done" ? handleHardDeleteDone : () => { setDeleteModal(null); setDeleteError(null); setDeleteErrorStage(null); }} className="bg-card border border-border rounded-lg w-full max-w-sm p-6 flex flex-col gap-5 shadow-xl">
            {deleteModal === "confirm-hard" ? (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5 text-destructive" />
                  </div>
                  <div>
                    <h2 className="font-display font-bold text-foreground uppercase tracking-wide">Confirm Hard Delete</h2>
                    <p className="text-xs text-muted-foreground mt-0.5">This action cannot be undone.</p>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  You are about to <span className="text-destructive font-semibold">permanently delete</span> all data for{" "}
                  <span className="font-medium text-foreground">
                    {selectedUser.displayName ?? selectedUser.email ?? selectedUser.id}
                  </span>
                  . This cannot be reversed.
                </p>
                <p className="text-sm text-muted-foreground">
                  If they asked to delete their account themselves, this overrides that request: their comments, pending submissions and reactions are deleted too, rather than kept as a former member's.
                </p>
                <div className="flex gap-3">
                  <Button
                    onClick={deleteUser}
                    isLoading={deleting}
                    className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive"
                  >
                    <Trash2 className="w-4 h-4" /> Delete Forever
                  </Button>
                  <Button variant="outline" onClick={() => setDeleteModal(null)} className="flex-1" disabled={deleting}>
                    Cancel
                  </Button>
                </div>
              </>
            ) : deleteModal === "deleting" || deleteModal === "done" || deleteModal === "error" ? (
              <>
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${deleteModal === "done" ? "bg-green-500/10" : deleteModal === "error" ? "bg-destructive/10" : "bg-muted"}`}>
                    {deleteModal === "done" ? (
                      <CheckCircle className="w-5 h-5 text-green-500" />
                    ) : deleteModal === "error" ? (
                      <XCircle className="w-5 h-5 text-destructive" />
                    ) : (
                      <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
                    )}
                  </div>
                  <div>
                    <h2 className="font-display font-bold text-foreground uppercase tracking-wide">
                      {deleteModal === "done" ? "Deletion Complete" : deleteModal === "error" ? "Deletion Failed" : "Deleting User…"}
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[220px]">
                      {selectedUser.displayName ?? selectedUser.email ?? selectedUser.id}
                    </p>
                  </div>
                </div>

                {/* Indeterminate progress bar — shown only while in-flight */}
                {deleteModal === "deleting" && (
                  <div className="w-full h-1 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-destructive rounded-full animate-[indeterminate_1.5s_ease-in-out_infinite]" style={{ width: "40%" }} />
                  </div>
                )}

                {/* Checklist
                    The account deletion engine's stage → failed index:
                      accepted:1  subscription_cancelled/notified/held:2  purging:3
                    Items before failedIndex → green; failedIndex → red X; after → neutral
                */}
                {(() => {
                  // The account deletion engine's stages (launch Phase 5):
                  // the stage a failure or a hold stopped at marks its row.
                  const stageToFailedIndex: Record<string, number> = {
                    accepted: 1,
                    subscription_cancelled: 2,
                    notified: 2,
                    held: 2,
                    purging: 3,
                  };
                  const failedIndex =
                    deleteModal === "error"
                      ? stageToFailedIndex[deleteErrorStage ?? "purging"] ?? 0
                      : -1;
                  const isDone = (i: number) => deleteModal === "done" || (deleteModal === "error" && i < failedIndex);
                  const isFailed = (i: number) => deleteModal === "error" && i === failedIndex;
                  const isNeutral = (i: number) => deleteModal === "error" && i > failedIndex;

                  const items = [
                    "Signing the account out and hiding its content",
                    "Canceling subscriptions",
                    deleteErrorStage === "held" ? "Held by an open billing dispute" : "Checking for billing disputes",
                    "Removing files, content and the account (facts stay, credited to a former member)",
                  ];

                  return (
                    <ul className="flex flex-col gap-2">
                      {items.map((label, i) => (
                        <li key={i} className="flex items-center gap-3 text-sm">
                          <span className="shrink-0 w-5 h-5 flex items-center justify-center">
                            {isDone(i) ? (
                              <CheckCircle className="w-4 h-4 text-green-500" />
                            ) : isFailed(i) ? (
                              <XCircle className="w-4 h-4 text-destructive" />
                            ) : isNeutral(i) ? (
                              <span className="w-4 h-4 rounded-full border border-border/50" />
                            ) : (
                              <Loader2 className="w-4 h-4 text-muted-foreground animate-spin" />
                            )}
                          </span>
                          <span className={isDone(i) ? "text-foreground" : isFailed(i) ? "text-destructive" : "text-muted-foreground"}>
                            {label}
                          </span>
                        </li>
                      ))}
                    </ul>
                  );
                })()}

                {/* Storage errors note */}
                {deleteModal === "done" && deleteSummary && (deleteSummary.storageErrors ?? 0) > 0 && (
                  <p className="text-xs text-yellow-600 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    {deleteSummary.storageErrors} storage file{(deleteSummary.storageErrors ?? 0) !== 1 ? "s" : ""} could not be deleted and may need manual cleanup.
                  </p>
                )}

                {/* Error message */}
                {deleteModal === "error" && deleteError && (
                  <p className="text-sm text-destructive flex items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    {deleteError}
                  </p>
                )}

                {deleteModal !== "deleting" && (
                  <Button
                    onClick={deleteModal === "done"
                      ? handleHardDeleteDone
                      : () => { setDeleteModal(null); setDeleteError(null); setDeleteErrorStage(null); }}
                    variant={deleteModal === "done" ? "primary" : "outline"}
                  >
                    {deleteModal === "done" ? "Done" : "Close"}
                  </Button>
                )}
              </>
            ) : null}
          </FocusedDialog>
        </div>
      )}

      {/* Add User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <FocusedDialog aria-label="Add user" onEscape={() => { setShowAddModal(false); setAddForm(EMPTY_ADD_FORM); setAddError(null); }} className="bg-card border border-border rounded-lg w-full max-w-md p-6 flex flex-col gap-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-foreground uppercase tracking-wide flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-primary" />
                Add User
              </h2>
              <button
                onClick={() => { setShowAddModal(false); setAddForm(EMPTY_ADD_FORM); setAddError(null); }}
                className="p-1 text-muted-foreground hover:text-foreground transition-colors"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <FieldLabel>Display Name <span className="text-destructive">*</span></FieldLabel>
              <Input
                {...addNameField.inputProps}
                placeholder="Name inserted into personalized facts (e.g. David Franklin)"
              />
              <NameFieldHint hint={addNameField.hint} />
            </div>

            <div>
              <FieldLabel>Email <span className="text-destructive">*</span></FieldLabel>
              <Input
                type="email"
                value={addForm.email}
                onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="user@example.com"
              />
            </div>

            <div>
              <FieldLabel>Password <span className="text-destructive">*</span></FieldLabel>
              <Input
                type="password"
                value={addForm.password}
                onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                placeholder="Min. 8 characters"
              />
            </div>

            <div>
              <FieldLabel>Membership Tier</FieldLabel>
              <div className="flex gap-2">
                {(["unregistered", "registered", "legendary"] as const).map((tier) => {
                  const isActive = addForm.membershipTier === tier;
                  const activeClass =
                    tier === "legendary"
                      ? "border-amber-500 bg-amber-500/10 text-amber-400"
                      : tier === "registered"
                      ? "border-yellow-500 bg-yellow-500/10 text-yellow-500"
                      : "border-primary bg-primary/10 text-primary";
                  return (
                    <button
                      key={tier}
                      onClick={() => setAddForm((f) => ({ ...f, membershipTier: tier }))}
                      className={`flex-1 flex items-center justify-center gap-2 h-9 rounded-sm border text-sm font-medium transition-colors ${
                        isActive ? activeClass : "border-border text-muted-foreground hover:border-primary/40"
                      }`}
                    >
                      {tier === "legendary" ? <Gem className="w-3.5 h-3.5" /> : tier === "registered" ? <Crown className="w-3.5 h-3.5" /> : <Star className="w-3.5 h-3.5" />}
                      {tier === "legendary" ? "Legendary" : tier === "registered" ? "Registered" : "Unregistered"}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <FieldLabel>Admin Access</FieldLabel>
              <button
                onClick={() => setAddForm((f) => ({ ...f, isAdmin: !f.isAdmin }))}
                className={`w-full h-9 flex items-center justify-center gap-2 rounded-sm border text-sm font-medium transition-colors ${
                  addForm.isAdmin
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/40"
                }`}
              >
                {addForm.isAdmin ? <Shield className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}
                {addForm.isAdmin ? "Admin" : "Not Admin"}
              </button>
            </div>

            {addError && (
              <div className="flex items-start gap-2 text-sm px-3 py-2.5 rounded-sm bg-destructive/10 text-destructive border border-destructive/30">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                {addError}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <Button onClick={addUser} isLoading={addSaving} className="flex-1">
                <UserPlus className="w-4 h-4" /> Create User
              </Button>
              <Button
                variant="outline"
                onClick={() => { setShowAddModal(false); setAddForm(EMPTY_ADD_FORM); setAddError(null); }}
                className="flex-1"
              >
                Cancel
              </Button>
            </div>
          </FocusedDialog>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Left — user list */}
        <div className="bg-card border border-border rounded-lg overflow-hidden flex flex-col">
          <div className="p-3 sm:p-4 border-b border-border flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="relative flex-1 min-w-[60%]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search name, email, or ID…"
                className="pl-9 h-11"
              />
            </div>
            <button
              onClick={() => { setShowInactive((v) => !v); setPage(1); }}
              title={showInactive ? "Hide inactive users" : "Show inactive users"}
              aria-label={showInactive ? "Hide inactive users" : "Show inactive users"}
              className={`shrink-0 flex items-center justify-center min-w-[44px] min-h-[44px] rounded-sm border text-xs font-medium transition-colors ${
                showInactive
                  ? "border-yellow-500/60 bg-yellow-500/10 text-yellow-500"
                  : "border-border text-muted-foreground hover:border-yellow-500/40 hover:text-yellow-500"
              }`}
            >
              <UserX className="w-4 h-4" />
            </button>
            <Button
              size="sm"
              className="min-h-[44px]"
              onClick={() => { setAddForm(EMPTY_ADD_FORM); setAddError(null); setShowAddModal(true); }}
            >
              <UserPlus className="w-4 h-4" />
              <span className="hidden sm:inline">Add User</span>
              <span className="sr-only sm:hidden">Add User</span>
            </Button>
            <span className="basis-full sm:basis-auto sm:ml-auto text-xs sm:text-sm text-muted-foreground whitespace-nowrap">
              {total} user{total !== 1 ? "s" : ""}
            </span>
          </div>

          <div className="flex-1 overflow-auto divide-y divide-border">
            {loading ? (
              <div className="p-8 text-center text-muted-foreground text-sm"><BusyLabel>Loading…</BusyLabel></div>
            ) : users.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground text-sm">No users found.</div>
            ) : (
              users.map((user) => {
                const isSelected = selectedUser?.id === user.id;
                const isInactive = !user.isActive;
                return (
                  <div
                    key={user.id}
                    onClick={() => selectUser(user)}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    onKeyDown={activateOnKey(() => selectUser(user))}
                    className={`flex items-center gap-3 px-4 py-3 cursor-pointer group transition-colors ${
                      isInactive ? "opacity-50" : ""
                    } ${
                      isSelected
                        ? "bg-primary/10 border-l-2 border-primary"
                        : "hover:bg-muted/40 border-l-2 border-transparent"
                    }`}
                  >
                    {/* Avatar */}
                    {user.profileImageUrl ? (
                      <img src={user.profileImageUrl} alt="" className="w-8 h-8 rounded-full shrink-0 object-cover" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0 text-xs font-bold text-muted-foreground">
                        {(user.displayName?.[0] ?? user.email?.[0] ?? "?").toUpperCase()}
                      </div>
                    )}

                    {/* Name + meta */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium text-foreground truncate">{displayName(user)}</span>
                        {user.isAdmin && <Shield className="w-3 h-3 text-primary shrink-0" aria-label="Admin" />}
                        {user.isAdmin && (() => {
                          const adminEntry = administratorsById.get(user.id);
                          if (!adminEntry) return null;
                          const bothOff = !adminEntry.adminNotifications && !adminEntry.disputeNotifications;
                          const modOff = !adminEntry.adminNotifications && adminEntry.disputeNotifications;
                          const dispOff = adminEntry.adminNotifications && !adminEntry.disputeNotifications;
                          if (bothOff) {
                            return (
                              <span
                                className="flex items-center gap-0.5 text-[10px] font-medium text-muted-foreground bg-muted/60 border border-border/60 px-1 py-0.5 rounded shrink-0"
                                title="All notifications off"
                              >
                                <BellOff className="w-2.5 h-2.5" />
                                off
                              </span>
                            );
                          }
                          if (modOff) {
                            return (
                              <span
                                className="flex items-center gap-0.5 text-[10px] font-medium text-muted-foreground bg-muted/60 border border-border/60 px-1 py-0.5 rounded shrink-0"
                                title="Moderation alerts off"
                              >
                                <BellOff className="w-2.5 h-2.5" />
                                mod
                              </span>
                            );
                          }
                          if (dispOff) {
                            return (
                              <span
                                className="flex items-center gap-0.5 text-[10px] font-medium text-muted-foreground bg-muted/60 border border-border/60 px-1 py-0.5 rounded shrink-0"
                                title="Dispute alerts off"
                              >
                                <BellOff className="w-2.5 h-2.5" />
                                disp
                              </span>
                            );
                          }
                          return null;
                        })()}
                        {user.membershipTier === "legendary" && <Gem className="w-3 h-3 text-yellow-500 shrink-0" aria-label="Legendary" />}
                        {user.membershipTier === "registered" && <Crown className="w-3 h-3 text-yellow-500 shrink-0" aria-label="Registered" />}
                        {user.suspendedAt && <span className="text-[10px] font-bold text-destructive bg-destructive/15 px-1 py-0.5 rounded shrink-0">SUSPENDED</span>}
                        {isInactive && <span className="text-[10px] font-bold text-yellow-600 bg-yellow-500/15 px-1 py-0.5 rounded shrink-0">INACTIVE</span>}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {user.email ?? user.id.slice(0, 16) + "…"}
                      </div>
                    </div>

                    {/* Joined + pencil */}
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-muted-foreground hidden sm:block">
                        {new Date(user.createdAt).toLocaleDateString()}
                      </span>
                      <Pencil className={`w-3.5 h-3.5 transition-opacity ${isSelected ? "text-primary opacity-100" : "text-muted-foreground opacity-0 group-hover:opacity-100"}`} />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {totalPages > 1 && (
            <div className="p-3 border-t border-border flex items-center justify-between">
              <Button variant="ghost" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                Previous
              </Button>
              <span className="text-xs text-muted-foreground">Page {page} of {totalPages}</span>
              <Button variant="ghost" size="sm" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                Next
              </Button>
            </div>
          )}
        </div>

        {/* Right — edit panel or placeholder */}
        {selectedUser && draft ? (
          <div className="bg-card border border-border rounded-lg p-5 flex flex-col gap-4">
            {/* Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {selectedUser.profileImageUrl ? (
                  <img src={selectedUser.profileImageUrl} alt="" className="w-10 h-10 rounded-full object-cover" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground">
                    {(selectedUser.displayName?.[0] ?? selectedUser.email?.[0] ?? "?").toUpperCase()}
                  </div>
                )}
                <h2 className="font-display font-bold text-foreground uppercase tracking-wide flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-primary" />
                  Edit User
                </h2>
              </div>
              <button onClick={clearSelection} className="p-1 text-muted-foreground hover:text-foreground transition-colors" title="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Read-only identity */}
            <div className="grid grid-cols-1 gap-2">
              <ReadOnlyField label="User ID" value={selectedUser.id} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ReadOnlyField label="Joined" value={new Date(selectedUser.createdAt).toLocaleString()} />
              <div>
                <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">Stripe Customer ID</p>
                {selectedUser.stripeCustomerId ? (
                  membershipData ? (
                    <StripeLink
                      entity="customers"
                      id={selectedUser.stripeCustomerId}
                      liveMode={membershipData.liveMode}
                      label={selectedUser.stripeCustomerId}
                      className="flex items-center gap-1.5 text-sm font-mono text-primary hover:underline truncate"
                    />
                  ) : (
                    <p className="text-sm font-mono text-muted-foreground truncate">{selectedUser.stripeCustomerId}</p>
                  )
                ) : (
                  <p className="text-sm text-muted-foreground italic">—</p>
                )}
              </div>
            </div>

            {/* Display Name */}
            <div>
              <FieldLabel>Display Name</FieldLabel>
              <Input
                {...editNameField.inputProps}
                placeholder="Name inserted into personalized facts"
              />
              <NameFieldHint hint={editNameField.hint} />
            </div>

            {/* Email + Username */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Email</FieldLabel>
                <Input
                  type="email"
                  value={draft.email ?? ""}
                  onChange={(e) => setDraft((d) => d ? { ...d, email: e.target.value } : d)}
                  placeholder="user@example.com"
                />
              </div>
            </div>

            {/* Credits (launch Phase 7): the balance, the ledger and an adjustment */}
            <div>
              <FieldLabel>Credits</FieldLabel>
              <UserCredits key={`${selectedUser.id}:${selectedUser.emailVerifiedAt ?? ""}`} userId={selectedUser.id} />
            </div>

            {/* Generation Costs */}
            <div>
              <FieldLabel>Generation Costs</FieldLabel>
              <SpendInline userId={selectedUser.id} isAdmin />
            </div>

            {/* Monthly Generation Limit Override */}
            <div>
              <FieldLabel>Monthly Generation Limit Override (USD)</FieldLabel>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={draft.monthlyGenerationLimitOverrideUsd ?? ""}
                onChange={(e) => setDraft((d) => d ? { ...d, monthlyGenerationLimitOverrideUsd: e.target.value || null } : d)}
                placeholder="Leave blank to use global default"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {draft.monthlyGenerationLimitOverrideUsd
                  ? <span className="text-yellow-500 font-medium">Override active — user has a custom limit of ${parseFloat(draft.monthlyGenerationLimitOverrideUsd).toFixed(2)}/mo</span>
                  : "Blank = inherits the global Legendary budget (admin config)"}
              </p>
            </div>

            {/* Membership Status */}
            <div className="border border-border rounded-sm overflow-hidden">
              <div className="px-3 py-2 bg-muted/40 border-b border-border flex items-center gap-2">
                <CreditCard className="w-3.5 h-3.5 text-primary" />
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Membership Status</span>
                {membershipLoading && <span className="text-xs text-muted-foreground ml-auto"><BusyLabel>Loading…</BusyLabel></span>}
              </div>

              <div className="p-3 flex flex-col gap-3">
                {/* Legendary for Life */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Infinity className={`w-4 h-4 ${membershipData?.isLifetime ? "text-amber-400" : "text-muted-foreground"}`} />
                    <div>
                      <p className="text-xs font-semibold text-foreground">Legendary for Life</p>
                      {/* Rendered whenever a row exists, independent of current
                          qualification — history is append-only, and a revoked
                          grant or a refunded purchase must stay visible and
                          marked as such, not disappear behind "Not granted". */}
                      {membershipData?.lifetimeEntitlement ? (
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {membershipData.lifetimeEntitlement.status === "revoked"
                              ? "Revoked grant"
                              : membershipData.lifetimeEntitlement.status === "refunded"
                                ? "Refunded"
                                : "Granted"}{" "}
                            {new Date(membershipData.lifetimeEntitlement.createdAt).toLocaleDateString()}
                            {membershipData.lifetimeEntitlement.sourceType === "admin_grant" ? (
                              <span>
                                {" (admin"}
                                {membershipData.lifetimeEntitlement.grantedByAdminLabel && (
                                  <span className="font-medium">
                                    {": "}
                                    {membershipData.lifetimeEntitlement.grantedByAdminLabel}
                                  </span>
                                )}
                                {")"}
                              </span>
                            ) : ""}
                          </p>
                          {/* The reason is collected at grant time and is durable —
                              showing only who granted it loses half the record. */}
                          {membershipData.lifetimeEntitlement.sourceType === "admin_grant" &&
                            membershipData.lifetimeEntitlement.grantReason && (
                            <p className="text-xs text-muted-foreground italic">
                              “{membershipData.lifetimeEntitlement.grantReason}”
                            </p>
                          )}
                          {membershipData.lifetimeEntitlement.status === "revoked" && (
                            <p className="text-xs text-destructive">
                              Revoked
                              {membershipData.lifetimeEntitlement.revokedAt
                                ? ` ${new Date(membershipData.lifetimeEntitlement.revokedAt).toLocaleDateString()}`
                                : ""}
                              {membershipData.lifetimeEntitlement.revokedByAdminLabel
                                ? ` by ${membershipData.lifetimeEntitlement.revokedByAdminLabel}`
                                : ""}
                              {membershipData.lifetimeEntitlement.revokedReason
                                ? ` — ${membershipData.lifetimeEntitlement.revokedReason}`
                                : ""}
                            </p>
                          )}
                          {membershipData.lifetimeEntitlement.sourceType !== "admin_grant" &&
                            membershipData.lifetimeEntitlement.stripePaymentIntentId && (
                            <div className="mt-0.5">
                              <StripeLink
                                entity="payment_intents"
                                id={membershipData.lifetimeEntitlement.stripePaymentIntentId}
                                liveMode={membershipData.liveMode}
                                label={membershipData.lifetimeEntitlement.stripePaymentIntentId}
                                className="flex items-center gap-1 text-xs text-muted-foreground font-mono hover:text-primary hover:underline transition-colors"
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">{membershipLoading ? "—" : "Not granted"}</p>
                      )}
                    </div>
                  </div>
                  {/* Revoke acts ONLY on an active admin grant, so it is offered
                      only when there is one. Gating on `isLifetime` also offered
                      it for a paid lifetime purchase, where the endpoint can only
                      answer "no active admin grant" — an action the panel
                      presented as valid and the server always refused. A paid
                      purchaser gets neither button: comping them is meaningless,
                      and un-selling them is a refund, not a revoke. */}
                  {!membershipLoading && (
                    membershipData?.hasActiveAdminGrant ? (
                      <button
                        onClick={revokeLifetime}
                        disabled={lifetimeActionLoading}
                        className="text-xs px-2 py-1 rounded-sm border border-destructive/40 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        {lifetimeActionLoading ? <Loader2 aria-label="Loading" className="inline h-3 w-3 animate-spin align-[-2px]" /> : "Revoke"}
                      </button>
                    ) : membershipData?.isLifetime ? null : (
                      <button
                        onClick={grantLifetime}
                        disabled={lifetimeActionLoading}
                        className="text-xs px-2 py-1 rounded-sm border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        {lifetimeActionLoading ? <Loader2 aria-label="Loading" className="inline h-3 w-3 animate-spin align-[-2px]" /> : "Grant"}
                      </button>
                    )
                  )}
                </div>

                {lifetimeActionResult && (
                  <div className={`flex items-start gap-2 text-xs px-2.5 py-2 rounded-sm border ${
                    lifetimeActionResult.type === "success"
                      ? "bg-green-500/10 text-green-400 border-green-500/30"
                      : "bg-destructive/10 text-destructive border-destructive/30"
                  }`}>
                    {lifetimeActionResult.type === "success"
                      ? <CheckCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      : <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                    {lifetimeActionResult.message}
                  </div>
                )}

                {/* Active subscription */}
                <div className="border-t border-border pt-3">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Subscription</p>
                  {membershipLoading ? (
                    <p className="text-xs text-muted-foreground"><BusyLabel>Loading…</BusyLabel></p>
                  ) : membershipData?.appSubscription ? (
                    <div className="flex flex-col gap-1.5">
                      <SubscriptionInfo
                        key={selectedUser.id}
                        variant="compact"
                        liveMode={membershipData.liveMode}
                        data={{
                          isLifetime: membershipData.isLifetime,
                          cancelAtPeriodEnd: membershipData.appSubscription.cancelAtPeriodEnd,
                          periodEnd: membershipData.stripeSub?.current_period_end
                            ? new Date(Number(membershipData.stripeSub.current_period_end) * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
                            : membershipData.appSubscription.currentPeriodEnd
                            ? new Date(membershipData.appSubscription.currentPeriodEnd).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
                            : null,
                          status: membershipData.appSubscription.status,
                          plan: membershipData.appSubscription.plan,
                          history: membershipData.history,
                        }}
                      />
                      {membershipData.history.length === 0 && (
                        <p className="text-xs text-muted-foreground italic border-t border-border pt-3 mt-1">No payment history</p>
                      )}
                      <div className="mt-1">
                        <StripeLink
                          entity="subscriptions"
                          id={membershipData.appSubscription.stripeSubscriptionId}
                          liveMode={membershipData.liveMode}
                          label={membershipData.appSubscription.stripeSubscriptionId}
                          className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono hover:text-primary hover:underline transition-colors"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-xs text-muted-foreground italic">No active subscription</p>
                      {membershipData && membershipData.history.length > 0 && (
                        <SubscriptionInfo
                          key={selectedUser.id}
                          variant="compact"
                          liveMode={membershipData.liveMode}
                          data={{
                            isLifetime: membershipData.isLifetime,
                            cancelAtPeriodEnd: false,
                            periodEnd: null,
                            status: null,
                            plan: null,
                            history: membershipData.history,
                          }}
                        />
                      )}
                      {membershipData && membershipData.history.length === 0 && (
                        <p className="text-xs text-muted-foreground italic">No payment history</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Pronouns */}
            <div>
              <FieldLabel>Pronouns</FieldLabel>
              <PronounEditor
                value={draft.pronouns ?? ""}
                onChange={(val) => setDraft((d) => d ? { ...d, pronouns: val || null } : d)}
              />
            </div>

            {/* Toggle flags */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Admin Access</FieldLabel>
                <button
                  onClick={() => setDraft((d) => d ? { ...d, isAdmin: !d.isAdmin } : d)}
                  className={`w-full h-9 flex items-center justify-center gap-2 rounded-sm border text-sm font-medium transition-colors ${
                    draft.isAdmin
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:border-primary/40"
                  }`}
                >
                  {draft.isAdmin ? <Shield className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}
                  {draft.isAdmin ? "Admin" : "Not Admin"}
                </button>
              </div>
              <div>
                <FieldLabel>Account set-up</FieldLabel>
                <div className="w-full h-9 flex items-center justify-center gap-3 rounded-sm border border-border text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${selectedUser?.emailVerifiedAt ? "bg-green-500" : "bg-muted-foreground"}`} />
                    {selectedUser?.emailVerifiedAt ? "Email verified" : "Email unverified"}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${selectedUser?.onboardingCompletedAt ? "bg-green-500" : "bg-muted-foreground"}`} />
                    {selectedUser?.onboardingCompletedAt ? "Onboarded" : "Not onboarded"}
                  </span>
                </div>
              </div>
            </div>

            {/* May make test purchases (Issue #1604) */}
            <div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-sm text-foreground" id="admin-user-may-test-purchase-label">
                    May make test purchases
                    {selectedUser.mayTestPurchaseIsDefault && <span className="ml-1 text-xs font-normal text-muted-foreground">(admin default)</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Lets this account buy with Stripe&apos;s test card while payments are in test mode. Has no effect in live mode.
                  </p>
                </div>
                <Switch
                  checked={selectedUser.mayTestPurchase}
                  onCheckedChange={() => { void toggleMayTestPurchase(); }}
                  aria-labelledby="admin-user-may-test-purchase-label"
                  disabled={testPurchaseSaving}
                  data-testid="admin-user-may-test-purchase"
                />
              </div>
              {testPurchaseError && <p className="mt-1 text-xs text-destructive" role="alert">{testPurchaseError}</p>}
            </div>

            {/* Email verification */}
            <div>
              <FieldLabel>Email Verified</FieldLabel>
              {selectedUser.emailVerifiedAt ? (
                <div className="w-full h-9 flex items-center justify-center gap-2 rounded-sm border border-green-500 bg-green-500/10 text-green-500 text-sm font-medium">
                  <MailCheck className="w-4 h-4" />
                  Verified {new Date(selectedUser.emailVerifiedAt).toLocaleDateString()}
                </div>
              ) : (
                <button
                  onClick={verifyEmail}
                  disabled={verifyingEmail}
                  className="w-full h-9 flex items-center justify-center gap-2 rounded-sm border border-border text-muted-foreground hover:border-green-500/40 hover:text-green-500 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <MailCheck className="w-4 h-4" />
                  {verifyingEmail ? <BusyLabel>Verifying…</BusyLabel> : "Mark as Verified"}
                </button>
              )}
            </div>

            {/* Date of birth: support's correction (launch Phase 14, increment 4) */}
            <div className="space-y-2" data-testid="admin-dob">
              <FieldLabel>Date of Birth</FieldLabel>
              <p className="text-xs text-muted-foreground">
                {selectedUser.ageRefusedAt
                  ? `Gave a date under 18 at set-up on ${new Date(selectedUser.ageRefusedAt).toLocaleDateString()}; it was not stored, and the account is shown the adults-only screen.`
                  : selectedUser.dateOfBirth
                    ? `Stored: ${selectedUser.dateOfBirth}.`
                    : "None stored yet."}
              </p>
              <div className="flex gap-2">
                <Input
                  type="date"
                  aria-label="Corrected date of birth"
                  value={dobCorrection}
                  onChange={(e) => setDobCorrection(e.target.value)}
                  className="flex-1"
                />
                <Button variant="outline" onClick={correctDateOfBirth} isLoading={correctingDob} disabled={!dobCorrection}>
                  Correct date of birth
                </Button>
              </div>
            </div>

            {/* Save result */}
            {saveResult && (
              <div className={`flex items-start gap-2 text-sm px-3 py-2.5 rounded-sm ${
                saveResult.type === "success"
                  ? "bg-green-500/10 text-green-400 border border-green-500/30"
                  : "bg-destructive/10 text-destructive border border-destructive/30"
              }`}>
                {saveResult.type === "success"
                  ? <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
                {saveResult.message}
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-3 pt-1">
              <Button onClick={saveUser} isLoading={saving} className="flex-1" data-testid="admin-user-save">
                <Save className="w-4 h-4" /> Save Changes
              </Button>
              <Button variant="outline" onClick={clearSelection} className="flex-1">
                Cancel
              </Button>
            </div>

            <div className="border-t border-border pt-3 flex items-center justify-between gap-2 text-xs" data-testid="admin-user-handle">
              {selectedUser.handle ? (
                <>
                  <span>Handle: <a href={`/@${selectedUser.handle}`} target="_blank" rel="noreferrer" className="font-mono underline">@{selectedUser.handle}</a></span>
                  <Button variant="outline" size="sm" onClick={() => void reassignHandle()} isLoading={reassigning} data-testid="admin-user-handle-reassign">
                    Reassign handle
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground">No handle yet (set-up not finished).</span>
              )}
            </div>

            <div className="border-t border-border pt-3 flex flex-col gap-2">
              {selectedUser.suspendedAt ? (
                <>
                  <div className="flex items-start gap-2 px-1 py-1 text-xs text-destructive">
                    <Ban className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      <span className="font-medium">Suspended {new Date(selectedUser.suspendedAt).toLocaleDateString()}.</span>{" "}
                      <span className="text-muted-foreground">Reason (admins only): {selectedUser.suspendedReason ?? "none recorded"}</span>
                    </span>
                  </div>
                  <Button variant="outline" onClick={() => setSuspension(false)} isLoading={suspending} className="w-full">
                    <Ban className="w-4 h-4" /> Unsuspend User
                  </Button>
                </>
              ) : suspendDraft !== null ? (
                <div className="flex flex-col gap-2">
                  <label htmlFor="suspend-reason" className="text-xs text-muted-foreground">
                    Why? Only admins see this. They are signed out everywhere and are told the account is suspended, never this reason.
                  </label>
                  <Input
                    id="suspend-reason"
                    value={suspendDraft.reason}
                    maxLength={500 /* SUSPENSION_REASON_MAX in the API's lib/accountSuspension.ts */}
                    onChange={(e) => setSuspendDraft({ ...suspendDraft, reason: e.target.value })}
                    placeholder="e.g. spam comments"
                  />
                  <label htmlFor="suspend-member-note" className="text-xs text-muted-foreground">
                    Note to the member (optional) — this goes in the email they receive. Don&apos;t repeat anything you wouldn&apos;t say to them.
                  </label>
                  <Textarea
                    id="suspend-member-note"
                    value={suspendDraft.memberNote}
                    maxLength={1000 /* SUSPENSION_MEMBER_NOTE_MAX in the API's lib/email.ts */}
                    onChange={(e) => setSuspendDraft({ ...suspendDraft, memberNote: e.target.value })}
                    rows={3}
                  />
                  <div className="flex gap-2">
                    <Button
                      onClick={() => setSuspension(true)}
                      isLoading={suspending}
                      disabled={!suspendDraft.reason.trim()}
                      className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive"
                    >
                      <Ban className="w-4 h-4" /> Suspend
                    </Button>
                    <Button variant="outline" onClick={() => setSuspendDraft(null)} className="flex-1" disabled={suspending}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" onClick={() => setSuspendDraft({ reason: "", memberNote: "" })} className="w-full">
                  <Ban className="w-4 h-4" /> Suspend User
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setDeleteModal("confirm-hard")}
                className="w-full text-destructive border-destructive/30 hover:bg-destructive/10 hover:border-destructive/60"
              >
                <Trash2 className="w-4 h-4" /> Delete User
              </Button>
            </div>
          </div>
        ) : (
          /* Placeholder when no user is selected */
          <div className="bg-card border border-dashed border-border rounded-lg flex flex-col items-center justify-center text-center p-12 text-muted-foreground gap-3">
            <Pencil className="w-8 h-8 opacity-30" />
            <p className="text-sm font-medium">Select a user from the list to edit their profile, toggle admin access, or change their membership tier.</p>
          </div>
        )}
      </div>

      {/* Account deletions in progress (launch Phase 5) */}
      <AccountDeletionsPanel />

      {/* Administrators — email notification settings */}
      {administrators.length > 0 && (
        <div className="mt-8 bg-card border border-border rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-3">
            <Shield className="w-4 h-4 text-destructive shrink-0" />
            <h2 className="font-display font-bold uppercase tracking-wide text-sm text-foreground">Administrators</h2>
            <span className="text-xs text-muted-foreground">— email notification settings</span>
          </div>
          <div className="divide-y divide-border">
            {administrators.map((admin) => {
              const modSaving = adminNotifSaving?.id === admin.id && adminNotifSaving.field === "adminNotifications";
              const dispSaving = adminNotifSaving?.id === admin.id && adminNotifSaving.field === "disputeNotifications";
              return (
                <div key={admin.id} className="flex items-center gap-4 px-5 py-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {admin.displayName ?? admin.email ?? admin.id.slice(0, 12) + "…"}
                    </p>
                    {admin.email && admin.displayName && (
                      <p className="text-xs text-muted-foreground truncate">{admin.email}</p>
                    )}
                  </div>
                  <button
                    onClick={() => toggleAdminNotif(admin, "adminNotifications")}
                    disabled={modSaving}
                    title={admin.adminNotifications ? "Moderation alerts on — click to disable" : "Moderation alerts off — click to enable"}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-sm border text-xs font-medium transition-colors disabled:opacity-50 ${
                      admin.adminNotifications
                        ? "border-green-500/50 bg-green-500/10 text-green-400 hover:bg-green-500/20"
                        : "border-border text-muted-foreground hover:border-muted-foreground/50"
                    }`}
                  >
                    {modSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : admin.adminNotifications ? (
                      <Bell className="w-3.5 h-3.5" />
                    ) : (
                      <BellOff className="w-3.5 h-3.5" />
                    )}
                    Moderation
                  </button>
                  <button
                    onClick={() => toggleAdminNotif(admin, "disputeNotifications")}
                    disabled={dispSaving}
                    title={admin.disputeNotifications ? "Dispute alerts on — click to disable" : "Dispute alerts off — click to enable"}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-sm border text-xs font-medium transition-colors disabled:opacity-50 ${
                      admin.disputeNotifications
                        ? "border-destructive/60 bg-destructive/10 text-destructive hover:bg-destructive/20"
                        : "border-border text-muted-foreground hover:border-muted-foreground/50"
                    }`}
                  >
                    {dispSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : admin.disputeNotifications ? (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    ) : (
                      <BellOff className="w-3.5 h-3.5" />
                    )}
                    Disputes
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
