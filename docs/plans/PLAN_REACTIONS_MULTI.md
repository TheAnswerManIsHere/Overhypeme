# Plan — Issue #1625: several reactions per person, 👎 exclusive, the full row everywhere

Workstream: #1625

## Summary for David

1. **Problem.** A member can hold only one reaction on an item, and on a fact's meme gallery, the Library's meme grid and comments the row is hidden behind a single emoji and a number.
2. **What you get.**
   - Each of 👍 🔥 😂 ❤️ 🤯 is its own switch: tap to add it, tap again to remove it, and the others stay as they were.
   - 👎 is exclusive: choosing it removes your other reactions on that item, and choosing any of the five removes your 👎.
   - Every number you see counts emotions: an emoji's count is how many people chose it, and an item's total (and a creator's "reactions received") is the sum of those.
   - Rankings count a person once per item however many emoji they chose: Top Facts, the "top" order of a fact's memes and comments, and heat.
   - The full row shows directly on gallery memes, Library memes and comments. On a narrow card it wraps onto a second line.
   - A fact you reacted to appears once in Liked and keeps its place when you add another emoji.
3. **What it leaves out.** Reactions on video; the Phase 17 polish pass; new emoji. Collapsed phone fact cards keep their one total and their expand behaviour, as you chose in #1616 (Q9 there); the reactions inside the expanded card get the new toggles.
4. **Questions for David.** None.
5. **How you'll check it.** Automated checks prove the independent toggles, exclusive 👎, choices kept after a reload, correct counts and rankings, and one stable entry per fact in Liked. You judge whether the full rows are clear and comfortable on your phone: on a fact's gallery, on comments, and in the Library beside its other controls.
6. **Costs and risks that are yours.** One, already covered by the standing rule that data is test data until the seed: if production is published while its previous version is still taking reactions, some test reactions made in that window can be miscounted or lost; the fix is a recount or the planned production reset. It ships in two steps: everything you can see in the first; the second only removes a leftover database column, before the seed.

## Problem

`reactions` holds one row per person per item with one `reaction_type`
(`UQ_reactions_user_target`), the API carries one `viewerReaction`, and
`ReactionRow` has a `compact` form used at four call sites
(`FactDetail.tsx` gallery, `Library.tsx` meme grid, `FactComments.tsx` twice).
David, UAT of PR #1509, T2: "The gallery only shows the thumbs up. Any place in
the system where there is currently a thumbs up should have all reactions. Do
we want to allow a user to tap on multiple reactions?"

## Direction

Phase 6's loop (react → heat → share), `PLAN_PHASE6_THE_LOOP.md`. This
increment makes a person's reaction a set of emotions rather than one choice,
and makes the row visible wherever an item takes reactions.

## Product Intent

1. A member may hold several of the five counted reactions on one item; each toggles independently (Q8).
2. 👎 is exclusive both ways (Q9).
3. Each emoji's count is the number of people who chose it (Q8).
4. Every displayed reaction number counts emotions: an emoji's count, an item's total, a creator's "reactions received" are sums of the five counts.
5. Anything that ranks or heats counts a person once per item: Wilson up (a person holding any of the five) and down (a person holding 👎), the "top" sorts of a fact's memes and comments, heat credit.
6. The full row replaces the compact button at its four call sites.

## Must Not Change

- Who may react: verified members, only on items they may view; an unviewable item answers like a missing one.
- Heat: one reaction credit per person per item, none from 👎 or a comment reaction; constants and decay.
- The 👎 count never reaches a non-admin client.
- Stored counts equal a recount from the rows, under concurrent writers.
- A departed member's reactions keep counting namelessly, each emotion counted and the person counted once for ranking, through any later recount; two departed people stay two; an admin removal deletes and recounts.
- Signed out or unverified, a tap leads to sign-in; a failed write restores the previous state and says so.
- Liked lists a fact once, pages and counts facts, and a fact keeps its place when the member adds an emotion.

## Settled Decisions

- **Q8, Q9** (David, 2026-12-05, #1625). They replace Phase 6's "one switchable reaction per person per item"; recorded in `decisions.md` in increment 1.
- **A person's opinion of an item stays one row; the row holds a set.** `reactions` keeps `UQ_reactions_user_target` and gains `reaction_types` (an array of the six values). Reason: every "count a person once" quantity in the intent (Wilson, top sorts, heat, Liked, a departed member) is then a count of rows, which the existing unique index and the existing deletion code (`accountDeletion.ts:690-691`, `user_id` set null on the one row) already guarantee. One row per emoji was the alternative: it needs a grouping key that survives account deletion, a distinct-count in every ranking recount, and a regrouped Liked pagination — three mechanisms that each restate "one person" by convention. Scope concerns C1 and C3 are met by construction rather than by new machinery.
- **Exclusivity and vocabulary are constraints, not conventions.** CHECKs on `reaction_types`: every element is one of the six; a set containing `dislike` contains nothing else.
- **An empty set is inert, not forbidden.** Every count is a membership test on the set, so a row with an empty set contributes nowhere; the writer deletes a row whose set becomes empty. No non-empty CHECK: Replit's publish adds the column with its default before the migration's backfill runs and validates constraints then (`migrations-and-backfills.md`, *How a database receives a change*), so such a check would fail the publish — the reason 0199 gave for omitting its own.
- **Expand now, contract later.** Increment 1 adds `reaction_types` and leaves `reaction_type` in place, nullable and unread. Increment 2 drops it. Reason: Replit's publish applies the schema diff before the runner backfills, so dropping the old column in the release that adds the new one would discard production's reactions at publish.
- **Two stored numbers per ranked target.** `reaction_total` stays the sum of the five counts (displayed). Memes and comments gain `reaction_people` (rows holding any of the five), which the "top" sorts read. Facts: `upvotes` becomes people holding any of the five, `downvotes` people holding 👎; `score` and `wilson_score` derive from them; `computeWilsonScore` unchanged. Overhypes gain no people count: nothing ranks them (`git grep -n "reactionTotal\|reaction_total" -- artifacts/api-server/src/lib/overhypes.ts artifacts/api-server/src/routes/overhypes.ts` printed nothing).
- **Affected-surface inventory** (run 2026-12-07 at `44a914c`, `git grep -l` over `artifacts/api-server/src artifacts/overhype-me/src lib/db/src lib/api-spec`, tests and generated files excluded):
  - `reactionsTable`: `contentPurger.ts`, `accountDeletion.ts`, `comments/lifecycle.ts`, `myLiked.ts`, `reactions.ts`, `reports/childSafetyDisposal.ts`, `routes/users.ts`, `testing/legacyFixture/allowlist.ts`, `schema/reactions.ts`.
  - `reaction_type` readers outside the library and schema: `myLiked.ts:29`, `routes/users.ts:125`, `legacyFixture/allowlist.ts:527`.
  - `viewerReaction`: `lib/reactions.ts`, routes `facts`, `memes`, `overhypes`, `reactions`, `users`; client `pictureApi.ts`, `FactActionCluster.tsx`, `FactComments.tsx`, `ReactionRow.tsx`, `FactDetail.tsx`, `Library.tsx`, `MemePage.tsx`, `OverhypePage.tsx`; `openapi.yaml`.
  - `upvotes` readers: `creators.ts`, `factSheet.ts`, `routes/admin.ts`, admin `FactSheet.tsx`, `factSheetView.ts`, `pages/admin/facts.tsx`.
  - `reactionTotal` as a sort key: `routes/memes.ts:352`, `routes/facts.ts:307`.
  - Prose stating one reaction per person: `docs/manual/help/facts.md:20` (and its generated member-help copies), `docs/ai-context/glossary.md:1031`, `docs/ai-context/launch-definition.md:75`, `docs/ai-context/launch-feature-inventory.md:167`.
- Now / next / never: as the scope — now is this plan; next is Phase 17 (#1566) and reactions on video; never is anonymous reactions, a public 👎 count, more than six values.
- Ceremony: feature-building, production phase, migration review. The build starts after Phase 13 increment 6's migration (#1507) merges, and takes the next free migration number then.

## Source-of-Truth Analysis

The `reactions` rows remain the one truth; every stored number on a target is
derived from them in the write's transaction by `refreshTargetCounts`, the one
recount. During increment 1 `reaction_type` still exists; nothing reads it
after the backfill, and the backfill is its only reader.

## Proposed Design

**Write.** `PUT /reactions/{targetType}/{targetId}` takes `{ reaction, on }`:
turn one of the six on or off for the caller. It replaces the set-or-clear
body; the `null` clear is removed with it (deprecated means removed). Under
the target lock, as today: turning on one of the five adds it and removes
`dislike`; turning on `dislike` replaces the set with it; turning off removes
the value; an empty result deletes the row. Repeating a request changes
nothing. The response is the five counts, their total, and the caller's whole
resulting set, so a client holding a stale picture is corrected by any write.

**Heat.** Turning on one of the five on a fact, meme or Overhype calls
`creditHeat` as today; its unique index keeps credit at once per person per
item, so a second emotion credits nothing.

**Recount.** `refreshTargetCounts` derives, from membership tests over the
target's rows: the five per-emoji counts; their sum; the number of rows
holding any of the five; the number holding `dislike`. It writes them as
Settled Decisions names. Null-`user_id` rows are rows like any other.

**Read.** Every item response's `viewerReaction` becomes `viewerReactions`, an
array (empty when signed out or none). `reactionCounts` and `reactionTotal`
keep their names and their displayed meaning. The creator header's fact tally
sums `reaction_counts` instead of `upvotes`, so "reactions received" stays one
unit. The two Liked readers filter on "the set holds any of the five"; their
paging by row id is unchanged, which is what keeps a fact's place.

**Admin.** The fact sheet and admin facts list show `upvotes`/`downvotes`,
which now mean people; any label that calls them reaction counts is corrected.
The member sheet's `reactions` number counts rows, so it reads "items reacted
to"; its label is checked the same way.

**Client.** `ReactionRow` holds a set. A tap applies the same rule as the
server optimistically; on failure the whole previous set and counts return and
the existing message shows. One write in flight per item, as today. The
`compact` prop and its popover are deleted; the four call sites render the row
at the small size. A tap on the row never activates the card or link around
it. The row wraps rather than overflowing its container at 360px.

**Docs.** `decisions.md` records Q8/Q9 superseding the Phase 6 decision;
`glossary.md`, `docs/manual/help/facts.md` (and the generated help),
`launch-definition.md` and `launch-feature-inventory.md` state the new rule.
Merged migrations and historical plans keep their wording.

## Data Model and Migration Impact

**Increment 1 migration (expand).**

- `reactions.reaction_types varchar(16)[] NOT NULL DEFAULT '{}'`; the two CHECKs above, which the default and every backfilled row satisfy.
- `reactions.reaction_type` drops NOT NULL; nothing else about it changes.
- `memes.reaction_people`, `comments.reaction_people integer NOT NULL DEFAULT 0`; the memes sort index follows the column the sort reads.
- Backfill: rows with an empty set and a non-null `reaction_type` take the one-element set. Then rows whose set is empty are deleted. Then every target is recounted by the recount's own definition.
- Every DDL step finds its work done and skips (Replit may have applied it first); the data steps run regardless.

| Row state | Outcome | Counted in a NOTICE |
|---|---|---|
| old: `reaction_type` set, set empty | converted to a one-element set | yes |
| new: set non-empty (a re-run, or written by the new release) | untouched | — |
| null `user_id`, old | converted like any other; still one person | in the same count |
| empty set and null `reaction_type` | deleted | yes; expected zero |
| written by the previous release after this migration ran (a rollout overlap): an insert has `reaction_type` and an empty set; an update of a converted row changes `reaction_type` and leaves the set; its recount reads `reaction_type` | **not repaired by this migration** (the runner skips a recorded file); see *Overlap* below | — |
| a target with no rows | counts zero | — |
| re-run | no row changes; recount writes the same values | counts print zero |

After the backfill, `upvotes`, `reaction_total` and `reaction_people` equal
what they were (one row per person held one value), so no ranking moves at
migration time.

**Overlap (accepted, pre-seed).** While the previous release still serves,
its writes and recounts use `reaction_type`, so rows and stored counts it
touches can disagree with the sets. No mixed-version compatibility is built:
the policy binds from Seed (`migrations-and-backfills.md`, *When it binds*)
and the data is test data until then. Recovery, when wanted, is by hand once
the old release has stopped: re-run the backfill statement and the recount, or
the production reset (`production-reset.md`).

**Rollback** (by hand; no down step): `reaction_type` = the set's first
element, then the old recount over every target. A person holding several
keeps one; stated in the migration.

**Increment 2 migration (contract).** Removes `reaction_type` from the Drizzle
declaration and drops the column. It ships only after production has booted a
release containing increment 1 (read from production's migration ledger
through the connector) or production has been reset
(`production-reset.md`), and **before Seed**. Until then it is an entry in
`docs/engineering/deferred-work.md` and a line on #1625's Phases checklist.
If it would land after Seed, that condition is not enough — increment 1's
declaration of the column is itself a use — and the release sequence is
re-planned under the migration policy then.

## Admin/User UX Impact

- Each chip is a toggle with `aria-pressed`; several may be pressed. 👎 pressed means none of the five is.
- Signed out or unverified: counts show, a tap leads to sign-in. Read-only mode: paused as today.
- Failure: the previous set and counts return, with the existing toast.
- Gallery and Library cards: the row sits where the compact button sat and may wrap to two lines on a phone.

## Security, Permissions, and Validation

Unchanged gates: authenticated, verified-actor, `canReactTo`. The body is
validated by the generated schema (`reaction` one of six, `on` boolean). The
response never carries the 👎 count.

## Testing Plan

Runners per `docs/tests/TESTING.md`: the API integration suite, the frontend
suite, the migration test beside `migration0199.reactionsRow.test.ts`, E2E
smoke.

Invariants proved, each with its negative:

- **Emotions and people are different numbers.** One person with five emoji: five counts of one, total five, one up, one heat credit. Two people with one each outrank them in both "top" sorts and in Wilson's up.
- **Exclusivity, both ways, and at the constraint.** A direct insert of `dislike` beside another value is refused by the database.
- **Idempotent toggles**, and a stale client: turning on B while holding A (unknown to the client) returns both.
- **Stored equals recount** under concurrent toggles by different people and by one person on one item.
- **Departure.** A member with several emoji deletes their account: each emoji still counted, one up, through a later recount; two such members are two. Admin removal deletes and recounts.
- **Liked.** One entry per fact across pages; count equals facts; adding an emoji does not move it; 👎-only is absent.
- **Privacy of 👎.** No non-admin response carries its count.
- **Migration.** The row-state table above, a re-run, and equality of every stored number before and after.
- **Client.** Optimistic toggle and exclusivity; restore on failure; no card activation from a tap on the row; no `compact` form remains.
- `capture` steps: the row on a gallery card, a Library card and a comment at phone and desktop width.

UAT (judgement only): whether the full row is clear and comfortable on
David's phone on a gallery card, a comment, and a Library card beside its
other controls. Everything else in Summary item 5 is a machine check above.

## Implementation Steps

Increment 1, one PR: migration and schema; recount and write path; API spec
and codegen; readers (viewer sets, Liked, creator tally, sorts); client row
and four call sites; admin labels; docs and `decisions.md`.
Increment 2, one PR: the contract migration, when its condition holds.

## Risks and Mitigations

- **The previous release writing during a rollout** can leave rows and counts that disagree with the sets (*Overlap*). Pre-seed test data; recovered by hand or by the reset.
- **Increment 2 forgotten.** The column is unread and harmless; the deferred-work entry and the Phases checklist carry it.
- **The row crowds a small card.** Wrapping is specified; David judges it at UAT, and Phase 17 owns further polish.

## Questions for David

None. Q10 (whether collapsed fact cards should show five counts) was drafted in v1 and is answered by an existing decision, so it is not asked: #1616 Q9:1 chose collapsed phone cards showing the reaction total and expanding to the full card (`PLAN_FACTS_PAGE_FOUR_TABS.md`, *Increment 3 — the phone layout*). The expanded card's row gets the new toggles like every other row.

## Definition of Done

- The Testing Plan's invariants pass in CI.
- On the dev site a member can hold several emoji on a fact, a gallery meme, a Library meme, an Overhype and a comment, with 👎 exclusive, and the choices survive a reload.
- No `viewerReaction` (singular) and no `compact` reaction form remains in code, and no current guidance (help, glossary, launch definition and inventory) states one reaction per person (`git grep`; merged migrations and historical plans excluded).
- `decisions.md` carries the supersession; #1566 has been told.
- Increment 2 is merged, or recorded as deferred with its condition.
