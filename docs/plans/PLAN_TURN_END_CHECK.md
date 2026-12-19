# Plan — the turn-end check trial (KITT #370, change 5)

## Summary for David

1. **Problem** — A mistake a quick local check would catch is often found only by Build, which takes about 13 minutes per pull request. By then the session has handed back or gone to wait.
2. **What you get** — In Overhype.me's cloud sessions, when a turn ends with code changes that fail the quick checks (the type check and 14 rule checks Build already runs), the session is sent back to fix them straight away. It is sent back at most three times per session. A turn that ends on a question to you or on "plan done" is never sent back, and your phone alert is unchanged. Passing or docs-only turns end as today. A check that can't run in the container is skipped and named, never treated as a failure.
3. **What it leaves out** — DojoOS and the fleet template (after the trial is read), full tests and browser tests, and cloud sessions that load no repository settings (several repositories at once, or project threads).
4. **Questions for David** — none open. **Q3** (answered by David, 2026-12-19: 1): Claude's file-editing tools are blocked from changing the check and the whole project settings file wherever the project settings apply, local and Repl included. The checks and send-backs stay cloud-only.
5. **Answered on my recommendation** — none.
6. **How you'll check it** — Nothing to click. Later, as a separate step, I report from a sample of session records: how many send-backs caught a real failure before Build did, and how much time the checks cost on good work. The report says how many sessions it covered.
7. **Costs and risks that are yours** — none. A run that includes the type check took 20–45 seconds when measured. Branches with only docs changes skip the checks, and a branch whose code hasn't changed since a complete pass skips them too. A failed or incomplete run is tried again.

## Problem
Build's median run is 13 minutes (KITT #370 design notes). A session's turn ends before or while that runs, so a type error or a rule-check failure is found a full CI cycle late.

## Direction
Catch fast-checkable defects at turn end in cloud sessions; CI stays the merge gate.

## Product Intent
- A cloud session whose turn ends with checkable changes that fail the fast checks is sent back with the failing output.
- When the checks pass, or nothing checkable changed, the turn ends exactly as today.
- **Hypothesis the trial tests:** a session that would otherwise finish or wait for GitHub catches a local check failure immediately and gets another chance to fix it. The trial tells us how often that happens, and whether the time saved outweighs the time spent checking good work.

## Must Not Change
- The needs-you alert's behaviour on every event; a turn ending on a 🛑 ask, an open-ask line or the plan-done line is never sent back.
- CI and every required check.
- Sessions without `CLAUDE_CODE_REMOTE` run no check and are never sent back.
- Docs-only work pays nothing.

