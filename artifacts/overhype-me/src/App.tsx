import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { reportShareOpen } from "@/lib/shareMarker";
import { AuthFailedBanner } from "@/components/auth/AuthFailedBanner";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { AccountIdentityMirror } from "@/components/auth/AccountIdentityMirror";
import { SeenRecorder } from "@/components/facts/SeenRecorder";
import { lazyWithRetry as lazy } from "@/lib/lazy-retry";
import { SupportViewingBar } from "@/components/supportViewing/SupportViewingBar";
import { Switch, Route, Redirect, Router as WouterRouter, useLocation, useSearch } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sentry, sentryUserFor } from "@/lib/sentry";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PhotoConfirmationProvider } from "@/components/PhotoConfirmationProvider";
import { ProviderPictureOffer } from "@/components/ProviderPictureOffer";
import { page, trackRouteVisit, getTopRoutes, identify, resetIdentity } from "@/lib/analytics";
import { PersonNameProvider } from "@/hooks/use-person-name";
import { IdentityAsk } from "@/components/welcome/IdentityAsk";
import { MemberHelpHost } from "@/components/help/MemberHelpContext";
import { MemberHelpControl } from "@/components/help/MemberHelpControl";
import { LEGAL_SLUGS } from "@/generated/legal";
import { useSignedOutElsewhere } from "@/hooks/use-sign-out";
import { endPassing, noteSignInOver, settleGuestWriting } from "@/lib/writing";
import { AnalyticsNoticeHost } from "@/components/welcome/AnalyticsNoticeHost";
import { PendingActionRunner, ShareLinkResolver, useIdentityGate } from "@/hooks/use-identity-gate";
import { claimPictureHandoffs, clearPictureHandoffs } from "@/components/meme-builder/wizard/state/wizardStorage";
import { FactExpansionProvider } from "@/contexts/fact-expansion-context";
import { useAuth, AuthProvider } from "@workspace/replit-auth-web";
import { currentDestination, setupRedirectFor, termsDeferredThisVisit } from "@/lib/setup-redirect";
import { InviteOnlyNotice } from "@/components/account/InviteOnlyNotice";
import SentryFallback from "@/components/SentryFallback";
import { CantSaveDialog } from "@/components/upgrade/CantSaveDialog";
import { HypiumArrivalWatcher } from "@/components/checkout/HypiumArrivalWatcher";
import { PurchaseCelebration } from "@/components/checkout/celebration/PurchaseCelebration";
import { isCreditsArrival } from "@/lib/creditsLanding";
import { isProfileSectionArrival } from "@/lib/profileLanding";
import { useRouteFocus } from "@/lib/routeFocus";
import { installFocusKeeper } from "@/lib/focusKeeper";
import { SkipLink } from "@/components/SkipLink";
import { MotionConfig } from "framer-motion";
import { useRoutedLocation, useRoutedSearch } from "@/lib/routeHold";

