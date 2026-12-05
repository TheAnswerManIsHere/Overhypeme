/**
 * @purpose Whether the viewport is phone width (below Tailwind's `md`, 768px), read synchronously on the first render so a phone never paints the desktop layout first, and kept current as the window changes.
 * @subsystem public-site
 */
import { useSyncExternalStore } from "react"

const MOBILE_BREAKPOINT = 768
const PHONE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

function query(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(PHONE_QUERY) : null
}

function subscribe(onChange: () => void): () => void {
  const mql = query()
  mql?.addEventListener("change", onChange)
  return () => mql?.removeEventListener("change", onChange)
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false)
}
