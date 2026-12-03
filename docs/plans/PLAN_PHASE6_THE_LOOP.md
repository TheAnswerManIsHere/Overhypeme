# PLAN — Launch Phase 6: The loop (Issue #873) · v5 · APPROVED by David 2026-11-30

Parent: Issue #628 — Get to launch; programme plan `docs/plans/PLAN_GET_TO_LAUNCH.md`, section "Phase 6 — The loop".

## Summary for David

**Problem.** The one thing to prove before launch is the loop: someone makes a fact, meme or Overhype about a friend, sends it, and the friend arrives and makes one. Today a shared fact shows no preview card, a visitor can't share someone else's meme, "make this about me" sends a new person back to the page they came from, and the scope you agreed on 2026-11-06 predates the "about a friend" strategy and Overhypes.

**What you get** (six increments, each testable on its own):
1. **One privacy rule** for memes and Overhypes, with an automatic test across every place one can appear. The five bugs the scope listed are already fixed; this keeps them fixed.
2. **Sharing everywhere.** Facts, memes and Overhypes all offer copy, your phone's share sheet, X, Facebook, WhatsApp, Telegram, LinkedIn and email. Anyone who can see a meme can share it. Fact links and creator pages get preview cards.
3. **The loop journey.** A new visitor taps one button on a shared meme, Overhype or fact, signs up, and lands ready to make their own on that fact. The meme builder asks who the meme is about, Me or Someone Else with their name and pronouns, as the Overhype page does (Q15); today a signed-in member's meme can only carry their own name.
4. **Reactions and heat.** 👍 🔥 😂 ❤️ 🤯 with counts, plus a small uncounted 👎, on facts, memes, Overhypes and comments. Hearts become ❤️. Trending and the home page's random fact follow what is hot now; Top Facts stays all-time.
5. **Creator pages** at `/@handle`, with usernames as settled on 2026-11-06, and names that link to them.
6. **Load more** on Home and Search, your past searches on the search screen, and the share dialog guessing pronouns without an AI call.

**What it leaves out.** Request-access on private memes, mentions, a personal feed, video, handle wording in the Terms.

**Questions for David.**
- **Answered by David on 2026-11-30** ("q3 3. ALL facts will be drawable from day 1 so we don't need to worry about that. q4 1. q5 yes. q6 agreed. q7 agreed. q8 agreed. q9 no. q10 yes."):
  - **Q3: 3** — the button leads to what was shared: a shared meme to the meme builder, a shared Overhype to that fact's Overhype page. On a fact page, "Overhype me" and "Make a meme" keep opening what they name.
  - **Q4: 1** — the button says "Make your own", with "about you or a friend" beneath.
  - **Q5: yes** — the button appears on a shared Overhype, and public Overhypes appear on creator pages.
  - **Q6: agreed** — a fact's preview card shows its first gag's example picture, with the fact worded for the recipient as the title.
  - **Q7: agreed** — build order as listed above, the loop journey third.
  - **Q8: agreed** — for Top Facts, any of the five reactions counts as up and 👎 as down.
  - **Q9: no** — signed-out visitors' shares add no heat.
  - **Q10: yes** — making an Overhype adds heat, once per person per fact across memes and Overhypes.
- **Answered by David at approval on 2026-11-30** ("q11 no. q12 no. q13 yes. q14 agreed. q15 Yes, just like with the Overhype. approved"):
  - **Q11: no** — a 👎 adds no heat.
  - **Q12: no** — reacting to a comment does not heat up its fact.
  - **Q13: yes** — a signed-out visitor may use the share buttons on someone else's public meme or Overhype; downloading and making stay members-only.
  - **Q14: agreed** — a shared Overhype shows its picture before asking a new visitor's name, as a shared meme does.
  - **Q15: yes, just like with the Overhype** — the meme builder asks whose meme this is the way the Overhype page does: Me, or Someone Else with their name and pronouns.