// Pages — lazy-loaded so each route is its own JS chunk
const Home = lazy(() => import("@/pages/Home"));
const Search = lazy(() => import("@/pages/Search"));
const CreatorPage = lazy(() => import("@/pages/CreatorPage"));
const FactDetail = lazy(() => import("@/pages/FactDetail"));
const SubmitFact = lazy(() => import("@/pages/SubmitFact"));
const Profile = lazy(() => import("@/pages/Profile"));
// The checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): lazy, so Stripe.js loads on /checkout alone.
const Checkout = lazy(() => import("@/pages/Checkout"));
const Onboard = lazy(() => import("@/pages/Onboard"));
const CheckEmail = lazy(() => import("@/pages/CheckEmail"));
const AccountDeletion = lazy(() => import("@/pages/AccountDeletion"));
const AccountSuspended = lazy(() => import("@/pages/AccountSuspended"));
const AccountAdultsOnly = lazy(() => import("@/pages/AccountAdultsOnly"));
const AcceptTerms = lazy(() => import("@/pages/AcceptTerms"));
const LegalPage = lazy(() => import("@/pages/Legal"));
const AdminDashboard = lazy(() => import("@/pages/admin/index"));
const AdminFacts = lazy(() => import("@/pages/admin/facts"));
const AdminUsers = lazy(() => import("@/pages/admin/users"));
const AdminInvites = lazy(() => import("@/pages/admin/invites"));
const AdminBilling = lazy(() => import("@/pages/admin/billing"));
const AdminRefundsDisputes = lazy(() => import("@/pages/admin/refundsDisputes"));
const AdminModeration = lazy(() => import("@/pages/admin/moderation"));
const AdminSafety = lazy(() => import("@/pages/admin/safety"));
const AdminReports = lazy(() => import("@/pages/admin/reports"));
const AdminEvalDashboard = lazy(() => import("@/pages/admin/evalDashboard"));
const AdminComparisonJudging = lazy(() => import("@/pages/admin/comparisonJudging"));
const AdminComparisonResults = lazy(() => import("@/pages/admin/comparisonResults"));
const AdminTrace = lazy(() => import("@/pages/admin/trace"));
const AdminFeatures = lazy(() => import("@/pages/admin/features"));
const AdminAiSettings = lazy(() => import("@/pages/admin/aiSettings"));
const AdminEmailQueue = lazy(() => import("@/pages/admin/emailQueue"));
const AdminQueueHealth = lazy(() => import("@/pages/admin/queueHealth"));
const AdminOperations = lazy(() => import("@/pages/admin/operations"));
const AdminCosts = lazy(() => import("@/pages/admin/costs"));
const AdminHelp = lazy(() => import("@/pages/admin/help"));
const ActivityFeed = lazy(() => import("@/pages/ActivityFeed"));
const MemePage = lazy(() => import("@/pages/MemePage"));
const OverhypePage = lazy(() => import("@/pages/OverhypePage"));
const Pricing = lazy(() => import("@/pages/Pricing"));
const Login = lazy(() => import("@/pages/Login"));
const SignInConnect = lazy(() => import("@/pages/SignInConnect"));
const ForgotPassword = lazy(() => import("@/pages/ForgotPassword"));
const Support = lazy(() => import("@/pages/Support"));
const Report = lazy(() => import("@/pages/Report"));
const CounterNotice = lazy(() => import("@/pages/CounterNotice"));
const ResetPassword = lazy(() => import("@/pages/ResetPassword"));
const VerifyEmail = lazy(() => import("@/pages/VerifyEmail"));
const Invite = lazy(() => import("@/pages/Invite"));
const HelpPage = lazy(() => import("@/pages/HelpPage"));
const Library = lazy(() => import("@/pages/Library"));
const NotFound = lazy(() => import("@/pages/not-found"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AdminModerationRedirect() {
  const [, setLocation] = useLocation();
  useEffect(() => { setLocation("/admin/moderation"); }, [setLocation]);
  return null;
}

/**
 * Keeps PersonNameProvider in sync with the authenticated user's server profile.
 * - On login  (unauthenticated → authenticated): clears meme-builder drafts; the account's name and pronouns reach the browser through AccountIdentityMirror.
 * - On logout (authenticated → unauthenticated): clears meme-builder drafts; the identity is kept, since this transition also follows a mere session expiry.
 */
function AuthProfileSync() {
  // A page loaded from a shared link counts one open (launch Phase 13, increment 1).
  useEffect(() => { reportShareOpen(); }, []);

  const { isAuthenticated, isLoading, status, user } = useAuth();
  const prevAuthRef = useRef<boolean | null>(null);
  useSignedOutElsewhere();
  const [location] = useLocation();
  useEffect(() => { endPassing(location); }, [location]);
  // Away from a sign-in's way: one given up, or done with, leads nowhere any more, and what it covered goes (lib/writing.ts).
  useEffect(() => {
    if (status !== "resolved") return;
    noteSignInOver(location, isAuthenticated);
    if (isAuthenticated) settleGuestWriting();
  }, [status, isAuthenticated, location]);

  // Keep Sentry's user scope in sync with the auth state: the account id only
  // (launch Phase 14, increment 2; the Privacy page describes it).
  useEffect(() => {
    if (isLoading) return;
    Sentry.setUser(isAuthenticated ? sentryUserFor(user) : null);
    // Analytics know a member by internal id only, and forget it on sign-out
    // or session expiry (launch Phase 16, increment 3).
    if (isAuthenticated && user?.id) identify(user.id);
    else resetIdentity();
  }, [isAuthenticated, isLoading, user?.id]);

  useEffect(() => {
    if (isLoading) return;

    const prev = prevAuthRef.current;
    prevAuthRef.current = isAuthenticated;

    // Transition: logged in → logged out. This also fires when a session
    // simply expires, which is not a sign-out, so the visitor's identity is
    // kept; the sign-out operation (useSignOut) is what clears it (#723).
    if (prev === true && !isAuthenticated) {
      // Drop an Overhype on its way to the meme builder. Unfinished work is kept
      // under its account, and waits for it to sign in again.
      clearPictureHandoffs();
      return;
    }

    // Transition: unauthenticated → authenticated (or first load as
    // authenticated, or another account now signed in). Claiming is safe to
    // repeat: it keeps the hand-off only for the account that owns it.
    if (isAuthenticated) {
      // Same reasoning as logout, for a prior guest or another member. A page
      // load by the member who owns it keeps it: a reload is not a sign-in
      // (Phase 7 amendment; Codex, PR #1340).
      claimPictureHandoffs(user?.id);
      // The account's name and pronouns reach the browser through
      // AccountIdentityMirror alone (identity-flow Phase 2), from the account
      // the auth provider published — never from a separate fetch here, which
      // could land after sign-out (#725).
      return undefined;
    }
    return undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, isLoading, user?.id]);

  return null;
}

/**
 * Sends a signed-in account that is not set up yet to the step it is on
 * (launch Phase 5). Convenience only: the server's gate refuses its writes.
 */
function SetupRedirect() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const [location, setLocation] = useLocation();
  // Subscribed so a query-only navigation re-runs the effect; the value read
  // is the raw query (see currentDestination).
  const search = useSearch();
  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    const target = setupRedirectFor(user?.eligibility, currentDestination(location, window.location.search), {
      termsDeferred: termsDeferredThisVisit(),
    });
    if (target) setLocation(target);
  }, [isAuthenticated, isLoading, user?.eligibility, location, search, setLocation]);
  return null;
}

