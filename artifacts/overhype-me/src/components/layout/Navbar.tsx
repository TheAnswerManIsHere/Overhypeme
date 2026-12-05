import { Link, useLocation } from "wouter";
import { loginHrefHere } from "@/lib/safe-return-to";
import { Search, User, LogIn } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useLayoutEffect, useRef, useState } from "react";
import { NameTag } from "@/components/NameTag";
import { AccountMenuAvatarTrigger } from "@/components/layout/AccountMenu";
import { CreditsChip } from "@/components/layout/CreditsChip";
import { useAskBefore, useRenderIdentity } from "@/hooks/use-identity-gate";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { storeBearerToken } from "@/lib/bearerToken";

const DEV_ADMIN_LOGIN_URL = "/api/auth/dev-admin-login";

// Module-level tap counter — intentionally outside the component so it survives
// Navbar remounts. Each page renders its own <Layout><Navbar />, meaning a click
// that navigates away from the current page will unmount and remount the Navbar,
// resetting any useRef values back to 0.  A module-level variable persists for
// the lifetime of the browser session, allowing the triple-click sequence to
// span the navigation that happens on click #1.
let _logoTapCount = 0;
let _logoTapTimer: ReturnType<typeof setTimeout> | null = null;

// Flame mark SVG matching the design
function FlameMark({ className = "" }: { className?: string }) {
  return (
    <svg width="14" height="17" viewBox="0 0 16 20" fill="none" className={className}>
      <path d="M8 1c1 4 5 5 5 10s-2.5 8-5 8-5-3-5-8c0-4 2-5 3-7 0 2 1 3 2 3z" fill="currentColor" />
    </svg>
  );
}

