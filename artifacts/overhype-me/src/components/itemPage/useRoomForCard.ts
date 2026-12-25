/**
 * @purpose The height a fact's own card has on its page as the page opens, on a computer or a tablet (docs/plans/PLAN_BUTTONS_IN_VIEW.md, PI-7): from where it starts to the main buttons along the foot of the window, or a notice over them. The card's picture gives way to it. Null on a phone, where the page scrolls under its buttons.
 * @subsystem public-site
 */
import { useLayoutEffect, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { footHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";

const GAP_PX = 12;

export function useRoomForCard(): { place: (el: HTMLElement | null) => void; room: number | null } {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState<number | null>(null);
  const phone = useIsMobile();
  useLayoutEffect(() => {
    if (!el || phone) { setRoom(null); return; }
    const read = () => {
      if (pageZoomed()) return;
      const root = getComputedStyle(document.documentElement);
      const notices = ["--analytics-notice-h", "--auth-failed-h"].reduce((h, v) => h + (parseFloat(root.getPropertyValue(v)) || 0), 0);
      setRoom(Math.max(0, Math.round(window.innerHeight - footHeight() - notices - GAP_PX - el.getBoundingClientRect().top - window.scrollY)));
    };
    read();
    window.addEventListener("resize", read);
    // The bar's and the notices' heights are published on the root as they come and go.
    const heights = new MutationObserver(read);
    heights.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => { window.removeEventListener("resize", read); heights.disconnect(); };
  }, [el, phone]);
  return { place: setEl, room };
}
