# Plan: Payment history — newest 5 with Show more, and a row opens to its detail

Issues #1620 and #1621. Scope agreed by David in chat, 2026-12-18.

## Summary for David

1. **Problem.** Admin Billing's Payment history fills the screen, and each row shows one summary line although the record holds much more.
2. **What you get.**
   - The section opens on the newest 5 records. **Show more** reveals the rest of the records already loaded (up to 50), in a box of fixed height that scrolls. Then **Show older** loads the next 50, as it does today. Show more fetches nothing, so it appears straight away.
   - Click, tap or press Enter on a row to open it in place. It shows everything the record holds, in words. A check run shows when it started and finished, the period it was meant to check, whether it completed and why not, the counts, every repair and failed repair it lists, what the safety limit held back when the limit actually stopped removals, replays, and the catalogue result on its own line. A repair, a replay or an offers apply shows its object or event, kind, outcome and reason, and an offers apply also lists each change. Anything without a written wording still shows as a plain label and value. Click the row again to close it.
   - Stripe IDs open the matching live or test dashboard page, or a search for the ID where a direct page is unavailable. If the record has no Stripe mode, you'll see the ID and an explanation instead of a link.
   - Refresh, or an action elsewhere on the page that reloads the history, returns the section to its newest 5 rows, all closed.
3. **What it leaves out.** Anything the record does not hold. A check run keeps at most 20 repairs in words, so a run with 23 says "23 repaired; 20 are listed in this record". No server, Stripe or recording change, and no migration (if one turned out to be needed, I would stop and tell you).
4. **Questions for David.** None.
5. **How you'll check it.** On admin Billing on the dev site: see 5 rows, press Show more and then Show older, open a check run and a repair, follow a Stripe link, close the row, and press Refresh.
6. **Costs and risks that are yours.** None.

## Problem

David, Issue #1620: "we should limit it to showing the past 5 events with a "Show more" button so it doesn't take up the whole screen." David, Issue #1621: "I'm not sure if there's more detail that is available to be shown about each row, but if there is, clicking the row should show the detail."

## Direction

One pull request changes the Payment history section of admin Billing (`artifacts/overhype-me/src/pages/admin/PaymentHistoryPanel.tsx`), from David's notes on the UAT run of PR #1589.

## Product Intent

1. The section opens showing only the newest 5 records, as plain rows with no inner scroll box.
2. Show more reveals the older records already loaded, inside a fixed-height scroll box so the section never fills the screen. When every loaded record is showing, the button becomes Show older and fetches the next page, as it does today.
3. Clicking a row (or tapping it, or pressing Enter on it) opens it in place to show its full detail in words: for a check run, the time window it covered, what it checked, repaired, replayed, found new, resolved and left waiting, anything held back by the safety limit, why it was incomplete if it was, and the catalogue result; for a repair, the object, its kind, the outcome and the reason; for a replay, the event, its type, the outcome and the reason; for an offers apply, each change it made, how it ended and the reason.
4. Every Stripe ID in the detail is a link to that object in Stripe's dashboard, in the record's own mode (live or test). Any field without a written wording still shows, as a plain label and value, so nothing in the record is hidden.
5. Clicking the row again closes it.

## Must Not Change

What is recorded; any check, replay, repair or offers-apply behaviour; anything in Stripe; the server and its page size of 50; the summary line, who acted, the mode and the time each row shows today; Refresh, and its rule that a refresh landing mid-load never mixes two snapshots. Admin-only and read-only. If a migration turns out to be needed, stop and tell David.

## Settled Decisions

