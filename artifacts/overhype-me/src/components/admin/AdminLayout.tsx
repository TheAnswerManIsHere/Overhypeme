import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { useSignOut } from "@/hooks/use-sign-out";
import { helpHrefFor } from "./helpMap";
import { useLandOnFragment } from "./useFragmentScroll";
import {
  LayoutDashboard,
  FileText,
  Users,
  CreditCard,
  Receipt,
  LogOut,
  Shield,
  ShieldCheck,
  ShieldOff,
  ChevronRight,
  Bot,
  PanelLeftClose,
  PanelLeftOpen,
  ToggleLeft,
  ShieldAlert,
  Siren,
  Flag,
  Undo2,
  Mail,
  MailPlus,
  Menu,
  X,
  FlaskConical,
  HeartPulse,
  BellRing,
  BookOpen,
  HelpCircle,
  ScanSearch,
  Clapperboard,
} from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { FocusedDialog } from "@/components/FocusedDialog";
import { edgesOf, needsOwnStop, Scroller, watchContents } from "@/components/ui/Scroller";

interface AdminLayoutProps {
  children: ReactNode;
  title: string;
}

/** Which count a menu item carries, from the dashboard's one read (`GET /admin/dashboard`, `menu`). */
/** `reports` is the Reports page's own count (`GET /admin/reports/count`), read beside the dashboard's. */
type BadgeKey = "moderation" | "safety" | "reports" | "refundsDisputes" | "emailQueue" | "invites";

interface NavItem { href: string; label: string; icon: typeof LayoutDashboard; exact?: boolean; badge: BadgeKey | false; /** A prototype only the dev site has: shown once the server says this is it. */ devSiteOnly?: true }

/**
 * The menu, grouped as in the dashboard mock-up David approved (launch Phase
 * 13, increment 1): Review, People, Money, System, Reference. Counts show on
 * the items that need action, from the same read as the dashboard, so the two
 * cannot disagree.
 */
export const NAV_GROUPS: Array<{ heading: string | null; items: NavItem[] }> = [
  { heading: null, items: [{ href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true, badge: false }] },
  { heading: "Review", items: [
    { href: "/admin/moderation", label: "Moderation", icon: ShieldAlert, badge: "moderation" },
    { href: "/admin/safety", label: "Safety", icon: Siren, badge: "safety" },
    { href: "/admin/reports", label: "Reports", icon: Flag, badge: "reports" },
    { href: "/admin/facts", label: "Facts", icon: FileText, badge: false },
  ] },
  { heading: "People", items: [
    { href: "/admin/users", label: "Users", icon: Users, badge: false },
    { href: "/admin/invites", label: "Invites", icon: MailPlus, badge: "invites" },
  ] },
  { heading: "Money", items: [
    { href: "/admin/billing", label: "Billing", icon: CreditCard, badge: false },
    { href: "/admin/costs", label: "Costs", icon: Receipt, badge: false },
    { href: "/admin/refunds-disputes", label: "Refunds & Disputes", icon: Undo2, badge: "refundsDisputes" },
  ] },
  { heading: "System", items: [
    { href: "/admin/operations", label: "Operations", icon: BellRing, badge: false },
    { href: "/admin/queue-health", label: "Queue Health", icon: HeartPulse, badge: false },
    { href: "/admin/email-queue", label: "Email Queue", icon: Mail, badge: "emailQueue" },
    { href: "/admin/trace", label: "Trace an image", icon: ScanSearch, badge: false },
    { href: "/admin/reels", label: "Reels", icon: Clapperboard, badge: false, devSiteOnly: true },
  ] },
  { heading: "Reference", items: [
    { href: "/admin/eval", label: "Eval", icon: FlaskConical, badge: false },
    { href: "/admin/ai", label: "AI Settings", icon: Bot, badge: false },
    { href: "/admin/features", label: "Features", icon: ToggleLeft, badge: false },
    { href: "/admin/help", label: "Help", icon: BookOpen, badge: false },
  ] },
];

/** Every menu item, in menu order. */
export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

const COLLAPSED_KEY = "admin_sidebar_collapsed";

/**
 * Leaves "view as user" mode. Deliberately server-driven: the toggle route
 * authorizes through the same real-admin resolution as everywhere else, over
 * all three grant mechanisms, so a bootstrap-email-only admin can use it too.
 */
async function resumeAdmin(): Promise<void> {
  try {
    await fetch("/api/auth/toggle-admin-mode", { method: "POST", credentials: "include" });
  } catch {
    /* best-effort — the reload re-reads real state either way */
  }
  window.location.reload();
}

/**
 * The collapsed menu's one number: every count that is work waiting on the
 * admin. Unopened invites are information, not work, so they are left out
 * (launch Phase 13, increment 4); an unread count adds nothing.
 */
export function menuTotal(counts: Partial<Record<BadgeKey, number | null>>): number {
  return Object.entries(counts).reduce<number>((acc, [key, n]) => acc + (key === "invites" ? 0 : (n ?? 0)), 0);
}

export function isAdminNavItemActive(location: string, href: string, exact?: boolean): boolean {
  if (exact) return location === href;
  return location === href || location.startsWith(`${href}/`);
}

