# Community and Engagement

> Reactions, comments, and the activity feed — how
> people react to content and see the status of their own contributions.
> **Not the fact moderation pipeline** (triage → enrich → activate) — see
> [`2-content-lifecycle.md`](../manual/2-content-lifecycle.md) and
> [`moderation-workflow.md`](./moderation-workflow.md) for that; comments
> have their own, much simpler moderation queue, documented here. Primary
> code: `artifacts/api-server/src/lib/reactions.ts` and
> `artifacts/api-server/src/routes/reactions.ts` (reactions on every kind of
> item), `artifacts/api-server/src/routes/facts.ts` (comment create/list),
> `artifacts/api-server/src/routes/activity.ts` and `artifacts/api-server/src/lib/activity.ts` (activity
> feed), `artifacts/api-server/src/routes/admin.ts`
> (comment moderation queue).

## Reactions

One mechanism for every kind of item: a fact, a meme, an Overhype or a
comment (Issue #1625; migrations 0199, 0223 and 0225). The old thumbs
rating and the meme/comment hearts are gone; there is one write route,
`PUT /reactions/:targetType/:targetId` (`routes/reactions.ts`), body
`{ reaction, on }`.

- **A person may hold several reactions on an item.** Any of the five
  counted ones (👍 🔥 😂 ❤️ 🤯) together, or the small uncounted 👎 alone.
  The vocabulary and 👎's exclusivity are CHECK constraints on the row
  (`lib/db/src/schema/reactions.ts`); the client and server each apply the
  same `nextSet` rule (`artifacts/api-server/src/lib/reactions.ts` and
  `components/reactions/ReactionRow.tsx`).
- **One row per person per item, holding the set** (`reaction_types`, a
  varchar array), under the unique `(user_id, target_type, target_id)`
  index. A row whose set empties is deleted; a row that changes keeps its
  id, which is the Liked list's place. One row per emoji was rejected:
  with one row per person, every "count a person once" rule (Wilson, the
  top sorts, heat, Liked, a departed member's nameless row) is a row count
  the unique index already holds.
- **Shown numbers count emotions; rankings count people.** Each emoji's
  count, an item's total and a creator's "reactions received" add up the
  reactions in every set. What ranks counts rows: a fact's `upvotes` (rows
  holding any of the five) and `downvotes` (rows holding 👎), from which
  `score` and `wilson_score` are computed; a meme's or comment's
  `reaction_people`. An Overhype stores no people count, since nothing
  ranks it.
- **Counts are recomputed in the write's own transaction.**
  `toggleReaction` locks the target, changes the row, credits the fact's
  heat for a counted reaction on a fact, meme or Overhype (heat's unique
  index keeps that to one credit per person per item; 👎 and comment
  reactions heat nothing), then `refreshTargetCounts` recounts from the
  rows. It returns the person's whole resulting set, so any write corrects a
  stale client.
- **Only a viewable item takes a reaction.** `canReactTo` applies the same
  rule as the item's own page; anything else answers 404, exactly like a
  missing item, so an id guess learns nothing.

**Ranks on the Facts page** are a total order (`row_number()`) over the
tab's key (Wilson, which counts people, on G.O.A.T; decayed heat first on Hot
Now), older fact first on a tie: the rule's one home is
[`public-site-and-sharing.md`](./public-site-and-sharing.md#the-facts-page),
*Rank is the fact's*.

**The legacy `ratings` table is gone.** Migration 0035 copied its rows into
the polymorphic `reactions` table; the dead table went in launch Phase 4,
removal 11 (migration 0110; ledger [`docs/retired/README.md`](../retired/README.md)).

## Comments

**Create:** `POST /facts/:factId/comments` (`routes/facts.ts:374-433`, auth
required). Body requires `text` and a `captchaToken`
(`AddCommentBody`, `lib/api-zod/src/generated/api.ts`).

**CAPTCHA is required by default**, verified via `verifyCaptcha()`
(`facts.ts:397-402`) — bypassed only for accounts the grid gives the
`comment_captcha_bypass` feature (`facts.ts:395`; Legendary and admin, and it
honours "view as user"). **Posting is rate-limited per account**: 5 comments in
10 minutes and 30 a day, admins exempt (`COMMENT_LIMITS`, `facts.ts:302-306`,
checked at `facts.ts:404-416`).

**Where a new comment starts is decided by the comment lifecycle**
(`artifacts/api-server/src/lib/comments/lifecycle.ts`, `startingState`,
`postComment`), the one module that changes a comment's state and its fact's
`comment_count`. An admin's comment posts at once. A member with fewer than
`TRUST_THRESHOLD` (3) comments a person approved (`approval = 'human'`) is
held as `pending` with `holdReason: "new_member"`: **a new member's comments
are held for an admin** (David, 2026-12-03, Issue #1488). A trusted member's
comment is screened by `artifacts/api-server/src/lib/comments/screening.ts` (`assessComment`, an AI
call with an 8-second budget): it posts at once (`approval = 'screened'`)
only on a `publish` verdict, and is held (`screen_held`) when the screen holds
it, or held as `screen_unavailable` when it cannot answer — a timeout, a
refusal, malformed output or an outage. The screen holds; it never rejects,
and only the lifecycle acts on its verdict. For a new member's held comment a
suggestion is recorded later (`recordSuggestion`) for the admin to read; it
changes nothing. Trust is derived, never stored: a comment the screen let
through does not count toward it. The response carries `status:
"published" | "held"`, `pending` and `holdReason` so the client can show a
waiting state at once (`facts.ts:421-432`). A comment that becomes visible
tells the fact's submitter once, through the Activity feed.

**Authorship is a real account, or a former member.** `authorId` is
hard-set from `req.user.id` on the one and only comment-insert route. Since
launch Phase 5 one path nulls it: when a member deletes their own account,
the purge keeps their comments with `author_id` null and
`author_deleted_at` set, and the comment shows "Former member" (an admin's
removal deletes the comments instead;
[`accounts-and-auth.md`](./accounts-and-auth.md#account-deletion)). A null
author with no marker comes from no live path; the admin UI still renders
"Anonymous" for one defensively.

**List:** `GET /facts/:factId/comments` (`facts.ts:308-372`) returns the
comments `commentVisible()` accepts (`artifacts/api-server/src/lib/comments/visibility.ts`:
`status = 'approved'` and not hidden by a report), and, on the first page, the
viewer's own comments still waiting, marked as waiting and never counted in
`total`. `sort` is `"top"` (default,
`desc(reactionPeople), desc(createdAt)`: the people who reacted) or `"new"`. Standard limit/offset
pagination.

**A member can delete their own comment, for everyone**: `DELETE /comments/:id`
(`facts.ts:435-445`, `deleteComment` with the author's id) removes it and its
reactions, not reversibly; someone else's comment answers like a missing one.
There is still no edit.

**Comment moderation is a person's decision on every held comment; the AI
screen only holds, never rejects.** `GET /admin/comments/pending`
(`routes/admin.ts:1176`) feeds the moderation queue with each held comment's
`holdReason` and the screen's `aiSuggestion` and `aiReason`, plus the
`trustThreshold`; `/admin/comments/pending/count` is the nav badge (`admin.ts:1217`).
`POST /admin/comments/:id/approve` (`admin.ts:1226`, `approveComment`) makes
it visible, records `approval: 'human'` with the admin and the time (so it
counts toward its author's trust) and notifies the author through the
Activity feed; `POST /admin/comments/:id/reject` (`admin.ts:1237`,
`rejectComment`) hides it with an optional note to the author; and
`DELETE /admin/comments/:id` (`admin.ts:1251`) deletes it with its reactions.
The `flagged` column and the "Flagged" admin list are gone. **A member can
report a comment** through the one reports route, `POST /reports` (`comment`
is one of the report target kinds, `lib/db/src/schema/reports.ts:14`); a
reported comment hides after three distinct members report it, or when David
confirms a report (`artifacts/api-server/src/lib/comments/visibility.ts`, `artifacts/api-server/src/lib/reports/`).

**`moderateComment`, the earlier LLM detector in `routes/ai.ts`, no longer
exists**; `artifacts/api-server/src/lib/comments/screening.ts` replaced it (its header says so). It had
flagged a comment and moved the fact's count itself.
`checkDuplicateInternal`, once imported beside it in `facts.ts`, is not a
comments concern (its callers are the `/ai/check-duplicate` submit-page
preview and the review duplicate verdict in `routes/reviews.ts`).

## Activity feed

`GET /activity-feed` and `POST /activity-feed/mark-read` live in
`routes/activity.ts` (moved out of `reviews.ts` in launch Phase 17, plan 1,
increment 6). Both require a session and read only the caller's entries.

**An entry is an occurrence, not a sentence.** `artifacts/api-server/src/lib/activity.ts` is the one
writer (its insert, `recordActivity`, lives alone in `artifacts/api-server/src/lib/activityRecord.ts` so moderation's item status writer can call it without an import cycle): `recordActivity` inserts `{user, kind, event_key, metadata}` and a
second delivery of the same `event_key` writes nothing (partial unique index
`uq_activity_feed_occurrence`, migration 0232). Nothing is worded at write
time (`message` is null on new rows); `artifacts/api-server/src/lib/activityFormat.ts` words each
entry when the feed is read, and the filter matches exactly those words. A
row written before 0232 keeps its stored message.

**Who is told what (increment 6a):**
- the submitter, when their fact is approved or rejected (after commit);
- a comment's author, when it is approved or rejected, and the fact's
  submitter, when someone else's comment on it becomes visible (in the
  comment's transaction, `artifacts/api-server/src/lib/comments/lifecycle.ts`);
- a member who reports, when the report is received and when it closes
  (`artifacts/api-server/src/lib/reports/intake.ts`, `artifacts/api-server/src/lib/reports/actions.ts` `close()`), never what
  was done to whom;
- an item's owner, when someone else adds a counted reaction
  (`recordReaction`: one entry per item per UTC day, distinct people
  counted, unread again only when the count grows; reactor ids stay in
  metadata and never leave the server; 👎 and comment reactions write
  nothing);
- a fact's submitter, when someone else's meme from it goes public
  (`recordMadeFromFact`, at creation or on a switch to public, once per
  meme).

**Hidden, removed, back on the site (increment 6b).** Written by the item
status record's own writer, `settleItemStatus` in
`artifacts/api-server/src/lib/itemStatus.ts`, in the moderation transaction
that changed the item, so every hiding, removing and restoring path
(restrictions placed and lifted, report decisions, takedowns, a fact
deactivated or reactivated) tells through one place. The occurrence is the
status record's stretch, from when the public item was first hidden
(`recorded_at`) to when the complete access rule shows it again:
- the owner of a public fact, meme or Overhype: `content_hidden` (with the
  earliest hold's report category) or `content_removed` (an upheld report's
  category; a takedown or a deactivated fact carries none: an admin's note
  is never the reason; it links to Library, since a removed item cannot be
  opened), then `content_restored` when it is visible again;
- an Overhype's owner, when its fact is taken off the site (deactivated, or
  held by a report) while the Overhype was public: `overhype_fact_off`, and
  `overhype_fact_back` when the Overhype is public again (Amendment 1, D).

On a record that already exists, a picture decision is told when the
classification changes to it, or when the stretch has so far told only
`overhype_fact_off`: an Overhype its owner kept when its fact went off is then
told `content_hidden` or `content_removed` (a takedown, an upheld report).
What the stretch told is read from its own entries, never from the record's
classification, and records from before 6b get no late entry.

Overlapping holds tell once and "back" only when nothing hides the item;
a second hiding is a new stretch and tells again. "Back" follows the entry
its stretch wrote, so nothing is told for a private or never-public item,
the owner's own delete or restore, or a child-safety matter (a
`child_safety` cause or a report about a minor), whose uploader is never
told, as with the owner's report email. An Overhype inherits its fact's
child-safety matter: while one holds the fact, no entry is written for any
of its Overhypes, whoever owns them and on every branch, a takedown
included (David, Q95: 1 on Issue #1566: owners other than the fact's
submitter are not told the fact went off either; `decisions.md`, 2026-12-15).

**Credits, Overhypes and membership (increment 6c): the recurring pass.**
These events happen inside payment or rendering transactions, which never
gain an Activity write, so `runActivityPass`
(`artifacts/api-server/src/lib/activityPass.ts`, every five minutes,
recurring task `activity_pass`) reads them from the permanent record after
commit:
- **credits added / taken back** (`credits_arrived`, `credits_taken_back`):
  the member statement's own lines (`memberCreditStatement`: its grouping,
  its Stripe-mode visibility, its cover lines), keyed
  `credits:<line kind>:<line id>`, worded with the history's words
  (`creditLineWords`, its facts resolved from that line id when the feed is
  read, so an older entry catches up when its purchase is filled in; Issue
  #1921) and opening `/profile#membership`. An Overhype's
  spend-and-return line is not one of them;
- **a removed Overhype's returned credit**: its `picture_removed_return`
  line, as `credits_arrived` with that line kind and the attempt id (so it
  names the picture after the purge), worded "We removed your Overhype and
  returned the 1 credit it cost." and opening Library (Amendment 1, D);
- **Overhype ready** (`overhype_finished`, key `overhype:finished:<attempt>`):
  the delivery (`member_delivered_at`); one that arrived removed under a
  decided report is not announced, its returned credit is;
- **Overhype didn't finish** (`overhype_failed`): the settlement's
  `picture_return` rows, one entry per picture, opening the fact;
- **made from your fact, for an Overhype**: only a delivery the settlement
  record says was public (`member_delivered_public`) and that is still
  public when the pass reads it, by someone other than the fact's
  submitter (`recordMadeFromFact`, key `made:overhype:<id>`);
- **membership** (`membership:<history id>`): started
  (`subscription_activated`, `lifetime_purchase`, `admin_grant`), renewed
  (an `invoice_paid` after the same subscription's first), set to end
  (`subscription_set_to_end`), ending undone (`subscription_end_undone`),
  ended (`subscription_cancelled`, `admin_revoke`). The two new events are
  written by `applySubscription` in `artifacts/api-server/src/lib/membershipRefresh.ts`
  when a running subscription's stored cancel-at-period-end flag changes,
  so a replay writes nothing. A `refund` row is not "ended" (a subscription
  invoice's refund is recorded the same way and ends nothing), and nor are
  disputes, or a membership that lapses with no history row. Each event is
  a fact about one source, written whether or not the member's Legendary
  access as a whole changed, so an entry is worded about that source ("Your
  Legendary subscription ended", "Your complimentary Legendary ended"),
  never as the member gaining or losing Legendary: another source can still
  hold it (PR #1902 round 1).

Two running-state rows in `admin_config` drive the pass (the plan adds no
table for increment 6; registered in `LATER_RUNNING_STATE_KEYS`, refused by
the generic setting route): `activity_pass_since`, the cutoff, set once at
the release's first run and never moved, and `activity_pass_scanned_to`,
the watermark. Each run reads from the later of the cutoff and the
watermark less an hour's overlap, up to its own start, and moves the
watermark only after the whole span is written. Every entry has its
occurrence identity, so a span read twice writes nothing twice, an
interrupted run's entries are written by the next, and nothing from before
the first run is reported. Migration 0233 only indexes the three span
columns: `credit_ledger.created_at`,
`image_prompt_attempts.member_delivered_at` and
`membership_history.created_at`.

**Retired kinds.** `review_submitted`, `comment_posted` and `vote_cast` (the
member's own just-done actions) are no longer written, and existing rows are
excluded from the list, its total and the unread count
(`RETIRED_ACTIVITY_KINDS`). No Activity write runs inside a rendering or
payment transaction, and nothing reads an entry to decide anything.

**Pagination is real, page-based**, `{entries, total, unread, page,
limit}`, default limit 20, max 50; with a filter the server words and
matches every entry before paging.

## Files to inspect before community/engagement work

- `artifacts/api-server/src/lib/reactions.ts` — `computeWilsonScore`,
  `nextSet`, `refreshTargetCounts`, `toggleReaction`: the one reactions
  mechanism; `routes/reactions.ts` — its one write route and `canReactTo`.
- `artifacts/api-server/src/routes/facts.ts` — comment create/list/delete.
- `artifacts/api-server/src/lib/comments/` — `lifecycle.ts` (every change to a
  comment's state), `screening.ts` (the AI screen), `visibility.ts` (what is
  publicly visible).
- `artifacts/api-server/src/routes/activity.ts` — activity feed routes.
- `artifacts/api-server/src/routes/admin.ts` — comment
  approve/reject/delete and the pending queue.
- `artifacts/api-server/src/lib/activity.ts` — the one writer
  (`recordActivity`, `recordReaction`, `recordMadeFromFact`);
  `artifacts/api-server/src/lib/activityPass.ts` — the recurring pass;
  `artifacts/api-server/src/lib/activityFormat.ts` — the one formatter.
- `lib/db/src/schema/reactions.ts` — the polymorphic table.
- Frontend: `components/reactions/ReactionRow.tsx` (the full reaction row
  on every kind of item), `components/facts/FactActionCluster.tsx`,
  `components/comments/FactComments.tsx`, `pages/ActivityFeed.tsx`, and
  the comment panel in `pages/admin/moderation.tsx` (the orphaned
  `pages/admin/comments.tsx` went in launch Phase 4, removal 7).
- Tests: `__tests__/routes.reactions.test.ts` (the write route),
  `migration0199`/`0223`/`0225` tests (the row's history),
  `__tests__/comments.phase9.test.ts` (comment creation, a held comment
  shown only to its author, the rate limit, an author deleting their own),
  `__tests__/routes.facts.test.ts` (comment listing),
  `__tests__/activity.test.ts`, `__tests__/routes.reviews.test.ts`
  (activity feed).
- For fact-submission moderation (a different, AI-assisted pipeline
  comments don't share): [`2-content-lifecycle.md`](../manual/2-content-lifecycle.md),
  [`moderation-workflow.md`](./moderation-workflow.md).
- For what `wilsonScore` is used for downstream (search, leaderboard,
  hero): [`public-site-and-sharing.md`](./public-site-and-sharing.md).
