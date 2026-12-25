# Any `## UAT` heading in a PR body is parsed as a UAT script

**The gotcha.** `scripts/check-uat-format.mjs` runs in the Build job. It
reads any `## UAT` heading in the PR body as a full script, so the section
must then have `### Setup`, `### Steps` and `### Regression`, and every
Check must cite a backticked path. A PR that owes no UAT and says so under
that heading still fails Build. This happened on at least four PRs in the
2026-11-21 → 11-29 window (harvest notes on #1306, #850, #887, #1018).

**The fix.** A PR that owes no UAT has no `## UAT` heading at all. Put a
note about testing under another heading. Before opening a PR that does owe
one, run `node scripts/check-uat-format.mjs --body-file <body>`.

Related: since Issue #1971 any edit to a PR re-runs only this guard
(`.github/workflows/pr-body.yml`), not the full `Build`. Still open the PR
with its full body, which gives Codex's automatic pass its oracle.

**Run it before the pull request opens, not after.** `Build` reads the body
saved in the event that started it, so neither an edit nor a re-run clears its
red: only a push does. Where the pull request changes a locked acceptance test,
that push also ends both assessors' agreement, which names one head (PR #2387).
