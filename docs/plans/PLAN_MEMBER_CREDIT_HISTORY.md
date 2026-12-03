# Plan: a member's credit balance and history on the Profile page

Workstream: #1289 · Issue: #1461 · Tier: product

## Summary for David

**Problem.** A member who buys credits cannot see why their number changed: the Pricing page and the picture step show a bare balance, and the Profile page shows no credits and no history.

**What you get.**
- A **Credits** section on your Profile page: your balance at the top, then your latest 10 changes, newest first, and a **Show more** button for older ones.
- Each change is one line: the date, what happened in plain words, the amount (+ or −), and your balance after it.
- Every way credits move has a line: the free credit when you verify, a credit pack, a membership grant, a picture (linked to its fact when that fact is still there), a change by Overhype support, credits taken back after a refund or payment dispute, and credits restored after a dispute.
- A picture that failed reads as one line: "Picture didn't render — credit returned", net zero.
- If your balance is below zero, a short note says why: a refund or payment dispute can take back credits you have already used, and new credits pay that off first.
- The section is always current: it reads fresh when you open Profile, and a membership's credits, which arrive a little after you subscribe, appear on their own while you stay on the page. The lines always add up to the balance shown.
- Operators' Users page names every kind of change in words too, instead of codes like `pack_grant`; it keeps the admin's note and name, which members never see.

