# Playwright: arm a wait before the action that can cause it

**The gotcha.** `oauthJourney.spec.ts` attached `waitForEvent("close")` only
after the Approve click resolved. A fast callback closes the popup first, so
the close is missed and the test times out after 30 s, intermittently (#863;
fixed in `d46e6a3`, PR #1319). The class: any wait for an event that the
triggering action can itself cause must be armed before the action
(`const p = page.waitForEvent(…); await click(); await p;`).

**Layout oracles that work here (same window):**
- "Shown whole": serve SVGs with intrinsic sizes and compare `naturalWidth/
  naturalHeight` with `clientWidth/clientHeight`. The shared 1×1 stub PNG
  hides any bug that depends on aspect ratio, and jsdom cannot see layout.
- "Nothing remounts": hold `elementHandle`s before the layout switch and
  assert `isConnected` after it.
- Pixel correspondence: a gradient fixture whose colour encodes the source
  coordinate makes any sample self-locating.
- Browser tests that address sliders by page order
  (`getByRole("slider").nth(i)`) must be updated on any reorder.
