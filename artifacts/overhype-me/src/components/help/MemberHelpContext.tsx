/**
 * @purpose The member help panel's state and its one way in (launch Phase 13, increment 5): `openMemberHelp(page, section)` from the page's help control or a "?" tip's "Read more", and the panel itself loaded only the first time help is opened, so member pages carry no help text until then.
 * @subsystem public-site
 */
import { createContext, Suspense, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { lazyWithRetry as lazy } from "@/lib/lazy-retry";

const MemberHelpPanel = lazy(() => import("./MemberHelpPanel"));

export interface MemberHelpTarget {
  /** A member help page's slug; "" is the help index. */
  page: string;
  /** A section anchor within it, or "". */
  section: string;
}

interface MemberHelpContextValue {
  openMemberHelp: (page: string, section?: string) => void;
}

const Ctx = createContext<MemberHelpContextValue | null>(null);

export function MemberHelpProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<MemberHelpTarget | null>(null);
  const [open, setOpen] = useState(false);

  const openMemberHelp = useCallback((page: string, section = "") => {
    setTarget({ page, section });
    setOpen(true);
  }, []);
  const value = useMemo(() => ({ openMemberHelp }), [openMemberHelp]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {target && (
        <Suspense fallback={null}>
          <MemberHelpPanel open={open} onOpenChange={setOpen} target={target} onNavigate={setTarget} />
        </Suspense>
      )}
    </Ctx.Provider>
  );
}

/** Outside the provider (a test rendering one page alone) help simply does nothing. */
export function useMemberHelp(): MemberHelpContextValue {
  return useContext(Ctx) ?? { openMemberHelp: () => {} };
}
