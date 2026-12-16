# Credit history: every line says exactly what happened (Issue #1921)

## Summary for David

1. **Problem.** Your Hypium history says "Membership credits" or "Overhype" where it should say what happened: which plan, which packs, what you did, and why Hypium was taken back.
2. **What you get.**
   - Every line of the history on Profile reads as approved in Q5. A membership payment names Legendary Monthly or Legendary Annual; packs say how many were bought; an Overhype says what happened to it.
   - Each time Hypium is taken back, the line says whether a refund or a dispute caused that take-back, and "refunded or disputed" when both did or the records can't tell (Q6, Q10).
   - The Activity feed's Hypium entries and the admin member view say the same thing, older entries included, and catch up on their own when an old purchase is filled in.
   - Searching the history finds the new words.
   - Balances, amounts and private payment details don't change.
   - Future-proof, at your request: anything new we sell must come with its own words. The build refuses a new kind of purchase or plan that has no words. A test checks every offer on the price list: an offer whose purchase, take-back and return lines would fall back to generic words can't be merged.
   - Every new purchase records how many packs were bought or which membership plan granted the Hypium. If a payment covers more than one plan, its line says Legendary without choosing one. Older payments get their original details wherever the records establish them; some may stay less specific for good (Q9). Where we can't tell what caused an old take-back, the line says "refunded or disputed". Where we can't establish why Hypium came back, the line describes the return without guessing (Q7).
3. **What it leaves out.** Emails; the redo's line (it comes with the redo); the checkout.
4. **Questions for David.**
   - **Q7:** When Hypium comes back because a refund failed, the line says "Given back because the refund for your payment for <plan or packs> didn't go through". The dispute wording is used only when a dispute closed. When the records can't say why, the line says "We returned Hypium previously taken back for your payment for <plan or packs>". Recommended, as Astra also recommends: otherwise a failed refund would claim a dispute.
   - **Q8:** The two Overhype lines say "returned the 1 Hy it cost" rather than "the Hy it cost", to follow the Hypium rule ("Hy" after a number). Recommended.
   - **Q9:** A membership line whose plan isn't known, or that covers more than one plan, reads "Legendary Hypium from a membership payment", and its take-backs say "your Legendary payment". Recommended: it's true. It changes to Monthly or Annual on its own once the purchase is filled in, but some old payments may stay generic for good.
   - **Q7–Q10: answered yes** (David, 2026-12-15).
   - **Q10:** Q6 applies per take-back. Example: half a payment refunded, then the rest disputed. The first line says "refunded" and the second "disputed", rather than both saying "refunded or disputed". Recommended, as Astra also recommends: it's more exact, and the combined wording stays for any take-back both caused or the records can't attribute.
5. **How you'll check it.** Open your Profile's Hypium history and the Activity feed after a pack purchase, a membership payment, an Overhype and a refund, and read the lines. Search the history for "Legendary Monthly".
6. **Costs and risks that are yours.** A database change, under the migration review: two facts on each purchase, and a record of why Hypium moved. Some older lines stay less specific where the records can't say more. How many is unknown until the fill runs, and the fill reports it. No paid AI runs. Nothing irreversible. The Privacy page's wording doesn't change.

## Problem

