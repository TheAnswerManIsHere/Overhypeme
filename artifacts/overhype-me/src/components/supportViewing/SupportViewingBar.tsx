/**
 * @purpose The bar every page shows while a tab is viewing as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, rule 8), and the lock once the viewing has ended (plan PLAN_SUPPORT_VIEWING_ENDED_LOCK.md). The bar names the member, the time left and Exit, rendered from the server's answer about the viewing (lib/supportViewingState.ts), re-read every 15 seconds while the tab is shown. When the viewing is known to have ended (the server says so, or a request was refused because it ended), everything else on the page is dimmed and inert, input meant for anything beneath is stopped before any handler of the page can act, and the only thing that can be pressed is Exit, which restores the admin by a full page load. A network failure, a server error or the client's own countdown never lock.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Eye } from "lucide-react";
import { exitViewing, isViewingAsMember } from "@/lib/supportViewing";
import {
  getSupportViewingSnapshot, refreshSupportViewing, subscribeSupportViewing, type SupportViewingSnapshot,
} from "@/lib/supportViewingState";
import { BusyLabel } from "@/components/ui/BusyLabel";

const ENDED: Record<string, string> = {
  time: "Its 30 minutes are up.",
  member_stopped: "The member stopped your access.",
  access_expired: "The member's permission has run out.",
  deletion: "The member asked for their account to be deleted.",
  member_gone: "The member's account is gone.",
  member_admin: "The member is now an administrator.",
  operator_not_admin: "You're no longer an administrator.",
  session_revoked: "Your own sign-in was ended.",
  exit: "You left it.",
  not_confirmed: "It never started.",
};

function left(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const useViewing = (): SupportViewingSnapshot =>
  useSyncExternalStore(subscribeSupportViewing, getSupportViewingSnapshot, getSupportViewingSnapshot);

function endedWords(view: SupportViewingSnapshot): string {
  const reason = view.ended?.reason;
  const how = reason ? ` ${ENDED[reason] ?? ""}` : "";
  const who = view.answer?.member.name;
  return `${who ? `Viewing as ${who} has ended.` : "This viewing has ended."}${how} Press Exit to return to your own account.`;
}

function BarBody({ view, remaining, leaving, exitRef, onExit, testId }: {
  view: SupportViewingSnapshot; remaining: number; leaving: boolean;
  exitRef?: React.Ref<HTMLButtonElement>; onExit?: () => void; testId: string;
}) {
  const live = !view.ended && view.answer?.state === "live";
  return (
    <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-sm font-semibold min-w-0">
        <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
        {view.ended
          ? <span data-testid={`${testId}-ended`}>{endedWords(view)}</span>
          : live && view.answer
            ? remaining > 0
              ? <span>Viewing as {view.answer.member.name}. Look only. <span className="font-mono" aria-label={`${left(remaining)} left`}>{left(remaining)}</span> left.</span>
              : <span>Viewing as {view.answer.member.name}. <BusyLabel className="align-middle">Its time is up; checking…</BusyLabel></span>
            : view.readFailed
              ? <span>This viewing can't be read right now. Press Exit to return to your own account.</span>
              : <span aria-busy="true">Viewing as a member</span>}
      </p>
      <button type="button" ref={exitRef} onClick={onExit} disabled={leaving} data-testid={`${testId}-exit`}
        className="rounded-sm border-2 border-current px-3 py-1 text-sm font-bold uppercase focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60">
        {leaving ? <BusyLabel>Exiting</BusyLabel> : "Exit"}
      </button>
    </div>
  );
}

const BAR_LIVE = "bg-[#ff6b35] text-black border-black";
const BAR_ENDED = "bg-[#111] text-[#f5f5f5] border-[#ff6b35]";

// Every input event a page handler could act on. Scrolling (wheel) is left alone.
const STOPPED_EVENTS = [
  "keydown", "keyup", "keypress", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick",
  "auxclick", "contextmenu", "touchstart", "touchend", "focusin", "focusout",
] as const;

/** Once the viewing has ended: only Exit, above everything, with the page beneath inert. */
function SupportViewingLock({ view, leaving, onExit }: { view: SupportViewingSnapshot; leaving: boolean; onExit: () => void }) {
  const [host] = useState(() => {
    const el = document.createElement("div");
    el.setAttribute("data-support-viewing-lock", "");
    return el;
  });
  const exitRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    document.body.appendChild(host);
    const quiet = (node: Node) => { if (node !== host && node instanceof HTMLElement) node.setAttribute("inert", ""); };
    for (const child of Array.from(document.body.children)) quiet(child);
    // A portal opened after the lock (a menu, a toast) is inert too.
    const observer = new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach(quiet); });
    observer.observe(document.body, { childList: true });

    const isExit = (target: EventTarget | null) => target instanceof Node && !!exitRef.current?.contains(target);
    // Window capture runs before every document-level handler (Radix's included),
    // so nothing beneath hears any input; Exit's activation is done here.
    const stop = (e: Event) => {
      e.stopImmediatePropagation();
      if (e.type === "focusin" || e.type === "focusout") return;
      if (e instanceof KeyboardEvent) {
        e.preventDefault();
        if (e.type !== "keydown") return;
        if (e.key === "Tab") exitRef.current?.focus();
        else if ((e.key === "Enter" || e.key === " ") && isExit(e.target)) onExit();
        return;
      }
      if (e.type === "click" && isExit(e.target)) { e.preventDefault(); onExit(); return; }
      // A tap's click is touchend's default action: on Exit it is kept, so the click branch above runs Exit.
      if (e.type === "touchend" && isExit(e.target)) return;
      if (e.type !== "pointerdown" && e.type !== "mousedown" && e.type !== "touchstart") e.preventDefault();
    };
    for (const type of STOPPED_EVENTS) window.addEventListener(type, stop, { capture: true });
    exitRef.current?.focus();
    return () => {
      for (const type of STOPPED_EVENTS) window.removeEventListener(type, stop, { capture: true });
      observer.disconnect();
      host.remove();
    };
  }, [host, onExit]);

  return createPortal(
    // pointer-events: auto because an open modal dialog sets the body's to none, which this would inherit.
    <div style={{ pointerEvents: "auto" }} className="fixed inset-0 z-[2147483000]" data-testid="support-viewing-lock">
      <div className="absolute inset-0 bg-black/70" aria-hidden="true" data-testid="support-viewing-lock-backdrop" />
      <div role="alertdialog" aria-modal="true" aria-label="This viewing has ended"
        className={`relative w-full border-b-2 px-4 py-2 ${BAR_ENDED}`}>
        <BarBody view={view} remaining={0} leaving={leaving} exitRef={exitRef} testId="support-viewing-lock" />
      </div>
    </div>,
    host,
  );
}

