import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useWriter } from "@/hooks/use-writer";
import { registerWork } from "@/lib/leavingWork";
import { forgetLeftCard, leftCard, noteLeftCard } from "./leftCard";

interface FactExpansionContextValue {
  isExpanded: (factId: number) => boolean;
  toggle: (factId: number) => void;
  collapse: (factId: number) => void;
  getDraft: (factId: number) => string;
  setDraft: (factId: number, text: string) => void;
}

const FactExpansionContext = createContext<FactExpansionContextValue | null>(null);

export function FactExpansionProvider({ children }: { children: React.ReactNode }) {
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  /**
   * Draft texts are stored in a plain ref — no re-render needed on change.
   * The value is only consumed as the initial `draft` prop when FactCardComments
   * mounts (or remounts), so it just has to be up-to-date at that point.
   */
  const draftsRef = useRef<Map<string, string>>(new Map());
  // Each under the account typing it: another one signing in here never sees it.
  const userId = useWriter();
  const keyOf = useCallback((factId: number) => `${userId ?? ""}:${factId}`, [userId]);

  // Leaving for Pricing with a comment half written on a card: that card opens again on return.
  const latest = useRef({ expandedIds, keyOf, userId });
  latest.current = { expandedIds, keyOf, userId };
  useEffect(() => registerWork(() => {
    const { expandedIds: open, keyOf: key, userId: who } = latest.current;
    const writing = [...open].reverse().find((factId) => draftsRef.current.get(key(factId))?.trim());
    if (writing === undefined) forgetLeftCard(); else noteLeftCard(writing, who);
    return true;
  }), []);

  const isExpanded = useCallback(
    (factId: number) => expandedIds.has(factId),
    [expandedIds]
  );

  const toggle = useCallback((factId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(factId)) {
        next.delete(factId);
      } else {
        next.add(factId);
      }
      return next;
    });
  }, []);

  const collapse = useCallback((factId: number) => {
    setExpandedIds((prev) => {
      if (!prev.has(factId)) return prev;
      const next = new Set(prev);
      next.delete(factId);
      return next;
    });
  }, []);

  const getDraft = useCallback(
    (factId: number) => draftsRef.current.get(keyOf(factId)) ?? "",
    [keyOf]
  );

  const setDraft = useCallback((factId: number, text: string) => {
    if (text) {
      draftsRef.current.set(keyOf(factId), text);
    } else {
      draftsRef.current.delete(keyOf(factId));
    }
  }, [keyOf]);

  return (
    <FactExpansionContext.Provider
      value={{ isExpanded, toggle, collapse, getDraft, setDraft }}
    >
      {children}
    </FactExpansionContext.Provider>
  );
}

export function useFactExpansion() {
  const ctx = useContext(FactExpansionContext);
  if (!ctx) {
    throw new Error("useFactExpansion must be used within FactExpansionProvider");
  }
  return ctx;
}

/** A card the member left while writing a comment on it opens again when its page comes back, with the comment box on screen. */
export function useReopenLeftCard(factId: number, card: RefObject<HTMLElement | null>): void {
  const { isLoading } = useAuth();
  const writer = useWriter();
  const { isExpanded, toggle } = useFactExpansion();
  const expanded = isExpanded(factId);
  const [reopened, setReopened] = useState(false);
  useEffect(() => {
    if (isLoading || leftCard(writer) !== factId) return;
    forgetLeftCard();
    if (!expanded) toggle(factId);
    setReopened(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the card appears
  }, [isLoading, writer, factId]);
  useEffect(() => {
    if (!reopened) return;
    const show = () => card.current?.querySelector("textarea")?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
    // Once it is there, and once the card has finished opening and the pictures above it have settled.
    const timers = [50, 700].map((ms) => setTimeout(show, ms));
    return () => timers.forEach(clearTimeout);
  }, [reopened, card]);
}
