/**
 * @purpose The member help panel's state and its one way in (launch Phase 13, increment 5): `openMemberHelp(page, section)` from the page's help control or a "?" tip's "Read more". The panel's frame is here; its help text loads only the first time help is opened (MemberHelpPanel), so member pages carry none until then.
 * @subsystem public-site
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { MemberHelpPanel } from "./MemberHelpPanel";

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
      {target && <MemberHelpPanel open={open} onOpenChange={setOpen} target={target} onNavigate={setTarget} />}
    </Ctx.Provider>
  );
}

/** Outside the provider (a test rendering one page alone) help simply does nothing. */
export function useMemberHelp(): MemberHelpContextValue {
  return useContext(Ctx) ?? { openMemberHelp: () => {} };
}
