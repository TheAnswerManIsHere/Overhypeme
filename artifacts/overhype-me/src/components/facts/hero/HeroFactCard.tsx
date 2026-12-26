/**
 * @purpose The Facts page's card on every screen (Issue #1673; plans docs/plans/PLAN_FACTS_HERO_HARDENING.md and, for desktop and short screens, PLAN_FACTS_CARDS_EVERYWHERE.md, Issue #1738): about half the screen, the fact in the visitor's name with its rank and hashtags, its picture (the member's own AI Image, else the gag example, else a placeholder; like the fact's text, it opens the fact's page) and the usual action row full width at the foot; comments open below with the shared draft kept. A portrait picture runs down the right side, most of the card's height (David, 2026-12-07); a landscape or square one runs full width under the fact, whole and centred, never cropped (square: David, 2026-12-17), the card growing to about three fifths of the screen so the fact keeps its room (David, 2026-12-08, Q21: 1). From tablet width up it is the width of the list's centred column and shows every hashtag; on a short screen (a phone held sideways) both picture shapes sit beside the text and the collapsed card fits the room the list measures (--hero-room). In the list's free mode ("Show them anyway" on a phone held sideways, Issue #1738) the card takes its upright-phone layout and sizes from the device's upright height (--upright-h, the screen's long side), never from the viewport's, so Safari's bars cannot squeeze it. Escape closes its comments, and its comment count counts a comment the moment it is posted, as the desktop card did.
 * @subsystem public-site
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { AnimatePresence } from "framer-motion";
import type { FactSummary } from "@workspace/api-client-react";
import { cn } from "@/components/ui/Button";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { useFactExpansion, useReopenLeftCard } from "@/contexts/fact-expansion-context";
import { tagHref } from "@/lib/facts-view";
import { HighlightedFactText } from "../HighlightedFactText";
import { FactActionCluster } from "../FactActionCluster";
import { FactComments } from "../FactComments";
import type { HeroPicture } from "./heroPictures";
import { PictureLightbox } from "./PictureLightbox";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { useIsMobile, useShortScreen } from "@/hooks/use-mobile";

/** The action row's padding and borders around the cluster (py-2.5, its border-t, the card's border). */
const ACTION_ROW_CHROME_PX = 23;
/** Less room than this under the fact, and its picture goes beside it, where it is larger. */
const LEAST_PICTURE_PX = 120;
/** The least height a short screen's card body is given. */
const SHORT_BODY_MIN_PX = 88;
/** The portrait card's body height: about 44% of the upright screen, never under 300 px. */
const HERO_BODY_H = "max(300px, calc(var(--upright-h, 100svh) * 0.44))";
const heroBodyPx = () => Math.max(300, window.innerHeight * 0.44);
const textPx = () => Math.max(165, window.innerHeight * 0.24);
import { MaskedExampleImage } from "../example-mask/MaskedExample";
import { sizedPictureUrl } from "@/lib/pictureSize";
import { Scroller } from "@/components/ui/Scroller";

