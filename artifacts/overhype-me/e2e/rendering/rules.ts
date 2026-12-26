/**
 * @purpose The cross-browser rendering checks' layout rules (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md): R1 no page-wide sideways scroll, R2 no overlapping controls, R3 key content not clipped, R4 no silently cut-off text, R5 key controls usable where they sit — measured in the page, in whichever engine runs it, and reported per element.
 * @subsystem public-site
 */
import type { Locator, Page } from "@playwright/test";

/** One key element a page declares. */
export interface KeyElement {
  /** Shown in a failure, e.g. "sign-in submit". */
  name: string;
  locate: (page: Page) => Locator;
  /** A control is scrolled to and hit-tested (R5); a block is only checked for clipping (R3). */
  kind: "control" | "block";
  /** Must be on screen and uncovered with the page at the top (R5's first-view check). */
  firstView?: boolean;
  /** Checked when present; its absence is no violation (a generated page's main heading). */
  optional?: boolean;
}

/** A control deliberately drawn inside another's box (the password field's reveal button). */
export interface CompositePair {
  name: string;
  outer: (page: Page) => Locator;
  inner: (page: Page) => Locator;
}

/** An element a rule is told to accept, and why. Never a whole rule or page. */
export interface RuleException {
  rule: RuleId;
  /** A CSS selector the excepted element itself matches. */
  selector: string;
  reason: string;
}

export interface LayoutSpec {
  keys: KeyElement[];
  composites?: CompositePair[];
  exceptions?: RuleException[];
}

export type RuleId = "R1" | "R2" | "R3" | "R4" | "R5";

export interface Violation {
  rule: RuleId;
  element: string;
  detail: string;
}

export const RULE_TITLES: Record<RuleId, string> = {
  R1: "page scrolls sideways",
  R2: "controls overlap",
  R3: "key content clipped",
  R4: "text cut off",
  R5: "key control not usable where it sits",
};

const KEY_ATTR = "data-render-key";
const PAIR_ATTR = "data-render-pair";

/** Tags the declared elements so the in-page code can find them; a key that is missing is itself a violation. */
async function mark(page: Page, spec: LayoutSpec): Promise<Violation[]> {
  const missing: Violation[] = [];
  await page.evaluate(([k, p]) => {
    document.querySelectorAll(`[${k}],[${p}]`).forEach((el) => { el.removeAttribute(k); el.removeAttribute(p); });
  }, [KEY_ATTR, PAIR_ATTR] as const);
  for (const key of spec.keys) {
    const loc = key.locate(page).first();
    if (await loc.count() === 0) {
      if (key.optional) continue;
      missing.push({ rule: "R3", element: key.name, detail: "key element is not on the page" });
      continue;
    }
    await loc.evaluate((el, [attr, value]) => el.setAttribute(attr, value), [KEY_ATTR, JSON.stringify({ name: key.name, kind: key.kind, firstView: !!key.firstView })] as const);
  }
  // Every match is paired with the other side's match at the same position,
  // so one declaration covers each such control on the page (two password fields).
  for (const [i, pair] of (spec.composites ?? []).entries()) {
    for (const [side, locate] of [["outer", pair.outer], ["inner", pair.inner]] as const) {
      for (const [k, loc] of (await locate(page).all()).entries()) {
        await loc.evaluate((el, [attr, value]) => {
          const prev = el.getAttribute(attr);
          el.setAttribute(attr, prev ? `${prev} ${value}` : value);
        }, [PAIR_ATTR, `${i}.${k}:${side}`] as const);
      }
    }
  }
  return missing;
}

/**
 * Runs R1–R5 on the page as it stands, with the page at the top, and returns
 * every violation. Scrolls the page and its panes to reach key controls (R5),
 * then puts every scroll position back.
 */
export async function checkLayout(page: Page, spec: LayoutSpec): Promise<Violation[]> {
  const missing = await mark(page, spec);
  // The screen's width, not the layout viewport's: in mobile mode an engine
  // widens the layout viewport to fit content that overflows (shrink to fit),
  // which would hide the very overflow R1 looks for.
  const screenWidth = page.viewportSize()?.width ?? 0;
  const found = await page.evaluate(inPage, { keyAttr: KEY_ATTR, pairAttr: PAIR_ATTR, exceptions: spec.exceptions ?? [], screenWidth });
  return [...missing, ...found];
}

interface InPageArgs { keyAttr: string; pairAttr: string; exceptions: RuleException[]; screenWidth: number }