**How you'll check it.** Automatic tests prove where each button lands, that private things stay private, the counts, and username redirects. You judge the experience: send a fact and a meme about a friend to yourself, look at the preview cards in a messaging app, open the link in a private window, tap the button, sign up and make one. Then react to things, watch Trending, and visit your creator page.

**Costs and risks that are yours.**
- Preview cards for facts and creator pages work only after the Cloudflare worker is redeployed and the site is next published. Both wait for your go-ahead.
- Existing thumbs and hearts are converted in place. They are test data today.
- Everyone's display name, pronouns, picture and public work become a public page, with no opt-out (your 2026-11-06 decision).

## Problem

A shared item has to bring the next person in and get them making one. At HEAD `a78b403`:

- Fact pages, the home page and any profile have no Open Graph tags at all (`artifacts/overhype-me/index.html` has none; the worker serves crawlers only on `/m/*` and `/o/*`).
- The meme share modal is opened only from the owner's bar; a visitor to someone else's meme has no share control. It offers four modalities, the fact modal six, and neither offers all eight.
- Sharing an Overhype posts its slug to `POST /share-intents`, which looks only in `memes` and answers 404, so no Overhype share is recorded.
- A signed-out visitor's button on a meme page goes to `/login?from=<the meme page>`, so sign-up returns them to the meme, not to making one. The Overhype page has no such button.
- Reactions are thumbs on facts and hearts on memes and comments; "trending" sorts by comment count and no client uses it; the home hero draws from the Wilson top 50.
- There is no username column and no public creator page; author names are plain text.
- Home and Search show 20 facts with no way to see more; search history is recorded and shown only in the Library.
- The fact share dialog calls `POST /ai/suggest-pronouns` although the browser already has `inferPronounsFromName`.

## Direction

`docs/ai-context/product-strategy.md` (approved 2026-11-11): "Before launch, the one thing to prove is the loop: someone makes a fact or meme about a friend, sends it, and the friend arrives and makes one." This phase makes that loop work end to end and be demonstrable by a scripted browser journey and by David's own pass.

## Product Intent

A shared fact, meme or Overhype shows a proper preview wherever it is posted, opens for the recipient, and offers one button that takes a new person through sign-up to making their own on that fact. Members can react to what they see, what is hot surfaces, and every creator has a public page. What is private stays private on every surface, proven by one rule and one test suite.

## Must Not Change