export function Navbar() {
  const { user, isAuthenticated, isLoading: authLoading, role } = useAuth();
  const { name } = useRenderIdentity();
  const { data: profile } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, staleTime: 60_000 }
  });
  // Cold visitor on mobile = nobody is logged in AND we don't yet have a stored
  // name.  In that state we collapse the name tag and the login chip so the
  // top bar is just the wordmark + search icon — the identity sheet does the
  // onboarding work instead of a competing nav button.
  const isColdMobile = !isAuthenticated && !authLoading && !name;

  // The phone header's height, published as --mobile-header-h so a page bar
  // can pin just below it whatever rows it shows (the Facts page's tabs; the
  // search row opens under the top bar).
  const mobileHeaderRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = mobileHeaderRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const publish = () => document.documentElement.style.setProperty("--mobile-header-h", `${el.getBoundingClientRect().height}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The member's picture is their uploaded photo, decided by the server
  // (lib/profilePicture.ts); with none, the avatar shows their initial.
  const navAvatarUrl = profile?.profileImageUrl ?? null;

  const [, setLocation] = useLocation();
  // Opening search in place is an in-page action: a visitor without a
  // complete identity is asked first (identity-flow Phase 3).
  const askBefore = useAskBefore();
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  function doAdminLogin() {
    _logoTapCount = 0;
    if (_logoTapTimer) { clearTimeout(_logoTapTimer); _logoTapTimer = null; }
    // The dev-admin-login backdoor is gated fail-closed on the server (C1) and
    // is only reachable in a non-production preview. Don't attempt the
    // navigation in a production build — the endpoint 404s there, and we don't
    // want to surface that it exists. `import.meta.env.DEV` is true under the
    // Vite dev server (the Replit preview) and false in the built artifact.
    if (!import.meta.env.DEV) return;
    // Launch Phase 15, increment 2: the session is minted only by a POST, made
    // through the app's own fetch so it passes the server's origin and CSRF
    // checks like any other write (main.tsx adds the CSRF token, the dev
    // preview key and any stored Bearer token). The Replit canvas iframe can
    // drop the new cookie, so this one development route also returns the
    // session token in its body, stored in the existing Bearer slot
    // (lib/bearerToken.ts). A full load of /admin then starts the app with the
    // admin session.
    void fetch(DEV_ADMIN_LOGIN_URL, { method: "POST", credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { token?: unknown };
        if (typeof body.token === "string" && body.token) storeBearerToken(body.token);
        window.location.assign("/admin");
      })
      .catch(() => {});
  }

  // Mobile: onTouchEnd fires on every tap reliably (onClick is suppressed by
  // the browser on rapid taps due to double-tap zoom detection). Calling
  // e.preventDefault() here stops the synthetic click from also firing.
  const handleWordmarkTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    _logoTapCount += 1;
    if (_logoTapTimer) clearTimeout(_logoTapTimer);
    if (_logoTapCount >= 3) { doAdminLogin(); return; }
    _logoTapTimer = setTimeout(() => { _logoTapCount = 0; }, 1500);
    setLocation("/");
  };

  // Desktop: plain click handler (no touch suppression needed).
  const handleLogoClick = (e: React.MouseEvent) => {
    e.preventDefault();
    _logoTapCount += 1;
    if (_logoTapTimer) clearTimeout(_logoTapTimer);
    if (_logoTapCount >= 3) { doAdminLogin(); return; }
    _logoTapTimer = setTimeout(() => { _logoTapCount = 0; }, 1500);
    setLocation("/");
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setLocation(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setMobileSearchOpen(false);
    }
  };

  const accountFallbackInitial = user?.firstName?.[0]?.toUpperCase() ?? user?.email?.[0]?.toUpperCase();

  return (
    <>
      {/* ── MOBILE top bar ───────────────────────────────────────────── */}
      <header ref={mobileHeaderRef} className="md:hidden sticky top-0 z-50 w-full bg-background/95 backdrop-blur border-b border-border">
        <div className="flex items-center h-14 px-4 gap-2">
          {/* Left: wordmark — touch handler for reliable triple-tap on mobile */}
          <button
            type="button"
            onTouchEnd={handleWordmarkTouchEnd}
            onClick={handleLogoClick}
            className="flex-1 flex items-center justify-start gap-1.5"
            style={{ touchAction: "manipulation" }}
          >
            <FlameMark className="text-primary" />
            <span className="font-display font-bold text-sm uppercase tracking-widest text-foreground">
              OVERHYPE<span className="text-primary">.ME</span>
            </span>
          </button>

          {/* Right cluster: search icon, then avatar — mirrors desktop's
              "avatar lives in the top-right corner" rule. */}
          <div className="flex items-center gap-2">
            {/* The name and pronouns editor, signed out (Issue #1616, increment 3:
                the row that held it under the top bar is gone). Signed in, the
                avatar opens Profile, where the name is edited. A visitor with no
                name yet meets the identity sheet instead. */}
            {!isAuthenticated && !authLoading && !isColdMobile && <NameTag compact />}
            <button
              onClick={() => (mobileSearchOpen ? setMobileSearchOpen(false) : askBefore(() => setMobileSearchOpen(true)))}
              className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Search"
            >
              <Search className="w-5 h-5" />
            </button>
            {isAuthenticated && !authLoading ? (
              <>
                <CreditsChip />
                <AccountMenuAvatarTrigger avatarUrl={navAvatarUrl} fallbackInitial={accountFallbackInitial} onClick={() => setLocation("/profile")} />
              </>
            ) : !isColdMobile ? (
              <button onClick={() => setLocation(loginHrefHere())} className="w-8 h-8 rounded-full bg-secondary border border-border flex items-center justify-center text-muted-foreground" aria-label="Sign in">
                <User className="w-4 h-4" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Inline search expansion */}
        {mobileSearchOpen && (
          <div className="px-4 pb-3">
            <form onSubmit={handleSearch}>
              <Input
                placeholder="Search facts, hashtags…"
                icon={<Search className="w-4 h-4" />}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="bg-secondary border-transparent focus-visible:border-primary h-10"
                autoFocus
              />
            </form>
          </div>
        )}
      </header>

      {/* ── DESKTOP top bar ──────────────────────────────────────────── */}
      <nav className="hidden md:block sticky top-0 z-50 w-full bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 border-b border-border shadow-lg">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">

            {/* Logo */}
            <Link href="/" onClick={handleLogoClick} className="shrink-0 group flex items-center gap-2 select-none">
              <img
                src={`${import.meta.env.BASE_URL}images/logo.svg`}
                alt="Overhype.me"
                draggable={false}
                className="h-8 w-auto opacity-90 group-hover:opacity-100 transition-opacity pointer-events-none"
              />
            </Link>

            {/* Identity selector */}
            <div className="flex items-center ml-3 shrink-0">
              <NameTag />
            </div>

            {/* Desktop Search */}
            <div className="hidden md:flex flex-1 max-w-xl mx-4">
              <form onSubmit={handleSearch} className="w-full relative">
                <Input
                  placeholder="Search facts, hashtags…"
                  icon={<Search className="w-5 h-5" />}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="h-10 bg-secondary border-transparent focus-visible:border-primary focus-visible:ring-primary/20"
                />
              </form>
            </div>

            {/* Avatar / login — chrome contains navigation only; SHARE / SUBMIT
                / LEGENDARY no longer live here. The avatar opens Profile,
                which carries Edit Profile, Admin Panel, Exit/Resume Admin,
                Forget Me and Sign Out in both layouts, and Go Legendary for
                non-members; the credits chip beside it opens the credit pack
                (#1502); Submit lives on /library. (There is no avatar dropdown — see AccountMenu.tsx
                for the two destinations Profile does not cover.) */}
            <div className="flex items-center gap-3">
              {!authLoading && (isAuthenticated ? (
                <>
                  <CreditsChip />
                  <AccountMenuAvatarTrigger avatarUrl={navAvatarUrl} fallbackInitial={accountFallbackInitial} onClick={() => setLocation("/profile")} />
                </>
              ) : (
                <Button variant="primary" size="sm" onClick={() => setLocation(loginHrefHere())} className="gap-2 whitespace-nowrap">
                  <LogIn className="w-4 h-4" /> SIGN IN
                </Button>
              ))}
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}