/**
 * Maps stable route keys (produced by normalizePathToRouteKey) to their
 * lazy-import functions.  Only prefetchable pages are listed here;
 * admin routes and auth flows are intentionally omitted.
 */
const ROUTE_IMPORT_MAP: Record<string, () => Promise<unknown>> = {
  home:     () => import("@/pages/Home"),
  search:   () => import("@/pages/Search"),
  facts:    () => import("@/pages/FactDetail"),
  submit:   () => import("@/pages/SubmitFact"),
  profile:  () => import("@/pages/Profile"),
  activity: () => import("@/pages/ActivityFeed"),
  meme:     () => import("@/pages/MemePage"),
  pricing:      () => import("@/pages/Pricing"),
};

/** Route keys used when no visit data has been recorded yet. */
const DEFAULT_PREFETCH_ROUTES = ["home", "search", "facts"] as const;

/**
 * Resolves the prefetch route list: this browser's own most-visited routes
 * (accumulated in localStorage by trackRouteVisit), else hardcoded defaults.
 * The list is filtered to valid ROUTE_IMPORT_MAP keys so that non-prefetchable
 * routes (login, onboard, etc.) are never considered. (A server-wide snapshot
 * from the route-visit counters was the first source until launch Phase 4
 * removed them.)
 */
async function resolvePrefetchRoutes(): Promise<string[]> {
  // 1. This browser's top routes.
  const localTop = getTopRoutes(Object.keys(ROUTE_IMPORT_MAP).length)
    .filter((k) => k in ROUTE_IMPORT_MAP)
    .slice(0, 3);
  if (localTop.length >= 3) return localTop;

  // 2. Fallback: hardcoded defaults.
  return [...DEFAULT_PREFETCH_ROUTES];
}

/**
 * Prefetches the most-visited page chunks during browser idle time so that
 * first navigation to those routes has no visible loading delay.
 *
 * The prefetch set is this browser's own most-visited routes, with hardcoded
 * defaults until it has visited enough of them.
 */
