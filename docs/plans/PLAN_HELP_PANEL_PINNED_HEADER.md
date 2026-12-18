# Plan: pin the help panel's close button, topic heading and search box

Issue #1623 — Member help panel: pin the close button, topic heading and search box while the help scrolls. Workstream #1507.

## Summary for David

**Problem.** When you scroll down in the help panel, the close button, the topic heading and the search box all scroll away, so you have to scroll back to the top to close the panel or search.

**What you get.**
- In the help panel, a fixed header holds the ×, the "Help" label, the heading of the topic you're reading and the search box. Only the help text underneath scrolls.
- The topic's heading appears once, in that header, not repeated at the top of the text.
- Opening another topic starts at its top. Picking a search result brings its answer into view, even when you pick the same result again. That's the Issue #1507 gap, fixed in the panel and on the /help pages, where the re-picked answer lands clear of the site's menu bar. Tips keep working as they do today.
- A new search always shows its best matches first, even if you were at the bottom of a long topic when you started typing.

**What it leaves out.** "All help topics" stays at the top of the scrolling text rather than pinned. The public /help pages keep their current layout, with nothing pinned.

**Questions for David.** None.

**How you'll check it.** Browser tests check scrolling and search, and that the header stays put in WebKit, Safari's browser engine. You judge the feel: on your iPad and your phone (and the phone turned sideways), open help on a long topic, scroll down, and say whether the reading space is comfortable and the ×, heading and search are easy to reach. You'll also glance at a /help page to confirm it reads as before.

**Costs and risks that are yours.** None. No paid runs and nothing irreversible. On a phone turned sideways the header takes a larger share of the short screen; the UAT asks whether the reading space still feels comfortable.

## Problem

The member help side panel scrolls as one unit (`overflow-y-auto` on the whole sheet in `MemberHelpPanel.tsx`), and the sheet's × is absolutely positioned inside that scrolling box. Once a member scrolls down, the ×, the topic heading and the search box are gone until they scroll back up (David, 2026-12-05, UAT of PR #1588, step T2). Separately, picking the section already open from search does not bring it back into view, in the panel or on /help (the recorded gap on #1507).

## Direction