David, 2026-12-15 (Issue #1921): "Why are we limiting the line to "Membership credits"? Why not "Legendary Monthly Hypium credits" or "Legendary Annual Hypium credits"? "Overhype" should say "You generated an Overhype". Every transaction should be extremely clear what it was." Today every history line is named by its ledger kind alone (`lib/api-zod/src/creditLedger.ts`, `CREDIT_KIND_WORDS`), so it cannot say which plan, how many packs, or why Hypium moved. Nothing stored per entry carries those facts.

## Direction

David's request on Issue #1921, its bar in his words: "Err on the side of making them clear and obvious what they were." This increment makes every line a member or admin reads about a Hypium movement name what happened, from facts recorded when it happened.

## Product Intent

1. Every line of a member's Hypium history says plainly what happened, naming the plan (Legendary Monthly or Legendary Annual) or the packs, and what the member did, even when the line is long. The words are Q5's, approved as drafted, in Hypium (Phase 17 plan 2, A1):

| When this happens | Words |
|---|---|
| Monthly membership payment | Legendary Monthly Hypium from this month's membership payment |
| Annual membership payment | Legendary Annual Hypium from this year's membership payment |
| Bought packs | You bought 3 Hypium packs (1: "You bought 1 Hypium pack") |
| Made an Overhype | You generated an Overhype |
| Overhype still being made | You started an Overhype; it's still being made |
| Overhype failed | Your Overhype couldn't be made, so we returned the 1 Hy it cost (Q8) |
| Overhype removed | We removed your Overhype and returned the 1 Hy it cost (Q8) |
| Account verified | Free Hypium for verifying your account |
| Support added | Overhype support added Hypium to your account |
| Support removed | Overhype support removed Hypium from your account |
| Refund or dispute | Taken back because your payment for <Legendary Monthly / Legendary Annual / your Hypium packs> was refunded / disputed / refunded or disputed (Q6) |
| Dispute closed | Given back after the dispute on your payment for <plan or packs> was closed |
| Refund failed (Q7) | Given back because the refund for your payment for <plan or packs> didn't go through |
| Given back, cause not on record (Q7) | We returned Hypium previously taken back for your payment for <plan or packs> |
| Paying off a negative balance | Used to pay off a balance that had gone below zero |
| That payment undone | Given back: no longer needed to pay off a balance below zero |

The cover lines use Q5's words in full.
| Membership, plan not known (Q9) | Legendary Hypium from a membership payment (its take-backs and returns say "your Legendary payment") |

2. Q6: 1, applied per take-back (Q10) — each take-back line names the cause that moved that take-back when only one of refund or dispute did, and says "refunded or disputed" when both did or when the records cannot attribute it. It never claims a cause the records do not show.
3. The same words show on the Profile page's Hypium history, in the Activity feed's Hypium added and taken back entries (older entries included), and in the admin member view's Hypium list. The admin list's four bookkeeping kinds get equally plain words, naming the direction of each repayment.
4. Each purchase records which plan or how many packs it was, when its Hypium arrives. Existing purchases are filled in once, from facts that establish it, never guessed.
5. Future-proof (David, 2026-12-15): "as we add new things that can be purchased, the messages are able to reflect the new items … if a new item is added to the price sheet, we can't merge it until we make sure we have an appropriate message." A new kind of purchase or plan cannot build without its words, and an offer on the price list whose lines would read generically cannot merge.

## Must Not Change

- Balances and the ledger: append-only, lots, exactly-once, one writer, mode-following. No ledger row is added, removed or changed by this work, and no amount moves differently.
- Members never see payment ids or any field the member-safe statement schema excludes (refs, notes, actors, lots).
- An Overhype line links to the member's own Overhype and never names the fact (#1491, Q8: 1).
- The history's search matches exactly the words shown, on every page, older lines included.
- The Hypium rule: "Hypium" as a mass noun, "Hy" after a number, "Hypium pack" (Phase 17 plan 2, A1; PR #1925).
- The statement's grouping (an Overhype's spend and return as one line, bookkeeping pairs hidden, a cover line's visible half), running balances and paging.
- The admin view's separate entries per change, its notes and actors.

## Settled Decisions

- Priority now (Q4: 1). Feature work, not a display fix. Q5: 1 and Q6: 1 (David, 2026-12-15). Q7, Q8, Q9 and Q10 answered yes (David, 2026-12-15: "q7 agreed. q8 agreed. q9 agreed. q10 agreed.").
- **New purchasable things carry their words** (David, 2026-12-15). The guard has two layers.
  - **A construct:** what was bought is a closed set — the purchase kinds (`CREDIT_PURCHASE_KINDS`) and, for a membership, its plan — and the words map over that set is total. A kind or plan added without words does not compile, as a ledger kind already does not.
  - **A test over the price list:** for every sellable offer, every line its sale can produce (the grant, a take-back by each cause, each kind of return) has words naming it, not the generic fallback. Until Phase 17 plan 2's catalogue definition exists (B1, increment 2), the list is the offers the grant paths classify today: a pack, Legendary Monthly, Legendary Annual. Whichever of this feature and B1 merges second makes the test enumerate B1's definition, so a new offer there cannot merge without its words. Required CI runs the test. Scope approved 2026-12-15 (Issue #1921 comment of that date).
- Builds after PR #1925 (the Hypium rename) merges: both rewrite `creditLedger.ts`.
- **The words come from one function** in `@workspace/api-zod`, given the line's kind and a small set of facts. All three surfaces call it, and the history's search filters with it. No surface writes its own words (C3).
- **Facts recorded when they happen, never inferred from today's prices or amounts** (C2). The membership period is the one the grant's qualifying invoice line established. The pack count is the verified quantity. The cause of a take-back or release is what changed between the purchase's previous and new reading at that reconciliation (C1).
- **Existing data** (Preflight, claim-oracle rule).
  - **Packs:** purchases made before Phase 17 plan 2's B6 are one pack each. `credits/pack.ts` grants only a session that verifies exactly one pack line, a construct (scope exchange, C2). They are filled locally, in both modes, with no Stripe call. Until filled, a pack purchase reads as one pack on its grant and related lines. The rule is retired only when the old writer is gone and neither mode has an unfilled legacy pack. B6, which sells several packs in one checkout, writes the verified quantity for every new sale.
  - **Membership periods:** a grant whose qualifying lines bill different periods records "mixed", which is distinct from a purchase awaiting examination and is never replaced by a fill. An existing purchase gets a period only when every qualifying line of its original invoice (retrieved by its stored invoice id, paginated as the grant reads it) bills the same one-month or one-year period by `creditPeriodOf`. Otherwise it is "mixed", or stays awaiting if Stripe could not be read. The grant amount is never recalculated.
  - **Causes of existing movements:** a purchase's latest totals alone never identify the cause of an earlier movement (round 1, C1: a half refund, then a full dispute, then a won dispute ends at "refunded only"). An existing movement gets a cause only where the purchase's complete Stripe refund and dispute records allow one possible cause: refunds and never a counting dispute, or the reverse. A refund that later failed counts as a refund ever having happened. Every other existing movement is unknown and gets the neutral words. A cause captured at reconciliation is never overwritten.
  - **Coverage:** how many fall in each bucket per environment and mode is unknown (unable to verify from this session: a read of each environment's `credit_purchases` and its Stripe records would settle it). The pass reports the counts, and the Summary says some old lines stay generic.
- **Activity entries are enriched when read** (C3, round 1). Facts are resolved for the requested entries in one batched query, by each entry's occurrence identity (`credits:<kind>:<line id>`) and owner. This happens before matching and paging, so an old entry catches up when its purchase is filled in. No Activity data is migrated or copied.
- **A delivered Overhype whose attempt no longer exists** (C6): permanent fact deletion refuses an unsettled member attempt (`memberPictures/settlement.ts`, a construct). A spend whose attempt is gone and which has no return is therefore a generated Overhype, shown without a link. A removed Overhype's returned Hy stays its own line, dated at removal (Plan 1, Amendment 1).
- Affected-surface inventory: `git grep -n "creditKindWords\|CREDIT_KIND_WORDS\|memberCreditLineWords" -- artifacts lib ':!*test*'` printed four readers on the rename branch: `UserCredits.tsx`, `CreditsCard.tsx`, `activityFormat.ts` and `statement.ts`. That set is the scope; no email reads them.
- Now: everything above. Next: the redo's line (Plan 2, Increment 3) is written to this standard by that increment. Never here: emails; the checkout (#1903).
- Ceremony: full feature ceremony, production phase, with the migration review (sensitive: payments).

## Source-of-Truth Analysis

- **What a purchase was** (plan, pack count): Stripe's invoice line and session are the source, read once at grant by the paths that already read them. The purchase row stores the result. Nothing reads today's catalogue to answer it later.
- **Why Hypium moved**: the reconciliation that writes the movement is the only place that sees both the previous and the new reading, so it records the cause in the same transaction. The purchase's running totals stay what they are (the latest reading) and are not a second answer.
- **The words**: one function. The `CREDIT_KIND_WORDS` table stays for the kind alone and is no longer what any surface shows for a line that has facts.

## Proposed Design

**Facts.** A line's facts are the member-safe minimum: `purchase` (pack | membership | null, which payment the line concerns), `plan` (monthly | annual | null — null when awaiting or mixed), `packs` (a count or null), `cause` (refund | dispute | both | refund_failed | dispute_closed | unknown, for a take-back or release), and the existing picture state. The member statement schema gains them as a nested object of those fields only; refs, notes, actors and lots stay out.

**Recording a purchase.** The membership grant carries the period of the invoice lines that decided it (today it finds them and keeps only the first price). A late monthly invoice after an annual switch therefore still says Monthly, and an annual-switch invoice with prorations still says Annual. `membership_history.plan` is never read for it. When qualifying lines bill different periods, the grant records "mixed" and the amount is unchanged. A pack grant records its verified quantity. Both are stored on the purchase row when it is written.

**Recording a cause.** When a reconciliation writes a take-back or a release, it compares the purchase's stored reading with the new one:
- refunds up, disputes not: refund;
- disputes up, refunds not: dispute;
- both up: both;
- for a release: refunds down and disputes not, refund_failed; disputes down and refunds not, with the dispute records showing a dispute closed (won or otherwise terminal), dispute_closed; a counted dispute that stopped counting while still unresolved (an appeal), or both totals down, unknown;
- anything else: unknown.

The direction of the actual ledger movement is classified first, then explained. Opposing changes in one reading (a dispute ending while a partial refund appears) are explained only by what moved in that direction.

No cause row is written when nothing moves, though the reading is still stored (`pack.ts` updates it on every reconciliation).

An open inquiry moves no money (`readDisputes`) and so is never a cause. The cause is stored beside the ledger row it explains, keyed by that row, in the same transaction. The ledger itself is untouched.

**One function, three readers.**
- The statement query joins each line to its purchase and cause, and the history filters with the words the function returns, so search keeps matching what is shown.
- The Activity route resolves the facts for the entries it is about to show or match, in one batched read, and the formatter passes them to the function. The pass and its stored entries are unchanged.
- The admin endpoint returns the facts beside each entry.

For the two cover lines and the four bookkeeping kinds, the words name the direction ("Used to pay off a balance below zero", "Given back: no longer needed to pay off…", and for admin only, the settle and its undo on the lot in deficit).

**Filling existing data.** One idempotent pass in the running server, registered among the recurring tasks (`recurringTasks.ts`): it runs daily, keeps its counts in the task's run record, and retries what failed on the next run. It uses the verified Stripe client and mode the server already holds (`stripeClient.ts`) and processes purchases of the active mode. Purchases of the other mode wait until that mode is active; the pass never switches modes. Each run:
- sets the pack count to 1 for any pack row without one, in both modes, with no Stripe call, under the one-pack rule above;
- for a membership row awaiting examination, retrieves its original invoice's lines and records the period, or "mixed", by the rule above;
- for a purchase with take-backs or releases that have no cause, reads its complete refund and dispute lists and records a single cause where the rule above allows one. A complete but ambiguous history records unknown. An incomplete enumeration records nothing, so it is retried.

It also catches rows the previous server version writes in the deploy window. Each run logs filled, established-unknown, skipped and failed per mode, as the Activity pass reports its counts (`index.ts`). A read-only coverage report, repeatable at any time, shows what remains outstanding per mode, so a second look needs no old log. Rows that stay unfilled keep the Q9 and neutral wording.

## Data Model and Migration Impact

- **`credit_purchases`** gains a membership period (month | year | mixed | null — null meaning awaiting examination, check-constrained, null for a pack) and a pack count (a positive integer or null, null for a membership). Old code never writes them; new code writes them at grant. The migration only adds the two nullable columns. The pass fills them, because the old server version can still write rows during the deploy.
- **A cause table**: one row per explaining ledger row, holding the ledger row id (primary key, foreign key cascading with the ledger's own deletion, which follows the account's) and the cause, check-constrained to the six values. Only reversal and release rows are named; the writer refuses any other kind. The migration only creates it. The pass fills existing rows, `ON CONFLICT DO NOTHING`, so a cause captured at reconciliation is never overwritten. It is declared beside `credit_purchases` in `tableClassification.ts`, `retentionSchedule.ts` and the existing Payment records row of `privacyRetention.ts` (its `covers` list only; the rendered Privacy text does not change, so no version), and in the fixtures and account-deletion coverage.
- **Rollback** is an application revert. The additive schema and every recorded fact stay, because causes captured since cannot be reconstructed. The old code ignores the new columns and table.
- Row states. A purchase is one of: new (facts written at grant, a membership's period possibly "mixed"); old pack awaiting the local fill (reads as one pack); old pack filled; old membership awaiting examination (Q9 words); old membership filled; old membership "mixed" (Q9 words, final); a read that failed (awaiting, retried). A take-back or release is one of: new (cause recorded); old with an established cause; old unknown (neutral words). None of these changes a balance.

## Admin/User UX Impact

- Profile history, Activity and admin show the Product Intent words. Long lines wrap; the history box already scrolls within itself (Plan 1, increment 7), so nothing is truncated.
- Activity cards keep their headings ("Hypium added", "Hypium taken back"). The detail row becomes the full sentence.
- No new loading, empty or error states: the facts come in the same read.

## Security, Permissions, and Validation

The member statement's schema is strict and gains only the facts object; a test proves no ref, note, actor, lot or payment id reaches a member. The admin endpoint keeps its admin guard. The fill pass runs inside the server with its existing Stripe client and writes only the two purchase facts and cause rows; it never writes the ledger or a purchase's amounts.

## Testing Plan

Runners per `docs/tests/TESTING.md`: API integration (`pnpm --filter @workspace/api-server test`), frontend unit (`vitest`), browser shards. Invariants, each with its negative case:
- **Words**: every ledger kind, with every combination of facts it can carry, yields a sentence that follows the Hypium rule. A ledger kind, purchase kind or plan added without words does not build.
- **Price list**: every sellable offer yields specific words for its grant, its take-backs and its returns; a planted offer with no words fails the test (negative case).
- **Facts at grant**: a monthly and an annual invoice record their period. A monthly invoice paid after an annual switch records monthly, and an annual-switch invoice with prorations records annual. A mixed invoice records "mixed" at grant and keeps it through a later fill. A pack records its verified count. An unfilled pack and its reversal read as one pack before the fill; a pack the old writer adds late is filled; an inactive-mode pack is filled without a mode switch.
- **Causes**: a refund, a dispute, both, a partial refund then a won dispute, and a refund that succeeds then fails each record the cause that moved that row. An inquiry alone records nothing. A redelivered event records nothing twice. Both totals falling together records unknown. A counted dispute that stops counting without closing records unknown. Opposing changes in one reading are explained by direction.
- **Historical causes**: the round-1 sequence (half refund, full dispute, won dispute) leaves its existing movements unknown. A refunds-only purchase gets "refund". A captured cause survives a later pass.
- **Statement**: the facts reach the member, and refs, notes, actors and lots do not. Search finds "Legendary Monthly" and "refunded" on an older line. Balances and paging are unchanged against today's fixtures in both Stripe modes.
- **Activity**: an old entry moves from the generic words to Monthly when its purchase is filled, becomes searchable by "Monthly", and keeps its occurrence, date and unread state. A new entry and its history line show the same sentence.
- **Overhype states**: a genuinely pending attempt reads as being made. A failed one reads as returned. A delivered one whose attempt was deleted with its fact reads as generated, with no link. Admin never calls a failed attempt a generation.
- **Long lines**: on Profile and Activity at phone width a long sentence wraps without hiding the amount or balance (browser check).
- **Admin**: bookkeeping and cover entries name their direction.
- **Pass**: the row-state matrix above; idempotence (a second run changes nothing); per-mode counts and the coverage report; a failed invoice read retried next run; an incomplete enumeration left for retry; a row the old writer adds after migration filled; the other mode's memberships left untouched until it is active.

UAT (David's judgement only): how the lines read on Profile and Activity after real test-card purchases.

## Implementation Steps

1. The additive migration, facts at grant, and the cause record at reconciliation, under migration review.
2. The words function, and the statement, Activity (read-time) and admin readers.
3. The recurring fill pass.

One pull request, under migration review.

## Risks and Mitigations

- **A cause misread from a reading that was already stale** (a missed event): the compare is against the stored reading the last reconciliation wrote, which is what the ledger moved by, so the cause matches the movement. An unclear case falls to unknown and the neutral words.
- **Stripe unavailable during the pass**: failures are counted and retried, and the Q9 words stay true meanwhile.
- **Old data less specific than new**: accepted by Q9 and the neutral wording; the pass's counts show how much.
- **Sequencing with Plan 2**: the price-list test enumerates B1's catalogue definition once it exists (whichever merges second wires it). This work assumes one pack per checkout before B6. B6 records quantity at grant and removes the pass's one-pack fill. The redo's ledger kind (Plan 2, Increment 3) adds its words through the same function.

## Questions for David

- **Q7.** The words for Hypium given back after a refund failed: "Given back because the refund for your payment for <plan or packs> didn't go through". The dispute-closed words are kept for a closed dispute. Recommendation: yes; Astra agrees (scope exchange, C4). The alternative, the dispute words for every release, would claim a dispute that never happened.
- **Q8.** "returned the 1 Hy it cost" in the two Overhype lines, instead of Q5's "the Hy it cost". Recommendation: yes, it follows the Hypium rule; Astra agrees (C5).
- **Q7** also covers a release whose cause the records cannot establish: "We returned Hypium previously taken back for your payment for <plan or packs>" (Astra, round 1).
- **Q9.** "Legendary Hypium from a membership payment" for a membership whose plan is not known, and "your Legendary payment" in its take-backs and returns. Recommendation: yes. It is true, and it becomes Monthly or Annual once the pass fills the purchase in. Some old payments may stay generic for good.
- **Q10.** Q6 per take-back: a half refund then a dispute reads "refunded" on the first line and "disputed" on the second, not "refunded or disputed" twice. The combined words stay for a take-back both caused or one the records cannot attribute. Recommendation: yes; Astra agrees (round 1, C7).

## Definition of Done

Every line on Profile, in Activity and in the admin view names what happened, per Product Intent, for old and new data. Search finds the words. Balances are unchanged in both modes. No member sees a private field. The migration and pass report their counts. CI is green, the Codex review is returned and David's UAT is done.
