# Doc currency: the weekly pass that keeps the agent docs current and audits every page

Run at **every** `/maintenance` invocation. The `CLAUDE.md` overlay requires it
(#1933, Phase 3; plan
[`PLAN_DOCS_STAY_CURRENT.md`](../plans/PLAN_DOCS_STAY_CURRENT.md),
*Phase 3 — the worklist and the audit*). This is the backstop. The primary
protection is the per-PR checks: `check:doc-regions`, `check:doc-anchors` and
`check:doc-coverage` block a pull request that breaks member help, admin help or
legal. Agent-facing docs don't block a pull request. They go onto the worklist
this pass works, and this pass also reads a few pages from all four trees cold,
looking for drift that no declaration could catch.

**It is independent of step 6a's Type 2 harvest.** That harvest is deferred to
Seed (`deferred-work.md`) and keeps its own window. This pass runs whether the
harvest runs, is deferred or has nothing to harvest. Its changes ride the same
maintenance docs PR (`docs(maintenance): …`), and it neither clears nor advances
the harvest's window. The harvest's window boundary is that PR's merge, which the
maintenance skill already records. Nothing here moves it or stands in for a
harvest.

What the metadata means is [`docs/doc-coverage/README.md`](../doc-coverage/README.md).

## 1. Work the worklist

```
pnpm --filter @workspace/overhype-me run check:doc-coverage -- --worklist
```

The output lists every agent document, or agent-document section, whose
declared code or own text has changed since it was last confirmed. It also lists
any whose sources no longer resolve. The list is computed from the code as it
stands against `coverage.lock.json`, so an omitted week loses nothing: items wait
until they are confirmed. Each changed source shows the commit it was last
confirmed at, with the `git diff` that shows what changed since.

For each item:

1. **Read the change against the document.** Use the item's `git diff`, not a
   cold re-read of the whole document. The question is whether anything the
   document says about that code is now false, missing or misleading. A large
   item (many sources, or a long document) can go to a bounded Sonnet subagent
   with the document, the diff and that question. Its findings are judged in the
   main loop, never applied unread.
2. **Correct it** in the maintenance docs PR, if it is wrong. Correct only what
   the change made wrong. Rewording beyond that is out of scope.
3. **Mend the declaration** if a source has gone or been renamed, or if the
   change showed that the document depends on code it does not declare.
4. **Confirm it by name**, after reading:

   ```
   pnpm --filter @workspace/overhype-me run docs:confirm '<doc>' '<doc>#<heading>'
   ```

   There is no wildcard and no "all". A document declared whole is confirmed by
   its own key (`ai-context/email.md`). One declared section by section is
   confirmed by `<doc>#<heading>`. Confirming without reading is the failure this
   pass exists to prevent.

An item can also be cleared earlier: a pull request that corrects an agent
document and confirms it clears that item. The worklist only says what is
still owed.

## 2. Audit three documents cold

```
pnpm --filter @workspace/overhype-me run docs:audit-next
```

This names the next three documents, drawn in turn from the four trees: member
help, admin help, legal, and the agent-facing docs in scope. The position is in
`docs/doc-coverage/audit-rotation.json`. It moves only when a pass completes, so
an omitted week skips nothing.

Each document is one **bounded Sonnet subagent investigation**: stateless,
reading only, announced when it is dispatched. Its brief is the block below,
filled in. **The findings are judged in the main loop**, against the code, before
anything is written.

> **Audit one document against the app, cold.**
> Document: `<path>`. Its screens, for a help page: `<the routes
> memberHelpMap.ts or helpMap.ts sends here>`. Work at commit `<sha>`; the tree
> must be at it.
> Read the document and check its claims against the code yourself. **Do not
> rely on the sources `docs/doc-coverage/coverage.json` declares for it**: part
> of the job is finding code it depends on that it does not declare. For every
> claim that is false, out of date, or names something that no longer exists,
> report: the line, what it says, what the code does (file and line, quoted),
> and the code that should have been declared, if the declarations missed it.
> Report a claim you could not settle as `unable to verify: <what would settle
> it>`. Don't propose rewording beyond the correction. Don't edit any file.
> Return the findings as a list, or "no drift found" with the claims you
> checked.

When the pass is complete, advance the rotation:

```
pnpm --filter @workspace/overhype-me run docs:audit-next -- --advance
```

## 3. Convert every finding

A finding is closed by two things, never by the correction alone:

1. **The correction**, in the maintenance docs PR.
2. **The declaration that would now catch it**: whichever fits.
   - A **derived region**, if the text restates a value the code holds.
   - An **anchor entry**, if it names something on a screen.
   - A **coverage source**, if the document depends on code it does not declare:
     a file, a directory, `file#Symbol` or `file#METHOD /path`.

   Then the section is confirmed.

**A finding that needs a code or check change** goes to an issue labelled
`doc-drift`: for example, a value with no single constant to derive from, or a
control whose wording static inspection cannot reach. It goes through the
normal implementation process, outside the docs PR. It stays open, and every
later report lists it, until its protection lands.

## 4. The report

The maintenance report carries one *Doc currency* block:

- **Worklist:** the number of items worked, and each document corrected, by key.
- **Audited:** the three documents, and the rotation's position after the pass.
- **Drift found:** each finding in one line, with its correction.
- **Declarations added:** derived regions, anchor entries and coverage sources.
- **Open `doc-drift` issues:** every one, by number and title. List them with
  `gh api 'repos/{owner}/{repo}/issues?labels=doc-drift&state=open'`.

A pass with an empty worklist and three clean audits says so in one line each.
That is the expected week.

## Why it is built this way

- **Agent docs are a worklist, not a gate.** They change with almost every
  feature and are read by agents, not members. Blocking every pull request on
  them would turn confirmation into a rubber stamp (#1933's plan, *Product
  Intent* 3).
- **The audit reads cold.** A declaration can only catch drift in code it
  names. Reading a page against the app finds the dependency nobody declared.
  Each finding becomes a declaration, so the same drift is caught at its pull
  request next time.
- **Nothing here judges whether a sentence is true.** The checks only make sure
  someone looked when the code changed. A reader does the rest.
