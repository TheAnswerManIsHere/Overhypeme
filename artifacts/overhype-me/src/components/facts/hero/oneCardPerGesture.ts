/**
 * @purpose One card per gesture, for every list of hero cards (Issues #1673, #1738, #2202; plans docs/plans/PLAN_FACTS_HERO_HARDENING.md, PLAN_FACTS_CARDS_EVERYWHERE.md and PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md; version 7's feel, David, 2026-12-07: "each swipe is really a movement of one position up or down", "The animation should be very smooth"). A swipe is followed by the finger alone (no native momentum); on release the list moves exactly one card up or down, or, too short to count, back, and the card glides into place below the page's bars on a critically damped spring that starts at the finger's own speed. A trackpad gesture moves one card, its inertia tail swallowed, a mouse wheel one card for every click (Issue #1752), and so do the arrow, Page and space keys when no control has focus. Scrolling the list did not make snaps to the nearest card once it stops, and, while a mouse button is held (the scroll bar dragged), only once it is let go. Above the first card and below the last, scrolling is free. A gesture that begins in a dialog, menu or popup, and any wheel or key while a fact's comments are open or a dialog holds the page, belong to the browser. Under reduced motion a card is placed, not glided. While the page is pinch-zoomed the list does none of this, and zoomed back out it settles on the nearest card (Issue #2079). A card that changes height (a late landscape picture) never moves a landing: the target is a fact, and its resting place is re-read. What differs between the Facts page and the lists on other pages is declared by the page (CardPage), never copied.
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { scrollBehavior } from "@/lib/motion";
import { useFactExpansion } from "@/contexts/fact-expansion-context";
import { isShortScreen, PHONE_QUERY } from "@/hooks/use-mobile";
import { bottomNavHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";

/** A swipe moves one card once the finger has travelled this far … */
const SWIPE_MIN_PX = 40;
/** … or lifted at this speed (px/ms), however short. */
const SWIPE_MIN_SPEED = 0.3;
/** Only the finger's last stretch of movement counts toward its speed. */
const VELOCITY_WINDOW_MS = 90;
/** The spring's natural frequency (rad/s): critically damped, it settles in about a third of a second. */
const SPRING_OMEGA = 13;
/** Scrolling that is not a swipe snaps once it has been still this long. */
const SCROLL_IDLE_MS = 140;
/** How far from a resting place still counts as at it. */
const AT_REST_PX = 4;
/** Wheel events closer together than this are one gesture (a trackpad's inertia tail included). */
const WHEEL_GAP_MS = 200;
/** A wheel gesture moves a card once it has travelled this far (px, after normalising). */
const WHEEL_STEP_PX = 40;
/**
 * A gesture travels this far before its events' wheelDeltaY is read. Chrome
 * gives a mouse wheel's 1.2 times its deltaY (120 a click of 100px) and a
 * touchpad's about equal to it; over a few events the rounding evens out
 * (measured on a Windows laptop, Issue #1773: wheels 1.17 to 1.2, its
 * touchpad 0.97 to 1.0). Safari and a Mac's trackpad give three times.
 */
const WHEEL_READ_PX = 20;
const WHEEL_RATE_MIN = 1.1;
const WHEEL_RATE_MAX = 1.3;
/** After a touchpad's fingers lift, a movement this many times its last few, and at least this far, is a new swipe (Issue #1774). */
const NEW_SWIPE_RISE = 2.5;
const NEW_SWIPE_MIN_PX = 8;

/**
 * How many clicks of a notched mouse wheel one wheel event carries, or 0 for a
 * smooth device (a trackpad, a free-spinning wheel), whose gesture moves one
 * card whatever its length (Issue #1752, Q5: each click moves one card). A
 * line-mode event (Firefox) is a wheel, three lines a click. Elsewhere the
 * legacy `wheelDeltaY` is 120 a click from a notched wheel (Chrome and Edge
 * on Windows and Linux; on a Mac too, for a wheel that clicks), while a
 * smooth device's is its accelerated travel, three times `deltaY`; Safari's
 * is always that, so Safari's wheel is read as smooth.
 */
export function wheelNotches(e: { deltaY: number; deltaMode: number; wheelDeltaY?: number }): number {
  const mode = e.deltaMode; // read before deltaY: Firefox then reports a wheel in lines
  if (e.deltaY === 0) return 0;
  if (mode === 1) return Math.max(1, Math.round(Math.abs(e.deltaY) / 3));
  if (mode === 2) return 1;
  const w = e.wheelDeltaY ?? 0;
  return w !== 0 && w % 120 === 0 && w !== -3 * e.deltaY ? Math.abs(w) / 120 : 0;
}

/** A wheel event's vertical travel in pixels, whatever unit it came in. */
export function wheelPixels(e: { deltaY: number; deltaMode: number }, viewportH: number): number {
  return e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * viewportH : e.deltaY;
}