Member help (launch Phase 13, increment 5; workstream #1507). This increment makes the panel's controls and the reader's place in help stay in view while the text scrolls.

## Product Intent

However far down the help a member scrolls in the side panel, the close button, the topic they're reading and the search box stay in view; and choosing where to go in help shows that place, and picking from search the place already open shows it again.

## Must Not Change

- The public `/help` and `/help/<page>` pages look and scroll as they do today, apart from the scroll-back fix. Their heading stays in the text and nothing is pinned. Their history behaviour is unchanged, including no new history entry when the destination is unchanged.
- The panel's two existing responsive rules both hold. It is non-modal beside the page from 1024px wide and over 500px tall, and modal below that. It fills the screen's width on a phone, and from 640px it keeps its existing maximum width (`sm:max-w-md`), so a portrait iPad gets a modal panel of that width. Escape and the × close it, and focus returns as it does today.
- Help still loads only on first open, with the panel's own loading, "Help couldn't load" / Try again / "Open help in a new tab" states. The view keeps its own loading and error states. "Still stuck? Contact us", the page's own address line, in-help links, site links that close the panel, and tips keep working unchanged.
- No help content, generator, search index or admin help changes.

## Settled Decisions

- **The header and the scrolling region.** The sheet becomes a stationary frame that does not scroll. Its × stays in the frame and therefore stays put. Below the header, exactly one region scrolls, inside the panel. The topic heading and the search box remain inside the lazily loaded help view, which renders a header and a scrolling body when its surface is the panel and its current single flow when it is the page. That keeps help text out of the app's first download and keeps the panel's loading and recovery states as they are (Astra, scope C1).
- **What scrolls in the panel:** search results, "All help topics", the article, the topic list on the index, Still stuck and the page's own address.
- **The pinned topic heading is the topic's title from the generated manifest.** Inside the panel the article's own first-level heading is not shown, so the title appears once. Every one of the 15 member topics has exactly one first-level heading (checked: one `# ` line in each `docs/manual/help/*.md` page). **On the help index there is no topic row**: the index's title is "Help" (`generated/memberHelp/manifest.ts`), the same as the sheet's own title, so the sheet title serves as its heading and its article heading is hidden likewise (Astra, round 1, C1).
- **Navigation rule (Astra, scope C2; narrowed in round 1, C2):**
  1. **In the panel**, opening a topic without a section, or choosing a topic's own title from search, starts the scrolling text at the top. All 15 topics' first-level headings are search destinations: the generated search index carries them, for example the Facts page's `the-facts-page` heading on the `home` slug. In the panel that heading is hidden, so scrolling "to" it would silently do nothing. A section destination brings that section into view once the requested article has loaded. An anchor not on the page falls back to the top of the panel.
  2. **On both surfaces**, choosing a search result requests a fresh scroll once the article returns, even when the page and section are unchanged. That is the Issue #1507 fix. Clearing a query alone requests no navigation. A tip opened again for the section already open is not a new request (tips keep today's behaviour).
  3. **On the public pages**, picking from search the result already open brings its heading into view clear of the site's navigation. That includes a result for the topic title itself, since all 111 search destinations resolve: 15 first-level and 96 second-level headings. It adds no history entry. The clearance applies to that repeat request only, using the navigation's existing geometry: the phone header publishes `--mobile-header-h` (`Navbar.tsx`), and from `md` the navigation is 64px plus the 44px primary nav. All other navigation and scrolling keep their existing behaviour, including arrivals through links, Back and Forward, and unknown fragments (Astra, round 2, C2).
  The article being on screen is the condition for applying a navigation request, never a request in itself: its reappearance after a query is cleared initiates nothing.
- **A new search shows its first result.** When a search starts or its results change, the panel's scrolling region shows the beginning of the results (Astra, round 1, C3: a search for "how" returns the 30-result maximum).
- **Affected-surface inventory.** The pattern is the shared view's consumers and the tests that read the article's heading as proof it loaded. Oracles, run in `artifacts/overhype-me` at `8151eed`:
  - `git grep -n MemberHelpView` finds the view used only by `MemberHelpPanel.tsx` (lazy import) and `pages/HelpPage.tsx`, plus its unit test and a route block in `e2e/memberHelp.spec.ts`.
  - `git grep -n member-help-body -- e2e src` finds every use in `e2e/memberHelp.spec.ts` (lines 80–274). Of those, lines 82, 127, 136, 158, 169, 217, 231 and 250 read `member-help-body` → `h1` as load evidence. Each that runs on the panel moves to evidence that holds without the article's heading; each on a /help page stays.
  - The accessibility inventory (`e2e/a11y/inventory.ts`) opens the panel as a state (`helpPanel`, by its test id) and waits for `/help`'s `h1` "Help" on the page surface. Neither reads the panel's article heading, so neither changes.
- **Now / next / never:** now is the pinned header, the single title, the navigation rule and the #1507 scroll-back fix. Next is pinning "All help topics". Never, in this change, is pinning anything on the public /help pages.
- **Ceremony:** production-phase feature: this short plan, Astra's review, David's approval, the full Codex review loop and a UAT section. No migration.

## Proposed Design

`MemberHelpPanel`'s sheet stops scrolling and lays out as a column: the existing "Help" title row (with the frame's ×), then the view. When the view is loading or failed to load, the panel's own states sit in the frame as today; they are short and need no scroll region. The view, on the panel surface, renders a header holding the topic title and search, then one `min-h-0` scrolling body holding everything else. On the page surface, the view renders as it does today with the article heading visible.

The view's scroll effect keys on the article being on screen, the section, the page, and a navigation counter that only a search-result pick increments. That makes a repeat pick fire again once the body remounts after search clears, while clearing a query does nothing. In the panel it applies rule 1. On the page surface it keeps today's behaviour (scroll to an existing heading, nothing otherwise), with the repeat pick added. On the page surface, the repeat pick's landing clears the sticky navigation; no heading's scroll margin changes, so every other landing is as today. The panel's scroll region is reset to its top when the query's results change.