/**
 * The scrolling pane, and the landing on a `#section` that belongs to it.
 *
 * The landing lives HERE, not in AdminLayout, because the pane mounts only
 * once sign-in has answered: AdminLayout renders a loading screen first, so a
 * hook there would find no pane on a full page load (a new tab, a bookmark)
 * and never start (PR #1958, round 2). Mounting with the pane makes the pane's
 * existence the hook's precondition by construction. Help scrolls its own
 * chapters, so the landing is off there.
 */
function ContentPane({ path, children }: { path: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLandOnFragment(path, ref, path.startsWith("/admin/help"));
  // A page with nothing to press (Features) is scrolled by a keyboard only if the pane itself takes focus.
  const [ownStop, setOwnStop] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    return watchContents(el, () => setOwnStop(needsOwnStop(el, edgesOf(el, "both"))));
  }, []);
  // The page's own scroll: the shell is fixed to the screen and this pane fills it, so it shows no cue (check-scroll-areas.mjs names it).
  return (
    <div ref={ref} tabIndex={ownStop ? 0 : undefined} className="flex-1 min-h-0 p-3 sm:p-6 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary" data-page-scroll="">
      {children}
    </div>
  );
}

export function AdminLayout({ children, title }: AdminLayoutProps) {
  const [location] = useLocation();
  const { isAuthenticated, isLoading, role, realRole } = useAuth();
  const signOut = useSignOut();
  const [menuCounts, setMenuCounts] = useState<Partial<Record<BadgeKey, number | null>>>({});
  const [devSite, setDevSite] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === "true"; } catch { return false; }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const toggleCollapsed = () => {
    setCollapsed((v) => {
      const next = !v;
      try { localStorage.setItem(COLLAPSED_KEY, String(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const isAdmin = role === "admin";
  // A REAL admin currently previewing as a user. Operational privilege ignores
  // the toggle, so this person still has console access — they are just looking
  // at the site through a registered account's eyes.
  const previewingAsUser = realRole === "admin" && role !== "admin";

  useEffect(() => {
    if (isLoading || !isAdmin) return;
    // The menu's counts come from the functions the dashboard's rows read, so
    // the menu and the dashboard cannot disagree. A count that could not be
    // read shows nothing.
    fetch("/api/admin/dashboard/menu", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: (Partial<Record<BadgeKey, number | null>> & { devSite?: boolean }) | null) => {
        const { devSite: dev, ...counts } = d ?? {};
        setDevSite(dev === true);
        setMenuCounts((m) => ({ ...counts, reports: m.reports }));
      })
      .catch(() => {});
    fetch("/api/admin/reports/count", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { count?: number } | null) => setMenuCounts((m) => ({ ...m, reports: d?.count ?? null })))
      .catch(() => {});
  }, [isLoading, isAdmin]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => { setMobileNavOpen(false); }, [location]);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!mobileNavOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [mobileNavOpen]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted-foreground"><BusyLabel>Loading…</BusyLabel></div>
      </div>
    );
  }

  // A real admin in "view as user" mode is NOT denied — they are previewing.
  // Showing them "Access Denied" here compounded the lockout: the one screen
  // that could explain the state instead told them they had lost access.
  if (previewingAsUser) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-center space-y-4 max-w-md">
          <ShieldOff className="w-16 h-16 text-primary mx-auto" />
          <h1 className="text-2xl font-bold text-foreground">Viewing as a user</h1>
          <p className="text-muted-foreground">
            You still have admin access — you are previewing the site as a
            registered member, so admin screens are hidden.
          </p>
          <button
            type="button"
            onClick={() => { void resumeAdmin(); }}
            className="inline-flex items-center gap-2 rounded-sm bg-primary px-4 py-2 font-display text-sm font-bold uppercase tracking-wider text-primary-foreground"
            data-testid="admin-resume"
          >
            <ShieldCheck className="w-4 h-4" /> Resume admin
          </button>
          <div>
            <Link href="/" className="text-primary hover:underline text-sm">
              ← Back to site
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !isAdmin) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-center space-y-4 max-w-md">
          <Shield className="w-16 h-16 text-muted-foreground mx-auto" />
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            This area is restricted to administrators only.
          </p>
          {isAuthenticated && (
            <div className="text-left bg-card border border-border rounded-sm p-4 text-sm text-muted-foreground space-y-2">
              <p className="font-semibold text-foreground">First-time setup?</p>
              <p>
                An existing admin gives your account the admin tick on its page under Admin → Users.
              </p>
            </div>
          )}
          <Link href="/" className="text-primary hover:underline text-sm">
            ← Back to site
          </Link>
        </div>
      </div>
    );
  }

  // The mobile menu button's dot: everything the menu's counts hold.
  const totalBadge = menuTotal(menuCounts);

  function renderNav(forMobile: boolean) {
    return (
      <Scroller axis="y" as="nav" frame="flex-1 min-h-0" className="p-2 space-y-1">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading ?? "top"} className="space-y-1">
            {group.heading && !(!forMobile && collapsed) && (
              <div className="px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">{group.heading}</div>
            )}
            {group.heading && !forMobile && collapsed && <div className="mx-2 my-2 border-t border-border" />}
        {group.items.filter((item) => !item.devSiteOnly || devSite).map(({ href, label, icon: Icon, exact, badge }) => {
          const active = isAdminNavItemActive(location, href, exact);
          const badgeCount = badge ? menuCounts[badge] ?? 0 : 0;
          const compact = !forMobile && collapsed;
          return (
            <Link key={href} href={href}>
              <div
                title={compact ? label : undefined}
                className={`flex items-center rounded-sm cursor-pointer transition-colors ${
                  compact ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-3 min-h-[44px]"
                } ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                }`}
              >
                <div className="relative shrink-0">
                  <Icon className="w-4 h-4" />
                  {compact && badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 flex items-center justify-center text-[8px] font-bold rounded-full bg-destructive text-destructive-foreground leading-none">
                      {badgeCount > 9 ? "9+" : badgeCount}
                    </span>
                  )}
                </div>
                {!compact && (
                  <>
                    <span className="text-sm font-medium flex-1">{label}</span>
                    {badgeCount > 0 && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none ${
                        active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-destructive text-destructive-foreground"
                      }`}>
                        {badgeCount}
                      </span>
                    )}
                  </>
                )}
              </div>
            </Link>
          );
        })}
          </div>
        ))}
      </Scroller>
    );
  }

  return (
    // `fixed` (below the read-only notice, when it shows) pins the whole admin shell to the viewport so the sidebar
    // (Admin/nav) and the top header (title/View Site/Sign Out) never move —
    // only the inner content area scrolls. Plain `h-[100dvh]` let iOS Safari
    // body-scroll the entire shell out of view, which is what dragged the top
    // bar and sidebar away on scroll.
    <div data-testid="admin-shell" className="fixed inset-x-0 bottom-0 top-[var(--read-only-notice-h,0px)] bg-background flex overflow-hidden">
      {/* Persistent sidebar — hidden on mobile */}
      <aside
        className={`hidden md:flex shrink-0 bg-card border-r border-border flex-col transition-all duration-200 ${
          collapsed ? "w-14" : "w-56"
        }`}
      >
        <div className={`border-b border-border flex items-center ${collapsed ? "justify-center p-3" : "justify-between p-4"}`}>
          {!collapsed && (
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="w-5 h-5 text-primary shrink-0" />
              <span className="font-display font-bold text-foreground uppercase tracking-widest text-sm truncate">
                Admin
              </span>
            </div>
          )}
          <button
            onClick={toggleCollapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>
        {renderNav(false)}
      </aside>

      {/* Mobile drawer — overlay on small screens */}
      {mobileNavOpen && (
        <div className="md:hidden fixed inset-x-0 bottom-0 top-[var(--read-only-notice-h,0px)] z-50 flex">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          {/* The drawer holds focus while open and closes on Escape (Issue #1596); the wrapper adds no box. */}
          <FocusedDialog aria-label="Admin navigation" onEscape={() => setMobileNavOpen(false)} className="contents">
          <aside className="relative z-10 w-64 max-w-[80vw] bg-card border-r border-border flex flex-col shadow-xl">
            <div className="border-b border-border flex items-center justify-between p-4">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="w-5 h-5 text-primary shrink-0" />
                <span className="font-display font-bold text-foreground uppercase tracking-widest text-sm truncate">
                  Admin
                </span>
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="p-2 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNav(true)}
          </aside>
          </FocusedDialog>
        </div>
      )}

      <main id="main-content" className="flex-1 min-w-0 flex flex-col">
        <header className="border-b border-border px-3 sm:px-6 py-3 bg-card flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="md:hidden relative p-2 -ml-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Menu className="w-5 h-5" />
              {totalBadge > 0 && (
                <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 flex items-center justify-center text-[8px] font-bold rounded-full bg-destructive text-destructive-foreground leading-none">
                  {totalBadge > 9 ? "9+" : totalBadge}
                </span>
              )}
            </button>
            <h1 className="text-base sm:text-xl font-display font-bold text-foreground uppercase tracking-wide truncate">
              {title}
            </h1>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isAdminNavItemActive(location, "/admin/help") && (
              <Link href={helpHrefFor(location)}>
                <div
                  title="How does this screen work?"
                  aria-label="Help for this screen"
                  data-testid="admin-help-link"
                  className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground hover:bg-muted rounded-sm cursor-pointer transition-colors"
                >
                  <HelpCircle className="w-4 h-4" />
                </div>
              </Link>
            )}
            <Link href="/">
              <div className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground hover:bg-muted rounded-sm cursor-pointer transition-colors">
                <ChevronRight className="w-4 h-4" />
                <span className="hidden sm:inline">View Site</span>
              </div>
            </Link>
            <button
              onClick={() => signOut()}
              className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-sm text-muted-foreground hover:text-destructive hover:bg-muted rounded-sm cursor-pointer transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>
        <ContentPane path={location}>{children}</ContentPane>
      </main>
    </div>
  );
}
