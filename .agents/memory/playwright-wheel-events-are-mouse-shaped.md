# Playwright's wheel events are mouse-shaped; replay a device recording

**The gotcha.** Code that tells a notched mouse wheel from a trackpad (the
Facts list's one-card-per-gesture rule, PRs #1759 and #1787) reads the legacy
`wheelDeltaY`. Playwright's `mouse.wheel` (CDP) always produces
mouse-wheel-shaped events in Chrome (`wheelDeltaY` = −1.2 × `deltaY`, or a
fixed −120), so every test wheel event reads as a mouse click and no test
built on it can stand in for a trackpad. A synthetic `new WheelEvent(…)` has
no `wheelDeltaY` unless it is defined on the instance.

**How to apply.** A feature that reads input devices needs a recording from
the owner's own device, replayed as fixtures (`e2e/fixtures/windowsChromeWheel.json`,
recorded with the scroll input probe artifact). Two earlier fixes for the
Facts list passed tests built on assumed event shapes and failed on David's
laptop. Related, same suite: desktop Chromium's touch emulation cannot show
iOS Safari's late sticky/fixed repositioning after a programmatic scroll
(PR #1729), and headless Chromium hides scroll bars (`--hide-scrollbars`).
