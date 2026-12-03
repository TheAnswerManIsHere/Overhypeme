/**
 * Keyboard review on the moderation queue (launch Phase 13, increment 3; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Keyboard review*).
 *
 * A key presses a button that is already on screen, so a key can never do
 * what the button could not: a button carries `data-shortcut="<key>"`, and
 * the key clicks the enabled one nearest what David last touched. Keys never
 * act while he is typing in a field, and a reject key confirms on a second
 * press. The keys are shown beside their buttons (`Kbd`) and on the sheet `?`
 * opens.
 */
import { useEffect, useRef } from "react";
import type { RejectionReason } from "@workspace/api-zod";
import { Kbd as UiKbd } from "@/components/ui/kbd";

/** The reject keys, in the order of the reject reasons. */
export const REJECT_KEYS: Record<string, RejectionReason> = {
  "1": "duplicate",
  "2": "spam",
  "3": "offensive",
  "4": "lame",
};

export const SHORTCUTS: { keys: string; does: string }[] = [
  { keys: "j / k", does: "Next / previous fact" },
  { keys: "a", does: "Accept, at Triage" },
  { keys: "1 – 4", does: "Reject as duplicate, spam, offensive, lame — press it twice to confirm" },
  { keys: "s", does: "Save the gag you last clicked" },
  { keys: "d", does: "Save and draw that gag" },
  { keys: "e", does: "Approve the render you last clicked" },
  { keys: "p", does: "Publish (Approve for Production), when ready" },
  { keys: "?", does: "Show or hide this sheet" },
  { keys: "Esc", does: "Cancel a reject waiting for its second key; close the sheet" },
];

/** True when a key press belongs to a field (or a modifier chord), not to the queue. */
export function isTypingTarget(e: Pick<KeyboardEvent, "target" | "ctrlKey" | "metaKey" | "altKey">): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  const el = e.target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.isContentEditable) return true;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

function enabled(b: Element): b is HTMLButtonElement {
  return b instanceof HTMLButtonElement && !b.disabled;
}

/**
 * The button a key presses inside `root`: the enabled `data-shortcut` button
 * in the innermost `data-shortcut-scope` around `near` (what David last
 * clicked or focused) that has one — nothing while that one is disabled —
 * else, when nothing touched has the key, the only enabled one in `root`.
 * Two or more candidates and nothing touched presses nothing — a guess could
 * save or approve the wrong gag.
 */
export function findShortcutButton(root: ParentNode, key: string, near: Element | null): HTMLButtonElement | null {
  const sel = `[data-shortcut="${key}"]`;
  for (let scope = near?.closest("[data-shortcut-scope]") ?? null; scope; scope = scope.parentElement?.closest("[data-shortcut-scope]") ?? null) {
    if (root instanceof Node && !root.contains(scope)) break;
    const inScope = Array.from(scope.querySelectorAll(sel));
    // The touched gag or render has this key: its one enabled button, or
    // nothing while it is disabled or several could be meant (a gag showing
    // three renders) — never another gag's.
    if (inScope.length) {
      const live = inScope.filter(enabled);
      return live.length === 1 ? live[0]! : null;
    }
  }
  const all = Array.from(root.querySelectorAll(sel)).filter(enabled);
  return all.length === 1 ? all[0]! : null;
}

/** A window keydown listener that ignores typing; the handler returns true when it used the key. */
export function useShortcutKeys(handler: (key: string, e: KeyboardEvent) => boolean, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // A held key repeats; only a deliberate press counts, so a held reject
      // key can never confirm itself (nor a held save save twice).
      if (e.defaultPrevented || e.repeat || isTypingTarget(e)) return;
      if (ref.current(e.key, e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
}

/**
 * The key beside its button. Shown only inside a `data-keyboard-review`
 * area (the moderation queue and its review window): the same gag buttons
 * appear on the Facts editor, where no key works.
 */
export function Kbd({ k }: { k: string }) {
  return <UiKbd className="hidden [[data-keyboard-review]_&]:inline-flex ml-1" aria-hidden="true" data-testid="kbd">{k}</UiKbd>;
}

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4" onClick={onClose} data-testid="shortcut-sheet">
      <div className="bg-card border-2 border-border rounded-sm p-5 max-w-md w-full space-y-3" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <p className="text-sm font-bold text-foreground">Keyboard shortcuts</p>
        <table className="w-full text-sm">
          <tbody>
            {SHORTCUTS.map((s) => (
              <tr key={s.keys} className="border-t border-border">
                <td className="py-1 pr-3 font-mono text-xs whitespace-nowrap">{s.keys}</td>
                <td className="py-1 text-muted-foreground">{s.does}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">Keys do nothing while you are typing in a field.</p>
        <button type="button" onClick={onClose} className="text-xs underline">Close</button>
      </div>
    </div>
  );
}