**What it leaves out.** The Pricing page redesign (#1447), a reason written by support for the member to see, and any change to how credits are granted, spent or taken back.

**Questions for David.**
- **Q6: What does "balance after" mean around a failed picture?** A picture's credit is taken when it is asked for and comes back only if it fails, and other changes can land in between.
  1. *Adds up*: the balance after each line is worked out from the lines as shown, so the statement always adds up; a line's balance can shift once a failed picture's credit comes back.
  2. *As it was*: each line shows the balance at that moment; the lines no longer add up around a failed picture.
  Recommendation: 1 (Astra agrees). A statement that doesn't add up looks like an error; a shift after a refund-of-credit is what people expect from a pending charge.

**How you'll check it.** On your Profile page with a test account: read the Credits section after verifying, buying a pack, making a picture, having one fail, and a support change; press Show more; check every line reads naturally and the balance matches the picture step's.

**Costs and risks that are yours.** None. No paid AI run beyond the one picture you make at UAT, which you already do; nothing irreversible.

## Problem

The Profile page shows no credits at all. A member sees a bare balance on the Pricing page (`Pricing.tsx:196`) and the Overhype page's picture step, and has no way to see what added or removed credits. The admin Users page has a ledger view built for operators, which names only 3 of the ledger's 13 kinds in words (`artifacts/overhype-me/src/components/admin/UserCredits.tsx:20`); the rest show as raw codes.

## Direction

Launch Phase 7's credit offering (`docs/ai-context/product-strategy.md`: credits, packs and membership; workstream #1289). This increment makes true that a member can see, in plain words, what they hold and why it changed.

## Product Intent

- The Profile page gains a "Credits" section showing the member's current balance and their latest 10 changes, newest first, with "Show more" loading older ones (David, Q1: 1).
- Every change a member can experience appears as one plain-English line with its date, its signed amount and the balance after it, bank-statement style (David, Q4: 1): the free credit on verification; a credit pack purchase; a membership grant (monthly, and annual's year up front); a picture's spend (linking to its fact where available); an admin's grant or removal; credits taken back after a refund or dispute; credits restored after a dispute.
- A picture that failed and had its credit returned is one line with a net of zero (David, Q3: 1).
- Deficit repayments (the `deficit_*` kinds, which never move the balance) are not shown; the takeback line and the below-zero note explain the effect (David, Q2: 1).
- An admin's grant or removal shows a generic reason ("Added by Overhype support" / "Removed by Overhype support"), never the admin's note or name (David, Q5: 1).
- A member sees only their own history.

## Must Not Change

- The ledger: no schema change, no new kind, no change to how any credit is granted, spent, reversed or settled. `credit_ledger` keeps its one application writer (`scripts/check-credit-ledger-writer.mjs`).
- The admin Users page's credit view keeps showing operators the admin note and the admin's label, and its adjustment form is unchanged.
- The balance shown equals `creditBalance` (the ledger's sum), on Profile and on the picture step alike.

## Settled Decisions

- Q1–Q5 as above (David, 2026-12-02).
- **Q6: 1** (David, 2026-12-03): "balance after" is the running sum of the lines as shown, so the statement always adds up; an earlier line's balance can shift once a failed picture's credit comes back.
- A refund or dispute on credits already spent takes the balance below zero, and later credits repay it first (Phase 7 Q4, 2026-11-25, `docs/ai-context/decisions.md:122`). Hiding deficit rows hides the bookkeeping, not the negative balance.
- **Labels say only what the records establish** (scope C2). A `reversal` row carries a combined refund/dispute takeback and the purchase keeps only its latest totals (`reversals.ts:151`, `pack.ts:251`), so a takeback line never names a specific cause, and a `reversal_release` is not claimed to be a won dispute.
- **Affected-surface inventory.** The class is "a place that turns a ledger kind into words". Oracle: `git grep -n "KIND_LABEL\|creditKindLabel\|free_grant" -- '*.tsx' '*.ts' ':!*.test.*'` at `bb981ca`: one label map (`UserCredits.tsx:20`); `FactSheet.tsx`'s `KIND_LABEL` is an unrelated gag-kind map. The other `free_grant` hits are server and schema code, not wording. So the shared label list replaces exactly one place.
- **Completeness of the label list is a construct**: the list is typed as a total map over `CreditLedgerKind` (`lib/db/src/schema/credits.ts:33`), so a kind added later without wording fails to compile.
- Ceremony: production-phase product feature, membership subsystem, tier `product`; read-only over the ledger, so no migration review.
- Now: the member endpoint, the Profile section, the shared label list (used by the admin page too). Next: #1447 — Pricing page: credits and membership need a real design, and the page's copy is out of date; a member-facing reason an admin could write. Never: another account's history, an admin's note or name, deficit rows, payment references.

## Proposed Design

**The member's statement is derived from the ledger, never stored.** One server-side reader turns an account's ledger rows into display lines:

- *Grouping.* A line is the rows one change produced: `(kind, ref)`, as `creditEntries` groups today, except that a picture's `picture_spend` and `picture_return` (both ref `picture:<attempt id>`) form **one** line. All four `deficit_*` kinds are excluded.
- *Line date and order.* A line is dated and ordered by its earliest row, so a picture sits at its request.
- *Line amount.* The sum of its rows: −1 for a picture still in progress or delivered, 0 for one whose credit came back.
- *Balance after.* A running sum of line amounts in order, over the account's **whole** history, not the page (Q6, recommendation 1). Because each deficit pair nets to zero and every other row is in exactly one line, the newest line's balance after equals `creditBalance` read in the same snapshot; this is checked by a test, not assumed.
- *One reading, never stitched* (scope C3). The header balance and every line shown come from one ledger reading, so the statement on screen always reconciles. A request asks for the newest N lines (10 at first; "Show more" asks for N+10) and gets them with the balance, read in one database snapshot; the card **replaces** what it shows with the answer, never appends. Grouping, pairing and running balances are computed over the whole history before the newest N are cut. The reader stays one query's work at any history length (a running sum over grouped rows, e.g. a window function), not a load of every row into the app. There is no ceiling on N (scope C5): Show more continues until the oldest line is reached, and each answer says whether older lines remain. The response grows with what the member has expanded; the whole-history computation is the same either way.
- *A picture line's state* (in progress, delivered, credit returned) reads from the ledger (a return row) and the attempt's durable delivery record; a delivered picture whose member copy was later deleted stays "delivered" (`memberPictures.ts:190`).
- *Picture lines* carry the fact id when the attempt's fact still exists and is visible to the member; otherwise the line stays, unlinked. The financial line never disappears because its picture or fact did.

**What each line says.** One shared label list, total over the ledger's kinds, gives every kind words; the admin view uses it for its raw per-kind entries (spend and return separate, the four deficit kinds shown), adding its note and admin label as today. The member view's combined picture states are the member presentation's own three phrases. Member lines:

| Kind | Member line |
|---|---|
| `free_grant` | Free credit for verifying your account |
| `pack_grant` | Credit pack |
| `membership_grant` | Membership credits |
| picture, in progress | Picture in progress |
| picture, delivered | Picture |
| picture, credit returned | Picture didn't render — credit returned |
| `admin_grant` | Added by Overhype support |
| `admin_debit` | Removed by Overhype support |
| `reversal` | Taken back after a refund or payment dispute |
| `reversal_release` | Restored after a payment dispute |

The exact wording is settled at build under `overhype-design`, within what the records establish (Settled Decisions); David judges how it reads at UAT.

**The member endpoint.** An authenticated, no-store route returning the caller's own balance and newest N lines, from one reading. The account is the session's; no parameter names an account. A line carries only: a stable id, a label key, the amount, the balance after, the date, and an optional fact id. It never carries a ledger ref (a pack's ref is a payment id), a note, an actor id or label, or a lot id. The admin route is unchanged apart from sharing the labels.

**The Profile section.** A Credits card on the member's own Profile, alongside the existing cards: balance, the below-zero note when the balance is under zero, the lines, Show more. Freshness (scope C4): it reads fresh each time Profile opens; it re-reads after Profile's existing membership confirmation; and while it is on screen it re-reads periodically (cadence settled at build), so a membership's credits, granted later by the payment webhook, appear without a manual refresh. A membership showing as active is never taken as proof its credits have arrived. A pack's purchase still returns to Pricing as today; its grant is on the statement at the next Profile visit, never from a stale cache. Every re-read follows the one-reading rule and asks again for the N the member has expanded to. Loading, empty ("No credit changes yet") and failed-to-load (with retry) states are shown; a failed "Show more" keeps the loaded lines and offers retry.

## Admin/User UX Impact

- Member: the new Credits card above. Copy is plain, no codes, no payment ids.
- Operator: the Users page's credit history shows the shared words for all kinds; note and admin label unchanged.

## Security, Permissions, and Validation

- The member route serves only the session's account: unauthenticated is 401, and there is no way to name another account. Account isolation is proven by a test with two accounts.
- The response is built from an allow-list of member-safe fields (above) on the server; nothing private is sent and hidden in the browser.
- N is validated as a positive integer; an invalid one is a 400.

## Testing Plan

Runner commands from `docs/tests/TESTING.md`: `pnpm --filter @workspace/api-server test` (the wrapped Node runner against the local test database; `bash artifacts/api-server/scripts/run-test.sh <file>` while building), the frontend suite, and E2E smoke.

Invariants the tests prove, each with a negative case:
- The newest line's balance after equals `creditBalance`, for a history mixing every kind, including a negative balance, a reversal, a release and deficit pairs.
- Running balances are continuous over more than 10 mixed lines, and the statement still reconciles when the ledger changes between two requests: a picture's credit returning, and a new grant, between the first load and Show more; and a history of several hundred lines whose oldest line repeated Show more reaches.
- A picture's spend and return are one zero line at the request's position, including when another grant landed between them (scope C1); an in-progress picture is one −1 line.
- A multi-lot admin removal is one line.
- No `deficit_*` row, ref, note, actor or lot id appears in the member response; the admin response still carries note and label.
- One account cannot read another's history; unauthenticated is refused.
- A picture whose fact is gone still has its line, unlinked.
- The label list has words for every kind (compile-time), and the admin view shows words, not codes.
- A delivered picture whose member copy was deleted is not shown as in progress.
- Frontend: amounts, signs, dates, labels, the below-zero note, loading/empty/error states, Show more and its retry, replace-not-append, a fresh read on entering Profile, a re-read after membership confirmation, and a membership grant that arrives after confirmation appearing on a periodic re-read.

UAT (judgement only): whether each line reads naturally to a member, on David's test account, across a verification, a pack purchase, a delivered picture, a failed picture and a support change.

## Implementation Steps

1. The shared label list (total over ledger kinds), and the admin view switched to it.
2. The member statement reader and its tests.
3. The member endpoint and its isolation and field tests.
4. The Profile Credits card under `overhype-design`, with its states and its freshness rules.
5. UAT section, post-merge verification.

## Risks and Mitigations

- *A balance that disagrees with the picture step.* Both come from the ledger; the "newest balance after equals `creditBalance`" test guards the statement's side.
- *A slow page for an account with a long history.* The reader computes in the database and returns only the N lines asked for (Proposed Design, *One reading*).
- *A statement that stops adding up after a change mid-browse.* One reading per request, replace-not-append (C3), tested with changes between requests.
- *Leaking a payment id or admin note.* Allow-listed response, tested.

## Questions for David

- **Q6** (scope concern C1): what "balance after" means around a failed picture. **Answered 2026-12-03: 1, adds up.** Detail in Proposed Design, *Balance after*. With either answer, the on-screen statement is always one consistent reading (C3).

## Definition of Done

- A member can see their balance and full history on their Profile page, in the product.
- Every test named in the Testing Plan passes; CI is green.
- The admin Users page shows words for every kind.
- The UAT section is in the PR body.
