/**
 * @purpose A text box as tall as its text, so nothing in the fact workspace scrolls inside a box (plan PLAN_FACT_GAG_WORKSPACE.md).
 * @subsystem admin-console
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

const BROWSER_GROWS = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");

export const AutoTextarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function AutoTextarea({ className = "", ...rest }, forwarded) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(forwarded, () => ref.current!, []);
  const fit = useCallback(() => {
    const el = ref.current;
    if (BROWSER_GROWS || !el || el.getClientRects().length === 0) return;
    // Measuring shrinks the box for a moment, which would pull the words up under his finger.
    const area = el.closest<HTMLElement>("[data-scroller]");
    const at = area?.scrollTop;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    if (area && at !== undefined) area.scrollTop = at;
  }, []);
  useLayoutEffect(fit, [fit, rest.value]);
  useEffect(() => {
    if (BROWSER_GROWS || !ref.current || typeof ResizeObserver === "undefined") return;
    let width = -1;
    const o = new ResizeObserver(([e]) => { if (e && e.contentRect.width !== width) { width = e.contentRect.width; fit(); } });
    o.observe(ref.current);
    return () => o.disconnect();
  }, [fit]);
  return <textarea ref={ref} {...rest} className={`resize-none overflow-hidden [field-sizing:content] ${className}`} />;
});
