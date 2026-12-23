/**
 * @purpose PROTOTYPE (Issue #2202; plan docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME.md): one fact at a time in the four lists outside the Facts page that hold only facts. A copy of the Facts page's movement (HeroFactList) for a page with other content above and below its facts: the page scrolls normally until the first fact reaches the site's own bars, a scroll that began above keeps its momentum and settles on the nearest fact, and an outward swipe, wheel click or key at the first or last fact is the browser's from the start. No Facts bar, no hidden bars, no blank space after the last fact. Only on the dev site, while the address carries oneFact=1 (trial.ts).
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "../hero/HeroFactCard";
import { useHeroPictures } from "../hero/heroPictures";
import { pageTarget, swipeTarget, wheelNotches, wheelPixels } from "../hero/HeroFactList";
import { scrollBehavior } from "@/lib/motion";
import { useFactExpansion } from "@/contexts/fact-expansion-context";
import { isShortScreen, PHONE_QUERY } from "@/hooks/use-mobile";
import { bottomNavHeight, topBarsHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";

/** A swipe moves one card once the finger has travelled this far … */
const SWIPE_MIN_PX = 40;
/** Only the finger's last stretch of movement counts toward its speed. */
const VELOCITY_WINDOW_MS = 90;
/** The spring's natural frequency (rad/s): critically damped, it settles in about a third of a second. */
const SPRING_OMEGA = 13;
/** A card at rest sits this far below the site's bars; less on a short screen, where the room is scarce. */
const slotGap = () => (isShortScreen() ? 8 : 12);
/** Scrolling that is not a swipe snaps once it has been still this long. */
const SCROLL_IDLE_MS = 140;
/** How far from a resting place still counts as at it. */
const AT_REST_PX = 4;
/** The gap between cards (the list's gap-4), and how much of the next card shows below one at rest. */
const LIST_GAP = 16;
const PEEK_PX = 16;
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