## Settled Decisions
- Gated on `CLAUDE_CODE_REMOTE` (Anthropic documents it as set in cloud sessions).
- Exit 2 sends the session back, with stderr as the message to Claude (the Stop hook's documented path).
- At most three send-backs per session, counted in the check's own state and separately from the alert's.
- Under about two minutes; the whole run, children included, bounded by a 150 s internal deadline inside a 180 s hook timeout.
- Edit protection by deny rules: `Edit(/scripts/turn-end-check.mjs)` and `Edit(/.claude/settings.json)`, project-anchored. Path-specific `Write` rules do not match (Anthropic permissions reference), so none is written. These rules apply wherever the repository settings load, an exception to the must-not-change line on non-cloud sessions that David accepted (Q3: 1, 2026-12-19).
- Overhype.me only. Reach: single-repository cloud sessions, where repository hooks load. Multi-repository and project sessions load none.

## Source-of-Truth Analysis
- What counts as an ask is `scripts/needs-you-alert.mjs`'s pure `decide()` (KITT-synced, exported). The check imports it and proceeds only when it returns `{ clear: true }`. There is no second reading of the banner shapes, and no call to `alertFor()`, which writes the dedup state.
- Which checks run is Build's own list in `.github/workflows/build.yml`. The script names its commands explicitly. It uses no glob.

## Proposed Design
A second `Stop` entry in `.claude/settings.json` runs `node "$CLAUDE_PROJECT_DIR/scripts/turn-end-check.mjs"` with `timeout: 180`. The alert entry is untouched. The script, in order:
1. Exit 0 unless `CLAUDE_CODE_REMOTE` is `true`, and on a subagent's event (`agent_id`).
2. Exit 0 unless `decide(input)` from the alert hook returns `clear: true`.
3. **Send-back count, from verified continuation records.** Count this session's earlier send-backs from the hook's own continuation records in `transcript_path` only. Messages and tool results that quote the marker are not counted, and a test covers that case. Three or more → exit 0. If the remaining allowance cannot be established (no readable transcript, or an unrecognised record shape), let the turn end with a `skipped: count unknown` line. **A changed VM never grants a fresh allowance.** How those records are represented, and whether they survive a resumed session, is unable to verify until the build, and it is the first build-time check. If the platform cannot support the agreed limit, the design comes back to David before any weaker limit is adopted.
4. **Changed set**: files differing between the merge base with `origin/main` and the working tree. Staged, unstaged, untracked-not-ignored, deletions and both sides of renames all count. If the comparison cannot be read, skip and say so.
5. Nothing under a checkable path changed (only `docs/`, `*.md` and the like) → exit 0.
6. **Fingerprint** of the checkable state: the merge-base sha plus a hash of the checkable paths' diff against it and of untracked checkable files. Prose commits do not change it. The same fingerprint as the last complete pass → exit 0. A failure or an incomplete run (any check skipped) is never cached.
7. Always run the ten dependency-free guards: `check-permission-chokepoint`, `check-permission-chokepoint-frontend`, `check-member-error-text`, `check-no-new-tab`, `check-async-status-spinner`, `check-credit-ledger-writer`, `check-provider-seams`, `check-manual-tuning-language`, `check-docs-accuracy`, `check-tracked-env`. When `typescript` resolves from the repository root, also run the four that import it (`check-currency-word`, `check-budget-gate-unconditional`, `check-record-cost-unconditional`, `check-budget-gate-thunk`). When it resolves and any `.ts`/`.tsx`/`tsconfig*`/`package.json` changed, also run `pnpm run typecheck`. Anything that cannot run is skipped and named; the hook never installs.
8. Any completed check failed → exit 2 with the failing commands' last 40 lines each and the marker `turn-end-check: send-back N of 3 (branch, HEAD sha)` on stderr, and a nonblank line on stdout, even if another check was skipped. Claude Code treats a Stop hook with blank stdout and stderr containing `No such file` or `can't open` as a missing script and ends the turn. Diagnostics can carry those phrases (an `ENOENT` from a deleted file), and the stdout line keeps the send-back working. A test covers both phrases. A typecheck failure that is an unavailable tool (the cycle check's `madge` invocation failure, which its script already reports distinctly) counts as skipped, not failed. Everything that ran passed → exit 0, and cache the fingerprint only if nothing was skipped. Deadline hit with no failure yet → exit 0 with a skipped line, and CI covers it. A failure already reported before the deadline is still sent back. The deadline alone never causes a send-back.

`tsc --build` writes its ordinary ignored outputs (`dist/`, `.tsbuildinfo`). The check never touches tracked files, untracked sources or existing edits, on success or failure.

**Trial evidence.** Send-backs: the marker, with branch and HEAD sha, so each can be matched with the next commit and that branch's CI result. Every run, passing ones included: one JSONL record (outcome, checks run and skipped, seconds) appended to a per-session file in the OS temp dir. Successful-hook stderr is not kept, so this file is the cost evidence. Both retrieval paths (the marker through the session's events API, and the file while the VM lives) are verified at build. The read samples what is available, states its coverage, separates measured from estimated, and is *next*.

## Data Model and Migration Impact
None.

## Admin/User UX Impact
None. Agent tooling only.

## Security, Permissions, and Validation
Two `permissions.deny` entries are added, as above. The script reads git and runs repository commands already run by Build. It writes nothing tracked, pushes nothing and commits nothing.

## Testing Plan
`scripts/__tests__/turn-end-check.test.mjs`, run by Build beside the other script tests. It feeds real hook inputs to the decision path with stubbed command runners and temporary git repositories:
- the cloud gate on and off, and a subagent event;
- stand-down on a new ask, a repeated ask, an open-ask line and plan-done; quoted and fenced banner examples stay ordinary hand-backs and are checked;
- docs-only, committed-only, staged, unstaged, untracked, deleted and renamed changes;
- the four TypeScript-dependent guards with `typescript` missing (skipped, no send-back), then with it present; a genuine guard failure beside an unavailable check (sent back);
- fingerprint skip after a pass, no skip after a failure or a partial run, skip after a prose-only commit on a checked branch, a run after a further code edit;
- a guard failure followed by a typecheck timeout (sent back);
- send-back counting from continuation records, stopping at three, ignoring quoted markers; an unreadable transcript or unknown record shape, the deadline, and a check that cannot start all let the turn end;
- a missing workspace prerequisite (the cycle check's `madge`) is skipped, not failed;
- diagnostics containing `No such file` and `can't open` still send back.

Build-time verification (recorded in the PR): inject a type error, then verify that the real Stop hook gives Claude output it can act on. Verify that the next Stop recovers the send-back count from the actual continuation record. Check what survives a resumed session, a replacement environment included. Show that an unknown remaining allowance never grants another send-back; if the agreed limit cannot be established, revisit the design before any weaker behaviour. Then revert the injected error; a clean branch passes; tracked files and existing edits are untouched after a passing and a failing run; a live Edit-tool attempt and a Write-tool attempt on both protected files are refused in a cloud session.

## Implementation Steps
1. Script and tests. 2. Settings entry and deny rules. 3. Build step for the test. 4. One paragraph in `docs/ai-context/` naming the check and how to read the trial. 5. PR, standard loop, internal tier.

## Risks and Mitigations
- A wrong stand-down rings past an ask. Mitigation: reuse `decide()`, plus tests on every ask shape.
- A loop of send-backs. Mitigation: the three-per-session cap and the fingerprint.
- Typecheck slower in a busy container. Mitigation: the 150 s deadline fails open.

## Questions for David
- **Q3** — answered by David 2026-12-19: 1. The deny rules apply wherever the project settings load.

## Definition of Done
Merged on a reviewed head with green CI. The build-time verifications are recorded in the PR. The trial read is named on KITT #370 as *next*.