/**
 * Who a new wheel or key gesture belongs to, and where it takes the list.
 * `dir` is +1 down the list, -1 up. The browser's ("free") when the list is
 * released (comments open, a dialog holding the page, the gesture begun in a
 * surface of its own), when the page sits below the last card's resting place,
 * or when the gesture leaves the list outward
 * from its first or last card; otherwise the index of the card it moves to.
 * Above the first card's resting place it is the browser's too, save one case:
 * a move down while the first card is already whole on screen (`firstWhole`;
 * the top of a desktop page, its header showing) goes to the second card, as
 * from the first at rest.
 */
export function pageTarget({ dir, idx, count, released, aboveStart, pastEnd, firstWhole = false }: {
  dir: number; idx: number; count: number; released: boolean; aboveStart: boolean; pastEnd: boolean; firstWhole?: boolean;
}): number | "free" {
  if (released || pastEnd || dir === 0 || count === 0) return "free";
  if (aboveStart) return dir > 0 && firstWhole && count > 1 ? 1 : "free";
  const to = idx + Math.sign(dir);
  return to < 0 || to >= count ? "free" : to;
}

/** A dialog, menu or popup that keeps its own wheel and keys. */
const OWN_SURFACE = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]';
/** A focused element that keeps its own keys. */
const OWN_KEYS = 'a[href],button,input,textarea,select,summary,[contenteditable=""],[contenteditable="true"],[role="button"],[role="link"],[role="tab"],[role="textbox"],[role="combobox"],[role="slider"],[tabindex]:not([tabindex="-1"])';

/** Whether something between `el` and the page can itself scroll in `dir`. */
function scrollsItself(el: Element | null, dir: number): boolean {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) {
      if (dir > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0) return true;
    }
  }
  return false;
}

/** A modal holds the page's scroll (Radix and our dialogs lock the body). */
function pageLocked(): boolean {
  const b = document.body;
  return b.hasAttribute("data-scroll-locked") || getComputedStyle(b).overflow === "hidden";
}

/** Shows or hides the short screen's bars (index.css styles data-chrome). */
function setChromeHidden(hidden: boolean) {
  const root = document.documentElement;
  if (hidden) root.dataset.chrome = "hidden"; else delete root.dataset.chrome;
}
function chromeHidden(): boolean {
  return document.documentElement.dataset.chrome === "hidden";
}

/**
 * Where a swipe ends: one card on (`dy` > 0, swiping up) or back, once the
 * finger has moved `SWIPE_MIN_PX` or lifted at `SWIPE_MIN_SPEED`; else where
 * it began. Never more than one, however fast. `v` is px/ms, positive up. A
 * swipe that began above the first card's resting place (`startIdx` -1) moves
 * to the first card, or — too short to count — stays free (null).
 */
export function swipeTarget({ dy, v, startIdx, count }: { dy: number; v: number; startIdx: number; count: number }): number | null {
  const dir = Math.abs(v) >= SWIPE_MIN_SPEED ? Math.sign(v) : Math.abs(dy) >= SWIPE_MIN_PX ? Math.sign(dy) : 0;
  if (startIdx < 0) return dir > 0 ? 0 : null;
  return Math.min(count - 1, Math.max(0, startIdx + dir));
}

/**
 * Whether a vertical swipe is the browser's rather than the list's: one moving
 * the page down (the finger going down, `fingerDown`) from the first card at or
 * above its resting place — so the browser's pull-to-refresh and the content
 * above the list are reached as on any page.
 */
export function swipeIsBrowsers({ atOrAboveFirst, fingerDown }: { atOrAboveFirst: boolean; fingerDown: boolean }): boolean {
  return atOrAboveFirst && fingerDown;
}

/** What the movement has to know about the page its list is on. A constant, or memoised: a new one starts the movement afresh. */
export interface CardPage {
  /**
   * How far down the screen the page's fixed bars reach once stuck. Read from
   * layout (a sticky top and a height), never from a bar's box on screen: iOS
   * Safari places sticky and fixed elements against a layout viewport it
   * updates after a scrollTo rather than with it, so mid-glide the bar's box
   * still reports where it sat a moment ago; a resting place read from it then
   * leads the page in the direction it is moving, and the spring chasing it
   * overshoots, back and forth (Issue #1728).
   */
  barFoot(): number;
  /** How far below the bars a card rests. */
  gap(): number;
  /** The foot of the bars as they are on screen now, where that can differ (a bar not yet stuck). */
  barFootNow?(): number;
  /** On a short screen the bars slide away while the list moves down (data-chrome, styled in index.css). */
  slidesBars: boolean;
  /**
   * The list is part of a page with content of its own above and below (the
   * lists outside the Facts page, Issue #2202). A gesture that begins above
   * the first card's resting place, or outward from the first or last card, is
   * the browser's from start to finish; and the last card rests at the foot of the
   * page where the page ends too soon for it.
   * The Facts page's own list instead brings its first card to rest on a swipe
   * from above, and leaves room below its last.
   */
  openEnds: boolean;
}

