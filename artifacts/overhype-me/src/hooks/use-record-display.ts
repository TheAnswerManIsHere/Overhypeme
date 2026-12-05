/**
 * @purpose Marks a fact seen once its text is actually visible in the viewport (Issue #1616, increment 3: "displayed" means visible, not fetched or mounted below the fold, and a reduced-motion reveal does not count), handing it to the seen list (lib/seenFacts.ts). Recording changes nothing about how a card looks or behaves.
 * @subsystem public-site
 */
import { useEffect, type RefObject } from "react";
import { recordDisplay } from "@/lib/seenFacts";

/** How much of the fact's text must be on screen for it to count as shown. */
const VISIBLE_SHARE = 0.5;

export function useRecordDisplay(ref: RefObject<Element | null>, factId: number, enabled = true) {
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting && e.intersectionRatio >= VISIBLE_SHARE)) {
        observer.disconnect();
        recordDisplay(factId);
      }
    }, { threshold: VISIBLE_SHARE });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, factId, enabled]);
}
