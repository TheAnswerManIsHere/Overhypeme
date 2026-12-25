# The dev site: its address, and every page address built from it

The one home for the dev app's address. `CLAUDE.md` loads this file at
session start, and `replit-environment.md` and `AGENTS.md` link here; no other
file holds the address. If David reports a different address, it is replaced
here and nowhere else.

**The dev site is https://1f4dceef-1d85-4176-b8e7-de6afe117cc4-00-2g4ys2kfyzqjj.spock.replit.dev**
(David, in session chat, 2026-12-04).

- **Every place in the dev app named for David is this address with the
  page's path appended**, in chat, a banner, a PR body, a UAT step or a
  hand-off prompt. The paths are the routes in
  `artifacts/overhype-me/src/App.tsx`, read there, with a real id or slug
  filled in from the data: `/`, `/hot`, `/goat`, `/fresh`, `/discover`
  (a filtered Facts list adds `?tags=a,b&q=words`), `/search?q=words`
  (`&type=facts` for one type), `/facts/<id>`, `/o/<overhype slug>`,
  `/i/<AI Image slug>`, `/@<handle>`, `/library`, `/profile`, `/activity`,
  `/pricing`, `/submit`, `/help`.
- **An address built this way is known, so it carries no "unconfirmed"
  marker.** No other host is ever composed from the Repl's id or remembered
  from elsewhere: two sessions did that (2026-12-04, and the UAT of PR #1665)
  and handed David a wrong link (David, 2026-12-06: "Do whatever it takes to
  know the proper URLs to give me at all times").
- **A record in a link is checked before the link goes to David, at its data
  address on the same host**: `/api/facts/<id>`, `/api/overhypes/<slug>`,
  `/api/ai-images/<slug>`, `/api/creators/<handle>`, with the id or slug taken
  from the dev site's own answers, never from a local test database. The site
  answers from the cloud container. A page address answers 200 whatever is in
  it, a made-up slug included, so a page's 200 shows only that the site is up
  (measured 2026-12-06: `/i/` with a made-up slug and an unknown path both
  answered 200, while `/api/ai-images/`, `/api/overhypes/`, `/api/facts/` and
  `/api/creators/` answered 404 for made-up keys).
- **No answer at all means the dev app is stopped**, not that the address is
  in doubt: [`replit-environment.md`](replit-environment.md), *The dev app can
  be stopped, and boots in about 30 seconds*, says how to start it before David is handed anything.
