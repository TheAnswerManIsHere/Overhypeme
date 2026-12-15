/**
 * @purpose The member help panel's state and its one way in (launch Phase 13, increment 5): `openMemberHelp(page, section)` from the page's help control or a "?" tip's "Read more", and `MemberHelpHost`, the panel mounted once beside the router. The state is a small store, so nothing wraps the app's routes. The panel's help text loads only the first time help is opened (MemberHelpPanel), so member pages carry none until then.
 * @subsystem public-site
 */
import { useSyncExternalStore } from "react";
import { currentHelpAddress } from "@/components/help/memberHelpMoved";
import { MemberHelpPanel } from "./MemberHelpPanel";

export interface MemberHelpTarget {
  /** A member help page's slug; "" is the help index. */
  page: string;
  /** A section anchor within it, or "". */
  section: string;
}

interface HelpState { open: boolean; target: MemberHelpTarget | null }

let state: HelpState = { open: false, target: null };
const listeners = new Set<() => void>();

function set(next: HelpState): void {
  state = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Open help at a page (and a section of it). */
export function openMemberHelp(page: string, section = ""): void {
  set({ open: true, target: currentHelpAddress(page, section) });
}

export function useMemberHelp(): { openMemberHelp: typeof openMemberHelp } {
  return { openMemberHelp };
}

/** The help panel, mounted once in the app shell; nothing renders until help is first opened. */
export function MemberHelpHost() {
  const current = useSyncExternalStore(subscribe, () => state, () => state);
  if (!current.target) return null;
  return (
    <MemberHelpPanel
      open={current.open}
      onOpenChange={(open) => set({ ...state, open })}
      target={current.target}
      onNavigate={(target) => set({ ...state, target: currentHelpAddress(target.page, target.section) })}
    />
  );
}

/** Test seam. */
export function __resetMemberHelpForTests(): void {
  state = { open: false, target: null };
  listeners.clear();
}
