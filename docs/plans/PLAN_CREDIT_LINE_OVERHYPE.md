# Plan: a credit line for an Overhype reads "Overhype" and opens the Overhype

Issue #1491. Follows PLAN_MEMBER_CREDIT_HISTORY.md (#1461, merged in PR #1489).

## Summary for David

1. **Problem.** In the Credits section of your Profile page, a line for an
   Overhype says "Picture" and opens the fact it was drawn from. You found
   both at the UAT of #1461.
2. **What you get.**
   - That line says "Overhype" in each state: "Overhype in progress", then
     "Overhype" once it is drawn, or "Overhype didn't render — credit
     returned".
   - The note shown when your balance is below zero says "a new Overhype
     waits".
   - A line opens that Overhype's own page, private ones included, since they
     are yours.
   - When there is no page to open, the line has no link: the Overhype is
     still being drawn, it didn't render, you deleted it, or its fact was
     taken down. It never falls back to the fact (Q8: 1).
   - The admin Users page says "Overhype" for the same entries.
   - Every amount and every "balance N" stays exactly as it is today, links
     or not.
3. **What it leaves out.** The Overhype page itself, and the Pricing page
   (#1447).
4. **Questions for David.** None. Q7 and Q8 are answered.
5. **How you'll check it.** Make one Overhype, then open your Profile page.
   Its line reads "Overhype" and opens that Overhype. The automated checks
   cover the cases with no link, two Overhypes of the same fact each opening
   its own page, and that nothing else changed.
6. **Costs and risks that are yours.** One Overhype at UAT, under $1.
   Otherwise none.

## Problem

The Credits card (`artifacts/overhype-me/src/components/account/CreditsCard.tsx`)
links a picture line to `/facts/:id` and words it "Picture". David, at the UAT
of PR #1489: "The "Picture" link should link to the Overhype, not the fact."
and "we need to change the word Picture to Overhype".

## Direction

The member's credit history names what a credit bought in the product's own
word, and takes them to it (glossary *Overhype*: an Overhype has its own page
at `/o/:slug`).

## Product Intent

- A credit-history line for an Overhype links to that Overhype's own page,
  never to its fact.
- Its words say "Overhype", not "Picture", in each state: in progress, drawn,
  and didn't render with the credit returned.
- The below-zero note's "a new picture waits" says "a new Overhype waits".
- The admin Users page's words for the two picture ledger kinds change the
  same way, because the admin page reads the member's words (#1461).
- When there is no Overhype page to open (still in progress, didn't render,
  deleted, or one its owner could not open), the line shows its words with no
  link (Q8: 1).

## Must Not Change

- The balance, and every line's amount and "balance N", which always add up
  (#1461 Q6). Whether a line links never changes which lines exist, their
  order, their amounts, or their state.
- Every other kind of line and its words.
- No payment reference, admin note, admin name or lot reaches the member's
  statement; the response stays strict.
- "Show more" (one fresh, longer reading) and the 30-second refresh.

## Settled Decisions

- #1461's Q1–Q6 stand. Q7: 1 (now). Q8: 1 (no link when there is no page).
- **A line links exactly when its owner could open the Overhype's page.**
  The page's own access rule is `accessOf` in
  `artifacts/api-server/src/lib/overhypes.ts`: viewable to its owner when it
  is live (`liveContent`: not deleted, owner not leaving) and its fact is
  active; otherwise not found. So the line's link condition is that same
  rule, applied to the member's own Overhype, and private Overhypes link (the
  owner may view them). That is a consequence of the settled Overhype
  visibility decision, not a new choice.
- **Delivery history and link availability are separate.** An Overhype that
  was drawn and later deleted keeps the state "delivered" and the word
  "Overhype" (settlement's `isDelivered` reads the attempt's own output, so
  deletion never rewrites history); only its link goes.
- **The Overhype is found through the exact attempt, owned by the member**
  (`user_ai_images.attempt_id`, unique by `UQ_uai_attempt`, where the row's
  `user_id` is the member's and its `image_type` is a member picture), never
  through the fact, because one fact can have many Overhypes.
- **The fact link is removed, not kept beside the new one.** Q8 rules out
  linking to the fact, so the line's fact id has no reader. The member line
  carries the Overhype's slug (or null) in its place. The schema stays strict.
- Affected-surface inventory. The class is the member-facing words for an
  Overhype's credit line, plus that line's link. Oracle: `git grep -n -i
  "picture"` over `lib/api-zod/src/creditLedger.ts`, `CreditsCard.tsx`,
  `UserCredits.tsx` and `routes/memberCredits.ts`, and `git grep -n
  "factId"` over the card, the statement and the api-zod file. Run on this
  revision, it found:
  - member words at `creditLedger.ts` lines 29–30 (the admin kinds) and
    54–56 (the three states);
  - the below-zero sentence at `CreditsCard.tsx:73`;
  - the fact link at `CreditsCard.tsx:82,86`, `statement.ts:100` and the
    schema at `creditLedger.ts:76`.

  Every other hit names an internal kind or type, which is not member-facing
  and is not renamed.
- Now: these words and this link, on the Profile card and the admin labels.
  Never here: the Overhype page, the Pricing page (#1447).
- Ceremony: production-phase product code; Codex code review; UAT has one
  judgement step.

## Proposed Design

- **Statement.** The existing single reading resolves `picture:<attempt id>`
  to the member's attempt. It also resolves that attempt's member-picture row
  owned by the member, and yields its slug only when the page's access rule
  would show it to its owner: live by the shared `liveContent` rule, and its
  fact active. Otherwise it yields null. That rule is not re-derived in prose
  at the call site: either the shared SQL helper is used, or a comment names
  `accessOf` and the one place both must change together.
  - The line's `picture` becomes `{ state, slug }`.
  - Nothing else in the reading moves: grouping, ordering, the running sum,
    `limit + 1`.
- **Words.**
  - The three member states become "Overhype in progress", "Overhype" and
    "Overhype didn't render — credit returned".
  - The two admin kinds become "Overhype" and "Overhype credit returned".
  - The below-zero note says "a new Overhype waits until your balance is
    above zero".
  - The words list stays the one total map in `@workspace/api-zod`.
- **Card.** A picture line with a slug links to `/o/:slug`. Without one it
  shows its words only.

## Security, Permissions, and Validation

The slug is the member's own Overhype's, for their own attempt, on their own
`/api/me/credits`. A slug in a member's statement can only name an Overhype
that member may already open. The join's owner condition (the image's owner
is the member) is what holds that; the response schema stays strict.

## Testing Plan

- **Statement** (`memberCreditStatement.test.ts`), with real rows:
  - Two drawn Overhypes of the same fact each carry their own slug.
  - A private one carries its slug.
  - A deleted one keeps state "delivered" and carries no slug, and the
    statement still reconciles.
  - An in-progress line and a returned line carry no slug.
  - An Overhype whose fact is inactive carries no slug.
  - Another member's Overhype on the same attempt id shape never appears.
  - The existing arithmetic tests stand.
- **Card** (`CreditsCard.test.tsx`):
  - A slug links to `/o/:slug`; no slug means no link.
  - The three states read the new words.
  - The below-zero note reads "a new Overhype".
- **Admin** (`UserCredits.test.tsx`): the two kinds read "Overhype" and
  "Overhype credit returned".
- **UAT.** One judgement step: make an Overhype; its line reads right and
  opens it. The rest are `ci`.

## Implementation Steps

1. Words and schema in `@workspace/api-zod`.
2. The statement's slug.
3. The card's link and note.
4. Tests.
5. `membership-entitlements.md`'s statement bullet says the line links to
   the Overhype.

## Risks and Mitigations

- The page's access rule and the line's link condition drift apart, for
  example if a later change also hides Overhypes of a hidden fact. Then a
  link would lead to "not found". Mitigation: use the shared helper, or name
  `accessOf` at the one place, as above.

## Definition of Done

Every Product Intent line is true on `main` and its tests pass. CI is green,
Codex's review is clean, and the UAT step is accepted.