/** The placeholder a fact without an example shows (Q18: every fact has one by production). */
function Placeholder() {
  return (
    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-primary/40 via-primary/15 to-card" data-testid="hero-placeholder">
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/logo.svg`} alt="" aria-hidden className="w-1/2 opacity-60" />
    </div>
  );
}

export function HeroFactCard({ fact, showRank, picture, upright = false, pictureOpensFull = false, onCommentClick, room = null }: {
  fact: FactSummary;
  /** In place of opening the card's short comment list: the fact page goes to its full comments section (Issue #1731, version 4). */
  onCommentClick?: () => void;
  /** On the fact's own page: a tap on the picture opens it large in a modal, not the page itself, and the card leaves its two make buttons to the page's own (Issue #1731, version 4). */
  pictureOpensFull?: boolean;
  showRank: boolean;
  /** The height this card has between the page's bars, which it never exceeds: the picture gives way first. Null until measured, and in free mode. */
  room?: number | null;
  /** The upright-phone layout whatever the viewport (the list's free mode, whose column sets --upright-h for the heights). */
  upright?: boolean;
  /** Undefined until its batch answers: the card draws the placeholder on the right meanwhile. */
  picture: HeroPicture | undefined;
}) {
  const { name, pronouns } = useRenderIdentity();
  const textRef = useRef<HTMLHeadingElement>(null);
  useRecordDisplay(textRef, fact.id);
  const expansion = useFactExpansion();
  // Where the page has its own comments, the card never opens a second composer for the same comment.
  const expanded = !onCommentClick && expansion.isExpanded(fact.id);
  const cardRef = useRef<HTMLDivElement>(null);
  useReopenLeftCard(fact.id, cardRef);
  const rank = showRank ? fact.rank : null;
  const src = picture?.imageUrl ?? null;
  // A member's picture is drawn from its screen-size copy (Issue #2017); a lightbox opens `src` itself.
  const shown = sizedPictureUrl(src, "screen");
  // A square picture goes under the fact like a landscape one, in a square
  // box: down the right side it was cropped to the column (David, 2026-12-17).
  const square = src != null && picture?.shape === "square";
  const wide = square || (src != null && picture?.shape === "landscape");
  const actionsRef = useRef<HTMLDivElement>(null);
  const [actionsH, setActionsH] = useState(44);
  const bodyRoom = room === null || upright ? null : room - actionsH - ACTION_ROW_CHROME_PX;
  // Too little room under the fact for a picture worth seeing: the short screen's arrangement.
  const short = (useShortScreen() && !upright) || (wide && bodyRoom !== null && bodyRoom - textPx() < LEAST_PICTURE_PX);
  const smaller = !wide && bodyRoom !== null && bodyRoom < heroBodyPx();
  // From tablet width up a portrait picture is shown whole at the
  // card's full height, its column as wide as the picture is at that height
  // and the fact taking the rest: no crop and no box around it (David,
  // 2026-12-10). The width waits for the picture's own proportions; until it
  // loads the column keeps the phone's share.
  // One made smaller to fit its room is whole on a phone too.
  const hug = (!useIsMobile() || smaller) && !upright;
  const [measured, setMeasured] = useState<{ src: string; aspect: number } | null>(null);
  const aspect = hug && src && measured?.src === src ? measured.aspect : null;
  const onPictureLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (src && w > 0 && h > 0) setMeasured({ src, aspect: w / h });
  };

  // A comment counts the moment it is posted, and stops counting if it fails;
  // once the server's count includes it, the local one is dropped.
  const [commentDelta, setCommentDelta] = useState(0);
  const serverCount = useRef(fact.commentCount);
  useEffect(() => {
    if (fact.commentCount > serverCount.current) setCommentDelta(0);
    serverCount.current = fact.commentCount;
  }, [fact.commentCount]);
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === "Escape" && expanded) expansion.collapse(fact.id);
  }, [expanded, expansion, fact.id]);

  // The card fits the room it is given less its action row, read from layout.
  useLayoutEffect(() => {
    const el = actionsRef.current;
    if (!el) return;
    const read = () => setActionsH(el.offsetHeight);
    read();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const bodyH = bodyRoom === null ? HERO_BODY_H : `min(${HERO_BODY_H}, max(${SHORT_BODY_MIN_PX}px, ${bodyRoom}px))`;
  const shortBodyStyle = { height: `max(${SHORT_BODY_MIN_PX}px, calc(var(--hero-room, 100svh) - ${actionsH + ACTION_ROW_CHROME_PX}px))` };

  // The picture opens the fact's page too. The fact's text is the same link
  // and carries its name, so this one is left out of the tab order and the
  // accessibility tree rather than read out twice.
  const [fullOpen, setFullOpen] = useState(false);
  // The member's own AI Image, maxed: the "Maxed" label on its card (Phase 17 plan 3, M7).
  const maxedMark = picture?.source === "own" && picture.maxed ? <MaxedLabel size="sm" className="absolute right-1.5 top-1.5 z-10" /> : null;
  // In a list, a picture far down the page waits until the reader is near it.
  const loading = pictureOpensFull ? "eager" : "lazy";
  const pictureLink = (children: React.ReactNode) => pictureOpensFull && src ? (
    <button type="button" onClick={() => setFullOpen(true)} aria-label="See the picture large" className="relative block w-full h-full cursor-zoom-in" data-testid="hero-picture-full">
      {children}
      {maxedMark}
    </button>
  ) : (
    <Link href={`/facts/${fact.id}`} tabIndex={-1} aria-hidden="true" className="relative block w-full h-full" data-testid="hero-picture-link">
      {children}
      {maxedMark}
    </Link>
  );

  // The area hides what runs past its side, so a name wider than it goes on to the next line (Issue #2407).
  const text = (
    <>
      {rank != null && (
        <span className="self-start mb-2 px-2 h-7 md:h-9 min-w-[2rem] md:min-w-[2.5rem] rounded-md bg-primary text-primary-foreground md:bg-primary/15 md:text-primary md:ring-1 md:ring-primary font-display font-bold text-base md:text-xl flex items-center justify-center">#{rank}</span>
      )}
      {pictureOpensFull ? (
        // On the fact's own page the fact is the page's heading, and links nowhere (Issue #1731, version 4).
        <Scroller axis="y" frame="flex-1 min-h-0">
          <h1 ref={textRef} className="font-display font-bold text-foreground leading-[1.05] uppercase tracking-tight break-words text-[clamp(17px,5vw,22px)]">
            {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
          </h1>
        </Scroller>
      ) : (
        <Scroller axis="y" frame="flex-1 min-h-0">
          <Link href={`/facts/${fact.id}`} className="block min-h-full">
            <h3 ref={textRef} className="font-display font-bold text-foreground leading-[1.05] uppercase tracking-tight break-words text-[clamp(17px,5vw,22px)]">
              {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
            </h3>
          </Link>
        </Scroller>
      )}
      {fact.hashtags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {/* Three on a phone; every one from tablet width up, as the desktop card showed. */}
          {fact.hashtags.map((tag, i) => (
            <Link key={tag} href={tagHref(tag)} className={cn("font-display uppercase text-[10px] font-semibold text-muted-foreground bg-secondary/80 px-2 py-0.5 rounded-full", i >= 3 && "hidden md:inline")}>#{tag}</Link>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div
      className="bg-card rounded-[20px] border border-primary/30 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      data-testid="hero-fact-card"
      style={room === null ? undefined : { "--hero-room": `${room}px` } as React.CSSProperties}
      data-fact-id={fact.id}
      data-picture-source={picture?.source ?? "placeholder"}
      data-picture-side={wide && !short ? "bottom" : "right"}
      onKeyDown={onKeyDown}
    >
      {short ? (
        /* A short screen: the picture beside the text whatever its shape, a
           landscape one whole (letterboxed), so the card fits the height. */
        <div className="flex flex-row" style={shortBodyStyle} data-testid="hero-short-body">
          <div className="flex-1 min-w-0 flex flex-col p-3.5">{text}</div>
          <div className={cn("flex-shrink-0 h-full bg-secondary", wide ? "w-1/2" : "w-[38%]")} data-testid="hero-picture">
            {pictureLink(!src ? <Placeholder />
              : picture?.source === "example"
                ? <MaskedExampleImage src={src} loading={loading} faceMask={picture.faceMask} alt="" className={cn("w-full h-full", wide ? "object-contain" : "object-cover")} wrapperClassName="w-full h-full" fit={wide ? "contain" : "cover"} />
                : <img src={shown ?? undefined} loading={loading} alt="" className={cn("w-full h-full", wide ? "object-contain" : "object-cover")} />)}
          </div>
        </div>
      ) : wide ? (
        <>
          {/* The fact keeps the room a portrait card gives it (55% of the width
              by 44svh is about 24svh at full width; in the list's free mode,
              of the device's upright height, --upright-h, not the viewport's);
              the picture follows whole,
              16:9 (or square, for a square one) at full width. On a short phone that would push the card past
              the bottom navigation, so its height is capped at the room the
              list measures for a card (--hero-room), less this card's own text
              box and action row (96 px with its border). Capped, the picture
              is letterboxed, never cropped. */}
          <div className="h-[max(165px,calc(var(--upright-h,100svh)*0.24))] flex flex-col p-3.5" data-testid="hero-text">{text}</div>
          <div
            className={cn("relative w-full", square ? "aspect-square" : "aspect-[16/9]")}
            style={{ maxHeight: `calc(var(--hero-room, var(--upright-h, 100svh)) - max(calc(var(--upright-h, 100svh) * 0.24), 165px) - ${actionsH + ACTION_ROW_CHROME_PX}px)` }}
            data-testid="hero-picture"
          >
            {/* Pinned to the box's edges: Safari does not resolve a child's
                100% height against a height capped by max-height on an
                aspect-ratio box, and drew the picture at its full 16:9 height
                over the action row (David, 2026-12-10). */}
            <div className="absolute inset-0">
              {pictureLink(picture?.source === "example" && src
                ? <MaskedExampleImage src={src} loading={loading} faceMask={picture.faceMask} alt="" className="w-full h-full object-contain" wrapperClassName="w-full h-full" />
                : <img src={shown ?? undefined} loading={loading} alt="" className="w-full h-full object-contain" />)}
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-row" style={{ height: bodyH }} data-testid="hero-body">
          <div className="flex-1 min-w-0 flex flex-col p-3.5">{text}</div>
          <div
            className={cn("flex-shrink-0 h-full", aspect ? "max-w-[60%]" : "w-[45%] bg-secondary")}
            style={aspect ? { width: `calc(${bodyH} * ${aspect})` } : undefined}
            data-testid="hero-picture"
          >
            {pictureLink(!src ? <Placeholder />
              : picture?.source === "example"
                ? <MaskedExampleImage src={src} loading={loading} faceMask={picture.faceMask} alt="" className="w-full h-full object-cover" wrapperClassName="w-full h-full" fit="cover" onLoad={onPictureLoad} />
                : <img src={shown ?? undefined} loading={loading} alt="" className="w-full h-full object-cover" onLoad={onPictureLoad} />)}
          </div>
        </div>
      )}
      <div ref={cardRef} className="border-t border-border/50 px-3.5 py-2.5">
        <div ref={actionsRef}>
          <FactActionCluster fact={{ ...fact, commentCount: fact.commentCount + commentDelta }} onCommentClick={onCommentClick ?? (() => expansion.toggle(fact.id))} showOverhype={!pictureOpensFull} drawable={picture?.source === "example" ? true : null} commentAriaExpanded={expanded} />
        </div>
        <AnimatePresence>
          {expanded && (
            <FactComments
              fact={fact}
              variant="feed"
              name={name}
              draft={expansion.getDraft(fact.id)}
              onDraftChange={(t) => expansion.setDraft(fact.id, t)}
              onCommentSubmit={() => setCommentDelta((d) => d + 1)}
              onCommentError={() => setCommentDelta((d) => Math.max(0, d - 1))}
            />
          )}
        </AnimatePresence>
      </div>
      {pictureOpensFull && picture && <PictureLightbox picture={picture} open={fullOpen} onOpenChange={setFullOpen} />}
    </div>
  );
}
