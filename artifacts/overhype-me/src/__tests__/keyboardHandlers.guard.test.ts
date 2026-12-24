/**
 * Guard: what a click does, a key does too (Issue #1596, plan PLAN_ACCESSIBILITY.md).
 *
 * A button acts on Enter and Space because the browser turns both into a click, so the keyboard is
 * let down only where our code steps around that: an action put on the press instead of the click,
 * or a group of tabs or choices that is one Tab stop with no arrow keys to move within it. Both are
 * visible in the source, on every screen, so no browser has to open one. That each control can be
 * reached at all is `e2e/a11yGuard.spec.ts`'s, page by page.
 *
 * @purpose Fails when a tab list or radio group in the app's source has no arrow keys (`onKeyDown={rovingKeys}`), or when a file outside the short list here puts something on a mouse, touch or pointer press.
 * @subsystem frontend-shell
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Vitest runs with the package root as cwd.
const SRC = join(process.cwd(), "src");

/** Files that listen for a press, and why the keyboard loses nothing by it. */
const PRESSES: Record<string, string> = {
  "src/components/facts/example-mask/FaceMaskEditor.tsx": "admin draws the mask by hand, which has no keyboard way",
  "src/components/admin/VisualConceptCard.tsx": "keeps the text selection while its button is clicked",
  "src/components/ui/ImageCard.tsx": "a long press opens the menu its button also opens",
  "src/components/layout/Navbar.tsx": "the wordmark's tap on a phone, beside its click",
  "src/components/PausedWhenReadOnly.tsx": "stops a press on a paused control",
  "src/components/search/GlobalSearchBox.tsx": "keeps focus in the box while a suggestion is clicked",
  "src/components/PhotoCropEditor.tsx": "drags the photo; the arrow keys move it",
  "src/components/meme-builder/wizard/step2-image/LockedPreview.tsx": "drags the photo behind the caption, which has no keyboard way yet (Issue #2247)",
  "src/components/ui/slider.tsx": "holds a touch back until it is a drag or a tap, not a scroll; the arrow keys, Home and End move it",
  "src/pages/admin/moderation.tsx": "notes what was touched last",
};

const PRESS = /\bon(?:MouseDown|MouseUp|PointerDown|PointerUp|TouchStart|TouchEnd)(?:Capture)?\s*[=:]/;

/** The opening tags that declare a tab list or radio group and have no arrow keys, as `line: role`. */
function groupsWithoutArrowKeys(source: string): string[] {
  return [...source.matchAll(/<[A-Za-z][\w.]*(?:[^<>]|=>)*?\brole="(tablist|radiogroup)"(?:[^<>]|=>)*>/g)]
    .filter((m) => !/\bonKeyDown=\{rovingKeys\}/.test(m[0]))
    .map((m) => `${source.slice(0, m.index).split("\n").length}: ${m[1]}`);
}

const sources = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
  .map((f) => ({ file: relative(process.cwd(), join(SRC, f)), source: readFileSync(join(SRC, f), "utf8") }));

describe("what a click does, a key does too", () => {
  it("every tab list and radio group moves by the arrow keys", () => {
    // The scan still sees every group there is, however its tag is written.
    const declared = sources.flatMap(({ source }) => source.match(/\brole="(?:tablist|radiogroup)"/g) ?? []).length;
    const seen = sources.flatMap(({ source }) => source.match(/<[A-Za-z][\w.]*(?:[^<>]|=>)*?\brole="(?:tablist|radiogroup)"/g) ?? []).length;
    expect(declared).toBeGreaterThan(10);
    expect(seen).toBe(declared);
    const missing = sources.flatMap(({ file, source }) => groupsWithoutArrowKeys(source).map((g) => `${file}:${g}`));
    expect(missing, "Add onKeyDown={rovingKeys}, and tabIndex={rovingTabIndex(chosen)} on each item (lib/rovingFocus.ts)").toEqual([]);
  });

  it("nothing acts on a press but the files listed, each for its reason", () => {
    const pressing = sources.filter(({ source }) => PRESS.test(source)).map(({ file }) => file).sort();
    expect(pressing, "Put the action on onClick, which Enter and Space also fire; or list the file with why no key needs it").toEqual(Object.keys(PRESSES).sort());
  });

  it("catches a group with no arrow keys, and a press", () => {
    expect(groupsWithoutArrowKeys(`<div\n  className="a" role="tablist" aria-label="x">`)).toEqual(["1: tablist"]);
    expect(groupsWithoutArrowKeys(`<div role="radiogroup" onKeyDown={rovingKeys}>`)).toEqual([]);
    expect(PRESS.test(`<Button onMouseDown={save}>`)).toBe(true);
    expect(PRESS.test(`<Button onClick={save}>`)).toBe(false);
  });
});
