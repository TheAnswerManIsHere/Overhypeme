/**
 * @purpose Marks a fact seen once its text is actually visible in the viewport (Issue #1616, increment 3: "displayed" means visible, not fetched or mounted below the fold, and a reduced-motion reveal does not count), handing it to the seen list (lib/seenFacts.ts). Recording changes nothing about how a card looks or behaves.
 * @subsystem public-site
 */
import { useEffect, useRef, type RefObject } from "react";
import { recordDisplay } from "@/lib/seenFacts";

/** How much of the fact's text must be on screen for it to count as shown. */
const VISIBLE_SHARE = 0.5;

type Watch = { el: Element | null; factId: number; enabled: boolean; observer: IntersectionObserver | null };

/**
 * Watches whatever element `ref` points at after each render, not only the one
 * present at mount: a card that swaps its text node for another (the hero card
 * moving to its picture-below layout when a late landscape picture arrives)
 * must still be recorded once the new node is shown.
 */
export function useRecordDisplay(ref: RefObject<Element | null>, factId: number, enabled = true) {
  const watch = useRef<Watch>({ el: null, factId, enabled: false, observer: null });

  useEffect(() => {
    const el = ref.current;
    const w = watch.current;
    if (w.el === el && w.factId === factId && w.enabled === enabled) return;
    w.observer?.disconnect();
    watch.current = { el, factId, enabled, observer: null };
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting && e.intersectionRatio >= VISIBLE_SHARE)) {
        observer.disconnect();
        recordDisplay(factId);
      }
    }, { threshold: VISIBLE_SHARE });
    observer.observe(el);
    watch.current.observer = observer;
  });

  // Forget the element on unmount too, so a remount (React's development
  // double-mount included) observes it afresh instead of matching it and skipping.
  useEffect(() => () => {
    const w = watch.current;
    w.observer?.disconnect();
    w.observer = null;
    w.el = null;
  }, []);
}