- One plan and one pull request for both issues; newest 5, then Show more, then Show older; a row opens in place to its detail, with links to the Stripe objects it names (David, scope, 2026-12-18).
- **Full detail means everything the record holds**: the server already sends each record's whole stored `detail` (`artifacts/api-server/src/lib/stripeCheck/history.ts`, `detail: r.detail ?? {}`). Where the writer capped what it kept (a run's `repairedItems`, at most 20, beside its `repaired` count), the detail says how many are listed out of how many. A run's `windowFrom`/`windowTo` is worded as the period the run was meant to check for unrecorded checkouts, kept apart from its `startedAt`/`finishedAt`, with completion and the `incomplete` reasons on their own lines (`run.ts` records the window even when Stripe could not be reached). A `held` repair record is worded as held on that attempt; removals are attributed to the safety limit only from the run's recorded `brake` (`engaged`, `held`), never from a repair record alone, because a removal held on the first pass can still succeed below the limit (`run.ts`, the brake). The catalogue result is shown apart from the payment check's completion. The expanded detail may be more precise than the summary line, which is unchanged.
- **A record with no Stripe mode links nothing.** An unfinished replay attempt is recorded before Stripe is reached (`stripeEventReplay.ts`, the attempt row carries `eventId` and no `liveMode`), and an early refusal or failure can lack it too. Such a record shows its IDs as plain text with "The Stripe mode was not recorded, so there is no link." This follows from intent item 4 ("in the record's own mode"); guessing from the page's current mode could open the wrong account.
- **Which page an ID opens**, in the record's own mode: the screen's existing dashboard URL helper (`src/lib/stripeDashboardUrl.ts`) for the pages it supports — `cus_` customers, `sub_` subscriptions, `pi_` and `ch_` payments, `in_` invoices, `dp_` and `du_` disputes — and the events page for `evt_`; every other recognised Stripe ID (products, prices, Checkout Sessions, accounts `acct_`, and the rest) opens a Stripe search for that ID in that mode, the fallback the check panel already uses (`stripeCheck/links.ts`, Issue #1622). A further direct page is added during implementation only where its address is verified; the search fallback bounds the work. Tests pin the actual addresses, including agreement with the check panel for `sub_`, `pi_`, `in_` and `dp_`.
- **What counts as a Stripe ID**: a known Stripe prefix followed by Stripe's ID shape, wherever it sits — a field value, a nested object or list, or inside a sentence (an offers change names a product in `id` and prices in its `words`). Action names and internal identifiers that merely start like one (`price_created`, `price_archived`, `catalogue:test`) stay plain text, pinned by test.
- **Nothing hidden, at every depth**: the fallback runs inside recognised nested structures too, so a new field inside `changes[]`, `repairedItems[]` or `mirror.failed[]` still shows when the layout consumes its parent. Zero, `false` and empty lists are shown, never dropped as missing.
- **A reload starts a new snapshot**: Refresh, and the `reloadKey` change `StripeRecordPanels.tsx` makes after a replay elsewhere on the page, both collapse the list to the newest 5 and close every open row, once the new first page has arrived. The existing generation guard is kept as it is, so a reload landing while Show older is loading discards that older page and the refreshed cursor still reaches every older record.
- **Show more is local**: it makes no request. Show older appears only when the server returned an older-page cursor (`nextBefore`), and only once every loaded record is showing.
- **Opening a row**: the row's summary is a button carrying `aria-expanded`, so Enter and Space work; a link inside the open detail opens Stripe in a new tab and does not close the row.
- Preflight. Increment test: this increment makes the two intents true on one screen, is bounded by that screen, and is complete when the UAT steps pass. Affected surface: `git grep -n "PaymentHistoryPanel" artifacts/overhype-me/src` finds the panel, its test and `StripeRecordPanels.tsx`, which mounts it (with `reloadKey`) and which `billing.tsx` mounts; nothing else renders these records. The panel is a declared source of the Manual's payments chapter (`docs/doc-coverage/coverage.json`), so the coverage check asks for that section to be reviewed and confirmed in the same PR. No completeness claim rests on convention: the "nothing hidden" claim is backed by the generic fallback, a construct that renders every key the worded view did not consume.
- Now: Issues #1620 and #1621. Next: nothing. Never in this PR: any change to the server, to Stripe or to the other admin Billing panels.
- Ceremony: production-phase feature — this plan, Astra's review, David's approval, standard review loop, Post-merge verification, UAT on the dev site.

## Proposed Design

All in the frontend. The panel keeps its fetch, paging and generation guard. Two pieces of state are added: whether the loaded list is shown beyond 5, and which row ids are open. The detail is built by a pure function from a record to labelled lines, one worded layout per action plus a fallback pass over the keys the layout did not use, so it can be tested without the page. A second pure function turns a string into text and links by finding Stripe IDs in it, given the record's mode or none.

## Testing Plan

Extend `PaymentHistoryPanel.test.tsx`, keeping its existing summary and who-acted assertions:
- 5 rows on load from a page of 12, with no scroll box and no scroll instruction; Show more shows 12 inside the bounded scroll box with no new request; with no cursor Show older never appears; with one it appears after Show more and fetches it.
- A row opens by click and by keyboard and closes again; a link inside does not close it.
- Each of the four record kinds renders its worded detail; a run with 23 repaired and 20 items says so; an unknown key and a zero value still show.
- IDs link in the record's mode, a `cs_` ID becomes a search, and a record with no mode links nothing.
- A `reloadKey` change while Show older is loading, with the list expanded and a row open, shows one snapshot of 5, all rows closed, and its cursor then reaches the older records.
- Addresses: each directly-linked prefix's address in both modes, `evt_`, a search for `cs_`, `prod_`, `price_` and `acct_`, agreement with the check panel for its four prefixes, and `price_created` and `catalogue:test` left as text.
- An unknown nested field, `false`, zero and an empty list inside `changes[]` and `repairedItems[]` still show.
- Run with `pnpm --filter @workspace/overhype-me run test`. UAT keeps for David what needs his eyes and his Stripe session: readability, usefulness, and that the links land.

## Risks and Mitigations

- The record's stored shape drifts later, so a field shows only through the fallback. This is acceptable, because the fallback keeps the field visible, and a worded layout can be added then.
