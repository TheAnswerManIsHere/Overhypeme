/**
 * @purpose The Facts page's one slim row on a short screen — a phone held sideways (Issue #1738; plan docs/plans/PLAN_FACTS_CARDS_EVERYWHERE.md, Q3: 1). It stands in for the phone header and the Facts bar together: the logo mark, the four tabs (passed in), a filter button, # Tags, Search, "Report a Bug", help and the account button. Signed in, the avatar opens Profile, where the name and credits are; signed out, it opens a small menu with the name-and-pronouns editor and Sign in. Search, the filter and the menu open under the row. Sentry's floating button is moved onto the row's own button while the row is shown, and put back when it goes (components/feedback/ReportBugButton.tsx).
 * @subsystem public-site
 */
import { useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { Search, Filter, HelpCircle, User, LogIn } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { cn } from "@/components/ui/Button";
import { ReportBugButton } from "@/components/feedback/ReportBugButton";
import { GlobalSearchBox } from "@/components/search/GlobalSearchBox";
import { NameTag } from "@/components/NameTag";
import { AccountMenuAvatarTrigger } from "@/components/layout/AccountMenu";
import { FlameMark } from "@/components/layout/Navbar";
import { useAskBefore } from "@/hooks/use-identity-gate";
import { loginHrefHere } from "@/lib/safe-return-to";
import { useMemberHelp } from "@/components/help/MemberHelpContext";
import { memberHelpPageFor } from "@/components/help/memberHelpMap";

type Panel = "filter" | "search" | "account" | null;

const ICON_BTN = "flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors";

export function FactsSlimRow({ tabs, filter, tags, filterActive }: {
  /** The tab row, drawn compact. */
  tabs: ReactNode;
  /** The filter field, shown under the row when its button is pressed. */
  filter: ReactNode;
  /** The # Tags button (it opens the hashtag rail under the bar). */
  tags: ReactNode;
  /** Whether a filter is in force, so its button shows it. */
  filterActive: boolean;
}) {
  const [location, setLocation] = useLocation();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: profile } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, staleTime: 60_000 },
  });
  const askBefore = useAskBefore();
  const { openMemberHelp } = useMemberHelp();
  const [panel, setPanel] = useState<Panel>(null);
  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  return (
    <div data-testid="facts-slim-row">
      <div className="flex items-center gap-1 h-12 px-2">
        <button type="button" onClick={() => setLocation("/")} aria-label="Overhype.me home" className={ICON_BTN}>
          <FlameMark className="text-primary" />
        </button>
        <div className="flex-1 min-w-0">{tabs}</div>
        <button
          type="button"
          onClick={() => toggle("filter")}
          aria-label="Filter these facts"
          aria-expanded={panel === "filter"}
          className={cn(ICON_BTN, filterActive && "text-primary")}
          data-testid="slim-filter"
        >
          <Filter className="w-4 h-4" />
        </button>
        {tags}
        <button
          type="button"
          onClick={() => (panel === "search" ? setPanel(null) : askBefore(() => setPanel("search")))}
          aria-label="Search"
          aria-expanded={panel === "search"}
          className={ICON_BTN}
          data-testid="slim-search"
        >
          <Search className="w-5 h-5" />
        </button>
        <ReportBugButton className={ICON_BTN} testId="slim-report-bug" />
        <button
          type="button"
          onClick={() => openMemberHelp(memberHelpPageFor(location))}
          aria-label="Help for this page"
          className={ICON_BTN}
          data-testid="slim-help"
        >
          <HelpCircle className="w-5 h-5" />
        </button>
        {authLoading ? null : isAuthenticated ? (
          <AccountMenuAvatarTrigger
            avatarUrl={profile?.profileImageUrl ?? null}
            fallbackInitial={user?.firstName?.[0]?.toUpperCase() ?? user?.email?.[0]?.toUpperCase()}
            onClick={() => setLocation("/profile")}
          />
        ) : (
          <button
            type="button"
            onClick={() => toggle("account")}
            aria-label="Your name and sign in"
            aria-expanded={panel === "account"}
            className="flex-shrink-0 w-8 h-8 rounded-full bg-secondary border border-border flex items-center justify-center text-muted-foreground"
            data-testid="slim-account"
          >
            <User className="w-4 h-4" />
          </button>
        )}
      </div>
      {panel === "filter" && <div className="px-4 pb-2">{filter}</div>}
      {panel === "search" && (
        <div className="px-4 pb-2">
          <GlobalSearchBox variant="nav" autoFocus onDone={() => setPanel(null)} />
        </div>
      )}
      {panel === "account" && !isAuthenticated && (
        <div className="flex items-center gap-3 px-4 pb-2" data-testid="slim-account-menu">
          <NameTag compact />
          <button
            type="button"
            onClick={() => setLocation(loginHrefHere())}
            className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-bold uppercase tracking-wide"
          >
            <LogIn className="w-4 h-4" /> Sign in
          </button>
        </div>
      )}
    </div>
  );
}