export function SupportViewingBar() {
  const [viewing] = useState(isViewingAsMember);
  const view = useViewing();
  const [, tick] = useState(0);
  const [leaving, setLeaving] = useState(false);

  const ended = !!view.ended;
  // Ended is final: once it is, nothing is read or counted again until Exit's page load.
  useEffect(() => {
    if (!viewing || ended) return;
    void refreshSupportViewing();
    // A hidden tab does not poll; it reads again the moment it is shown.
    const poll = window.setInterval(() => { if (!document.hidden) void refreshSupportViewing(); }, 15_000);
    const shown = () => { if (!document.hidden) void refreshSupportViewing(); };
    document.addEventListener("visibilitychange", shown);
    const clock = window.setInterval(() => tick((t) => t + 1), 1_000);
    return () => { window.clearInterval(poll); window.clearInterval(clock); document.removeEventListener("visibilitychange", shown); };
  }, [viewing, ended]);

  const exit = useCallback(() => { setLeaving(true); void exitViewing(); }, []);
  const remaining = view.answer?.endsAt ? Date.parse(view.answer.endsAt) - (Date.now() + view.skew) : 0;
  const live = !view.ended && view.answer?.state === "live";

  // The client's countdown reaching zero asks the server, once per end time; it never locks by itself.
  const timeUp = viewing && live && remaining <= 0 && !!view.answer?.endsAt;
  useEffect(() => { if (timeUp) void refreshSupportViewing(); }, [timeUp, view.answer?.endsAt]);

  if (!viewing) return null;
  return (
    <>
      <div role="region" aria-label="Viewing as a member" data-testid="support-viewing-bar"
        className={`sticky top-0 z-[60] w-full border-b-2 px-4 py-2 ${live ? BAR_LIVE : BAR_ENDED}`}>
        <BarBody view={view} remaining={remaining} leaving={leaving} onExit={exit} testId="support-viewing" />
      </div>
      {view.ended && <SupportViewingLock view={view} leaving={leaving} onExit={exit} />}
    </>
  );
}