function PrefetchCriticalRoutes() {
  useEffect(() => {
    let cancelled = false;

    const run = () => {
      resolvePrefetchRoutes().then((keys) => {
        if (cancelled) return;
        for (const key of keys) {
          ROUTE_IMPORT_MAP[key]?.().catch(() => {});
        }
      }).catch(() => {
        if (cancelled) return;
        for (const key of DEFAULT_PREFETCH_ROUTES) {
          ROUTE_IMPORT_MAP[key]?.().catch(() => {});
        }
      });
    };

    if ("requestIdleCallback" in window) {
      const id = requestIdleCallback(run, { timeout: 3000 });
      return () => { cancelled = true; cancelIdleCallback(id); };
    } else {
      const id = setTimeout(run, 200);
      return () => { cancelled = true; clearTimeout(id); };
    }
  }, []);

  return null;
}

function GAPageTracker() {
  const [location] = useLocation();
  useEffect(() => {
    page(location);
    trackRouteVisit(location);
  }, [location]);
  return null;
}

function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    // The credit pack's own landing owns this one destination (#1502), and
    // Profile's section landing owns `/profile#<section>` (#1531).
    if (isCreditsArrival(window.location.pathname, window.location.hash)) return;
    if (isProfileSectionArrival(window.location.pathname, window.location.hash)) return;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [location]);
  return null;
}

/** Moves keyboard focus to the new page's heading, or the arrived-at section, on navigation (lib/routeFocus.ts), and keeps it when its control is disabled. */
function RouteFocus() {
  const [location] = useLocation();
  useRouteFocus(location);
  // A control disabled while it has focus keeps the reader's place (lib/focusKeeper.ts).
  useEffect(() => installFocusKeeper(), []);
  return null;
}

/**
 * While the front door shows the welcome screen or waits for the sign-in check
 * (IdentityAsk draws both, on the Facts addresses alone), no page is mounted:
 * the Facts page's file, whose failed load ends in a reload, is not needed yet,
 * and nothing of it runs behind the screen (Issue #1731).
 */
function BehindFrontDoor({ children }: { children: ReactNode }) {
  return useIdentityGate().welcomeScreen === "hide" ? children : null;
}