/**
 * Moves the page one card per gesture over `facts`, each card found by the
 * element `cards` holds for its fact. `facts` must be the same array for as long
 * as it holds the same facts in the same order: a new one starts the movement
 * afresh, a glide included. `off`: the page scrolls on its own.
 */
export function useOneCardPerGesture({ facts, listRef, cards, page, off = false }: {
  facts: readonly FactSummary[];
  listRef: RefObject<HTMLElement | null>;
  cards: RefObject<Map<number, HTMLElement>>;
  page: CardPage;
  off?: boolean;
}): void {
  const anim = useRef<number | null>(null);
  /** The glide's speed now (scroll px/ms), so a wheel click mid-glide carries it on to the next card. */
  const glideV = useRef(0);
  /** While a glide runs: moves the page by as much as a change of layout has moved its card on screen. */
  const holdCard = useRef(() => {});
  /** Where the list last put the page for the current card: what tells a card's own content growing from its resting place moving. */
  const placed = useRef<{ id: number; to: number } | null>(null);
  /** Whether the reader has moved the page off that place since. */
  const wandered = useRef(false);
  const place = useCallback((id: number, to: number) => { placed.current = { id, to }; wandered.current = false; }, []);
  /** The fact at rest, or being glided to; null above the first card or before any swipe. */
  const currentId = useRef<number | null>(null);

  // While any fact's comments are open the list lets wheel, keys and the idle
  // snap alone: comments open in the page, and reading them is scrolling it.
  const expansion = useFactExpansion();
  const commentsOpen = facts.some((f) => expansion.isExpanded(f.id));
  const released = useRef(commentsOpen);
  released.current = commentsOpen;

  // A new list (tab or filter change) starts from its first fact.
  const firstId = facts[0]?.id;
  useEffect(() => { currentId.current = null; }, [firstId]);

  /** The foot of the page's bars; the top of a short screen whose bars have slid away. */
  const barsFoot = useCallback(() => (page.slidesBars && chromeHidden() && isShortScreen() ? 0 : page.barFoot()), [page]);
  /** Where a card at rest has its top on screen. */
  const slot = useCallback(() => barsFoot() + page.gap(), [barsFoot, page]);

  /** The scroll position at which a fact's card rests, as the page is laid out now. */
  const restOf = useCallback((factId: number | undefined, at = slot()): number | null => {
    const el = cards.current.get(factId ?? -1);
    if (!el) return null;
    const rest = Math.max(0, window.scrollY + el.getBoundingClientRect().top - at);
    return page.openEnds ? Math.min(rest, Math.max(0, document.documentElement.scrollHeight - window.innerHeight)) : rest;
  }, [cards, page, slot]);

  /** The card nearest to its resting place now. */
  const nearest = useCallback((): number => {
    const at = slot();
    let best = 0, bestD = Infinity;
    facts.forEach((f, i) => {
      const to = restOf(f.id, at);
      if (to == null) return;
      const d = Math.abs(to - window.scrollY);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }, [facts, restOf, slot]);

  const stop = () => { if (anim.current != null) { cancelAnimationFrame(anim.current); anim.current = null; } };

  /**
   * Glide to a fact's card on a critically damped spring that starts at `v0`
   * (scroll px/ms), so a release carries the finger's speed straight into the
   * glide: x(t) = (x0 + (v0 + ωx0)t)e^(−ωt), with x the distance from rest.
   * The resting place is re-read every frame; if the card moved (a picture
   * above it changed its height), the page moves with it, so the card stays
   * where it was on screen, and the spring restarts from there, at the speed it
   * had, toward the new place — so the landing never moves (Issue #2337).
   * Under reduced motion the card is placed at once.
   */
  const glideTo = useCallback((factId: number, v0 = 0, dir = 0) => {
    stop();
    if (pageZoomed()) return; // the page is the reader's to pan
    // A short screen's bars go with the direction of travel, set before the
    // resting place is read so it is read for the state they are moving to.
    if (page.slidesBars && isShortScreen() && dir !== 0) setChromeHidden(dir > 0 && facts[0]?.id !== factId);
    // Bars that stay put are measured once, not on every frame.
    const at = page.slidesBars ? undefined : slot();
    let to = restOf(factId, at);
    if (to == null) return;
    currentId.current = factId;
    if (scrollBehavior() === "auto") { window.scrollTo(0, to); place(factId, to); return; } // less motion asked for
    const w = SPRING_OMEGA / 1000; // per ms
    let x0 = window.scrollY - to, v = v0, start = performance.now();
    const cardTop = () => cards.current.get(factId)?.getBoundingClientRect().top ?? 0;
    /** Where the card was left on screen by the last frame. */
    let top = cardTop();
    holdCard.current = () => { const by = cardTop() - top; if (Math.abs(by) > 0.5) window.scrollTo(0, window.scrollY + by); };
    glideV.current = v0;
    const step = (now: number) => {
      const fresh = restOf(factId, at);
      if (fresh != null && Math.abs(fresh - to!) > 0.5) { holdCard.current(); to = fresh; x0 = window.scrollY - to; v0 = v; start = now; }
      // Never before the release: a frame's time is when the frame began, which can be a
      // little before the finger lifted, and the spring run back in time steps backwards (Issue #2173).
      const t = Math.max(0, now - start);
      const e = Math.exp(-w * t);
      const x = (x0 + (v0 + w * x0) * t) * e;
      v = (v0 - w * (x0 + (v0 + w * x0) * t)) * e;
      // The glide's true speed, dx/dt, for a wheel click to carry on (Fable,
      // PR #1759 round 1). `v` itself differs from it by ωx0·e^(−ωt) and is left as
      // it is: it drives the settle test and a late picture's restart, which
      // the phone's swipe shares.
      glideV.current = (v0 - w * (v0 + w * x0) * t) * e;
      if (Math.abs(x) < 0.5 && Math.abs(v) < 0.02) { window.scrollTo(0, to!); place(factId, to!); anim.current = null; return; }
      window.scrollTo(0, to! + x);
      top = cardTop();
      anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [restOf, slot, facts, page, place, cards]);

  /** Whether all of an element shows between the page's bars, once the page has scrolled on by `by`. */
  const whole = useCallback((el: Element, by = 0) => {
    const r = el.getBoundingClientRect();
    return r.top - by >= barsFoot() && r.bottom - by <= window.innerHeight - bottomNavHeight();
  }, [barsFoot]);
  /** The control the keyboard last landed on, until the reader moves the page another way. */
  const landed = useRef<Element | null>(null);
  /**
   * That control, unless the reader has since left it behind. Off the screen
   * altogether, it has been: the browser brings a control it focuses into view,
   * and not every browser reports a press on the page's scroll bar.
   */
  const reached = useCallback((): Element | null => {
    const r = landed.current?.isConnected ? landed.current.getBoundingClientRect() : null;
    if (!r || r.bottom <= 0 || r.top >= window.innerHeight) landed.current = null;
    return landed.current;
  }, []);
  /**
   * Bring the page to rest on a card: the one nearest, except that a control
   * the keyboard has just reached is never taken off the screen (Issue #2216).
   * Its own card is the first choice then; where neither card would show it
   * whole (a card taller than the screen), the page moves only as far as it
   * takes to bring the control out from behind the bars.
   */
  const settle = useCallback(() => {
    const near = facts[nearest()]?.id;
    const el = reached();
    if (!el) { if (near != null) glideTo(near); return; }
    const own = facts.find((f) => cards.current.get(f.id)?.contains(el))?.id;
    const to = [own, near].find((id) => { const rest = restOf(id); return rest != null && whole(el, rest - window.scrollY); });
    if (to != null) { glideTo(to); return; }
    currentId.current = null; // no card is at rest: a late picture moves nothing
    const r = el.getBoundingClientRect(), top = barsFoot(), foot = window.innerHeight - bottomNavHeight();
    if (r.top < top) window.scrollBy(0, r.top - top - page.gap());
    else if (r.bottom > foot && r.height < foot - top) window.scrollBy(0, r.bottom - foot);
  }, [facts, cards, page, nearest, glideTo, restOf, reached, whole, barsFoot]);

  useEffect(() => {
    // Off: none of the list's own gestures, snapping or repositioning, and the
    // bars are shown.
    if (off) { stop(); if (page.slidesBars) setChromeHidden(false); currentId.current = null; return; }
    const firstRest = () => restOf(facts[0]?.id);
    const lastRest = () => restOf(facts[facts.length - 1]?.id);
    // Below the last card (Load more and the foot of the list), scrolling is free …
    const pastEnd = () => {
      const last = lastRest();
      return last != null && window.scrollY > last + AT_REST_PX;
    };
    // … and above the first (the strip, the top of the page).
    const aboveStart = () => {
      const first = firstRest();
      return first != null && window.scrollY < first - AT_REST_PX;
    };
    /** The last card is at rest, or the page is past it. */
    const atLast = () => {
      const last = lastRest();
      return last != null && window.scrollY >= last - AT_REST_PX;
    };
    // The first card whole on screen, above the bottom navigation where there is one.
    const firstWhole = () => {
      const el = cards.current.get(facts[0]?.id ?? -1);
      return !!el && el.getBoundingClientRect().bottom <= window.innerHeight - bottomNavHeight();
    };
    let idle: number | undefined;
    let gesture: {
      y0: number; x0: number; scroll0: number; startIdx: number;
      /** The card the drag is anchored to, and where it sat in the document when the finger went down. */
      anchorId: number; anchorTop0: number;
      atOrAboveFirst: boolean; atLast: boolean; vertical: boolean | null; samples: { t: number; y: number }[];
    } | null = null;
    const docTop = (id: number) => (cards.current.get(id)?.getBoundingClientRect().top ?? 0) + window.scrollY;

    // A mouse or pen button held on the page — the page's scroll bar being
    // dragged is one (Chromium sends its press and release) — holds the idle
    // snap: the page goes where the reader drags it, pauses included, and
    // settles on a card once they let go (Issue #1753). A release the page
    // never hears (let go outside the window) ends with the pointer's next
    // move with no button down, or the window losing focus.
    let held = false, scrolledWhileHeld = false;
    const press = (e: PointerEvent) => { if (e.pointerType !== "touch") { held = true; scrolledWhileHeld = false; } };
    const letGo = () => {
      if (!held) return;
      held = false;
      if (scrolledWhileHeld) armSnap();
    };
    const hover = (e: PointerEvent) => { if (held && e.buttons === 0) letGo(); };

    // While the page is pinch-zoomed the list lets it alone: a finger, a wheel
    // and the keys pan the zoomed page natively, and nothing here scrolls it.
    // Every scrollTo here names the page's left edge, and on iOS Safari that
    // is the zoomed view's left edge too, so one call threw the reader off
    // the picture they had zoomed in on (Issue #2079). `pinching` is true
    // from a second finger landing until every finger has lifted, so a pinch
    // back out is not snapped under the fingers. At rest again unzoomed, the
    // list settles on the nearest card.
    let pinching = false;
    // With open ends a finger may be scrolling the page natively and rest
    // mid-way: nothing settles under it.
    let touching = false, scrolledUnderFinger = false;
    let zoomed = pageZoomed();
    const onZoom = () => {
      const now = pageZoomed();
      if (now === zoomed) return;
      zoomed = now;
      if (now) {
        window.clearTimeout(idle);
        stop();
        gesture = null;
        // The reader may pan anywhere: no card is the one at rest any more.
        currentId.current = null;
      } else onScroll(); // as if the page had just scrolled here
    };

    // A wheel, a keyboard or a swipe that began off the list: snap once it stops.
    // Never off the very top of the page, however near the first card's
    // resting place is: without the strip that place is a few pixels down,
    // closer than AT_REST_PX, and the top is where a pull down lands and the
    // browser's pull-to-refresh lives (Issue #1730).
    // Except for a card's control the keyboard has reached and the reader cannot see.
    const hidden = (el: Element | null) => !!el && !whole(el) && facts.some((f) => cards.current.get(f.id)?.contains(el));
    const armSnap = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => {
        // A glide or drag begun since the scroll that armed this owns the list.
        if (gesture || anim.current != null || held || touching || pinching || pageZoomed()) return;
        if (released.current || pageLocked()) return;
        if (!hidden(reached()) && (pastEnd() || aboveStart() || window.scrollY <= 0)) return;
        settle();
      }, SCROLL_IDLE_MS);
    };
    // Tab lands on a control. The browser scrolls it into view, but a glide
    // still running would carry it off again, and one behind the bars counts
    // as in view: either way the list settles afresh.
    const land = (e: FocusEvent) => {
      landed.current = e.target instanceof Element && e.target.matches(":focus-visible") ? e.target : null;
      if (!landed.current || gesture || pageZoomed() || (anim.current == null && !hidden(landed.current))) return;
      stop();
      armSnap();
    };
    const leave = () => { landed.current = null; };
    const onScroll = () => {
      window.clearTimeout(idle);
      if (pageZoomed()) return;
      // Free above the first card, a short screen's bars are always shown.
      if (page.slidesBars && chromeHidden() && isShortScreen() && (window.scrollY <= 0 || aboveStart())) setChromeHidden(false);
      // Off the card at rest while its resting place has not moved: the reader's
      // doing (a glide that lands clears it). Where that place has moved too, the
      // page was laid out afresh, and the observer below puts the card back.
      const was = placed.current;
      if (was && !wandered.current && Math.abs(window.scrollY - was.to) > AT_REST_PX && Math.abs((restOf(was.id) ?? was.to) - was.to) <= 1) wandered.current = true;
      if (gesture || anim.current != null) return;
      // Out of an open end the reader has left the list: a late picture there moves nothing.
      if (page.openEnds && currentId.current != null && (aboveStart() || pastEnd())) currentId.current = null;
      if (released.current) return;
      if (held) { scrolledWhileHeld = true; return; }
      if (touching) { scrolledUnderFinger = true; return; }
      armSnap();
    };
    // On a tablet the list is a centred column with the page's margins beside
    // it: a finger there swipes the list as on it, never the browser's own
    // scroll with its long coast (Issue #1751). Below the bar's foot, only
    // level with the list itself, and never past the last card's resting
    // place: above and below it (the strip, Load more, the footer) scrolling
    // stays free. Never while a modal holds the page (a dialog's backdrop
    // lies beside the column), on a surface of its own, on anything that
    // scrolls itself — or on a phone's layout, where the list is the
    // screen's width.
    // The same holds for the top navigation stuck above the list — the top
    // bar, the Facts/Library/Activity row and the Facts bar with its tabs —
    // on the column and beside it (Issue #1771): everything above the bar's
    // foot. A tap there is still a tap (nothing is taken until the finger
    // moves), and a sideways swipe (the tabs' own row) stays the browser's.
    const aroundList = (t: Touch, target: EventTarget | null) => {
      const list = listRef.current;
      if (!list || !(target instanceof Element) || window.matchMedia?.(PHONE_QUERY).matches !== false) return false;
      if (pageLocked() || pastEnd() || (page.openEnds && aboveStart())) return false;
      if (target.closest(OWN_SURFACE) || scrollsItself(target, 1) || scrollsItself(target, -1)) return false;
      if (t.clientY <= Math.max(barsFoot(), page.barFootNow?.() ?? 0)) return !target.closest("[data-bottom-nav]");
      const r = list.getBoundingClientRect();
      if (t.clientX >= r.left && t.clientX <= r.right) return false;
      if (t.clientY <= r.top || t.clientY >= r.bottom) return false;
      return !target.closest("header,nav,[data-bottom-nav]");
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      pinching = e.touches.length > 1;
      if (page.openEnds) { touching = true; scrolledUnderFinger = false; }
      if (pinching || pageZoomed()) { stop(); gesture = null; return; }
      const inList = e.target instanceof Node && listRef.current?.contains(e.target);
      if (!t || !(inList || aroundList(t, e.target))) { gesture = null; return; }
      stop(); // a finger catches the glide
      // A page closer to the first card's resting place than a swipe's own
      // least travel is at the first card: a tablet's page loads 12px above
      // it, and entering the list from there only glided those 12px, which
      // read as the swipe bouncing back (Issue #1778). Further above (the
      // strip on screen) the first swipe still brings the first card to rest.
      const first = firstRest();
      const above = aboveStart() && first != null && first - window.scrollY > SWIPE_MIN_PX;
      if (page.openEnds && (above || pastEnd())) { gesture = null; return; } // the page's, momentum included
      const startIdx = above ? -1 : nearest();
      const anchorId = facts[Math.max(0, startIdx)]?.id ?? -1;
      gesture = {
        y0: t.clientY, x0: t.clientX, scroll0: window.scrollY, startIdx, anchorId, anchorTop0: docTop(anchorId),
        atOrAboveFirst: first != null && window.scrollY <= first + AT_REST_PX, atLast: page.openEnds && atLast(),
        vertical: null, samples: [{ t: e.timeStamp, y: t.clientY }],
      };
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!gesture || !t) return;
      if (gesture.vertical == null) {
        const dx = Math.abs(t.clientX - gesture.x0), dy = Math.abs(t.clientY - gesture.y0);
        if (dx < 4 && dy < 4) return;
        gesture.vertical = dy >= dx;
        // The page going down from the first card is the browser's, start to
        // finish; and, where the ends are open, going up from the last.
        const fingerDown = t.clientY > gesture.y0;
        if (gesture.vertical && (swipeIsBrowsers({ atOrAboveFirst: gesture.atOrAboveFirst, fingerDown }) || (gesture.atLast && !fingerDown))) {
          gesture = null;
          currentId.current = null;
          return;
        }
      }
      if (!gesture.vertical) return;
      e.preventDefault(); // no native scrolling, so no native momentum
      // Follow the finger relative to the card it started on, so a card above
      // changing height mid-drag does not jump the page.
      const shift = docTop(gesture.anchorId) - gesture.anchorTop0;
      window.scrollTo(0, gesture.scroll0 + shift + (gesture.y0 - t.clientY));
      gesture.samples.push({ t: e.timeStamp, y: t.clientY });
      if (gesture.samples.length > 20) gesture.samples.shift();
    };
    const up = (e: TouchEvent) => {
      const g = gesture;
      gesture = null;
      if (touching && e.touches.length === 0) { touching = false; if (scrolledUnderFinger) armSnap(); }
      if (pinching && e.touches.length === 0) { pinching = false; armSnap(); }
      if (!g?.vertical) return;
      const last = g.samples[g.samples.length - 1]!;
      const first = g.samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS) ?? last;
      const stale = e.timeStamp - last.t > VELOCITY_WINDOW_MS; // held still before lifting
      const v = stale || last.t === first.t ? 0 : (first.y - last.y) / (last.t - first.t);
      if (!page.openEnds && pastEnd() && v >= 0) return;
      const target = swipeTarget({ dy: g.y0 - last.y, v, startIdx: g.startIdx, count: facts.length });
      const f = target == null ? undefined : facts[target];
      if (f) glideTo(f.id, v, target! - g.startIdx);
    };

    /** The card the list is at now: the one at rest or being glided to, else the nearest. */
    const currentIdx = () => {
      const i = currentId.current == null ? -1 : facts.findIndex((f) => f.id === currentId.current);
      return i >= 0 && (anim.current != null || Math.abs((restOf(currentId.current!) ?? -1e9) - window.scrollY) <= AT_REST_PX) ? i : nearest();
    };
    // Above the first card, a move down enters the list; once a glide the
    // list started is running, the card it is going to is where the next
    // move starts, however near the top the page still is (PR #1759 round 1).
    const entering = () => anim.current == null;
    /** Where a move from card `idx` goes; `first`: the first of its gesture's moves, made from where the page is. */
    const moveFrom = (idx: number, dir: number, first: boolean, released: boolean) => {
      const here = first && entering();
      const to = pageTarget({
        dir, idx, count: facts.length, released, aboveStart: here && aboveStart(), pastEnd: first && pastEnd(),
        firstWhole: !page.openEnds && here && firstWhole(),
      });
      // A card the foot of the page already holds in place is no move at all.
      if (page.openEnds && to !== "free" && here && Math.abs((restOf(facts[to]!.id) ?? 0) - window.scrollY) <= 1) return "free";
      return to;
    };
    const targetFor = (dir: number, released: boolean) => moveFrom(currentIdx(), dir, true, released);

    // A wheel or trackpad gesture: classified on its first event, then owned
    // to its end. A smooth one (a trackpad) that is the list's moves one card
    // at its first WHEEL_STEP_PX and swallows the rest, inertia included; a
    // notched wheel's moves a card for every click, each glide carrying on
    // from the last, and stops at the list's last or first card (Issue #1752).
    // A pause in the events ends a gesture, except while the glide it started
    // is still running and the wheel still turns its way: a hitch in a
    // trackpad's inertia tail on a busy page is not a second flick.
    // Chrome on Windows can deliver each click of a mouse wheel as dozens of
    // small events over half a second (Issue #1773): a gesture whose events
    // carry a wheel's wheelDeltaY (1.2 times deltaY; a touchpad's is about
    // equal to it) is a wheel, a click for every 120 of it. And a touchpad's
    // fingers lifting is an event of no travel there, after which its tail
    // only fades: a jump back up is a new swipe, not more tail (Issue #1774).
    let wheel: {
      mine: boolean; notched: boolean; acc: number; moved: boolean; last: number; dir: number;
      /** Travel and wheelDeltaY seen while the gesture is not yet known to be a wheel's. */
      sumY: number; sumW: number;
      /** A wheel read from its wheelDeltaY: that total, and the clicks already counted from it. */
      spread: boolean; clicksSeen: number;
      /** A touchpad's fingers have lifted, and its last few movements. */
      lifted: boolean; recent: number[];
    } | null = null;
    const newSwipe = (w: NonNullable<typeof wheel>, dy: number) => {
      if (w.notched || !w.lifted || w.recent.length < 3) return false;
      return Math.abs(dy) >= Math.max(NEW_SWIPE_MIN_PX, NEW_SWIPE_RISE * Math.min(...w.recent.slice(-3)));
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || pageZoomed()) return; // pinch-zoom, and panning a zoomed page
      let clicks = wheelNotches(e);
      const dy = wheelPixels(e, window.innerHeight);
      const wd = Math.abs((e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0); // legacy, not in the DOM types
      if (wheel && e.timeStamp - wheel.last > WHEEL_GAP_MS
        && !(wheel.moved && anim.current != null && Math.sign(dy) === wheel.dir)) wheel = null;
      if (wheel?.spread && dy !== 0 && Math.sign(dy) !== wheel.dir) wheel = null; // the wheel turned back
      if (wheel && newSwipe(wheel, dy)) wheel = null;
      if (!wheel) {
        if (dy === 0) return; // sideways: not ours, and not a start
        const target = e.target instanceof Element ? e.target : null;
        const own = e.defaultPrevented || pageLocked() || !!target?.closest(OWN_SURFACE) || scrollsItself(target, Math.sign(dy));
        wheel = {
          mine: targetFor(Math.sign(dy), released.current || own) !== "free", notched: clicks > 0, acc: 0, moved: false, last: e.timeStamp, dir: 0,
          sumY: 0, sumW: 0, spread: false, clicksSeen: 0, lifted: false, recent: [],
        };
      }
      wheel.last = e.timeStamp;
      if (dy === 0) wheel.lifted = true;
      else { wheel.recent.push(Math.abs(dy)); if (wheel.recent.length > 3) wheel.recent.shift(); }
      // Not yet known: once it has travelled far enough to tell, a gesture
      // whose wheelDeltaY runs at a wheel's rate is a wheel's.
      if (wheel.spread) wheel.sumW += wd;
      else if (!wheel.notched && !wheel.moved && e.deltaMode === 0) {
        wheel.sumY += Math.abs(e.deltaY);
        wheel.sumW += wd;
        const rate = wheel.sumW / wheel.sumY;
        if (wheel.sumY >= WHEEL_READ_PX && rate >= WHEEL_RATE_MIN && rate <= WHEEL_RATE_MAX) {
          wheel.notched = wheel.spread = true;
          wheel.dir = Math.sign(dy);
        }
      }
      if (wheel.spread) {
        // A click at each half-click mark: the first card moves without
        // waiting for the whole first click, and a spin's every click counts.
        const total = Math.floor((wheel.sumW + 60) / 120);
        clicks = total - wheel.clicksSeen;
        wheel.clicksSeen = total;
      }
      if (!wheel.mine) return;
      e.preventDefault();
      if (wheel.notched) {
        if (!clicks) return;
        const dir = Math.sign(dy);
        let to: number | "free" = "free";
        for (let i = 0, at = currentIdx(); i < clicks; i++) {
          const next = moveFrom(at, dir, i === 0, false);
          if (next === "free") break;
          to = at = next;
        }
        if (to !== "free") glideTo(facts[to]!.id, anim.current != null && Math.sign(glideV.current) === dir ? glideV.current : 0, dir);
        return;
      }
      if (wheel.moved) return;
      wheel.acc += dy;
      if (Math.abs(wheel.acc) < WHEEL_STEP_PX) return;
      const dir = Math.sign(wheel.acc);
      const to = targetFor(dir, false);
      wheel.moved = true;
      wheel.dir = dir;
      if (to !== "free") glideTo(facts[to]!.id, 0, dir);
    };

    // The arrow, Page and space keys, when nothing focused keeps its own keys.
    const onKey = (e: KeyboardEvent) => {
      if (/^(Arrow|Page|Home$|End$)/.test(e.key)) leave();
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || pageZoomed()) return;
      const dir = e.key === "ArrowDown" || e.key === "PageDown" || (e.key === " " && !e.shiftKey) ? 1
        : e.key === "ArrowUp" || e.key === "PageUp" || (e.key === " " && e.shiftKey) ? -1 : 0;
      if (!dir) return;
      const target = e.target instanceof Element ? e.target : null;
      const own = pageLocked() || !!target?.closest(OWN_KEYS) || !!target?.closest(OWN_SURFACE);
      const to = targetFor(dir, released.current || own);
      if (to === "free") return;
      e.preventDefault();
      glideTo(facts[to]!.id, 0, dir);
    };

    // A card that changes height while the list is at rest (a late picture
    // above it) leaves the card at rest where it was, and one a glide is
    // bringing in where it is on screen (the glide re-reads its target itself);
    // a drag follows its anchor.
    // (Absent only outside a browser, as in the unit tests' DOM.)
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (gesture || currentId.current == null || pinching || pageZoomed()) return;
      if (anim.current != null) { holdCard.current(); return; } // before this frame is painted
      const id = currentId.current;
      const to = restOf(id);
      if (to == null) return;
      // With comments open the reader scrolls freely: a card's content
      // changing (comments arriving, a post, the list refreshing) leaves them
      // where they are. Only the card's resting place itself moving (the
      // screen turned, a picture above it arrived) brings it back.
      const last = placed.current;
      if (released.current && last?.id === id && Math.abs(last.to - to) <= 1) return;
      // Turning the screen changes the height of every card above, so far down
      // the list the card at rest can be screens away (Issue #2287). Only a
      // reader who has left it that far behind is left alone.
      const away = Math.abs(window.scrollY - to);
      if (away >= window.innerHeight && (last?.id !== id || wandered.current)) { placed.current = { id, to }; return; }
      if (away > 1) window.scrollTo(0, to);
      place(id, to);
    });
    cards.current.forEach((el) => resized?.observe(el));

    window.visualViewport?.addEventListener("resize", onZoom);
    window.addEventListener("focusin", land);
    for (const t of ["wheel", "touchstart", "pointerdown"]) window.addEventListener(t, leave, { capture: true, passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
    window.addEventListener("pointermove", hover, true);
    window.addEventListener("blur", letGo);
    return () => {
      resized?.disconnect();
      window.visualViewport?.removeEventListener("resize", onZoom);
      window.removeEventListener("focusin", land);
      for (const t of ["wheel", "touchstart", "pointerdown"]) window.removeEventListener(t, leave, { capture: true });
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", letGo, true);
      window.removeEventListener("pointermove", hover, true);
      window.removeEventListener("blur", letGo);
      window.clearTimeout(idle);
      stop();
    };
  }, [facts, listRef, cards, page, glideTo, nearest, settle, reached, whole, restOf, place, barsFoot, off]);

  // Leaving the page (or the list) always brings a short screen's bars back.
  useEffect(() => () => { if (page.slidesBars) setChromeHidden(false); }, [page]);

  // Closing comments with a mouse or keyboard returns the list to a card; on
  // touch the next swipe does that, as before.
  const wasOpen = useRef(commentsOpen);
  useEffect(() => {
    const closed = wasOpen.current && !commentsOpen;
    wasOpen.current = commentsOpen;
    if (!closed || off || typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: fine)").matches) return;
    settle();
  }, [commentsOpen, settle, off]);
}
