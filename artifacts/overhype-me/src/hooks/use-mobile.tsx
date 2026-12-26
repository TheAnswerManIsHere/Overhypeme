/**
 * @purpose Whether the viewport gets the phone layout — narrower than Tailwind's `md` (768px) or 500px tall or less, a phone held sideways included (Issue #1738; the same condition as the `sm`/`md`/`lg` variants in index.css) — read synchronously on the first render so a phone never paints the desktop layout first, and kept current as the window changes. `useShortScreen` is the short half alone.
 * @subsystem public-site
 */
import { useCallback, useSyncExternalStore } from "react"

const MOBILE_BREAKPOINT = 768
/** A screen this tall or less is a phone, whatever its width. */
export const SHORT_SCREEN_MAX_PX = 500
export const SHORT_QUERY = `(max-height: ${SHORT_SCREEN_MAX_PX}px)`
export const PHONE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px), ${SHORT_QUERY}`

function query(q: string): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(q) : null
}

/** Whether a media query holds now; false where the browser cannot say. */
export function useMedia(q: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mql = query(q)
    mql?.addEventListener("change", onChange)
    return () => mql?.removeEventListener("change", onChange)
  }, [q])
  return useSyncExternalStore(subscribe, () => query(q)?.matches ?? false, () => false)
}

export function useIsMobile(): boolean {
  return useMedia(PHONE_QUERY)
}

/** A screen 500px tall or less: a phone held sideways. */
export function useShortScreen(): boolean {
  return useMedia(SHORT_QUERY)
}

/** The same, read once (for event handlers). */
export function isShortScreen(): boolean {
  return query(SHORT_QUERY)?.matches ?? false
}