function Router() {
  return (
    <>
      <SupportViewingBar />
      <ScrollToTop />
      <RouteFocus />
      <GAPageTracker />
      <PrefetchCriticalRoutes />
      <AuthProfileSync />
      <AccountIdentityMirror />
      <SeenRecorder />
      <SetupRedirect />
      <InviteOnlyNotice />
      <ShareLinkResolver />
      <PendingActionRunner />
      <PurchaseCelebration />
      <CantSaveDialog />
      <HypiumArrivalWatcher />
      <BehindFrontDoor>
      <Suspense fallback={<div className="min-h-screen" aria-busy="true" />}>
      <Switch>
        <Route path="/" component={Home} />
        {/* The Facts page's four tabs (Issue #1616): the same page as "/", so the filter stays as the visitor moves between them. */}
        <Route path={/^\/(?:hot|goat|fresh|discover)\/?$/} component={Home} />
        <Route path="/search" component={Search} />
        <Route path="/facts/:id/:sub?" component={FactDetail} />
        <Route path="/submit" component={SubmitFact} />
        <Route path="/profile" component={Profile} />
        <Route path="/onboard" component={Onboard} />
        <Route path="/check-email" component={CheckEmail} />
        <Route path="/account/deletion" component={AccountDeletion} />
        <Route path="/account/suspended" component={AccountSuspended} />
        <Route path="/account/adults-only" component={AccountAdultsOnly} />
        <Route path="/account/terms" component={AcceptTerms} />
        <Route path="/admin/facts" component={AdminFacts} />
        <Route path="/admin/users" component={AdminUsers} />
        <Route path="/admin/invites" component={AdminInvites} />
        <Route path="/admin/billing" component={AdminBilling} />
        <Route path="/admin/refunds-disputes" component={AdminRefundsDisputes} />
        <Route path="/admin/moderation" component={AdminModeration} />
        <Route path="/admin/reports" component={AdminReports} />
        <Route path="/admin/safety" component={AdminSafety} />
        <Route path="/admin/eval/judge/:setId" component={AdminComparisonJudging} />
        <Route path="/admin/eval/results" component={AdminComparisonResults} />
        <Route path="/admin/eval" component={AdminEvalDashboard} />
        <Route path="/admin/comments"><AdminModerationRedirect /></Route>
        <Route path="/admin/reviews"><AdminModerationRedirect /></Route>
        {/* The Configuration page is gone (Issue #1707); its one remaining lever, the payment check's brake, is on Billing. */}
        <Route path="/admin/config"><Redirect to="/admin/billing" replace /></Route>
        <Route path="/admin/trace" component={AdminTrace} />
        <Route path="/admin/ai" component={AdminAiSettings} />
        <Route path="/admin/features" component={AdminFeatures} />
        <Route path="/admin/email-queue" component={AdminEmailQueue} />
        <Route path="/admin/queue-health" component={AdminQueueHealth} />
        <Route path="/admin/operations" component={AdminOperations} />
        <Route path="/admin/costs" component={AdminCosts} />
        <Route path="/admin/help/:chapter" component={AdminHelp} />
        <Route path="/admin/help" component={AdminHelp} />
        <Route path="/admin" component={AdminDashboard} />
        <Route path="/library" component={Library} />
        {/* The old Top Facts addresses open G.O.A.T. */}
        <Route path={/^\/(?:top-facts|hall-of-fame)\/?$/}><Redirect to="/goat" replace /></Route>
        <Route path="/activity" component={ActivityFeed} />
        <Route path="/m/:slug" component={MemePage} />
        <Route path="/o/:slug" component={OverhypePage} />
        {/* A creator page, /@handle (launch Phase 6, increment 5): a pattern, since "@:handle" is not a parameter to wouter. */}
        <Route path={/^\/@(?<handle>[A-Za-z0-9_.]{1,20})\/?$/} component={CreatorPage} />
        <Route path="/pricing" component={Pricing} />
        <Route path="/checkout" component={Checkout} />
        <Route path="/login" component={Login} />
        <Route path="/signup" component={Login} />
        <Route path="/sign-in/connect" component={SignInConnect} />
        <Route path="/forgot-password" component={ForgotPassword} />
        <Route path="/support" component={Support} />
        <Route path="/report" component={Report} />
        <Route path="/copyright/counter-notice" component={CounterNotice} />
        <Route path="/reset-password" component={ResetPassword} />
        <Route path="/verify-email" component={VerifyEmail} />
        <Route path="/invite" component={Invite} />
        <Route path="/help/:page" component={HelpPage} />
        <Route path="/help" component={HelpPage} />
        {LEGAL_SLUGS.map((slug) => (
          <Route key={slug} path={`/${slug}`}>{() => <LegalPage slug={slug} />}</Route>
        ))}
        <Route component={NotFound} />
      </Switch>
      </Suspense>
      </BehindFrontDoor>
      <IdentityAsk />
      <AnalyticsNoticeHost />
      <MemberHelpControl />
      <MemberHelpHost />
    </>
  );
}

function App() {
  return (
    <Sentry.ErrorBoundary fallback={({ resetError }) => <SentryFallback resetError={resetError} />}>
      {/* Every Framer Motion animation follows the device's reduced-motion setting (Issue #1596). */}
      <MotionConfig reducedMotion="user">
      <SkipLink />
      <AuthProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <PersonNameProvider>
              <FactExpansionProvider>
                <ReadOnlyNotice />
                {/* The location hook reads through Profile's unsaved-changes hold (src/lib/routeHold.ts). */}
                <WouterRouter hook={useRoutedLocation} searchHook={useRoutedSearch} base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
                  {/* Inside the router: its dialog links to the Privacy page. */}
                  <PhotoConfirmationProvider>
                    <Router />
                    <ProviderPictureOffer />
                  </PhotoConfirmationProvider>
                </WouterRouter>
                <Toaster />
                <AuthFailedBanner />
              </FactExpansionProvider>
            </PersonNameProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </AuthProvider>
      </MotionConfig>
    </Sentry.ErrorBoundary>
  );
}

export default App;
