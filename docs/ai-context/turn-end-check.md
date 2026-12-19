# The turn-end check (trial; KITT #370, change 5)

In an Overhype.me **cloud** session (`CLAUDE_CODE_REMOTE=true`, one repository,
so the project's hooks load), a second `Stop` hook,
[`scripts/turn-end-check.mjs`](../../scripts/turn-end-check.mjs), runs Build's
fast checks when a turn ends with checkable changes against the merge base with
`origin/main`. Those checks are the ten dependency-free guards, the four
TypeScript-importing guards and `pnpm run typecheck`. The type check runs only
when a TypeScript, tsconfig or `package.json` file changed, and the
TypeScript-dependent checks run only when `typescript` resolves. If any check
fails, the session is sent back with the failing output, at most three times per
session. A turn ending on a 🛑 ask, an open-ask line or the plan-done line is
never sent back: the alert hook's own `decide()` makes that call. The turn ends
as before when the change is docs-only, the code is unchanged since a complete
pass, a check could not run, or the send-back count cannot be established, for
example when the session moved to a new VM (the check then stays off for the
rest of the session there). CI stays the merge gate. Claude's Edit and Write
tools cannot change the check or `.claude/settings.json` wherever the project
settings load (David, 2026-12-19, Q3: 1). **Reading the trial:** each send-back
appears in the session's transcript as a Stop-hook feedback message whose first
line is `turn-end-check: send-back N of 3 (<branch>, <HEAD sha>)`. Match it to
the session's next commit and that branch's CI result. Every run, passing ones
included, also appends one JSON line (outcome, checks run, failed and skipped,
seconds) to `<os tmp>/turn-end-check/<session id>.runs.jsonl` on the session's
VM, which is the cost evidence while that VM lives. The plan is
[`PLAN_TURN_END_CHECK.md`](../plans/PLAN_TURN_END_CHECK.md); the trial read
itself is *next* on KITT #370.