- The identity flow's rules (#719 Phases 1–4): a fact page asks for the name first; `/m/:slug` shows content first. One change, David's (Q14): `/o/:slug` shows content first too.
- A verified email gates every authenticated action; an anonymous visitor previews only and makes no picture (D21; strategy, *What must not change*).
- Memes are baked at save.
- A private meme or Overhype opens for its owner and admins only. The detail page alone says "private"; the image, preview card, share copy and reactions answer anyone else as if it did not exist; nothing private is edge-cached (decisions.md 2026-11-21, 2026-11-28).
- Wilson is the all-time ranking (Top Facts, rank on the fact page, related facts).
- The fact pool is identical for everyone.
- No new vendors.
- The child-safety boundary; blind moderation; the legal-safety rules.
- The provenance mark and the drawn marks on every Overhype and every meme made from one.
- ~~A friend's photo stays switched off at launch.~~ Superseded 2026-12-03: on at launch, US only; its US limit and protections are built by their own workstream, not this phase (`decisions.md`, 2026-12-03, *No law firm before launch; counsel waits for real revenue; a friend's photo is on at launch*).
- An already-public edge copy may outlive a visibility change or takedown by up to five minutes; a private response is never newly cached (Issue #596 Phase Two, Q1, 2026-11-30; `PLAN_EDGE_CACHE_PHASE_TWO.md`). This phase adds no instant invalidation.
- Public visibility grants viewing only: an Overhype is reusable as a meme background by its owner alone (`PLAN_PHASE7_OVERHYPES.md`).
- An owner still reaches their own deleted content's thumbnails in the restore window; the public gallery and the private library keep their distinct listings.
- A member who deletes their own account leaves their contributions counted, anonymised; an admin deletion removes them (David, 2026-11-02).

## Settled Decisions

From the gate (David, 2026-11-06; Issue #873), unchanged unless a question above changes it:

- **Reactions.** The row 👍 🔥 😂 ❤️ 🤯 with counts and a small uncounted 👎, on facts, memes and comments; hearts retired, existing ones become ❤️; verified accounts only; one switchable reaction per person per item. Standing rule: any content a person can have an opinion about takes the row.
- **Heat.** Lazily decayed; events are first reaction, share, meme made; constants in admin config (reaction 1, share 3, meme made 5, half-life 90 days at Seed, reviewed at each stage's go/no-go). Trending facts, the hero pool and Trending Topics read heat; Wilson keeps the leaderboard and related facts; zero heat falls back to Wilson.
- **Usernames.** `/@handle`; auto-assigned from the display name on the onboarding screen and editable there; 3–20 characters, lowercase letters, digits, underscore and period, not at the ends; two changes per 14 days; the old handle redirects and is held 30 days; reserved words; admin reassignment.
- **Creator page.** Avatar, name, chosen pronouns, member since, public memes, approved facts, counts, reactions received; an empty state; not-found for a suspended or purged account. "Submitted by" on fact pages; "Generated by" and comment authors link to the page; "see your public page" from the library; no opt-out.
- **Feed and search.** "Load more" on Home and Search (planning reads this as every mode of those two screens, tag views included); search history on the search screen (A13); the share dialog's pronoun suggestion moves to in-browser inference and the AI call is deleted (A3).
- **Private-meme copy** is "This meme is private", no request-access (decisions.md 2026-11-21).

Settled since the gate, and applied here:

- The product is made about a friend (strategy, 2026-11-11). An Overhype is a member's AI picture with its own page, and its visibility works exactly like a meme's (decisions.md 2026-11-28, Q21: 2).
- Hero renders are gone; a meme's picture is the member's own photo or their Overhype; examples are never meme backgrounds (`PLAN_PHASE7_IMAGE_OFFERING.md`).
- Deprecated means removed (2026-11-17): `POST /ai/suggest-pronouns`, the `heart` and `up`/`down` reaction vocabulary and the unused comment-count "trending" sort leave the product when replaced.
- Pre-seed, a legal page change is an editorial version nobody re-accepts (2026-11-28).

Preflight results:

- **The scope's five bugs are closed** (#375, #395, #591, #374, #592; `gh api …/issues/<n>` on 2026-11-30 returned `closed`, `completed`, all 2026-11-21). Increment 1 is therefore the consolidation and the suite, not the fixes.
- **Affected-surface inventory, visibility.** The class is "a read that can reach someone other than the owner". Oracle: `git grep -n -E "isPublic|is_public|canViewMeme|overhypeForRequest|byteAccess|liveContent" -- artifacts/api-server/src ':!*__tests__*'`, read route by route on 2026-11-30. The members found: `GET /memes/:slug`, `/memes/:slug/image`, `/facts/:factId/memes`, `POST /memes/:id/heart`, `GET /overhypes/:slug`, `/overhypes/:slug/image`, `/og/m/:slug`, `/og/o/:slug`, `/share-copy/:memeId/:platform`, `/share-copy/o/:slug/:platform`, `POST /share-intents`, `GET /storage/objects/*`, and the owner-only library routes. No sitemap, no public profile, no meme listing on Home or Search, no Overhype listing. The gallery route writes its public filter inline rather than through a shared predicate. This grep finds reads that name a visibility symbol; a read that names none is not found by it, which is why the suite below is driven from a list of routes, and why a new route's absence from that list is *checked*, not prevented.
- **`memes.status`.** The gallery and permalink do not filter `status`; the library does. unable to verify: whether anything writes a `memes` row with a status other than `live`; a `git grep` for writers of `memesTable.status` during increment 1 would settle it. The rule treats a non-live status as not visible either way.
- **Increment test.** The phase makes one bounded thing true (the loop works and is demonstrable) across six increments that each ship and verify alone. "Every surface" in increment 1 is bounded by the inventory above.
- **Now / next / never** are the gate's, unchanged: next is request-access, mentions (Phase 9), handle terms in the Terms (Phase 14), Issue #883 — Post-launch: a personalised feed ("The Algorithm") built on reactions and heat, and reactions on video; never is anonymous reactions, a negative emoji, view counts in heat, a creator-page opt-out, usernames bought or transferred, a per-person feed pool.
- **Ceremony tier:** product, standard loop. Increments 2, 4 and 5 take the migration review; increment 1 is read against `docs/ai-context/security-model.md`.

## Source-of-Truth Analysis

- **Who may see an item.** Today: `canViewMeme` (per row), `overhypes.ts`'s `accessOf` (wraps it), `liveContent` (SQL), and an inline `is_public = true` in the gallery query. After: one module owns both forms, per row and as a SQL predicate, for both tables. No second copy of the public filter exists outside it.
- **Reaction counts.** The `reactions` rows are the truth; counts stored on a target are derived in the same transaction as the write, as `refreshTargetCounts` does today. Wilson's inputs are derived from the same rows.
- **Heat.** `heat_events` is the record of what was credited; a fact's stored heat is derived from it and can be rebuilt.
- **A handle.** `users.handle` is the current handle; the history table is the only source for redirects and holds.

## Proposed Design

### 1. The privacy rule

One module answers, for a meme or an Overhype and a viewer, one of *viewable*, *private* (exists, live, not yours) or *not found*, and exposes the matching SQL predicate "listable to the public" (public, live, owner not leaving, status live). Every route in the inventory calls it; every listing this phase adds (creator pages, anything ordered by heat) uses the predicate and nothing else. The existing distinctions are kept on purpose and asserted one by one, not flattened into one expectation: only the detail route reveals "private"; a deleted private item is not found; a deleted public meme's detail answers "removed" while a deleted Overhype's permalink is simply unavailable; an Overhype also needs its fact to be active, while a baked meme has its own life; an owner's thumbnails of their deleted content stay reachable, uncached; the owner of a private Overhype gets the generic preview card.

The suite is table-driven: surface × item kind × {public, private} × {live, deleted, owner leaving} × viewer {signed out, another member, owner, admin}, asserting the status, the body's shape and the cache intent header. The list of surfaces is the suite's input, and a companion check fails when a route file names a visibility symbol and is absent from that list. That companion is a detector for my own omissions, nothing more.

### 2. Sharing and previews

- **One share component** for the three kinds of item, offering copy link, native share where the browser has it, X, Facebook, WhatsApp, Telegram, LinkedIn and email. The fact dialog keeps its recipient step (name and pronouns) in front; pronouns are guessed by `inferPronounsFromName`, and `POST /ai/suggest-pronouns` is deleted with its client call.
- **Anyone who can view an item can share it.** The meme page gains a share control for non-owners; the Overhype page's already exists.
- **Email** for memes and Overhypes goes through the invite route, which today accepts only `/` and `/facts/<id>`; it is extended to `/m/<slug>` and `/o/<slug>` and refuses a path whose item the sender may not view. Its rate limits and captcha are unchanged.
- **A share is recorded for all three kinds.** A signed-in member's share writes one record with the item and the modality, replacing the meme-only lookup that drops Overhype shares. The record is written at observable completion or hand-off, as today: after a successful copy, after the share sheet resolves, on opening a platform's window; a failed copy or a dismissed sheet records nothing. A signed-out visitor's fact share keeps today's counter. The share table's migration (item kind, eight modalities) ships in this increment, under the migration review.
- **Signed-out visitors may use the link-sharing controls** on a public meme or Overhype (Q13: yes). They earn no heat (Q9), and download and making stay behind a verified account.
- **Preview cards.** The worker sends crawlers on `/facts/*` and `/@*` to new shell routes, as it does for `/m/*` and `/o/*`. The fact card's title is the fact rendered with the link's `displayName` and `pronouns` when present, validated exactly as the share route validates a recipient's name, and escaped; its picture is the default gag's male example (Q6), with the generic card kept as the fallback for a fact that has none. The worker today builds the shell URL from the pathname alone, so the contract is stated: the worker forwards `displayName` and `pronouns`, and nothing else, to the fact shell; a request carrying either bypasses the edge cache in both directions (it is never stored, and it is never answered from the nameless card's entry); and the address the shell advertises to a human keeps both parameters. The creator card is built in increment 5 with the page.
- **The deployed check** (S8) is a script that, through the real domain and with crawler user agents, retrieves each kind's shell and then the image the shell advertises, and fails unless the shell carries the expected title for that item (for a fact, with a recipient's name) and the image answers 200 as an image. The generic fallback card passing does not pass the check. It runs in the `live` lane after a publish, which is David's to trigger.

### 3. The loop journey

- The button, "Make your own" with "about you or a friend" beneath (Q4: 1), appears on a meme page, an Overhype page and, as today's two buttons, a fact page, for anyone who is not the item's owner.
- Signed out, it goes to sign-up with the *destination* as the safe return-to, not the page it was tapped on. The destination follows what was shared (Q3: 3): from a meme, the meme builder on that fact; from an Overhype, that fact's Overhype page. Every live fact is drawable (David, 2026-11-30), so the Overhype page needs no not-ready branch of its own here; the existing `NotReadyPanel` stays as it is.
- The existing return path is used unchanged (`getSafeSignupReturnTo`, `users.signup_return_to`, `onboardAfterVerify`); the journey adds no new redirect mechanism.
- A recipient's name from a share link stays a browser personalisation and never becomes the new account's name (today's `resolveShareLink` behaviour).
- **The caption's name (Q15: yes, "just like with the Overhype").** The control takes the Overhype page's shape: Me (the default) or Someone Else, with their name and pronouns; it asks for no photo and no permission tick, since a friend's name needs no gate. A signed-in builder seeds the caption from the account (`builderSeedFor`) and shows no control to change it; `createMemeRecord` already accepts a caption name and pronouns separate from the account. The builder gains that control: it starts from today's seed, keeps an explicit edit through the draft and the save, and changes neither the member's profile nor a picture's recorded subject. It adds no photo permission: the picture is still the member's own photo or Overhype.
- A fresh visitor to `/o/:slug` meets the name sheet before the picture today, because only `/m/:slug` is a content-first landing. `/o/:slug` joins it (Q14); the fact page's rule is untouched.

### 4. Reactions and heat

- **Vocabulary.** Six values: the five counted reactions and thumbs-down. One row per person per item, replaced when they switch and deleted when they clear. Overhype becomes a reaction target. Reacting to an item requires being able to view it under the rule in 1.
- **Counts.** Each target stores its five counts, derived in the write's transaction. Writers to one target are serialized: today's `refreshTargetCounts` reads a count and then writes it without holding the target, so two different people reacting at once can both persist a stale count. After this phase a reaction change and its recount cannot interleave with another on the same target, and an account removal's recount follows the same order. The thumbs-down count is stored for Wilson and never sent to a client that is not an admin.
- **Wilson.** Up is any of the five counted reactions, down is 👎 (Q8). `computeWilsonScore` is unchanged, and its duplicate in `lib/seed.ts` is removed in favour of the one function.
- **Heat is a property of a fact, with one definition:** the sum, over the fact's retained credited events, of the event kind's *current* weight decayed by the *current* half-life from the event's time. An event on a fact, or on a meme or Overhype of that fact, credits the fact; a reaction to a comment credits nothing (Q12: no), and a 👎 credits nothing (Q11: no).
- **The stored value is a cache of that definition:** a value and the time it was brought up to date. A read decays it from that time; a write decays then adds, serialized on the fact so two events on different items of one fact cannot lose an update. No scheduled job touches it. Changing a weight or the half-life recomputes every fact's stored value from its events under the new settings, as part of saving the setting, and an admin deletion's removal of events recomputes the affected facts by the same calculation. Incremental upkeep and a rebuild from events therefore agree.
- **Credit is once per person per item per kind** (reaction, share, made), enforced by a unique constraint on `heat_events`, so switching, clearing and re-reacting, or sharing ten times adds nothing. "Made" is credited once per person per fact, for a meme or an Overhype (Q10: yes). Only verified members' actions earn credit (Q9).
- **Readers.** `sort=trending` orders by decayed heat; Home gains a Trending view of it. The hero pool is the top 50 live facts by decayed heat, the same 50 for everyone: today's route removes a member's already-seen facts *before* taking the top 50, which gives each person a different pool, and that changes. Repeat-avoidance now prefers unseen facts *within* the common 50 and falls back to any of them. The draw stays a weighted random one, with heat as the weight. Trending Topics orders hashtags by the summed heat of their live facts. Wherever every candidate's heat is zero, the order is today's Wilson order.
- **Config.** Four `admin_config` rows (weights 1, 3, 5; half-life 90 days), seeded by migration, with a card on the admin config page.

### 5. Creator pages and usernames

- **Handle.** Stored lowercase and unique without regard to case. Assigned at onboarding from the display name, with a numeric suffix on collision, shown and editable on that screen. Existing onboarded accounts are assigned one by the migration's backfill. An account that has not onboarded has none and has no page.
- **Changes.** Two per rolling 14 days. On change, the old handle goes to the history table: for 30 days it redirects to the current handle and cannot be claimed; after that it is free. A purged account's handle is held the same 30 days and redirects nowhere.
- **Claiming is one operation** that holds a handle exclusive across current handles and unexpired holds together, so a rename racing a claim cannot both win; two separate unique indexes do not give that.
- **Reserved words** live in code and cover the product's own names and roles (admin, support, overhype and the like). The `@` prefix means no handle can collide with a route.
- **Admin reassignment** sets an account's handle to a system-assigned one, writes the audit record, and does not count against the member's two changes.
- **The page** is public and lists only what the rule in 1 calls listable: public memes, public Overhypes (Q5: yes) and approved facts, newest first with "load more", plus counts and reactions received. It answers not-found for an unknown handle, a suspended account, an account being deleted, and a purged one. Its data route is not edge-cached, so an item made private leaves it on the next load.
- **Links.** "Submitted by" appears on fact pages; "Generated by", "Overhyped by" and comment authors link to the page; a departed member's name stays "Former member" with no link; the library links to "your public page".
- **The Privacy page** is checked against what the page publishes; if it does not already say a member's name, pronouns, picture and public work are shown publicly, that sentence is added as an editorial version.

### 6. Feed and search

"Load more" on Home and Search uses the `offset` and `total` the facts route already returns, in every mode those screens have: newest, top, a text search, a `#tag` search, and Home's tag filter. Home filters additional selected tags in the browser today, over one request of 100; the total and the pages must describe the effective filter, so that filtering moves to the server. Results past the first page are reachable in every mode; accumulated results reset when the filter changes. The search screen shows the member's recent searches, which `GET /users/me` already returns, each re-running the search.

## Data Model and Migration Impact

Three schema changes, each under the `overhype-migration-review` skill.

**Share records (increment 2).** The share table today requires a meme and its constraint allows four modalities. It is extended to name a meme, an Overhype or a fact, and the eight modalities; existing rows are meme rows and stay valid unchanged.

**Reactions and heat (increment 4).**
- `reactions`: the type vocabulary changes (`up`→thumbs-up, `heart`→❤️, `down`→thumbs-down); the unique index becomes one row per (user, target type, target); `overhype` joins the target types. Rows whose `user_id` is null (departed members) are converted and keep counting.
- Before the index changes, the migration counts people holding more than one row on one item (possible today only as an up and a down on one fact). It keeps the newest and reports the number removed. Expected zero; unable to verify: the production count; the migration's own report settles it.
- Targets gain their five stored counts; `heart_count` on memes and comments and the gallery's "top" sort move to the new total; `facts.upvotes`/`downvotes` stay as Wilson's inputs, recomputed from the Q8 rule.
- `facts` gains heat and its timestamp, starting at zero, so every ordering begins as today's Wilson order.
- `heat_events` (person, fact, kind, item kind, item, time), unique per person, kind and item. A member who deletes their own account keeps their reactions and credit counted with the person set to null, as reactions do today; an admin deletion removes both and the counts and heat are rederived.
- Row states: converted; already converted on a re-run (no-op, the migration is idempotent on the new vocabulary); removed as a duplicate (counted); a target with no reactions (counts zero). Rollback is the down-mapping of the vocabulary; a 🔥 has no pre-image and maps to up, which is stated in the migration.

**Usernames (increment 5).**
- `users.handle`, nullable, unique case-insensitively, with a format check constraint; `users` records what the change limit needs.
- A handle-history table: handle (unique among held rows), account, when released, held until.
- Backfill: every onboarded, active account gets a handle derived from its display name. Row states: assigned; assigned with a suffix (counted); skipped as not onboarded (counted); display name yields nothing usable (assigned a generated one, counted). Idempotent: an account that has a handle is not touched.

## Admin/User UX Impact

- **Reaction row:** signed out or unverified, the row shows counts and a tap leads to sign-in, as hearts do today. The member's own choice is marked; a failed write restores the previous state and says so.
- **Share component:** each modality reports its own result (copied, sent, failed with the reason the route gives, such as the hourly limit).
- **Creator page:** loading, empty ("nothing public yet"), not-found, and "load more" exhausted.
- **Onboarding:** the handle field shows availability as the member types, the format rule when broken, and "taken" or "reserved" distinctly. The profile page offers the same field with the changes remaining and the date the next one frees up.
- **Admin:** the config card for heat; the reassign action on the member's admin page, with its audit entry.
- **Moderation:** a display name was already public on comments; a handle is new public text chosen by a member, so it passes the same moderation policy a display name passes (the format rule is its own: the personal-name validator refuses underscores, which handles allow), and admin reassignment is the remedy.

## Security, Permissions, and Validation

- Every new public read (creator page data, the two preview shells, anything heat-ordered) goes through the rule's predicate; the suite's surface list gains each one in the PR that adds it.
- The fact preview shell reflects a name from the query string into HTML served to crawlers: validated by the recipient-name validator, escaped, and uncached when present.
- The invite route's new paths are checked against the sender's right to view the item, so email cannot be used to probe or leak a private slug's existence.
- Reaction, share-record and handle writes sit behind the existing verified-actor gate; handle writes are rate-limited beyond the two-per-14-days rule to stop enumeration of taken names; the availability check answers the same for "taken" and "held".
- Admin reassignment requires a signed-in admin and is audit-logged.
- Thumbs-down counts never leave the server except to admins.

## Testing Plan

Runners as named in `docs/tests/TESTING.md`: the API suite, the frontend suite, and Playwright under `artifacts/overhype-me/e2e`.

- **The privacy suite** (increment 1), as described in Proposed Design 1: no viewer other than owner or admin receives a private or non-live item's content from any listed surface, and no private response carries a public cache intent.
- **Sharing:** each kind offers the eight modalities; a share by a member is recorded for each kind; the invite route refuses a path the sender cannot view; route tests for the two new preview shells, including a hostile name and two different recipient names on one fact producing two different cards, neither served from the other's cache; a worker-handler fixture that routes each of the four path families to its shell and, with a nameless fact card already cached, serves two recipient variants of that fact with the right names and stores neither.
- **The loop journey** (Playwright, a new `e2e:loop` suite): a sender makes a meme captioned for a friend through the builder's control (the saved meme carries the friend's name and the sender's account is unchanged), uses the real share control on it and on a fact, and the test captures the link each produces; a fresh signed-out browser opens that link, and an Overhype's, taps the button, registers, confirms, onboards and lands on the destination Q3: 3 names (the builder from a meme, the Overhype page from an Overhype) with the fact chosen; the recipient name from the link is not the new account's name.
- **Reactions:** one row per person per item under concurrent writes; different people reacting to one item at once leave stored counts equal to a recount; switching moves a count rather than adding one; an unviewable item cannot be reacted to; counts equal a recount from rows.
- **Heat:** credit is once per person, item and kind; events on different items of one fact at once lose nothing; the incrementally kept value equals a rebuild from events, including after a weight change, a half-life change and an admin deletion; an all-zero pool orders exactly as Wilson does today; two accounts with different viewing histories are offered the same hero pool.
- **Usernames:** the format rule at its boundaries; case-insensitive uniqueness under a race; the change limit; redirect and hold for 30 days and release after; reserved words; a suspended, leaving or purged account's page is not-found; the page never lists a private item (this is a row in the privacy suite).
- **Migrations:** each backfill's row-state counts on the legacy fixture, and a second run changing nothing.
- **Deployed check:** the S8 script, in the `live` lane after a publish.
- **UAT (judgement only):** whether the cards look right in a real messaging app; whether the journey feels like one step; whether Trending feels right at the chosen weights; the creator page's look.

## Implementation Steps

One PR per increment at least, in this order (Q7, agreed):

1. The privacy rule and its suite.
2. Sharing and previews (the share-record migration; fact shell and card; the worker's new routes; the deployed check).
3. The loop journey and its Playwright suite.
4. Reactions and heat (migration review).
5. Creator pages and usernames, with the creator card (migration review).
6. Feed and search.

Then David's pass over the whole loop, which demonstrates the strategy's sentence: he sends a fact and a meme about a friend, and the friend's browser arrives and makes one. A friend's name is enough for this; Someone Else's photo stays off. Building does not start until Issue #1289 — Launch Phase 7 — The image offering is built (the gate's rule).

## Risks and Mitigations

- **The worker deploy and the publish gate the preview cards.** Everything else is testable on the dev app; the cards are proven by fixture until then, and the deployed check closes the gap after David's publish.
- **Increment 3 lands on Phase 7's screens while Phase 7 is still being built.** Mitigated by the gate's own rule: this phase builds after Phase 7.
- **Heat can be gamed.** Mitigated by Q9's recommendation, the once-per-person constraint, and the weights being admin config.
- **A public page for every member, no opt-out.** David's 2026-11-06 decision; the page shows only what was already public item by item, plus the handle.
- **Reaction conversion loses the up/heart distinction on rollback.** Stated in the migration; the data is test data until the seed.

## Questions for David

- **Q3 to Q10** were answered on 2026-11-30; the answers are quoted in the Summary and applied above. On Q3 David chose 3, where I recommended 1 and Astra 2.
- **Q11 to Q15** were answered at approval on 2026-11-30; the answers are quoted in the Summary and applied above. None is open.

## Definition of Done

- Each increment's PR merged under the standard bar, with its tests as in the Testing Plan green in CI.
- The privacy suite's surface list contains every route the inventory names and every route this phase adds.
- The `e2e:loop` journey passes in CI.
- The deployed check passes through the real domain after David's publish.
- No caller of `POST /ai/suggest-pronouns`, no `heart`/`up`/`down` reaction type and no comment-count trending sort remains.
- The loop can be exercised in the product: David's pass, end to end.
