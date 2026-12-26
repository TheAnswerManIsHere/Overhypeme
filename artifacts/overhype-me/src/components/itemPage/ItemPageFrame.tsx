/**
 * @purpose The one frame an Overhype's page and an AI Image's page are built in (plan docs/plans/PLAN_ITEM_PAGES.md): the picture on the left, whole and as large as its column and the window allow; on the right, in one order on both pages, the fact (where the picture does not already carry it), who made it and when, reactions, the primary button, the next step, the maker's own controls and the link to the fact. A phone shows the same order, stacked.
 * @subsystem public-site
 */
import { useState, type ReactNode } from "react";
import { sizedPictureUrl } from "@/lib/pictureSize";
import { PageMoreBelow } from "@/components/ui/MoreBelow";
import { Scroller } from "@/components/ui/Scroller";
import { cn } from "@/lib/utils";
import { useRoomForButtons } from "./useRoomForButtons";

interface Slots {
  /** `overhype` or `ai_image`: the prefix of every test id the frame sets. */
  prefix: string;
  /** `onOpen`: a tap or Enter opens the picture's full-screen view (an AI Image's, Phase 17 plan 3, M7). */
  picture: { src: string; alt: string; overlay?: ReactNode; onOpen?: () => void; openLabel?: string };
  /** Under the picture: admin media info, on the Overhype page. */
  belowPicture?: ReactNode;
  /** The fact beside the picture; left out where the picture already carries its words (an Overhype). */
  fact?: ReactNode;
  byline: ReactNode;
  reactions: ReactNode;
  actions: ReactNode;
  footer: ReactNode;
}

export function ItemPageFrame({ prefix, picture, belowPicture, fact, byline, reactions, actions, footer }: Slots) {
  const { column, factHeight } = useRoomForButtons();
  const words = <p className="font-display text-2xl leading-snug" data-testid={`${prefix}-fact`}>{fact}</p>;
  return (
    <div
      // --item-chrome: what the header, this page's own padding and, on a phone, the pinned buttons under it take from the
      // window's height, so the whole picture is seen above them and the page's sign.
      className="mx-auto grid max-w-6xl gap-6 px-4 py-6 [--item-chrome:calc(7rem+var(--foot-h,0px))] md:grid-cols-[3fr_2fr] md:gap-10 md:py-10 md:[--item-chrome:13rem]"
      data-testid={`${prefix}-page`}
      data-item-page=""
    >
      <div className="flex min-w-0 flex-col items-center md:items-start">
        <ItemPicture prefix={prefix} {...picture} />
        {belowPicture}
      </div>
      <div
        ref={column}
        // Sticky buttons stop where their column does, so beside the picture it reaches the page's end: over this frame's own
        // padding, the ad and the footer (--tail), taking neither room in the page nor taps meant for them.
        className={cn("flex min-w-0 flex-col gap-5", "md:pointer-events-none md:-mb-[var(--tail)] md:*:pointer-events-auto md:[--tail:calc(2.5rem+var(--page-ad-h,0px)+var(--page-footer-h,0px))] md:after:h-[calc(var(--tail)-1.25rem)] md:after:shrink-0 md:after:content-['']")}
      >
        {fact && (
          factHeight
            ? <Scroller axis="y" frame="shrink-0" style={{ maxHeight: factHeight }} data-item-fact="">{words}</Scroller>
            : <div data-item-fact="">{words}</div>
        )}
        {byline && <p className="text-sm text-muted-foreground" data-testid={`${prefix}-byline`}>{byline}</p>}
        {reactions}
        {actions}
        <div className="text-sm">{footer}</div>
      </div>
      <PageMoreBelow />
    </div>
  );
}

/**
 * The picture at its own proportions, never cropped: as wide as its column
 * unless that would make it taller than the window less the page's chrome,
 * in which case as tall as that. The box hugs the picture, so its corners and
 * shadow are the picture's. Before the picture has loaded its proportions are
 * unknown, so it is only kept within its column. It is never made less tall
 * than --item-floor, which a short window lowers for the row under Share.
 */
function ItemPicture({ prefix, src, alt, overlay, onOpen, openLabel }: { prefix: string; src: string; alt: string; overlay?: ReactNode; onOpen?: () => void; openLabel?: string }) {
  const [ratio, setRatio] = useState<number | null>(null);
  const image = (
      <img
        // The page's own column, about 800 CSS px at most: the screen-size copy (an AI Image is its own).
        src={sizedPictureUrl(src, "screen")}
        alt={alt}
        loading="eager"
        className="block h-auto w-full max-w-full rounded-lg shadow-lg"
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth && img.naturalHeight) setRatio(img.naturalWidth / img.naturalHeight);
        }}
        data-testid={`${prefix}-image`}
      />
  );
  return (
    <div
      className="relative max-w-full"
      style={ratio ? { width: `min(100%, calc(max(var(--item-floor, 16rem), 100svh - var(--item-chrome)) * ${ratio}))` } : undefined}
    >
      {onOpen ? (
        <button type="button" onClick={onOpen} aria-label={openLabel ?? "See it full screen"} className="block w-full cursor-zoom-in rounded-lg" data-testid={`${prefix}-image-open`}>
          {image}
        </button>
      ) : image}
      {overlay}
    </div>
  );
}