The panel's region must have bounded height in both modes: a full-height column with the frame's padding kept, the header not shrinking, and the body taking the rest. iPad Safari is the reason to verify in WebKit, not assume.

## Admin/User UX Impact

Panel only: the header reads "Help" / × on the first row, then on a topic (not the index) the topic title in the existing heading style, then the search box. The loading and error states inside the view keep their places in the scrolling body. Search results replace the scrolling body's contents while the header stays. No copy changes.

## Testing Plan

Runners: `pnpm --filter @workspace/overhype-me test` for unit tests, and the e2e suite per `docs/tests/TESTING.md` (Chromium; `memberHelp.spec.ts` is in the `surfaces` lane of `E2E Smoke`). WebKit is not in the required suite: `playwright.config.ts` projects are Chromium, and only `playwright.rendering.config.ts`, which matches `e2e/rendering/**/*.render.ts`, runs WebKit and Firefox in the advisory `Rendering` workflow (Astra, round 1, C4).

- **Unit (`MemberHelpView.test.tsx`).** On the panel surface, the title appears once and the article's heading is not shown, including on the index. A section destination scrolls to it. A repeat pick of the same search result scrolls again, and clearing a query does not. A heading destination, an unknown anchor and a section-less topic reset to the top. On the page surface, the article heading stays, no panel header is rendered, and an unknown fragment does not move the window. The load and retry tests wait for article text unique to the loaded article, not the heading, which now comes from the manifest and would appear before the article does (Astra, round 1, C5).
- **Browser, Chromium, required (`e2e/memberHelp.spec.ts`), on a long real topic, at phone, desktop and the 820×1180 tablet size.** After scrolling the panel's text well down, the ×, the Help label, the single topic heading and the search box are visible and uncovered (`e2e/helpers/viewport.ts`), and the × closes the panel. Changing topic resets to the top. A new search from the bottom shows its first result. A repeated search pick for a section well into the article is brought into view on both surfaces; on /help it is uncovered by the sticky navigation, a repeated title result is too, and Back still returns to the preceding distinct destination. The public page keeps its heading in the text and scrolls the window.
- **Browser, WebKit, advisory:** a small `e2e/rendering/` test runs the same pinned-header assertion (scroll down, header visible and uncovered) in WebKit at the rendering suite's phone and tablet sizes. The `Rendering` workflow is dispatched on the feature branch and its result is recorded in the PR, separately from `E2E Smoke`. This approximates Safari's engine; David's iPad is the real check.
- Existing panel assertions that used the article heading as load evidence are updated per the inventory above.
- **UAT judgement only:** whether the pinned area leaves comfortable reading space and keeps the controls easy to reach, on David's iPad and phone.

## Implementation Steps

1. Panel frame: a column that does not scroll; the view gets the remaining height.
2. View: a panel-surface header (title, search) and a scrolling body; hide the article's first-level heading on the panel surface only.
3. View: the navigation rule, with the pick counter and the top-reset per surface.
4. Unit and browser tests; update the inventoried assertions; the WebKit rendering test.
5. Check in a local Chromium at phone, desktop and tablet widths; dispatch the `Rendering` workflow on the branch for WebKit.

## Risks and Mitigations

- **A flex child that doesn't bound its height would scroll the whole sheet again,** which is invisible in jsdom. The browser tests assert the header stays in view after a real scroll, at each width, and in WebKit on the advisory run.
- **Hiding the heading could break a search destination.** Rule 2 resets to the top for it, and a unit test covers it.

## Definition of Done

- In the dev app's panel, on a long topic, scrolled to the bottom: the ×, title and search are in view and work, at phone, desktop and iPad widths.
- Picking the open section again from search shows it, in the panel and on /help.
- /help pages read and scroll as before.
- The Testing Plan's tests pass in CI, including `E2E Smoke`, and the WebKit rendering run on the branch is green.