export function OneAtATimeList({ facts }: { facts: readonly FactSummary[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const anim = useRef<number | null>(null);
  /** The glide's speed now (scroll px/ms), so a wheel click mid-glide carries it on to the next card. */
  const glideV = useRef(0);
  /** Where the list last put the page for the current card: what tells a card's own content growing from its resting place moving. */
  const placed = useRef<{ id: number; to: number } | null>(null);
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

  /**
   * The scroll position at which a fact's card rests just below the site's
   * bars, as the page is laid out now; the foot of the page where the page
   * ends before the card can get there.
   */
  const restOf = useCallback((factId: number | undefined): number | null => {
    const el = cards.current.get(factId ?? -1);
    if (!el) return null;
    const foot = document.documentElement.scrollHeight - window.innerHeight;
    return Math.max(0, Math.min(foot, window.scrollY + el.getBoundingClientRect().top - topBarsHeight() - slotGap()));
  }, []);

  /** The card nearest to its resting place now. */
  const nearest = useCallback((): number => {
    let best = 0, bestD = Infinity;
    facts.forEach((f, i) => {
      const to = restOf(f.id);
      if (to == null) return;
      const d = Math.abs(to - window.scrollY);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }, [facts, restOf]);

  const stop = () => { if (anim.current != null) { cancelAnimationFrame(anim.current); anim.current = null; } };

  /**
   * Glide to a fact's card on a critically damped spring that starts at `v0`
   * (scroll px/ms), so a release carries the finger's speed straight into the
   * glide: x(t) = (x0 + (v0 + ωx0)t)e^(−ωt), with x the distance from rest.
   * The resting place is re-read every frame; if the card moved (a picture
   * above it changed its height), the spring restarts from where the page is,
   * at the speed it had, toward the new place — so the landing never moves.
   * Under reduced motion the card is placed at once.
   */
  const glideTo = useCallback((factId: number, v0 = 0) => {
    stop();
    if (pageZoomed()) return; // the page is the reader's to pan
    let to = restOf(factId);
    if (to == null) return;
    currentId.current = factId;
    if (scrollBehavior() === "auto") { window.scrollTo(0, to); placed.current = { id: factId, to }; return; } // less motion asked for
    const w = SPRING_OMEGA / 1000; // per ms
    let x0 = window.scrollY - to, v = v0, start = performance.now();
    glideV.current = v0;
    const step = (now: number) => {
      const fresh = restOf(factId);
      if (fresh != null && Math.abs(fresh - to!) > 0.5) { to = fresh; x0 = window.scrollY - to; v0 = v; start = now; }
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
      if (Math.abs(x) < 0.5 && Math.abs(v) < 0.02) { window.scrollTo(0, to!); placed.current = { id: factId, to: to! }; anim.current = null; return; }
      window.scrollTo(0, to! + x);
      anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [restOf]);

  useEffect(() => {
    // Nothing to step through: the page is any page.
    if (facts.length < 2) return;
    const firstRest = () => restOf(facts[0]?.id);
    // Below the last card (Load more and the foot of the list), scrolling is free …
    const pastEnd = () => {
      const last = restOf(facts[facts.length - 1]?.id);
      return last != null && window.scrollY > last + AT_REST_PX;
    };
    // … and above the first (the strip, the top of the page).
    const aboveStart = () => {
      const first = firstRest();
      return first != null && window.scrollY < first - AT_REST_PX;
    };
    /** The last fact is at rest, or the page is past it. */
    const atLast = () => {
      const last = restOf(facts[facts.length - 1]?.id);
      return last != null && window.scrollY >= last - AT_REST_PX;
    };
    let idle: number | undefined;
    let gesture: {
      y0: number; x0: number; scroll0: number; startIdx: number;
      /** The card the drag is anchored to, and where it sat in the document when the finger went down. */
      anchorId: number; anchorTop0: number;
      atFirst: boolean; atLast: boolean; vertical: boolean | null; samples: { t: number; y: number }[];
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
    // A finger scrolling the page natively may rest mid-way: nothing settles under it.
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
    const armSnap = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => {
        // A glide or drag begun since the scroll that armed this owns the list.
        if (gesture || anim.current != null || held || touching || pinching || pageZoomed()) return;
        if (pastEnd() || aboveStart() || window.scrollY <= 0 || released.current || pageLocked()) return;
        const f = facts[nearest()];
        if (f) glideTo(f.id);
      }, SCROLL_IDLE_MS);
    };
    const onScroll = () => {
      window.clearTimeout(idle);
      if (pageZoomed()) return;
      if (gesture || anim.current != null) return;
      // Out of the list the reader has left its cards: a late picture there moves nothing.
      if (aboveStart() || pastEnd()) currentId.current = null;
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
      if (pageLocked() || aboveStart() || pastEnd()) return false;
      if (target.closest(OWN_SURFACE) || scrollsItself(target, 1) || scrollsItself(target, -1)) return false;
      if (t.clientY <= topBarsHeight()) return !target.closest("[data-bottom-nav]");
      const r = list.getBoundingClientRect();
      if (t.clientX >= r.left && t.clientX <= r.right) return false;
      if (t.clientY <= r.top || t.clientY >= r.bottom) return false;
      return !target.closest("header,nav,[data-bottom-nav]");
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      touching = true; scrolledUnderFinger = false;
      pinching = e.touches.length > 1;
      if (pinching || pageZoomed()) { stop(); gesture = null; return; }
      const inList = e.target instanceof Node && listRef.current?.contains(e.target);
      if (!t || !(inList || aroundList(t, e.target))) { gesture = null; return; }
      stop(); // a finger catches the glide
      // Above the first fact's resting place, or past the last's, the page is
      // the browser's, momentum included; a page within a swipe's least travel
      // of the first is at it (Issue #1778).
      const first = firstRest();
      if (pastEnd() || (first != null && first - window.scrollY > SWIPE_MIN_PX)) { gesture = null; return; }
      const startIdx = nearest();
      const anchorId = facts[startIdx]?.id ?? -1;
      gesture = {
        y0: t.clientY, x0: t.clientX, scroll0: window.scrollY, startIdx, anchorId, anchorTop0: docTop(anchorId),
        atFirst: first != null && window.scrollY <= first + AT_REST_PX, atLast: atLast(),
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
        // Outward from the first or last fact, the swipe is the browser's, start to finish.
        if (gesture.vertical && (t.clientY > gesture.y0 ? gesture.atFirst : gesture.atLast)) {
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
      if (e.touches.length === 0) { touching = false; if (scrolledUnderFinger) armSnap(); }
      if (pinching && e.touches.length === 0) { pinching = false; armSnap(); }
      if (!g?.vertical) return;
      const last = g.samples[g.samples.length - 1]!;
      const first = g.samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS) ?? last;
      const stale = e.timeStamp - last.t > VELOCITY_WINDOW_MS; // held still before lifting
      const v = stale || last.t === first.t ? 0 : (first.y - last.y) / (last.t - first.t);
      const target = swipeTarget({ dy: g.y0 - last.y, v, startIdx: g.startIdx, count: facts.length });
      const f = target == null ? undefined : facts[target];
      if (f) glideTo(f.id, v);
    };

    /** The card the list is at now: the one at rest or being glided to, else the nearest. */
    const currentIdx = () => {
      const i = currentId.current == null ? -1 : facts.findIndex((f) => f.id === currentId.current);
      return i >= 0 && (anim.current != null || Math.abs((restOf(currentId.current!) ?? -1e9) - window.scrollY) <= AT_REST_PX) ? i : nearest();
    };
    // Once a glide the list started is running, the card it is going to is
    // where the next move starts, however near the top the page still is.
    const target = (dir: number, idx: number, fresh: boolean, released: boolean): number | "free" => {
      const to = pageTarget({ dir, idx, count: facts.length, released, aboveStart: fresh && aboveStart(), pastEnd: fresh && pastEnd() });
      // A card the page's foot already holds in place is no move at all.
      if (to !== "free" && fresh && Math.abs((restOf(facts[to]!.id) ?? 0) - window.scrollY) <= 1) return "free";
      return to;
    };
    const targetFor = (dir: number, released: boolean) => target(dir, currentIdx(), anim.current == null, released);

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
          const next = target(dir, at, i === 0 && anim.current == null, false);
          if (next === "free") break;
          to = at = next;
        }
        if (to !== "free") glideTo(facts[to]!.id, anim.current != null && Math.sign(glideV.current) === dir ? glideV.current : 0);
        return;
      }
      if (wheel.moved) return;
      wheel.acc += dy;
      if (Math.abs(wheel.acc) < WHEEL_STEP_PX) return;
      const dir = Math.sign(wheel.acc);
      const to = targetFor(dir, false);
      wheel.moved = true;
      wheel.dir = dir;
      if (to !== "free") glideTo(facts[to]!.id);
    };

    // The arrow, Page and space keys, when nothing focused keeps its own keys.
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || pageZoomed()) return;
      const dir = e.key === "ArrowDown" || e.key === "PageDown" || (e.key === " " && !e.shiftKey) ? 1
        : e.key === "ArrowUp" || e.key === "PageUp" || (e.key === " " && e.shiftKey) ? -1 : 0;
      if (!dir) return;
      const target = e.target instanceof Element ? e.target : null;
      const own = pageLocked() || !!target?.closest(OWN_KEYS) || !!target?.closest(OWN_SURFACE);
      const to = targetFor(dir, released.current || own);
      if (to === "free") return;
      e.preventDefault();
      glideTo(facts[to]!.id);
    };

    // A card that changes height while the list is at rest (a late picture
    // above it) leaves the card at rest where it was; a glide re-reads its
    // target itself, and a drag follows its anchor.
    // (Absent only outside a browser, as in the unit tests' DOM.)
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (gesture || anim.current != null || currentId.current == null || pinching || pageZoomed()) return;
      const id = currentId.current;
      const to = restOf(id);
      if (to == null) return;
      // With comments open the reader scrolls freely: a card's content
      // changing (comments arriving, a post, the list refreshing) leaves them
      // where they are. Only the card's resting place itself moving (the
      // screen turned, a picture above it arrived) brings it back.
      const last = placed.current;
      if (released.current && last?.id === id && Math.abs(last.to - to) <= 1) return;
      placed.current = { id, to };
      if (Math.abs(window.scrollY - to) > 1 && Math.abs(window.scrollY - to) < window.innerHeight) window.scrollTo(0, to);
    });
    cards.current.forEach((el) => resized?.observe(el));

    window.visualViewport?.addEventListener("resize", onZoom);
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
  }, [facts, glideTo, nearest, restOf]);

  // The room a card at rest has between the site's bars, less the gaps and the
  // next card's peek (none on a short screen), for a card to size itself by.
  // Not read while the page is zoomed (Issue #2079).
  useEffect(() => {
    const measure = () => {
      if (pageZoomed()) return;
      const spare = isShortScreen() ? slotGap() : LIST_GAP + PEEK_PX;
      const room = window.innerHeight - topBarsHeight() - bottomNavHeight() - slotGap() - spare;
      listRef.current?.style.setProperty("--hero-room", `${Math.max(0, room)}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure); // zoomed back out
    return () => {
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);

  // Closing comments with a mouse or keyboard returns the list to a card; on
  // touch the next swipe does that, as before.
  const wasOpen = useRef(commentsOpen);
  useEffect(() => {
    const closed = wasOpen.current && !commentsOpen;
    wasOpen.current = commentsOpen;
    if (!closed || facts.length < 2 || typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: fine)").matches) return;
    const f = facts[nearest()];
    if (f) glideTo(f.id);
  }, [commentsOpen, facts, glideTo, nearest]);

  const pictures = useHeroPictures(facts.map((f) => f.id));

  return (
    <div ref={listRef} className="mx-auto flex w-full max-w-[632px] flex-col gap-4" data-testid="fact-card-list" data-one-at-a-time="">
      {facts.map((fact) => (
        <div key={fact.id} ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}>
          <HeroFactCard fact={fact} showRank={false} picture={pictures.get(fact.id)} />
        </div>
      ))}
    </div>
  );
}
