# Launch readiness row 1: every route and admin screen, and what puts it in scope

The evidence for row 1 of the readiness table in
[`launch-definition.md`](launch-definition.md) ("Scope approved; every route and
admin screen in it or removed"), asked for by Issue #1802. Compiled 2026-12-12
against `main` at `4202d01`; the readiness page for Seed (launch Phase 18,
increment 4) re-checks it against the candidate build, and a route added or
removed after this date is added here in the same pull request.

**How to read it.** A route line is `artifacts/overhype-me/src/App.tsx:N`.
"Inv X" is an item of [`launch-feature-inventory.md`](launch-feature-inventory.md)
at the given line; "GTL" is [`PLAN_GET_TO_LAUNCH.md`](../plans/PLAN_GET_TO_LAUNCH.md).
The inventory dates from 2026-10-05, so a route added since is in scope
through the approved phase plan or issue that built it, named in its file's
header comment and cited here. API groups are listed by router, not by
endpoint.

**Limits.** Each citation was read when compiled; a sample was re-read by a
second pass. History before `b4fdf47` is not in a shallow checkout, so a
route's introducing pull request is named from its file's header, not from
`git log`. Whether each cited plan was approved is its own record (its line 3,
or its issue), not re-proved here.

## 1. Web routes (the `<Switch>` in `App.tsx:307-371`)

| Route | Page file | In scope because | Evidence pointer |
|---|---|---|---|
| `/` (:308) | `pages/Home.tsx` | Inv A1 (:51), A2 (:52); the Facts page replaced the hero/feed (Inv A5 :55, A6 :56), plan `PLAN_FACTS_PAGE_FOUR_TABS.md` (Issue #1616) | `Home.tsx` header cites Issue #1616 and `PLAN_FACTS_PAGE_FOUR_TABS.md`; `public-site-and-sharing.md:19,25` |
| `/hot`, `/goat`, `/fresh`, `/discover` (regex, :310) | `Home.tsx` | The four Facts tabs, plan `PLAN_FACTS_PAGE_FOUR_TABS.md` (Issue #1616); App.tsx:309 comment says the same | `public-site-and-sharing.md:19` (table lists `/goat`) |
| `/search` (:311) | `Search.tsx` | Inv A12 (:62); GTL:91-92 (search with the member's history); plan `PLAN_SEARCH_AND_FILTER.md` | `Search.tsx` header cites `PLAN_SEARCH_AND_FILTER.md`; `search.ts` header cites the same plan |
| `/facts/:id/:sub?` (:312) | `FactDetail.tsx` | Inv A9 (:59), A10, A11 | Inv:59 (video tab and gallery deleted 2026-10-22, Phase 4 removal 2); the `:sub` part also opens the Overhype builder (`/facts/:id/overhype`, Inv D20-D27 :209-216) and the AI Image builder (`/facts/:id/ai-image`, `PLAN_PHASE7_OVERHYPES.md` §6), and the old `/facts/:id/picture` redirects to the latter (`FactDetail.tsx:75-81,233-236`) |
| `/submit` (:313) | `SubmitFact.tsx` | Inv C1 (:140), C2-C4 (:141-143) | Inv:140; GTL:106-107 (Facts and community scope) |
| `/profile` (:314) | `Profile.tsx` | Inv B15 (:113), B16 | `Profile.tsx` header cites `PLAN_PROFILE_REDESIGN.md`; `PLAN_MEMBER_CREDIT_HISTORY.md:1` (credits card, Issue #1461) |
| `/onboard` (:315) | `Onboard.tsx` | Inv B10 (:108); GTL Phase 5 (one onboarding path) | `Onboard.tsx` header: launch Phase 5 plan S8/S22, Phase 14 inc 4, Issue #1535; `PLAN_PHASE5_ACCOUNT_IDENTITY.md:508-513` |
| `/check-email` (:316) | `CheckEmail.tsx` | GTL Phase 5 (verified-email gate); Inv B11 (:109) | `CheckEmail.tsx` header: launch Phase 5 plan S8; `PLAN_IDENTITY_FLOW.md:406`; `accounts-and-auth.md:210` |
| `/account/deletion` (:317) | `AccountDeletion.tsx` | Inv B24 (:122) and J8 (:358); GTL:100-101 (self-service deletion) | Header: launch Phase 5 plan S14; `accounts-and-auth.md:209` |
| `/account/suspended` (:318) | `AccountSuspended.tsx` | Inv Users row (:312, suspension added); GTL:104 (account suspension) | Header: launch Phase 5 plan *Suspension*; `accounts-and-auth.md:208` |
| `/account/adults-only` (:319) | `AccountAdultsOnly.tsx` | GTL:101-102 (age gate); GTL Phase 14 | Header: launch Phase 14 inc 4; `accounts-and-auth.md:211` |
| `/account/terms` (:320) | `AcceptTerms.tsx` | GTL Phase 14 (Terms), `PLAN_PHASE14_COMPLIANCE.md:25` | Header: launch Phase 14 inc 4; `accounts-and-auth.md:212`; `decisions.md:452` heading (Phase 14 entry) |
| `/library` (:346) | `Library.tsx` | Inv A24 (:74), C11 (:150); GTL:110 (library tabs) | `public-site-and-sharing.md:288-298`; `PLAN_LIBRARY_SUBMISSIONS.md` exists (not opened) |
| `/top-facts`, `/hall-of-fame` (regex, :348) | **Redirect** to `/goat` (`replace`) | Inv A14 (:64, leaderboard, dead pills cut); old addresses kept by the four-tab plan | `PLAN_FACTS_PAGE_FOUR_TABS.md:85`; `public-site-and-sharing.md:25,267`; `docs/retired/README.md:30` (dead pills row) |
| `/activity` (:349) | `ActivityFeed.tsx` | Inv A15 (:65); GTL:110 (author notifications) | `public-site-and-sharing.md:293` (fourth nav link) |
| `/o/:slug` (:350) | `OverhypePage.tsx` | Inv A16 (:66), A18 (:68); GTL:85-88 (loop, OG previews) | `PLAN_ITEM_PAGES.md:1` (Overhype and AI Image page design, workstream #1544); `public-site-and-sharing.md:149,343` |
| `/i/:slug` (:351) | `AiImagePage.tsx` | Added after the inventory: Phase 7 AI Images | `AiImagePage.tsx` header: `PLAN_PHASE7_OVERHYPES.md`, launch Phase 6 Q14, `PLAN_ITEM_PAGES.md`; `PLAN_PHASE7_OVERHYPES.md:1` (Issue #1345); `PLAN_PHASE6_THE_LOOP.md:21,23` |
| `/@handle` (regex, :353) | `CreatorPage.tsx` | GTL:88 (public creator pages); `PLAN_PHASE6_THE_LOOP.md:14` | `CreatorPage.tsx` header: launch Phase 6 inc 5, `PLAN_PHASE6_THE_LOOP.md`; `handles.ts` header: Phase 6 inc 5 |
| `/pricing` (:354) | `Pricing.tsx` | Inv F2 (:254); GTL Phase 10 and Phase 7 | `Pricing.tsx` header: launch Phase 7 plan §5; `PLAN_PRICING_PAGE.md:1` (Issue #1447) |
| `/checkout` (:357) | `Checkout.tsx` | Added after the inventory: buying on our own page | `Checkout.tsx` header: `PLAN_OWN_CHECKOUT_PAGE.md`, Phase 2 (Issue #1906, workstream #1903) |
| `/login` (:355) | `Login.tsx` | Inv B1-B2 (:99-100); GTL:94 (local, Google, Apple) | `Login.tsx` header: Issue #1541; `PLAN_SIGNUP_ENTRY.md:1` ("one sign-in page with two visible sides") |
| `/signup` (:356) | `Login.tsx` (same component) | Same as `/login` | `PLAN_SIGNUP_ENTRY.md:1`; `PLAN_SEED_NO_SIGNUP_WITHOUT_INVITE.md:1` (the invite gate on that side, #1816) |
| `/sign-in/connect` (:357) | `SignInConnect.tsx` | Inv B5 (:103, link/unlink providers); GTL:94 (provider linking) | Header: Issue #846, `PLAN_LINKED_SIGN_IN.md:1`; `accounts-and-auth.md:44,268` |
| `/forgot-password` (:358) | `ForgotPassword.tsx` | Inv B13 (:111) | Comment at `ForgotPassword.tsx:22` (Issue #1596); `PLAN_IDENTITY_FLOW.md` (lists the page) |
| `/support` (:359) | `Support.tsx` | Contact page: Phase 16 design E (`PLAN_PHASE16_ANALYTICS_OPERATIONS.md:147-153`); published address in `decisions.md:463` | `Support.tsx` header: launch Phase 16 inc 5, plan design E; `support.ts` header, same; `PLAN_PHASE13_ADMIN_CONSOLE.md:744` (help ends with "Contact us" opening `/support`). Not in the 2026-10-05 inventory. |
| `/report` (:360) | `Report.tsx` | GTL Phase 9 (:617-626: report button, categories, takedown); Inv C9 (:148, :158) | `Report.tsx` header: launch Phase 9 inc 2-3, Issue #1634; `PLAN_PHASE9_COMMUNITY_TAKEDOWN.md:43` |
| `/copyright/counter-notice` (:361) | `CounterNotice.tsx` | GTL:625-626 (DMCA notice and counter-notice flow); `PLAN_PHASE9_COMMUNITY_TAKEDOWN.md:12` | `CounterNotice.tsx` header: launch Phase 9 inc 3; `copyright.ts` header, same |
| `/reset-password` (:362) | `ResetPassword.tsx` | Inv B13 (:111) | `PLAN_IDENTITY_FLOW.md` (lists the page); `accounts-and-auth.md` (lists the page) |
| `/verify-email` (:363) | `VerifyEmail.tsx` | Inv B11 (:109), G1 (:287); GTL:96 (verified email gates actions) | Header: Issue #1714; `PLAN_PHASE5_ACCOUNT_IDENTITY.md` (lists the route) |
| `/invite` (:364) | `Invite.tsx` | Seed gate: Inv H "new screens" (:327); GTL Phase 13 (:738) and Phase 18 | Header: launch Phase 13 inc 4; `PLAN_PHASE18_SEED.md:9-10`; `seedInvites.ts` header: Phase 13 inc 4 |
| `/help`, `/help/:page` (:365-366) | `HelpPage.tsx` | GTL:149-150 and Phase 13 (user-facing help from the Manual); Inv K16 (:384) | Header: launch Phase 13 inc 5; `public-site-and-sharing.md:455`; `PLAN_PHASE13_ADMIN_CONSOLE.md:741-747` |
| `/terms`, `/privacy`, `/copyright`, `/guidelines` (:367-369, from `LEGAL_SLUGS`) | `Legal.tsx` | Inv A25 (:75, legal pages are a launch gate); GTL Phase 14 (:775-786) | `Legal.tsx` header: launch Phase 14 inc 1; `generated/legal/index.ts:7` lists the four slugs; `PLAN_PHASE14_COMPLIANCE.md:25` |
| fallback `*` (:370) | `not-found.tsx` | Inv A26 (:76, 404 page, ship) | Inv:76 |
| `/hashtags` (removed) | none | **Removed.** Inv A8 (:58); `retired/README.md:27` (dead surfaces: the page and its redirect, now not-found) | Same |
| `/wear` (removed) | none | **Removed.** Inv A22 (:72); `retired/README.md:24` (Merch and Zazzle) | Same |
| `/video/:id` (removed) | none | **Removed.** Inv A17 (:67); `retired/README.md:22` (Video) | Same |

**Served outside the Switch** by the production web server (`artifacts/overhype-me/server/serve.mjs:75-92`, handled at `:266-284`), each a standalone file in `artifacts/overhype-me/public/`:

| Address | File | In scope because | Evidence pointer |
|---|---|---|---|
| `/unsubscribe` | `unsubscribe.html` | G5 (Inv :291); launch Phase 12 increment 1 | `PLAN_1471_UNSUBSCRIBE_PAGE.md:1` (Issue #1471); backed by `POST /api/email/unsubscribe*` |
| `/stop-invites` | `stop-invites.html` | Launch Phase 12, increment 4 (bounces, complaints and the invite block) | The file's header: `PLAN_PHASE12_EMAIL_AND_LIST.md` |
| `/support-access/allow`, `/support-access/stop` | `support-access.html` (one file, both addresses) | A member's Allow and Stop links for support viewing | `serve.mjs:89`: `PLAN_ADMIN_USERS_SUPPORT.md`, increment 5 |
| `/unavailable` | `unavailable.html` | The country rule at the US launch (GTL:22-23, S9); launch Phase 14 | The file's header: Issue #1124 |
| `/__health` | none (answers `ok`) | The platform's start-up health check; Inv K9 (:377) | `serve.mjs:75-76` |

## 2. Admin screens (`/admin/*`, `App.tsx:321-345`)

| Route | Page file | In scope because | Evidence pointer |
|---|---|---|---|
| `/admin` (:345) | `admin/index.tsx` | Inv Dashboard row (:310) and the 2026-10-05 Journey H decision (rebuild as the ops home); GTL:733-734 | `index.tsx` header: Launch Phase 13 inc 1, `PLAN_PHASE13_ADMIN_CONSOLE.md`; `admin-console.md:26` |
| `/admin/facts` (:321) | `admin/facts.tsx` | Inv Facts row (:311) | `facts.tsx` header: `PLAN_FACT_LIFECYCLE_REBUILD.md`; `retired/README.md:33,35,38` (resubmit, import and old editor writes cut from it) |
| `/admin/users` (:322) | `admin/users.tsx` | Inv Users row (:312, suspension added) | Header: `PLAN_ADMIN_USERS_SUPPORT.md:1` ("Users page becomes the support desk", #1615, approved 2026-12-05 per its line 3) |
| `/admin/invites` (:323) | `admin/invites.tsx` | Inv "new screens" (:327: Invites); GTL:738 | Header: launch Phase 13 inc 4; `admin-console.md:29`; `PLAN_PHASE18_SEED.md:9-10` |
| `/admin/billing` (:324) | `admin/billing.tsx` | Inv Billing row (:314); GTL Phase 10 | `StripeCheckPanel.tsx` / `StripeRecordPanels.tsx` headers: launch Phase 10 inc 4; `admin-console.md:30` |
| `/admin/refunds-disputes` (:325) | `admin/refundsDisputes.tsx` | Inv Refunds & Disputes row (:315) | `admin-console.md:31` |
| `/admin/moderation` (:326) | `admin/moderation.tsx` | Inv Moderation row (:313); Journey I "everything ships" (:338-340); GTL:143-145 | `admin-console.md:32` |
| `/admin/reports` (:327) | `admin/reports.tsx` | Inv "new screens" (:327: Reports/takedown queue); GTL:625 (Phase 9) | Header: launch Phase 9 inc 2-3; `PLAN_PHASE9_COMMUNITY_TAKEDOWN.md:43` |
| `/admin/safety` (:328) | `admin/safety.tsx` | Inv "new screens" (:327: Safety); GTL Phase 14 | Header: launch Phase 14 inc 7 and 7b; `legal-safety-moderation.md:65`; `PLAN_PHASE14_7B_NCMEC_API.md` |
| `/admin/eval/judge/:setId` (:329) | `admin/comparisonJudging.tsx` | Inv Eval row (:324); GTL Phase 8 | Header: `PLAN_PHASE8_ENGINE_EVALUATION.md`; `PLAN_EVAL_PAGE.md:66`; `visual-pipeline.md:188` |
| `/admin/eval/results` (:330) | `admin/comparisonResults.tsx` | Same | Header: `PLAN_PHASE8_ENGINE_EVALUATION.md`; `PLAN_EVAL_PAGE.md:66`; `visual-pipeline.md:217` |
| `/admin/eval` (:331) | `admin/evalDashboard.tsx` | Inv Eval row (:324, "keep, admin-only") and K3 (:371) | Header: `PLAN_EVAL_PAGE.md:1` (Phase 8 rebuild); `admin-console.md:33` |
| `/admin/comments` (:332) | **Redirect** to `/admin/moderation` (`AdminModerationRedirect`, App.tsx:98-102) | Inv dead-files row (:326): "the `/admin/comments` redirect stays" | `admin-console.md:41-45`; `retired/README.md:27` |
| `/admin/reviews` (:333) | **Redirect** to `/admin/moderation` (same component) | The Moderation screen's scope: Inv Moderation row (:313) and Journey I (:338-340). An old address of the fact review queue, which is Moderation (its API is still `/api/admin/reviews/...`, `moderation-workflow.md`); kept as an alias like `/admin/comments` | App.tsx:333; `e2e/a11y/inventory.ts:338` |
| `/admin/config` (:335) | **Redirect** to `/admin/billing` (`replace`) | The Configuration page was removed 2026-12-07 (Issue #1707, Q1: 1); its one remaining lever moved to Billing | `decisions.md:96-99`; `admin/StripeCheckBrake.tsx` header: Issue #1707. |
| `/admin/trace` (:336) | `admin/trace.tsx` | Scope agreed by David 2026-11-10 (Issue #905) in `PLAN_IMAGE_TRACING.md:1`. Not in the 2026-10-05 inventory. | `visual-pipeline.md:389`; `adminProvenance.ts` header cites the plan |
| `/admin/ai` (:337) | `admin/aiSettings.tsx` | Read-only AI Settings: `decisions.md` 2026-11-14 (heading at :653 and :662); Inv Engines row (:319) | `PLAN_AI_SETTINGS_IN_CODE.md:1`; `admin-console.md:34`; `adminAiSettings.ts` |
| `/admin/features` (:338) | `admin/features.tsx` | Inv Features row (:321); F15 (:267) | `admin-console.md:36` |
| `/admin/email-queue` (:339) | `admin/emailQueue.tsx` | Inv Email Queue row (:322); G10 (:296) | `admin-console.md:37` |
| `/admin/queue-health` (:340) | `admin/queueHealth.tsx` | Inv Queue Health row (:323) | `admin-console.md:38` |
| `/admin/operations` (:341) | `admin/operations.tsx` | GTL Phase 16 (:915-925); the Operations page in `PLAN_PHASE16_ANALYTICS_OPERATIONS.md:139,182,195`. Not in the inventory. | `operations.tsx` header: Launch Phase 16 (Issue #1029); `adminOperations.ts` header: launch Phase 18 inc 3 |
| `/admin/costs` (:342) | `admin/costs.tsx` | GTL Phase 11 (:672, spend controls); the Costs page in `PLAN_PHASE11_SPEND_CONTROLS.md:68,531` | `costs.tsx` header: Launch Phase 11 inc 2; `adminCosts.ts` header: `PLAN_PHASE11_SPEND_CONTROLS.md` |
| `/admin/help/:chapter` (:343), `/admin/help` (:344) | `admin/help.tsx` | Inv Help row (:325) | `admin-console.md:39,47` |
| Taxonomy Health (removed) | none | **Removed.** Inv row (:320) said ship; later cut | `retired/README.md:36` |
| Affiliate, Video Styles, Engines (removed) | none | **Removed.** Inv :316, :317, :319; ledger `retired/README.md:22,24` for the first two; Engines per `decisions.md:653` | Same |

Doc gap: `admin-console.md:26-39` has no table rows for `/admin/safety`, `/admin/reports`, `/admin/trace`, `/admin/operations`, `/admin/costs` or the two `/admin/eval/*` sub-routes (a grep of that file for `/admin/` found only the rows above). The route table is not a complete record of the screens.

## 3. API route groups (`artifacts/api-server/src/routes/index.ts`, mounted at `/api` by `app.ts:417`)

**Mounted outside `routes/index.ts`**, in `app.ts`:
- `GET /api/healthz` (:248)
- `POST /api/csp-report/:source`, the sources `web` and `api` (`artifacts/api-server/src/lib/cspReport.ts:211-212`, mounted at `app.ts:269`): row 5's CSP reports, launch Phase 15 increment 3
- `POST /api/stripe/webhook` (`app.ts:204-205`, registered before the JSON parser): Inv F14 (:266)
- `POST /api/email/unsubscribe*` (`emailUnsubscribeRouter`, :277)
- `/api/support-access/*` (`supportAccessLinkRouter`, :283)
- The Resend webhook (`routes/emailWebhook.ts`, :289)
- `GET /api/config` (:405)

**Scope-source column.** The items below are read from each router's header comment, or from a doc row where the header is silent. Prefixes come from a grep of route-registration strings and are approximate.

| Prefix(es) | Router file | In scope because | Evidence pointer |
|---|---|---|---|
| `/health`, `/healthz` | `health.ts` (+ app.ts:248) | Inv K9 (:377) | Inv:377 |
| `/auth`, `/login`, `/callback`, `/logout`, `/link`, `/entitlements` | `auth.ts`, `localAuth.ts` | Inv B1-B8 (:99-106), B13 (:111) | Inv:99-111; GTL:94-96 |
| `/users/me/onboarding`, `/auth/onboarding` | `onboarding.ts` | Inv B10 (:108); GTL Phase 5 | Header: launch Phase 5 plan S5/S8/S22 |
| `/handles`, `/creators`, `/users` handle routes | `handles.ts` | GTL:88; `PLAN_PHASE6_THE_LOOP.md:14` | Header: launch Phase 6 inc 5 |
| `/users/me/legal-acceptance`, `/photo-confirmation` | `legalAcceptance.ts` | GTL Phase 14 (:775-786) | Header: launch Phase 14 inc 4 |
| `/users/*` (profile, library, search history, etc.) | `users.ts` | Inv B15, B20-B23 (:113-121), C11 (:150) | Header silent; Inv rows cited |
| `/users/me/deletion`, `/admin` deletion | `accountDeletion.ts` | Inv B24 (:122), J8 (:358); GTL:100 | Header: launch Phase 5 plan S14 |
| `/admin` suspension | `accountSuspension.ts` | Inv Users row (:312); GTL:104 | Header: launch Phase 5 plan *Suspension* |
| `/admin` age correction | `ageCorrection.ts` | GTL Phase 14 (age gate) | Header: launch Phase 14 inc 4 |
| `/users` email choices, `/admin` | `emailChoices.ts` | G5 (Inv :291); GTL Phase 12 (:705-730) | Header: launch Phase 12 inc 1 |
| `/email/unsubscribe*` | `emailUnsubscribe.ts` | Same | Header: launch Phase 12 inc 1; `PLAN_1471_UNSUBSCRIBE_PAGE.md:1` |
| Resend webhook | `emailWebhook.ts` | Inv G11 (:297); GTL Phase 12 | Header: launch Phase 12 inc 4 |
| `/facts`, `/comments` | `facts.ts` | Inv A9 (:59), C1 (:140), C5-C8 (:144-147) | Header silent; Inv rows cited |
| `/facts/...` Fact of the Day picture | `factOfTheDayPicture.ts` | G5 (Inv :291) | Header: Issue #1817; `PLAN_FOTD_PICTURE.md:1` |
| `/fact-views` | `factViews.ts` | The four-tab Facts page | Header: Issue #1616; `public-site-and-sharing.md:94-103` |
| `/reactions` | `reactions.ts` | GTL:88 (reactions) | Header: Issue #1625; `PLAN_REACTIONS_MULTI.md:1` |
| `/hashtags` (removed 2026-12-23) | none | **Removed** with the hashtag rail it fed (walk item W8, Issue #1566); `decisions.md` 2026-12-22 | Same |
| `/search` | `search.ts` | Inv A12 (:62) | Header: `PLAN_SEARCH_AND_FILTER.md` |
| `/ai/check-duplicate`, `/ai/tokenize-fact`, `/ai/suggest-hashtags`, `/ai/tokenize-enrichment` (admin) | `ai.ts` | Inv C2-C4 (:141-143), A3 (:53); the pronoun suggestion is gone (`PLAN_PHASE6_THE_LOOP.md:96`) | Header silent; registrations at `ai.ts:377,393,490,547` |
| `/overhypes`, `/facts/...` | `overhypes.ts` | Inv D20-D27 (:209-216); an Overhype's full representation, the larger file "Max it" makes, and the press that starts it from an Overhype (`PLAN_PHASE17_MEME_MAXIT.md` D5, D2) | Header silent; Inv rows cited; the plan's D5 and D9 |
| `/ai-images` | `overhypes.ts` | `PLAN_PHASE7_OVERHYPES.md:1` (Issue #1345) | Header: that plan |
| `/member-pictures`, `/facts/...` | `memberPictures.ts` | GTL Phase 7 (:556); `PLAN_PHOTO_IS_YOUR_PICTURE.md:1` | Header: launch Phase 7 inc 2 |
| `/me` credits | `memberCredits.ts` | Credit statement on Profile | Header: Issue #1461, `PLAN_MEMBER_CREDIT_HISTORY.md:1` |
| `/render-preview`, `/render-download` | `render.ts` | Inv D21 (:210) | Header: launch Phase 4 removals 5-6 (templates and stock deleted) |
| `/og/*` | `og.ts` | Inv A18 (:68), K7 (:375) | Header: Issue #596 |
| `/share`, `/share-copy`, `/share-intents` | `share.ts`, `shareCopy.ts`, `shareIntents.ts` | Inv A19-A20 (:69-70), G6 (:292) | Headers: launch Phase 6 inc 2 |
| `/storage/*` | `storage.ts` | Inv K12 (:380) | Header silent; Inv:380 |
| `/stripe/*` | `stripe.ts` | Inv F3-F14 (:255-266); GTL Phase 10 | Header silent; Inv rows cited |
| `/jobs/*` | `jobs.ts` | Inv K11 (:379), J6 (:356) | Header: Issue #1092 |
| `/admin/reviews`, `/activity-feed`, `/facts/...` (moderation pipeline) | `reviews.ts` | Journey I (Inv :338-340); `moderation-workflow.md` | Header silent; `moderation-workflow.md:85-196` |
| `/admin/gags*`, gag fold, example masks, look styles | `gags.ts`, `gagFold.ts`, `exampleFaceMasks.ts`, `lookStyles.ts` | Up to three gags per fact; gag direct render; example mask | Headers: `PLAN_THREE_GAGS.md`, `PLAN_GAG_DIRECT_RENDER.md`, Issue #1733, launch Phase 4 removal 2 |
| `/admin/*` core (facts, users, config, etc.) | `admin.ts` | Inv Journey H (:306-336) | Header silent; Inv rows cited |
| `/config/public` (no admin guard) | `admin.ts:1364` | The public settings the site reads, like `GET /api/config` (both from `getPublicConfig`, `lib/adminConfig.ts:217`) | `admin.ts:1364` |
| `/look-styles` (public, read-only) | `lookStyles.ts:17` | The look catalogue the Eval page and the runtime prompt preview read: Inv K3 (:371), Journey I (:340) | The file's header |
| `/admin/dashboard` | `adminDashboard.ts` | GTL:733 | Header: `PLAN_PHASE13_ADMIN_CONSOLE.md` |
| `/admin/users/:id/credits` | `adminCredits.ts` | GTL Phase 7 | Header: `PLAN_PHASE7_IMAGE_OFFERING.md` §1 |
| `/admin` member billing, member support | `adminMemberBilling.ts`, `adminMemberSupport.ts` | Users as support desk | Headers: `PLAN_ADMIN_USERS_SUPPORT.md` |
| `/admin` Someone-Else abuse flag | `adminSomeoneElse.ts` | Friend-photo protections | Header: `PLAN_FRIEND_PHOTO_PROTECTIONS.md` inc 4 |
| `/admin/costs` | `adminCosts.ts` | GTL Phase 11 | Header: `PLAN_PHASE11_SPEND_CONTROLS.md` |
| `/admin/operations` | `adminOperations.ts` | GTL Phase 16 / Phase 18 | Header: launch Phase 18 inc 3 |
| `/admin/reports` | `adminReports.ts` | GTL Phase 9 | Header: launch Phase 9 inc 2 |
| `/reports`, `/copyright`, `/admin` copyright | `reports.ts`, `copyright.ts`, `reportRouteHelpers.ts` | GTL:625-626; Inv C9 (:148) | Headers: launch Phase 9 inc 2-3 |
| `/admin/safety` | `adminSafety.ts` | Inv :327; GTL Phase 14 | Header: launch Phase 14 inc 7, 7b.2 |
| `/admin/comparison*`, `/admin/prompt-recipes` | `adminComparison.ts`, `adminPromptRecipes.ts` | Inv K3 (:371); GTL Phase 8 | Headers: launch Phase 8 inc 2a; `PLAN_PROMPT_TUNER.md` |
| `/admin/ai-settings` | `adminAiSettings.ts` | `decisions.md:653` (2026-11-14 entry) | `PLAN_AI_SETTINGS_IN_CODE.md:1` |
| `/admin/provenance` (trace) | `adminProvenance.ts` | `PLAN_IMAGE_TRACING.md:1` | Header: that plan |
| `/admin/image-prompt` | `adminImagePrompt.ts` | Visual pipeline runtime-prompt preview (Journey I, Inv :340) | `visual-pipeline.md:1303`; header silent |
| `/admin` reference research | `adminReferenceResearch.ts` | Journey I: "reference research + source-image analysis" (Inv :340) | Header silent |
| `/admin/invites`, `/invite` | `seedInvites.ts` | Inv :327 (Invites); `PLAN_PHASE18_SEED.md:9` | Header: launch Phase 13 inc 4 |
| `/support` | `support.ts` | `PLAN_PHASE16_ANALYTICS_OPERATIONS.md:147-153` (design E) | Header: launch Phase 16 inc 5 |
| `/support-viewing`, `/support-access` | `supportAccess.ts` | Admin "view as user" (Inv B26 :124); support desk plan | Header: `PLAN_ADMIN_USERS_SUPPORT.md`; `PLAN_SUPPORT_VIEWING_ENDED_LOCK.md:1` |
| `/csp-report/:source` (`web`, `api`) | `artifacts/api-server/src/lib/cspReport.ts` | Row 5's CSP report-only period (`launch-definition.md:300`) | `app.ts:269` |
| `GET /api/config` | `app.ts:405` | Public config and read-only notice (GTL:163-164, read-only mode) | `app.ts:405-415` |