/** Everything below runs inside the browser; it must not close over anything from Node. */
async function inPage({ keyAttr, pairAttr, exceptions, screenWidth }: InPageArgs): Promise<Violation[]> {
  const out: Violation[] = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const TOL = 1;

  const excepted = (rule: string, el: Element) => exceptions.some((e) => e.rule === rule && el.matches(e.selector));

  const describe = (el: Element): string => {
    const key = el.getAttribute(keyAttr);
    if (key) return `key "${(JSON.parse(key) as { name: string }).name}"`;
    const tag = el.tagName.toLowerCase();
    const testId = el.getAttribute("data-testid");
    const role = el.getAttribute("role");
    const label = el.getAttribute("aria-label") ?? (el instanceof HTMLInputElement ? (el.placeholder || el.type) : "");
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const parts = [tag + (role ? `[role=${role}]` : "")];
    if (testId) parts.push(`testid=${testId}`);
    if (label) parts.push(`"${label}"`);
    else if (text) parts.push(`"${text}"`);
    const path: string[] = [];
    for (let p = el.parentElement, i = 0; p && i < 3 && p !== document.body; p = p.parentElement, i++) {
      const cls = typeof p.className === "string" ? p.className.split(/\s+/).filter(Boolean)[0] : "";
      path.unshift(p.tagName.toLowerCase() + (p.getAttribute("data-testid") ? `[${p.getAttribute("data-testid")}]` : cls ? `.${cls}` : ""));
    }
    return `${parts.join(" ")} in ${path.join(" > ") || "body"}`;
  };

  const style = (el: Element) => getComputedStyle(el);
  const isScrollable = (v: string) => v === "auto" || v === "scroll" || v === "overlay";
  const isClipping = (v: string) => v !== "visible";

  /** Drawn on screen at all: has size, not hidden, not transparent, not the visually-hidden pattern. */
  const isVisual = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    for (let e: Element | null = el; e; e = e.parentElement) {
      const s = style(e);
      if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse" || Number(s.opacity) === 0) return false;
    }
    return true;
  };

  type Box = { left: number; top: number; right: number; bottom: number };
  const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  /** The part of an element that its clipping ancestors leave showing (scroll panes included: off-pane is not drawn). */
  const shownBox = (el: Element): Box | null => {
    let b = toBox(el.getBoundingClientRect());
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = style(p);
      const pr = p.getBoundingClientRect();
      if (isClipping(s.overflowX)) b = { ...b, left: Math.max(b.left, pr.left), right: Math.min(b.right, pr.right) };
      if (isClipping(s.overflowY)) b = { ...b, top: Math.max(b.top, pr.top), bottom: Math.min(b.bottom, pr.bottom) };
      if (b.right - b.left <= 0 || b.bottom - b.top <= 0) return null;
      // A fixed ancestor clips like any other; above it, the page's own
      // scrolling no longer moves the element, so nothing further clips it.
      if (s.position === "fixed") break;
    }
    return b;
  };

  const keys = [...document.querySelectorAll(`[${keyAttr}]`)].map((el) => ({ el, ...(JSON.parse(el.getAttribute(keyAttr)!) as { name: string; kind: "control" | "block"; firstView: boolean }) }));

  // ── R1: the page does not scroll sideways ────────────────────────────────
  const docWidth = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
  const limit = Math.min(vw, screenWidth || vw);
  if (docWidth > limit + TOL) {
    // Name the widest culprits: elements reaching past the right edge whose
    // parent does not, outside any sideways-scrolling pane.
    const culprits: string[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.right <= vw + TOL || r.width === 0) continue;
      const parent = el.parentElement;
      if (parent && parent !== document.body && parent.getBoundingClientRect().right > vw + TOL) continue;
      let inPane = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (isClipping(style(p).overflowX)) { inPane = true; break; }
      if (!inPane) culprits.push(`${describe(el)} (right edge ${Math.round(r.right)}px)`);
      if (culprits.length >= 3) break;
    }
    if (!excepted("R1", document.documentElement)) {
      out.push({ rule: "R1", element: "page", detail: `page is ${docWidth}px wide on a ${limit}px screen${culprits.length ? `; reaching past the edge: ${culprits.join("; ")}` : ""}` });
    }
  }

  // ── R2: no two controls that move together overlap ───────────────────────
  /**
   * What an element scrolls with: its nearest fixed, sticky or scrolling
   * ancestor, or the page. Two controls with different answers slide past each
   * other as a person scrolls (content under a bar pinned either way, a pane
   * under its action bar), so their overlap at one scroll position is not a
   * fault; whether a key control can be brought clear is R5's question.
   */
  const pinned = (position: string) => position === "fixed" || position.endsWith("sticky");
  const scrollContext = (el: Element): Element => {
    if (pinned(style(el).position)) return el;
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const s = style(e);
      if (pinned(s.position) || isScrollable(s.overflowX) || isScrollable(s.overflowY)) return e;
    }
    return document.documentElement;
  };
  const CONTROL = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [role=radio], [role=menuitem], [role=combobox], [role=slider]";
  const controls = [...document.querySelectorAll(CONTROL)]
    .filter((el) => isVisual(el) && el.closest("[aria-hidden=true],[inert]") === null)
    .map((el) => ({ el, box: shownBox(el), context: scrollContext(el) }))
    .filter((c): c is { el: Element; box: Box; context: Element } => c.box !== null);
  const pairsOf = (el: Element) => (el.getAttribute(pairAttr) ?? "").split(" ").filter(Boolean).map((v) => v.split(":")[0]);
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i], b = controls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.context !== b.context) continue;
      const w = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const h = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (w <= 2 || h <= 2) continue;
      // A link that wraps onto a second line has a box spanning both lines,
      // which covers its neighbours in the sentence; what is drawn is one box
      // per line, so the overlap must be between drawn pieces.
      const ix = { left: Math.max(a.box.left, b.box.left), right: Math.min(a.box.right, b.box.right), top: Math.max(a.box.top, b.box.top), bottom: Math.min(a.box.bottom, b.box.bottom) };
      const pieces = (el: Element) => [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      const piecesMeet = pieces(a.el).some((ra) => pieces(b.el).some((rb) =>
        Math.min(ra.right, rb.right, ix.right) - Math.max(ra.left, rb.left, ix.left) > 2
        && Math.min(ra.bottom, rb.bottom, ix.bottom) - Math.max(ra.top, rb.top, ix.top) > 2));
      if (!piecesMeet) continue;
      const pa = pairsOf(a.el), pb = pairsOf(b.el);
      if (pa.some((p) => pb.includes(p))) continue;
      if (excepted("R2", a.el) || excepted("R2", b.el)) continue;
      out.push({ rule: "R2", element: describe(a.el), detail: `overlaps ${describe(b.el)} by ${Math.round(w)}×${Math.round(h)}px` });
    }
  }

  // ── R3: key content is not clipped ───────────────────────────────────────
  for (const k of keys) {
    if (!isVisual(k.el)) { out.push({ rule: "R3", element: `key "${k.name}"`, detail: "key element is not drawn (no size, hidden or transparent)" }); continue; }
    if (excepted("R3", k.el)) continue;
    // The key's box as each ancestor sees it: once a scrolling pane is passed,
    // that axis is the pane's visible box, since scrolling brings the key into it.
    const r = toBox(k.el.getBoundingClientRect());
    let inSidewaysPane = false;
    for (let p = k.el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = style(p);
      const pr = p.getBoundingClientRect();
      const inner = { left: pr.left + p.clientLeft, top: pr.top + p.clientTop, right: pr.left + p.clientLeft + p.clientWidth, bottom: pr.top + p.clientTop + p.clientHeight };
      for (const axis of ["x", "y"] as const) {
        const ov = axis === "x" ? s.overflowX : s.overflowY;
        if (!isClipping(ov)) continue;
        // overflow-y:auto computes overflow-x:auto too (and the reverse), so
        // computed style alone cannot tell a sideways rail from a vertical
        // pane. A rail overflows further sideways than downwards; a pane that
        // overflows further downwards is judged as clipping on x, so a key
        // spilling off its side is caught rather than taken for a rail item.
        const sideways = p.scrollWidth - p.clientWidth > p.scrollHeight - p.clientHeight;
        const scrollsHere = isScrollable(ov) && (axis === "y" || sideways);
        if (scrollsHere) {
          if (axis === "x") inSidewaysPane = true;
          // Within the pane's scrollable extent; R5 proves it is usable.
          const start = axis === "x" ? r.left - inner.left + p.scrollLeft : r.top - inner.top + p.scrollTop;
          const end = start + (axis === "x" ? r.right - r.left : r.bottom - r.top);
          const extent = axis === "x" ? p.scrollWidth : p.scrollHeight;
          if (start < -TOL || end > extent + TOL) out.push({ rule: "R3", element: `key "${k.name}"`, detail: `lies outside the scrollable extent of ${describe(p)} on ${axis}` });
          const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
          if (axis === "x") { r.left = clamp(r.left, inner.left, inner.right); r.right = clamp(r.right, inner.left, inner.right); }
          else { r.top = clamp(r.top, inner.top, inner.bottom); r.bottom = clamp(r.bottom, inner.top, inner.bottom); }
        } else {
          const lo = axis === "x" ? r.left : r.top, hi = axis === "x" ? r.right : r.bottom;
          const clo = axis === "x" ? inner.left : inner.top, chi = axis === "x" ? inner.right : inner.bottom;
          if (lo < clo - TOL || hi > chi + TOL) out.push({ rule: "R3", element: `key "${k.name}"`, detail: `is clipped on ${axis} by ${describe(p)} (element ${Math.round(lo)}–${Math.round(hi)}px, box ${Math.round(clo)}–${Math.round(chi)}px)` });
        }
      }
      // A fixed ancestor's own bounds are checked above; nothing beyond it
      // moves with the page, so the walk ends here.
      if (s.position === "fixed") break;
    }
    if (!inSidewaysPane && (r.left < -TOL || r.right > vw + TOL)) {
      out.push({ rule: "R3", element: `key "${k.name}"`, detail: `runs off the screen sideways (${Math.round(r.left)}–${Math.round(r.right)}px in a ${vw}px viewport)` });
    }
  }

  // ── R4: no text cut off without an ellipsis or a line clamp ──────────────
  for (const el of document.body.querySelectorAll("*")) {
    const s = style(el);
    const clipX = isClipping(s.overflowX) && !isScrollable(s.overflowX);
    const clipY = isClipping(s.overflowY) && !isScrollable(s.overflowY);
    if (!clipX && !clipY) continue;
    const overX = clipX && el.scrollWidth > el.clientWidth + TOL && s.textOverflow !== "ellipsis";
    const lineClamp = s.getPropertyValue("-webkit-line-clamp");
    const overY = clipY && el.scrollHeight > el.clientHeight + TOL && (!lineClamp || lineClamp === "none");
    if (!overX && !overY) continue;
    if (!isVisual(el) || excepted("R4", el)) continue;
    const box = el.getBoundingClientRect();
    const inner = { left: box.left + el.clientLeft, top: box.top + el.clientTop, right: box.left + el.clientLeft + el.clientWidth, bottom: box.top + el.clientTop + el.clientHeight };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let cut: string | null = null;
    for (let n = walker.nextNode(); n && !cut; n = walker.nextNode()) {
      if (!(n.textContent ?? "").trim()) continue;
      const parent = n.parentElement!;
      // Text in a nearer pane of its own, or hidden on purpose, is not this box's to show.
      let skip = !isVisual(parent);
      for (let p: Element | null = parent; p && p !== el && !skip; p = p.parentElement) {
        const ps = style(p);
        if (isClipping(ps.overflowX) || isClipping(ps.overflowY) || ps.position === "fixed" || ps.position === "absolute") skip = true;
      }
      if (skip) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const tr of range.getClientRects()) {
        if (tr.width === 0) continue;
        // A glyph box is taller than a tight line, so a line counts as cut only
        // when a third of it lies outside; sideways, glyph boxes are tight.
        const outY = Math.max(0, inner.top - tr.top) + Math.max(0, tr.bottom - inner.bottom);
        const sideways = overX && (tr.left < inner.left - 2 || tr.right > inner.right + 2);
        const vertical = overY && outY > tr.height / 3;
        if (sideways || vertical) {
          cut = (n.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
          break;
        }
      }
    }
    if (cut !== null) out.push({ rule: "R4", element: describe(el), detail: `cuts off its text ("${cut}") with no ellipsis or line clamp` });
  }

  // ── R5: key controls are usable where they sit ───────────────────────────
  const hit = (el: Element): string | null => {
    const r = el.getBoundingClientRect();
    if (r.top < -TOL || r.bottom > vh + TOL || r.left < -TOL || r.right > vw + TOL) {
      return `is not fully on screen (${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)} in ${vw}×${vh})`;
    }
    const x = r.left + r.width / 2;
    for (const y of [r.top + 2, r.top + r.height / 2, r.bottom - 2]) {
      const top = document.elementFromPoint(x, y);
      if (!top || !(top === el || el.contains(top))) return `is covered by ${top ? describe(top) : "nothing drawable"} at ${Math.round(x)},${Math.round(y)}`;
    }
    return null;
  };
  const saved: Array<[Element, number, number]> = [];
  for (const el of [document.scrollingElement ?? document.documentElement, ...document.querySelectorAll("*")]) {
    if (el.scrollTop || el.scrollLeft) saved.push([el, el.scrollLeft, el.scrollTop]);
  }
  const frame = () => new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
  for (const k of keys) {
    if (k.kind !== "control" && !k.firstView) continue;
    if (!isVisual(k.el) || excepted("R5", k.el)) continue;
    if (k.firstView) {
      window.scrollTo(0, 0);
      await frame();
      const why = hit(k.el);
      if (why) out.push({ rule: "R5", element: `key "${k.name}"`, detail: `should show at first view but ${why}` });
      continue;
    }
    k.el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
    await frame();
    const why = hit(k.el);
    if (why) out.push({ rule: "R5", element: `key "${k.name}"`, detail: `scrolled into view, it ${why}` });
  }
  for (const el of [document.scrollingElement ?? document.documentElement, ...document.querySelectorAll("*")]) {
    if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; }
  }
  for (const [el, l, t] of saved) { el.scrollLeft = l; el.scrollTop = t; }
  await frame();

  return out;
}
