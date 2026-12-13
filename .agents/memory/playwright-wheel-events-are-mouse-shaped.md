# Playwright's wheel events are mouse-shaped; replay a device recording

**The gotcha.** Code that tells a notched mouse wheel from a trackpad (the
Facts list's one-card-per-gesture rule, PRs #1759 and #1787) reads the legacy
`wheelDeltaY`. Playwright's `mouse.wheel` (CDP) produces events whose
`wheelDeltaY` is shaped like a mouse wheel's (a 120 a click, or −1.2 ×
`deltaY`), not a trackpad's (three times `deltaY`). Most read as clicks; a
40 px wheel with −120 coincides with a trackpad's ratio and reads smooth
(`hero/pageTarget.test.ts`). Either way, no test built on it stands in for a
real trackpad. A synthetic `new WheelEvent(…)` has
no `wheelDeltaY` unless it is defined on the instance.

**How to apply.** A feature that reads input devices needs a recording from
the owner's own device, replayed as fixtures (`e2e/fixtures/windowsChromeWheel.json`,
recorded with the scroll input probe artifact). Two earlier fixes for the
Facts list passed tests built on assumed event shapes and failed on David's
laptop. Related, same suite: desktop Chromium's touch emulation cannot show
iOS Safari's late sticky/fixed repositioning after a programmatic scroll
(PR #1729), and headless Chromium hides scroll bars (`--hide-scrollbars`).
