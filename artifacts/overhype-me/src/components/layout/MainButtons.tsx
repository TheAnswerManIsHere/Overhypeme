/**
 * @purpose Where a page's main buttons sit, on the Overhype, AI Image and fact pages (docs/plans/PLAN_BUTTONS_IN_VIEW.md): always on screen, however far the page is scrolled. On a phone they are side by side above the tab bar. On a larger screen `beside` keeps them in their column next to the picture, and `foot` along the foot of the window. The same elements in every case, in their place in the document, so there is one of each and the reading order holds. Which buttons they are is the page's to say.
 * @subsystem frontend-shell
 */
import { type ReactNode } from "react";
import { useHeightVar } from "@/hooks/use-height-var";
import { cn } from "@/lib/utils";

export function MainButtons({ place, children }: { place: "beside" | "foot"; children: ReactNode }) {
  const height = useHeightVar("--main-buttons-h");
  return (
    <div
      ref={height}
      data-main-buttons={place}
      className={cn(
        "fixed inset-x-0 bottom-[var(--bottom-nav-h,0px)] z-30 border-t border-border bg-background/95 px-4 py-2 backdrop-blur",
        place === "beside" && "md:sticky md:inset-x-auto md:bottom-auto md:top-28 md:z-10 md:border-0 md:bg-background md:p-0 md:backdrop-blur-none",
      )}
    >
      <div className={cn("main-buttons mx-auto flex max-w-4xl flex-wrap items-stretch gap-2", place === "beside" && "md:block md:space-y-3")}>{children}</div>
    </div>
  );
}
