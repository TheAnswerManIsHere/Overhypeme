# Decision Log

> Append-only record of **settled** decisions — the *why* and *when* behind the
> "don't reverse without David" list in
> [`product-direction.md`](./product-direction.md). Newest first. If a decision
> should be revisited, don't silently reverse it — raise it with David and, if it
> changes, add a new entry that supersedes the old one (leave the old entry in
> place as history).
>
> Format: **date · title** — Decision / Why / Reference / Revisit if.
> Dates are approximate where anchored only to a PR; the PR number is the durable
> reference.

---

### 2026-12-26 · How a change reaches production on AWS, and how it comes back (Issue #2386, Q3 to Q8)

- **Decision:** David approved [`PLAN_SDLC.md`](../plans/PLAN_SDLC.md), a companion to the AWS plan. A version is put in front of him only when every test has passed on that exact commit and staging ran that exact image, and there is no waiver (Q3: 1). Replit's Publish button is not gated: it is being retired.
- **Recovery targets are staged, and cost nothing extra before revenue** (Q4). David: *"We should keep it reasonable at seed and tighten it once we're in production. If there are expenses, they should only kick in once we're at revenue."* So **production's database starts without the standby the AWS plan describes**; the plan's table has the targets for each stage.
- **When he cannot be reached** (Q5: 1), someone he trusts holds sealed instructions for recovering his accounts, and approves nothing.
- **Claude may close the site without him for two reasons only** (Q6: 1): private data showing, or data being destroyed. Only David reopens it.
- **David alone may delete a store that a recovery replaced** (Q7: 1). The AWS plan had given that to nobody.
- **A deletion whose cancellation a disaster may have lost is held past its promised date** (Q8: 1), out of everyone's sight and reported to him. The Privacy page says so before it can happen.
- **After a recovery the more careful state wins:** what cannot be proven stays withheld, and his approval does not lift it.
- **Two gates:** the move to AWS waits for increments 1 to 4 and the drills marked *Cutover*; Seed waits for increment 5 and his acceptance of the whole arrangement.
- **Revisit if:** there is revenue (the standby and the tighter targets are then priced and brought to him), or a drill misses its target.

### 2026-12-26 · Claude keeps full Cloudflare access until AWS is live and working (Issue #2386, Q9)
- **Decision:** David: *"Let's keep you with full permissions for now. Once we're cut over and we know things are working we can lock it down."* A Claude session's Cloudflare key may change the live site, its routing and its Worker, with no approval, until the cutover to AWS has finished and been seen working. Then the session takes the read-only key, already made and named **Claude read-only** in Cloudflare, and the full one is deleted. AWS production changes and releases still wait for David's Approve.
- **What it changes in `PLAN_AWS_HOSTING.md`:** the plan's text stands, except that the Cloudflare half of Q4, and the Cloudflare and R2 parts of Phase 0's lines 6 and 9, are met at that lockdown instead of before the increments. Until then the copy of the backups in Cloudflare is not out of Claude's reach; the copy in AWS is.
- **Overrode:** Claude recommended locking now and putting each bundle of Cloudflare changes under one approval, because every session holds the key and a mistake could take the site down. David's reason: *"We're going to need to make several changes to do this migration!"* An outage before launch also costs little.
- **The lockdown is known to work:** with the read-only key, all 17 attempts of `infra/bootstrap/session-refusals.sh` were refused on 2026-12-26. The ones on the locked backup count only once it exists.
- **Every key is still replaced before launch:** *"Once we're really ready for launch, we're going to cycle all our keys everywhere anyway"*, which repeats [the 2026-10-07 entry](#2026-10-07--every-credential-is-rotated-before-seed-mythos-runs-the-offensive-security-lane).
- **Revisit if:** the cutover is done and working (then it ends), or Seed arrives first.

### 2026-12-25 · A caption opens clear of faces and speech bubbles on an AI Image (Issues #2295, #2377)

- **Decision:** each new AI Image is looked at once by OpenAI's utility model as it finishes, and only the positions of its heads and bubbles are kept. Its caption opens clear of the star's head first, then the bubbles, then anyone else, as small as 60% of its usual size if that is what it takes (Q8: 1). It is a starting place: once the member sets a size or a position, theirs stays. A member's own photo is never looked at (Q7: 1), and an AI Image from before this is not looked at later.
- **Why:** David: *"By default, the text covers David's face and the speech bubble. Can we have the AI automatically detect where those are and adjust the text to not cover them by default?"*
- **On Claude's recommendation:** the star is told by what the scene says they are doing, never by likeness; a look that fails never holds up or refunds a picture; and it is never repeated, even when its answer was lost.
- **Reference:** [`PLAN_ONE_BUILDER.md`](../plans/PLAN_ONE_BUILDER.md), increment 7; `lib/memberPictures/look.ts`; `clearCaptionPlacement`.
- **Revisit if:** members often move a caption that opened clear, or the smaller words read badly on a phone.

### 2026-12-25 · Development gets the bare minimum of checks; every suite runs before a release (Issue #1971)

- **Decision:** a pull request runs `Build`, and `Test` when `lib/db/` changes. A push to `main` runs `Build`. Every other suite, the locked acceptance tests included, runs on `main` nightly and on request, and nothing is released without all of them green on its exact commit. A failure found there holds the next release, never a merge.
- **Why:** David: *"I can't believe that it's worth it for us to spend 20 minutes on CI checks to implement something like adding a button."* Then, to a proposal to pick tests by feature: *"there's no point in running checks in development that we can run prior to pushing to production ONCE?! … It doesn't matter if we KILL development entirely with a PR. We'll fix it."* And: *"Know what the real risks are and mitigate them."* Those are a bad release (the complete run), data nobody can recreate (`Test` on `lib/db/`), and code that stops every session (`Build`).
- **Measured, 2026-12-21 to 12-25:** 208 merged pull requests, 73 of the 129 product ones under 100 changed lines, all through the same 20 minutes; on all 86 compared, CI ended after the code review, by a median 15 minutes.
- **Accepted:** the dev site can break, and a break may be found up to a day later among that day's merges.
- **Supersedes:** "every test still runs before a merge" and the reuse of a pull request's results on `main` (Q5, 2026-12-17), and `Lock drift: disjoint` (Q5, 2026-12-23).
- **Revisit:** before Seed, when `main` or staging matters to someone else.

### 2026-12-25 · The builder starts with who, and the free photo is offered only at the end (Issues #2295, #2384)

- **Decision:** "Overhype me" always means an AI Image. The form has no **How it works** and no choice of picture source: after the pinned fact it starts with **Who are we Overhyping?**. An Overhype on a photo, free, is offered only at **Make it**, only to a member with no Hy or one AI cannot draw for, below and quieter than the offer to buy, and it takes their choices along. An unfinished one is offered to continue whatever the balance.
- **Why:** David, on the UAT of increment 5: *"There's almost no value in creating an old-school meme with just your photo. The real value of the platform is in the AI generation. It's what we want people to pay for and what the default should be. If someone doesn't have any Hy and wants to do something for free, that should be a secondary option they can choose at the end. Nobody reads the instructions."*
- **Two overrides of Claude's recommendations (David, the same day):** *"Facts should show all the visualizations that are available. Let the user pick. Newly uploaded photo of a friend DOES NOT need to be uploaded again. That's annoying. Never make the user suffer."*
  - Every visualization a fact has is a card to pick, its only one too. Claude had shown a lone one as an example with nothing to press.
  - A friend's new photo may back an Overhype made on the photo itself. Claude had kept it to AI Images alone and asked for the photo again. It is still never listed with the member's photos and is deleted on the same schedule; the finished Overhype has its own file. On Claude's recommendation, that Overhype stays out of search engines, as one made from an AI Image of a friend does.
- **The rule to carry forward:** where a protection would make a member do something twice, change how it is built before asking them to.
- **Supersedes:** the first screen's two choices and **How it works** in the entry below; "used for that Overhype only" now covers an Overhype on the photo itself in [the friend's-photo entry](#2026-11-28--who-are-we-overhyping-a-friends-photo-with-fewer-guardrails-issues-1356-1360).
- **Reference:** [`PLAN_ONE_BUILDER.md`](../plans/PLAN_ONE_BUILDER.md), increment 6.
- **Revisit if:** members with no Hy leave at **Make it** without noticing the free way.

### 2026-12-25 · The builder's first screen offers two choices, and keeps the fact in view (Issues #2295, #2376)
- **Superseded in part (2026-12-25):** the two choices and **How it works** are gone ([The builder starts with who](#2026-12-25--the-builder-starts-with-who-and-the-free-photo-is-offered-only-at-the-end-issues-2295-2384)); the pinned fact stands.

- **Decision:** the first screen offers a new AI Image or the member's own photo, and nothing else. AI Images a member already has are not listed there: one is made into an Overhype from the Library, for free. **How it works** comes first, whichever is chosen, and the fact's text stays pinned at the top while the drawing form scrolls. A fact too long to pin whole shows its beginning and an ellipsis, with nothing to open the rest.
- **Why:** David, on the UAT's screenshot: *"there's just too many choices because we're choosing if I should create an AI overhype or a photo overhype, and one's free and one's not, and then it's free again. It's way too confusing."* On the ellipsis: *"The reason it's pinned is so you don't forget which fact you're Overhyping."*
- **Accepted with it:** someone who drew an AI Image and left can pay for a second without being reminded of the first.
- **Reference:** [`PLAN_ONE_BUILDER.md`](../plans/PLAN_ONE_BUILDER.md), increment 5.
- **Revisit if:** members buy a second AI Image of a fact because they forgot the first.

### 2026-12-26 · The free Hy's taste of Legendary is said out loud, and offered again under Share (Issue #2429)

- **Decision:** while a member's free Hy is unspent, every look and the outfits button say "Free this time". Looks are pictures to tap, for everyone. The Overhype that Hy made shows its maker the looks and outfits they have not used, directly under Share, with "Go Legendary".
- **Why:** David: the free Hy should open "most of the Legendary features ... but maybe not all of them"; looks and outfits stay the two it opens. On the row's place, shown a picture of it lower down and of it under Share: *"Users won't know to scroll."*
- **What it settles:** the row is an exception to the rule of 2026-12-24 that only a page's main buttons stand at the foot of a phone. It gives up its words, then its names, before the picture gives up room, and Share stays the one orange button.
- **Never:** the member's own picture drawn in a locked look as a teaser: every one is a paid picture given away.
- **Reference:** [`PLAN_FREE_TASTE.md`](../plans/PLAN_FREE_TASTE.md); [`membership-entitlements.md`](membership-entitlements.md).
- **Revisit if:** members share less from an Overhype with the row on it than from one without.

### 2026-12-25 · After an AI Image, the caption screen is only about the words (Issues #2295, #2353)

- **Decision:** the caption screen on an AI Image asks for no picture, person or layout: those came with the image. Its text controls are open and are the screen's subject; **Advanced options** stays closed. Changing who, the shape or the picture means drawing another. On a member's own photo those questions stay, with the photo picker straight after the choice of source, above who it is about and the layout. Pressing a Fact Visual Interpretation chooses it, with no second screen.
- **Why:** David, on the UAT's screenshots: *"Just tap to select and that's it. Don't ask to pick the picture at this point, we've already done that. Don't ask who were Overhyping, that's already been done. Don't ask for the layout again after it's been chosen in the AI image generator. This screen should only be for adjusting the text."*
- **On Claude's recommendation:** what a member had changed on an AI Image is kept under that image, apart from the photo work on the same fact; a name typed for a friend or pet follows the caption's own naming rule as it is typed, since it can no longer be corrected afterwards; an image that recorded no name is captioned as the member.
- **Reference:** [`PLAN_ONE_BUILDER.md`](../plans/PLAN_ONE_BUILDER.md), increment 4.
- **Revisit if:** members ask to change the name or shape of a finished AI Image without drawing it again.

### 2026-12-25 · Virtual outfits are a Legendary perk, sold before Seed (Issue #2281)

- **Decision:** the star of an Overhype can wear one of the outfits we designed. Wearing one comes with Legendary. A member's one free Hy may also be used on any outfit, as with looks. Everyone can look through them all; pressing a locked one opens the offer naming it. The step opens folded, as one row.
- **Why:** David, on seeing 53 of them: *"It's easy to find but takes up too much room by default. We're going to make it a legendary feature so it'll be locked for standard users but we should make the selection collapsed unless they expand it."* He chose to build it before Seed over a recommendation to wait.
- **What it settles:** any outfit goes on any fact, and one that fights the joke is funny, not wrong. All 53 stay; one that draws badly is corrected, not removed. People's and pets' outfits stay apart. Original designs only: no recognisable characters, brands or team kits, and nothing revealing or humiliating.
- **A pick closes the step** (David, 2026-12-25, trying it on the dev site): *"tapping an outfit image should select that outfit and close the picker. Remove the "Done" button. If they want to chose a different outfit they can open the picker again."* This replaces the plan's "It stays open so they can compare". On Claude's recommendation, "Whatever the scene calls for" closes it too, a locked outfit still opens the offer and closes nothing, and the arrow keys only move through the outfits.
- **Without Legendary, outfits have a button of their own** (David, 2026-12-25): *"When a user is not Legendary, you should have a separate button that takes you to the legendary only outfits rather than combining the "Whatever the scene calls for" and Legendary outfits under a single button."* The default is a choice always on show; "Legendary outfits" under it opens the outfits in place. On Claude's recommendation this includes a member who still has their free Hy, who may wear any of them. A Legendary member keeps the one row.
- **The free Hy** (David, 2026-12-24): Astra recommended keeping outfits locked there too, without having seen that decision. It stands.
- **Reference:** `docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md`; [`membership-entitlements.md`](membership-entitlements.md), *Virtual outfits*.
- **Revisit if:** outfits in Overhype Reels are built, or an outfit is ever sold on its own.

### 2026-12-25 · Hosting moves to AWS before Seed, one way; Replit is retired (Issue #2386, Q1: 1, Q3: 2, Q4: 1, Q6: 1)
- **Decision:** Overhype.me moves from Replit to AWS behind Cloudflare before Seed, in two steps: staging and per-pull-request test sites first, then a rehearsed production cutover. Cloudflare, GitHub, Sentry and Stripe stay. The plan is `docs/plans/PLAN_AWS_HOSTING.md`.
- **Why Replit goes:** David: Replit "is hosting the app and the development environment stops working after a few minutes"; the dev site slept through eight Stripe deliveries, and a publish applies Replit's own schema change ahead of the app's migrations (the 2026-11-24 and 2026-11-27 entries).
- **Why AWS (Q3: 2):** David: *"Nobody ever got fired for buying IBM"*, and *"I will gain expertise in using their platform which is an important and transferable skill."* His requirement: *"I need to be 100% confident that you can run all the sysops without needing me or another system administrator."* Claude first recommended Render from memory, was told to research it, and reversed to AWS on the evidence: Stack Overflow 2026 has AWS at 41.8% against Render 3.0%, Railway 2.6% and Fly.io 3.2%; Railway had a secrets breach in October 2026; Fly.io is closing 11 of 17 regions in 2027; Render gives no support response target or uptime guarantee below Enterprise. The record is `docs/plans/research/hosting-research-2026-12-25.md`.
- **One way:** David, during planning: *"We're not moving back to Replit if 'something goes wrong'. We'll fix what went wrong. I don't want you to build infrastructure to safely return."* No reverse path, abort rehearsal or recovery period on Replit is built.
- **Superseded in part (2026-12-26):** the Cloudflare half of the approval waits until AWS is live ([Claude keeps full Cloudflare access](#2026-12-26--claude-keeps-full-cloudflare-access-until-aws-is-live-and-working-issue-2386-q9)).
- **Approval (Q4: 1):** a production release, and a change to Cloudflare's production routing or Worker, goes live only on David's Approve on GitHub. Claude's everyday Cloudflare credential becomes read-only. Claude first proposed leaving Cloudflare as it is; Astra showed the Worker runs on visitors' requests, and Claude changed its recommendation.
- **Unattended authority (Q5):** David: *"You should be able to do anything non-destructive and that doesn't take down the site. The more autonomous you can be, the better. I'm all in on AI."* That sentence is the test for what Claude may do to production without him. Astra had recommended a narrower list without rollback.
- **Kept possible, not built:** Kubernetes with Talos Linux and Sidero Omni on AWS, as a demo shadow of production. The app stays one standard container image, configured from the environment, with its queue in PostgreSQL, media behind the S3 interface, and no AWS-only service inside its code without a written exit.
- **The repository stays public:** David, the same day: *"I'm planning on keeping the repo public permanently. Maybe I can be convinced to make it private at some point, but I like the idea that it's available for people to see and learn from. I'm not worried about a copy."* This supersedes the 2026-12-22 trigger (private once there is real revenue; Issue #2131) until he says otherwise. The code stays proprietary under `LICENSE`.
- **Supersedes:** the 2026-11-20 entry "Hosting stays portable" in one respect: the app no longer stays on Replit Autoscale through launch. Its portability rule stands and now applies to AWS. At cutover it also supersedes the 2026-12-03 HSTS entry (the app sends the header on AWS), and the publish rules of 2026-10-28 and 2026-11-24 end with Replit.
- **Revisit if:** Phase 0's access proof fails with no working fallback; the plan then returns to David before anything depends on AWS.

### 2026-12-24 · Questions about tests are never David's (Issue #1971)

- **Decision:** what a test checks, how, where, whether it is repaired, added or removed, and what to do when a reviewer refuses it are settled by the agent, with Astra as the second opinion. None of it is put to David, as a question, an option or a request for a waiver.
- **Why:** David: *"Please stop asking me about tests. I really have no idea what the right answer is to any of your questions. These are all technical issues. You should be figuring this out. If you need a second opinion, feel free to ask Astra."*
- **What it changes:** a third refusal over one requirement of a locked test used to go to him. It goes to Astra instead, as one focused question, and the agent decides and records any gap it leaves (KITT PR #383).
- **What it does not change:** both assessors still have to agree before a locked test changes. What the product should do, and what a plan item promises, are still his.
- **Reference:** [`agent-working-rules.md`](agent-working-rules.md), *Which question is his*; [`planning-contract.md`](planning-contract.md), section 9.
- **Revisit if:** David asks to be consulted.

### 2026-12-24 · The tools that reset and adopted production's database are retired (Issue #1971)

- **Decision:** `production-reset.ts`, `production-adopt.ts`, their libraries, runbook and 28 tests are deleted. The check run after every publish stays, with the comparison they shared.
- **Why:** David, answering Q6 of the test proof: *"Q6 1."* They did their one job on 2026-10-30, and their tests took about 77 seconds of every full run. What still protects something is kept: `phase18.structureCheck.test.ts` compares a build with its own dump and restore, which is how a CHECK written in a form PostgreSQL prints differently is noticed.
- **Kept:** the case record and final capture in the backup bucket, under `cases/`, and `RESET_PRODUCTION_DATABASE_URL`, which the structure check reads production through.
- **Reference:** [`migrations-and-backfills.md`](../engineering/migrations-and-backfills.md), *How a database receives a change*; the code at `15b6d68d`.
- **Revisit if:** production's database is to be replaced again: a new one arrives refused, and the tools come back from history first.

### 2026-12-24 · A page's main buttons are always on screen (Issue #2286)

- **Decision:** on a meme's, an Overhype's and a fact's page the main buttons are on screen when the page opens and stay there however far it is scrolled, on every device: side by side above the tab bar on a phone, beside the picture on a computer's or a tablet's meme and Overhype pages, along the foot of the window on its fact page. The picture gives way to them, whole. A fade and an arrow show while there is more of the page below, and nothing floating (Help, Report a Bug, a notice) covers a button.
- **Why:** David: *"it's unclear what the call to action is to share it or to create something new because the button is below the fold. So we need to adjust that such that the call to action buttons are not being hidden anywhere when we render a page."* And: *"Make sure it's clear that the screen is scrollable."*
- **Computers too** (Q4: 1): the buttons stay in view while scrolling there as well.
- **Everywhere else a screen has one thing to do** (increment 2): the finished drawing's Continue, Hype me, Use this photo, and every button of a fact card in a list, from a 320 × 568 phone up. A button that already fits where it is stays there; one that would not is held at the foot of the screen.
- **On Claude's recommendation:** which buttons a page has is decided where it was (`itemActions`, `FactDetail`); a page with one button gives it the width, and one with none has no bar. Delete and the other lesser controls stay in the page.
- **Reference:** [`PLAN_BUTTONS_IN_VIEW.md`](../plans/PLAN_BUTTONS_IN_VIEW.md); `artifacts/overhype-me/src/components/layout/MainButtons.tsx`.
- **Revisit if:** a page needs a third main button: the strip is taken from the picture.

### 2026-12-24 · Every making path ends in a finished Overhype, and an AI Image is an ingredient (Issue #2295)

- **Decision:** David, in session chat; plan [`PLAN_ONE_BUILDER.md`](../plans/PLAN_ONE_BUILDER.md), approved 2026-12-24.
  - **A finished drawing opens the caption step** with that picture and every default ready, still adjustable (Q2: 2). It no longer opens its own page.
  - **One orange button, "Overhype me"**, starts every path (Q5: 1). The builder's first step asks whether to make an AI Image, which costs a Hypium, or to use the photo as it is, which is free.
  - **A bare AI Image leaves its maker's public page once an Overhype is made from it** (Q3: 1), and with it the counts and reactions shown there and search. It stays out for good, that Overhype made private or deleted included; its own link still opens and it stays in the Library. The save marks the picture (`user_ai_images.used_in_overhype_at`), because a purged Overhype can no longer say what it was made from.
  - **An AI Image's page leads its maker to "Turn this into an Overhype"**, with Share, or "Make it public to share", the quiet step under it.
  - **A new AI Image starts private to its maker, free members included** (Q6: 1). Saving a public Overhype does not publish the AI Image under it. The maker can publish it from its page or the Library; making it private again takes Legendary, as before.
- **Why:** David: *"We should treat the OHP as an ingredient, not a final result."* and *"The image of someone doing a fact without the text is going to be useless 99% of the time. Therefore the only real CTA is building a meme."* The picture is asked about once, where the finished thing's own visibility is chosen.
- **On Claude's recommendation:** the drawing is handed to the caption step in the page's address (`/facts/<id>/meme?picture=<slug>`), not in the browser's storage, so a reload, a second tab or a purchase in between cannot lose it.
- **Supersedes,** in the 2026-11-28 entry *Overhypes: an AI picture is made from the fact page*: "public by default" for a new AI Image, "Make a meme" beside "Overhype me", and "Turn this into a meme" as the way on.
- **Built in three increments:** the finished drawing and its visibility; the one button and first step; the pages, the share window and the Library rule.
- **Reference:** `artifacts/overhype-me/src/pages/MakingPage.tsx`; `artifacts/api-server/src/lib/memberPictures/command.ts`.
- **Revisit if:** members publish bare AI Images often enough that they are wanted for their own sake.

### 2026-12-24 · The rename reaches the addresses and the system's own names (Issue #2297)

- **Decision:** David, in session chat, after reading the plan built on his first answers. A finished Overhype's address is `/o/<slug>`; the AI Image moves to an address of its own; the Library's link keys follow the new names; and the system's own names (tables, routes, stored kinds, files, code) say "overhype" for the finished thing and "AI image" for the bare picture. Nothing has to stay compatible with the past: old `/m/` links, the old meaning of `/o/` and old Library keys may stop working.
- **Why:** David: *"I think I changed my mind about updating the slug naming and link names. Let's do it now when breaking something is cheap. Once we're in production we can't afford to break something. Please make overhypes use /o/ and update the library link keys. Nobody is using the site yet so we don't need to maintain consistency with the past. Make sure everything in the system is named and referenced appropriately with the new naming convention."* Claude agreed: code that says `overhype` for the bare picture while the product says "Overhype" for the finished thing makes every later change translate, and one that forgets attaches a rule to the wrong object.
- **Supersedes,** in the entry below: "The addresses keep their letters" (his earlier Q1: 1) and "Internal names do not change".
- **Claude's proposal, in a plan David has not yet approved; nothing is renamed yet:** the AI Image's address is `/i/<slug>`; Library keys `overhypes` (the default), `ai-images`, `photos`; routes `/api/overhypes` and `/api/ai-images`; stored kinds `overhype` and `ai_image`; tables `overhypes`, `overhype_enlargements`, `quarantined_overhypes`. The AI Image is renamed first, so "overhype" never means both at once. Files already stored stay where they are. Applied migrations, dated plans and decisions, model instructions and the fact classification `internet_meme` are not renamed. If the approved plan differs, the plan wins, and this line is corrected with it.
- **Sequencing:** after Issue #2295's last increment has merged; until then every name is as it was, and Issue #2295 builds to its own plan.
- **Reference:** Issue #2297; [glossary](./glossary.md#overhype).
- **Revisit if:** Issue #2295 is abandoned or reshaped, which reopens the order.

### 2026-12-24 · The word "meme" leaves the site: the finished thing is an Overhype, the bare AI picture is an AI Image (Issues #2295, #2297)

- **Decision:** David, in session chat. Copy a person reads never says "meme". The finished, captioned product is an **Overhype**, in two types: an **Overhype Photo** (a still) and an **Overhype Reel** (a video, not built yet). The bare AI picture with no words on it, called an Overhype since 2026-11-28, is an **AI Image**. In the Library, "My Overhypes" shows finished ones and the bare pictures sit under "My AI Images".
  - **The addresses keep their letters** (Q1: 1, the Library session): `/m/<slug>` opens a finished Overhype and `/o/<slug>` opens an AI Image, so every link already shared keeps working.
  - **The change reaches everything a person reads** (Q2: "everything"): the member site, help pages, emails, link previews, legal pages and admin screens, admin screens last. A legal page changed for this ships as an editorial version nobody re-accepts.
  - **The bare picture's name is "AI Image"** (Q3: 1), taken from his "AI Images or something like that".
  - **Internal names do not change:** the `memes` and `user_ai_images` tables, the `/api/memes` and `/api/overhypes` routes, item kinds and identifiers keep their words. A rename there would be a migration with no gain a person could see.
- **Why:** David: *"We should get rid of the work "meme" everywhere on the site and instead refer to them as "Overhypes". There are two types of "Overhypes": 1) Overhype Photos. 2) Overhype Reels. What we're currently calling Overhypes (the bare AI image without the words) should be renamed "AI Images" or something like that. Keep the name Overhype for a completed product that is the meme."* The bare picture carries no joke once it leaves the site, so the product's own name belongs on the thing people share.
- **Supersedes:** the **Naming** line of the 2026-11-28 entry below ("A member's AI picture is an Overhype. 'AI picture' leaves every member-facing surface"). The rest of that entry stands, read with "AI Image" for its "Overhype"; what Issue #2295 changes of it (where a finished drawing leads, who sees a new AI Image) is recorded with that work.
- **Built in two workstreams:** Issue #2295 (one builder) writes the new words on the builder, the fact card and fact page, both item pages and their share window; Issue #2297 reshapes the Library and changes every other place. Until both finish, some screens still say "meme".
- **Reference:** [glossary](./glossary.md#overhype), [AI Image](./glossary.md#ai-image).
- **Superseded in part (2026-12-24, later the same day):** the addresses do not keep their letters and internal names do change ([The rename reaches the addresses and the system's own names](#2026-12-24--the-rename-reaches-the-addresses-and-the-systems-own-names-issue-2297)).
- **Revisit if:** Reels ship and the two type names do not read well side by side in the Library.

### 2026-12-24 · Sharing uses the phone's own sheet, and anyone may download a public picture from Share (W21, Issue #1566)

- **Decision:** on a phone or tablet, Share on a meme or an Overhype offers two plain choices, Send the link and Share the picture, each opening the phone's own sheet, then Copy link and email, and no network buttons; a fact offers the same without the picture. A computer gets Copy link first, then the networks, email, Download, and More options where it has a sheet of its own. A private item is never shared, from a tile or anywhere else. **Anyone who may share a public picture may download it from Share, signed out included.**
- **Why:** David, on the ten-journey walk: *"it's not a pass because it's unclear. We need to make it clear to the users how to share properly."* On Download (Q2: 1): *"Approved, let anyone download public pictures from Share."* The phone's sheet hands the picture over anyway.
- **Supersedes,** for Share alone: Phase 6's Q13 (downloading needs an account) and `PLAN_ITEM_PAGES.md` (Download is the maker's). The item pages' own Download button stays the maker's.
- **On Claude's recommendation:** the picture goes out alone, at the size its page shows, and is recorded as a share through the sheet.
- **The trial:** on David's iPhone, 2026-12-24, Instagram took a meme and an Overhype from Share the picture, so the line prepared for a refusal was never added.
- **Reference:** [`PLAN_SHARING.md`](../plans/PLAN_SHARING.md); `artifacts/overhype-me/src/components/share/shareChoices.ts`.
- **Revisit if:** Instagram gains an address that starts a post from a link.

### 2026-12-23 · The meme builder and the Overhype page are pages, with only three things locked in view (W11, Issue #1566)

- **Decision:** each is a page of its own with one scroll, the document's. Locked in view are the top row (the Hypium balance, Help, Report a Bug and X), the meme's preview, and the make button with its one line saying why it can't be pressed. Everything else scrolls. X goes to the fact, with the work kept. The site's header, tab bar and footer are not there, and nothing of the fact page runs behind. Signed out, a make button goes straight to Create account.
- **Why:** David, on the ten-journey walk: *"We should not treat the meme builder as a modal. It should be it's own full-screen page."* The builder was a window over a live fact page, with scrolling areas inside each other, so getting back up was a fight.
- **On Claude's recommendation:** a swipe that starts on the preview scrolls the page unless the photo can move that way; a failed press brings its message into view; a photo still uploading as the member leaves joins their work when it arrives.
- **Reference:** [`PLAN_MAKING_PAGES.md`](../plans/PLAN_MAKING_PAGES.md); `artifacts/overhype-me/src/components/making/MakingShell.tsx`.
- **Revisit if:** something else needs to stay in view: every locked pixel is taken from the form.

### 2026-12-23 · Anything that scrolls inside a page shows that it does (W15, Issue #1566)

- **Decision:** every area that scrolls inside a page, on member and admin screens alike, shows a fade and an arrow at each edge with more beyond it, and nothing at an edge without. One component makes every such area, and the build refuses one made any other way.
- **Why:** David, on the ten-journey walk, asked for *"a universal 'obviously scrollable' rule in CI"*, and then for the admin areas too. Phones hide scrollbars, so a row of photos cut off at the screen's edge looked like the whole row.
- **Outside the rule:** the page's own scroll; an admin screen's main panel, which is that page's scroll (on Claude's recommendation, in the approved plan); and boxes the browser draws and scrolls itself, such as a text field.
- **Kept true by:** `scripts/check-scroll-areas.mjs` on what is written, and `e2e/a11yGuard.spec.ts` on every inventoried screen at phone and computer width.
- **Reference:** [`PLAN_MAKING_PAGES.md`](../plans/PLAN_MAKING_PAGES.md); `artifacts/overhype-me/src/components/ui/Scroller.tsx`.
- **Revisit if:** an area needs to scroll where a fade or an arrow would hide something that must be read.

### 2026-12-23 · A PR keeps its test results when an unrelated locked test changes (Issue #1971, Q5)

- **Decision:** David, *"q5 1"*: an unrelated new or changed locked test may first run against the combined code right after a merge, not before it. `Lock drift: disjoint` in [`overlay-declarations.md`](overlay-declarations.md) switches it on.
- **Why:** each change to any feature's locked tests restarted every open PR that owed results, 20 times in 50 merges on 2026-12-23.
- **Accepted with it:** two unrelated changes that clash through shared code can sit on `main` until its own run finishes. Publishing stays separate.
- **Where the rule is:** `planning-contract.md` section 9; the reasoning is KITT's `PLAN_LOCK_DRIFT.md`.

### 2026-12-23 · A page's list of facts moves one fact at a time (Issue #2202)

- **Decision:** Liked Facts and approved Submissions in Library, a creator's Facts tab and facts-only search results move one fact per swipe, wheel click, trackpad flick or key, as the Facts page does. The page scrolls normally until the facts reach the top, a scroll that began above keeps its momentum and settles on the nearest fact, and a gesture outward from the first or last fact is the page's own at once.
- **Why:** David asked for it (*"when we get down to where the facts start to scroll, we take over and set the scrolling like it does on the main pages"*), tried it on the dev site, and chose it: *"q5 keep it on all four lists."*
- **Not these:** mixed search results and "More facts you'll like" scroll normally. A list takes part only where it holds nothing but facts.
- **The rule behind the ends:** a list never traps the reader. His standing limit is *"Don't make the app annoying to use ever."*
- **Supersedes:** "Those lists scroll as their page does" in the entry of 2026-12-22, *One fact card everywhere*, for these four lists only.
- **Reference:** `artifacts/overhype-me/src/components/facts/hero/oneCardPerGesture.ts`; plan [`PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md`](../plans/PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md).
- **Revisit if:** members find it hard to get past a list, or another page comes to hold only facts.

### 2026-12-23 · A moment meant to delight comes in at least three versions, and five is better (Issue #2186)

- **Decision:** a moment a member meets again and again and is meant to enjoy (the drawing screen's animations, a purchase celebration, the rotating messages) is built in several genuinely different versions that take turns, so nobody sees one again until they have seen them all. At least three; aim for five. An agent plans for this without asking which single version wins.
- **Pace:** such a moment gives people time to take it in. It errs long, and a large Close serves the impatient. For purchase celebrations: about 12.5 seconds for Legendary, about 5.5 for a Hypium pack.
- **Why:** David, asked to pick one of three celebrations: *"All of them. This is a pattern you should recognize. We build many versions of things so that users don't get bored. I like having at least 3. Why not 5?"* And on pace: *"They're all too fast … Humans are slow, squishy meat sacks and take a long time to absorb experiences. For those who are fast and impatient they can hit the close button."*
- **Reference:** `artifacts/overhype-me/src/components/checkout/celebration/`; `dealShow` in `artifacts/overhype-me/src/components/ai-picture/show/deal.ts` is the turn-taking to reuse.
- **Revisit if:** members tell us a particular moment outstays its welcome.

### 2026-12-23 · The old AI pictures leave the site and are kept in an archive folder (W24, Issue #1566; Q3)

- **Decision:** the pictures made by the styling launch Phase 4 retired (`user_ai_images` types `reference` and `generic`) leave the dev site and overhype.me, with the Library's "AI Reference Backgrounds" section. They were to be deleted for good. Asked for the go-ahead, David said: *"I'd actually like to keep these for posterity. Please move them into an archive folder that we can easily offload from production to some other storage once we're ready."* So every one is first copied into the private folder `_archive/old-ai-pictures/` and checked.
- **What also stays in place:** any picture a meme names, whatever the meme's state, a retired or deleted one included. It is that meme's: its owner can no longer list, open, delete or restore it. Also any that is an ordinary upload, a profile picture or a report's evidence.
- **On Claude's recommendation:** those few are copied too, so the folder is the whole set; a manifest says what each file was.
- **Accepted:** the rows cannot be brought back, though the manifest keeps what they said. Account deletion does not reach the archive; the manifest names each picture's owner, so it can be done by hand. The unread old fact gallery lists (`facts.ai_meme_images`), and files only they name, are left as they are.
- **Also removed:** the settings row of the retired "no CAPTCHA when you comment" perk (W32).
- **Reference:** [`PLAN_WALK_REMOVALS.md`](../plans/PLAN_WALK_REMOVALS.md), which this entry wins over where it says the pictures are deleted for good; migration `0248_old_ai_pictures`; `artifacts/api-server/src/lib/pictureArchive.ts`; [`media-backup-and-restore.md`](../engineering/media-backup-and-restore.md), *The archive folder*.
- **Revisit if:** the archive moves to other storage, a member in it asks for their pictures to go, or the unread gallery column is dropped.

### 2026-12-23 · The drawing screen plays five live animations with generated music, and what the recordings' terms allow (Issue #2046)

- **Decision:** the drawing screen's progress animation is one of five live WebGL shows (`vessel`, `star`, `hero`, `honey`, `forge`), each with tilt, touch, vibration and its own music. They replaced the eight older ones. David accepted all five after five lab versions. Play is a toy with hidden rewards: it never keeps score and never seems to speed the picture up.
- **What lasts from the lab:** sound is low and subtle, touch sounds carry no notes, and only the star's electricity may be bright, heard only while a finger is down. The ink in `hero` and `forge` never races. Tilt is obvious on both axes, yet slow. Everything fades to silence when the picture is ready.
- **The recordings:** five music tracks made with Google's Lyria on fal, and one electricity effect made with ElevenLabs on fal. They ship as hashed files of the web app and stand in this public repository under its all-rights-reserved `LICENSE`.
- **What the terms say** (read 2026-12-23; a reading, not legal advice):
  - fal ([terms](https://fal.ai/terms), last updated 8 September 2026, sections 4.3 and 14) asks that outputs be used lawfully and without infringing anyone, gives no warranty, and says third-party materials may carry their own terms. Both models carry its "Commercial use" badge.
  - Google's Gemini API terms (23 March 2026) say Google won't claim ownership of generated content. Its [prohibited-use policy](https://policies.google.com/terms/generative-ai/use-policy/update) (from 5 January 2027) bars misrepresenting where content came from.
  - ElevenLabs ([terms](https://elevenlabs.io/creative-terms), last updated 18 December 2026, Exhibit 4, section 2) allows the effect in applications and commercially, but "only in respect of Output combined with other material", never "as isolated audio files or samples".
- **So:** the electricity is never in a file by itself. `star-electric.mp3` is the star's music with the electricity mixed in, and a finger blends from one copy to the other. The effect alone is never committed, and nobody claims a person composed the music.
- **Not settled by any page read:** none addresses customers who reach these models through fal by name, or files standing in a public repository. The terms of fal's Lyria page were not found. The risk is accepted on Claude's recommendation, because the terms read allow the use and none forbids it.
- **Reference:** `docs/plans/PLAN_DRAWING_SHOW_LIVE.md`; `artifacts/overhype-me/src/components/ai-picture/show/`.
- **Revisit if:** any of these terms changes, a rights holder objects, or a track is replaced (David hears the new one first).

### 2026-12-23 · A HEIC is framed like any other photo, and getting one ready has a small daily limit (Issue #2189, Q2)
- **Decision:** a HEIC the browser cannot open is made ready by the server and opens in the framing window, on Profile and in sign-up; only the framed picture is ever stored. Getting one ready is limited to 5 a day for a free member and 10 for a Legendary, counted apart from uploads.
- **Why:** David, on the 40 and 400 drafted: "How many profile HEIC photos is anyone ever going to upload?" Uploading the whole photo first would have kept two photos and used two of the day's uploads for one picture.
- **Reference:** [`PLAN_HEIC_FRAMING.md`](../plans/PLAN_HEIC_FRAMING.md).

### 2026-12-22 · Nobody signed in meets a CAPTCHA (Issue #1566, walk item W32)

- **Decision:** the challenge is asked once, at sign-up. A finished account never meets one again: not on a comment, the contact form or a legal report. Signed-out visitors still meet it on those two forms and when sharing by email. "No CAPTCHAs when you comment" leaves Legendary's perks, and the `comment_captcha_bypass` feature goes.
- **Why:** David, Q4: 1: *"drop the captcha for everyone signed in."* A paid perk that removes an annoyance is an annoyance for everyone else.
- **What protects comments instead:** a verified email and a finished account, review of a new member's first comments, the automatic screen, and 5 comments in 10 minutes and 30 a day. The contact form and legal reports keep their hourly limits.
- **Taken on the agent's recommendation:** "signed in" means sign-up is finished. An account part-way through sign-up hasn't passed the challenge yet, so it still meets one on the contact form.
- **Supersedes:** the CAPTCHA half of Q2: 1 on Issue #1447 (2026-12-02).
- **Reference:** `artifacts/api-server/src/lib/captcha.ts` (`passedPersonCheck`); [`accounts-and-auth.md`](./accounts-and-auth.md).
- **Revisit if:** finished accounts are used to post spam at a rate the limits and the review don't hold.

### 2026-12-22 · One fact card everywhere (walk item W25, Issue #1566)

- **Decision:** any screen that lists facts shows the Facts page's card, its picture included. The older card in the Library's Liked Facts and approved Submissions, search results, a creator's page and "More facts you'll like" is deleted. Those lists scroll as their page does and show no rank number: the number is a place on Hot Now or G.O.A.T. On a computer they are one centred column, the Facts page's own width (David approved it with the plan).
- **Why:** David, on his walk: *"It should be the same fact card everywhere. Every time we show a fact anywhere on the site, use the same fact card."*
- **Not cards:** a one-line search suggestion, and a fact quoted inside another screen, such as beside a comment in Submissions.
- **Accepted:** a list takes more scrolling than the older, shorter card did.
- **Reference:** `artifacts/overhype-me/src/components/facts/hero/FactCardList.tsx`; plan [`PLAN_WALK_PAGE_CHANGES.md`](../plans/PLAN_WALK_PAGE_CHANGES.md).
- **Revisit if:** a list of facts is needed that a card this size cannot serve.

### 2026-12-22 · A photo that can't be used isn't shown; one line says what a photo needs (walk item W13, Issue #1566)

- **Decision:** where a member picks one of their stored photos for an Overhype, or as their profile picture, photos under 512 px on the shorter side and photos the check found unusable are left out. They are not greyed out and not marked. One quiet line under the photos says what a photo needs. A photo still being checked, or whose check failed, stays. A photo refused while the page is open says why once, then leaves the list. The current profile picture always stays in Profile's picker. The meme builder shows every photo.
- **Why:** David, on his walk: *"if a photo isn't eligible to be used for an overhype, it simply shouldn't be shown rather than having an error"*, and of Profile's picker: *"we're showing photos that can't be used rather than just hiding them and saying you can only use photos that meet whatever the criteria are."*
- **On Claude's recommendation:** a photo whose size can't be read is left out for an Overhype, because it can't be chosen there until it is measured, and stays in Profile's picker, where choosing it measures it. A current profile picture that is too small is not offered for an Overhype.
- **Supersedes:** the greyed-out tiles of [`PLAN_MIN_PHOTO_SIZE.md`](../plans/PLAN_MIN_PHOTO_SIZE.md) and the "Can't use" mark in Profile's picker. The 512 px minimum and every refusal on the server stand (2026-12-17, below).
- **Reference:** `artifacts/overhype-me/src/lib/usablePhotos.ts`, the one rule both pickers read; plan [`PLAN_WALK_PAGE_CHANGES.md`](../plans/PLAN_WALK_PAGE_CHANGES.md).
- **Revisit if:** members ask where a photo went.

### 2026-12-22 · The Facts page has no list of hashtags (Issue #1566, walk item W8)

- **Decision:** the "# Tags" button and the row of hashtags go, on phones and computers. The filter box finds hashtags as well as words. A hashtag tapped on a card, or named in a link, still filters the page and shows under the filter box with a way to clear it.
- **Why:** David, on the ten-journey walk: *"The tags list on a phone is going to be extremely long and scrolling sideways to see them all is impractical. They're also not sorted in any meaningful way. I think we should hide the tags and just use the filter."* Computers go the same way on the agent's recommendation: the row there has the same two faults.
- **Accepted:** the list's own route (`GET /hashtags`) and its heat ordering go with it, since nothing else read them.
- **Reference:** `artifacts/overhype-me/src/pages/Home.tsx`; [`public-site-and-sharing.md`](./public-site-and-sharing.md), *Hashtags*.
- **Revisit if:** visitors need to discover topics they wouldn't think to type.

### 2026-12-22 · An upgrade never costs a member their place or their work (Issue #1566, W17; Q1: 1)

- **Decision:** whenever a member meets a way to upgrade or to buy Hypium, buying or not buying ends back on the page they left, with what they were doing as it was. The feature they unlocked is ready to use and is not chosen for them. A permission tick they gave stays given for the same photo, person and wording. Overhypes, memes and photos come back in any tab of the same browser. Private writing (reports, counter-notices, support messages, Profile edits) stays in the tab it was written in, and a second tab says so.
- **Why:** David: *"That should be a universal rule. Anytime I'm doing something and there's an Upgrade CTA, I should always be returned to exactly where I was prior to the upgrade with all my work saved so that I never lose anything."* And: *"Do not make me tick the permission box again. If I did it once, that's sufficient. Don't make the app annoying to use ever."*
- **How it holds:** every link to Pricing or checkout is built in one module, which carries the page it was on; a build check fails one written anywhere else. The return address is never told to Stripe's server and never proves a purchase.
- **Built in increments:** the way there and back first, then the two making pages' unfinished work, then every other form. `.agents/acceptance/upgrade-return.json` says which are built.
- **Reference:** `docs/plans/PLAN_UPGRADE_RETURN.md`; `artifacts/overhype-me/src/lib/pricingRoute.ts`; `scripts/check-pricing-route.mjs`.
- **Revisit if:** checkout moves inside the page being worked on, so nobody leaves it.

### 2026-12-22 · The welcome screen is production: the accepted screen, made dependable (Issue #1731; plan `PLAN_WELCOME_SCREEN_HARDENING.md`)
- **Decision:** The screen David accepted on 2026-12-10 stays as it is, and nothing typed or picked in it is lost whatever loads, fails or is saved in another tab. One component in the shell draws every ask for a name. Facts that do not load, or none at all, say "The facts didn't load." with Try again; a picture that will not load gives the no-picture form; a sign-in check slower than half a second shows the logo and "Loading…". An account's own pronouns are kept while its missing name is typed. Kept from the prototype on purpose: the welcome line is a random pick with no memory; desktop is the phone's column, centred; he/him is the fallback of this ask alone; the analytics notice is a slim strip everywhere; a picture is always whole and a long name shrinks before it breaks; Back from Create account asks on the fact page, by the ordinary landing rule.
- **Why:** David declared it production before the launch freeze ("q1 1"). The prototype lost part of a name when the picture arrived mid-typing. His declaration retires the prototype's eight unanswered questions. **Dissent:** none.
- **Reference:** `artifacts/overhype-me/src/components/welcome/`; the locked tests, `artifacts/overhype-me/e2e/acceptance/welcomeScreen.spec.ts`. The unreachable guest photo panel and the make button's step through the fact page went to the making-pages work (#1566).
- **Revisit if:** counting how many visitors see and skip the screen (next, not built) says it costs more visitors than it wins.

### 2026-12-22 · The repository stays public until there is real revenue; going private is no longer required for Seed (Issue #2131, Q4: 1)
- **Superseded in part (2026-12-25):** the repository stays public permanently, whatever the revenue ([the 2026-12-25 entry](#2026-12-25--hosting-moves-to-aws-before-seed-one-way-replit-is-retired-issue-2386-q1-1-q3-2-q4-1-q6-1)). The trigger below no longer fires; the measurements and the `LICENSE` stand.
- **Decision:** David: *"stay public until real revenue, and fix the dev site now"*. The repository stays public on GitHub's free plan, and readiness row 13's switch to private no longer holds back Seed or any later stage. The all-rights-reserved `LICENSE` stays. Real revenue is read as the trigger already set for counsel's review: the first calendar month in which Stripe shows $1,000 or more of net revenue ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)); that reading is Claude's recommendation, David's to change.
- **Why:** private CI is billed and public CI is free. After the CI speed-ups, five measured days (2026-12-17 to 2026-12-22) came to about 77,300 billable minutes a month, forecast at **$660 to $800 a month** once private, after GitHub Pro's $18 allowance: $446 at today's speed, more because a private runner has 2 CPUs where a public one has 4 (Issue #1971, the 2026-12-22 estimate). That range assumes the CPU-heavy jobs alone take 1.6 to 2 times as long. It is an assumption, not a measurement: the one suite timed locally (the web app's) took about 2.8 times as long on 2 CPUs, partly because its default settings run fewer workers, and the browser jobs are unmeasured, so the bill could be higher. Private on the free plan is not workable: its $12 monthly allowance is less than one working day of CI, and rulesets do not apply there, so `main` would lose its required checks.
- **Accepted cost:** anyone can go on reading the code, the product strategy, the prices and the moderation design, and could copy them. The 2026-12-16 entry's reason for going private still stands; it now waits for revenue to pay for it.
- **What stays as it is:** CodeQL, the dependency review action and secret scanning with push protection keep running, free, because the repository is public. What follows them, and whether the admin Manual needs a server-side check, are decided when the switch is taken up again.
- **When the trigger fires:** the ordered checklist, the rollback and the research are on Issue #2131 (Make the repository private once there is real revenue). Re-measure the CI bill first.
- **Supersedes:** the "before Seed" timing in the 2026-12-16 entry below; the rest of that entry stands. Also the same timing in the approved plan [`PLAN_CI_SPEED.md`](../plans/PLAN_CI_SPEED.md) (*Direction* and *Settled Decisions*) and its follow-up decision after the measured week: that week is still measured and reported on Issue #1971, but where private CI runs and what follows the security checks are not asked until the trigger fires. The plan file itself is left as approved.
- **Revisit if:** the trigger fires; private CI becomes affordable sooner; or someone is seen using the repository to build a competitor.

### 2026-12-22 · A finished sign-up lands on the home page (Issue #2104)

- **Decision:** when set-up ends, a new member lands on the home page, not their profile. A sign-up that started from a page still returns to that page (Issue #1203, Q6). A confirmed change of email address goes back to the profile, where it was made.
- **Why:** David: *"once their account is fully set up, they should land on the home page, not their profile page."*
- **Accepted:** only the profile shows the "Email address verified successfully!" notice, so a sign-up no longer sees it.
- **Reference:** `artifacts/overhype-me/src/lib/safe-return-to.ts`; [`accounts-and-auth.md`](./accounts-and-auth.md), *Email verification*.
- **Revisit if:** new members need a first step other than the home page.

### 2026-12-22 · The "Verify your email" link signs you in, and only a password reset ends a sign-up's ways in (Issue #2104)

- **Decision:** a sign-up's verification link verifies the address and signs its holder in, on any browser, with no password and no extra button. The sign-up's password and its Google or Apple sign-ins stay, there and at a first Google or Apple sign-in to an account never verified. A password reset ends all of them only while the address was never verified; after that it ends the password and every session, and connected sign-ins stay. "Check your email" has no "I've clicked the link" button and changes by itself.
- **Why:** David: *"Owning the inbox is the equivalent of owning the account. There's no difference because if they own the inbox they can reset the password"*, and *"We never reset the password that they typed during signup unless they specifically request a password reset."*
- **Dissent, overridden:** the agent argued that someone who signs up with another person's address keeps a working password after the address's owner clicks the link or signs in with Google, so could still reach the account. David heard it and decided otherwise. He was first told that resetting the password ends it; on a verified account it ends the password and sessions but not a connected Google or Apple sign-in, and it cannot reach an account whose address was changed since. He was told so the same day, during the review of PR #2109.
- **Supersedes:** Issue #1714's Q1: 1 and Q2: 2 (a new address is verified only for someone signed in or giving the password), and its clean-up at a first Google or Apple sign-in. Its clean-up at a password reset stands.
- **Reference:** `docs/plans/PLAN_VERIFY_LINK_SIGNS_IN.md`; [`accounts-and-auth.md`](./accounts-and-auth.md), *Email verification*.
- **Revisit if:** an account someone else pre-registered is reported being used after its owner verified it.

### 2026-12-22 · Every password field has an eye that shows what is typed (Issue #2105)

- **Decision:** wherever Overhype.me asks a person to type a password, for whatever reason, the field has an eye button on its right that shows the password as they type and hides it again. It starts hidden.
- **Why:** David: *"Anytime we ask for a user to type a password into Overhype.me, for whatever reason, there should always be an eyeball icon on the right that allows them to show their password as they type."* Three of the eleven fields had none: *One Last Step* on the email link, and both fields of *Connect Google or Apple*.
- **Reference:** `artifacts/overhype-me/src/components/ui/PasswordInput.tsx`; `src/__tests__/passwordEye.guard.test.ts` fails a field without one.
- **Revisit if:** passwords are retired for passkeys.

### 2026-12-21 · The AI spending limit alerts David and never blocks a member, save one runaway account for a day (Issue #2071; Q2: 1)

- **Decision:** the per-Hypium block (30 cents of recorded cost per credit ever granted) is gone, and no limit on what an account's Hypium costs replaces it. AI cost no purchase paid for is *uncovered* spending, counted per UTC day. **The site:** past $25 David's phone rings and AI keeps running; past $100 (settable on the Costs page) AI pauses for everyone and the public site goes into the existing read-only mode, with its maintenance banner, until AI is resumed. The stop by hand does the same. **One account:** at $5 the phone rings; at $10, or its member sheet's own figure, its new AI work stops until the next UTC day and the phone rings again. Hypium is never touched by any of it, administrators are exempt from the account figures, and a spending figure that cannot be worked out refuses nobody.
- **Why:** David: *"This spending limit issue will be a big problem in production. … The AI spending limit needs to be a notification to me, not a block against the user"*, and, on what the figures are for: *"a disaster backstop during our seed and soft launch … I just need to be sure that I don't get hit with a multi-hundred dollar bill because we missed some spending bug or loophole that a bot or malicious actor can leverage. We really need to avoid shutting down the whole site"*. The old block refused members doing nothing unusual and told them their photo was at fault (Issue #2070). The one-account stop is his deliberate exception to "never a block" (Q2: 1): one leaking account is contained without stopping the rest. Read-only while paused is his too: people should see maintenance, not a site that looks broken.
- **Accepted:** the figures are guesses until the seed gives data. The mode stops sign-ups and purchases as well while AI is paused. An alert is one attempt per crossing, not a guaranteed delivery. Work already sent finishes, so a day can end somewhat past a figure.
- **Supersedes:** the 2026-11-25 per-account backstop (its entry on the spend on record, and the cap in the picture-credits entry); the $25 pause figure of the 2026-12-02 AI pause entry, whose stop, resume and re-arm rules stand; and the 2026-08-18 entry on `checkBudget`'s thunk, with nothing left to apply to.
- **Reference:** `docs/plans/PLAN_AI_SPEND_ALERT.md`; [`security-model.md`](./security-model.md), *One account's daily AI stop*.
- **Revisit if:** a normal day at the seed comes near any figure, or an account is stopped that should not have been.

### 2026-12-17 · The smallest photo is 512 px on its shorter side, everywhere a photo enters or reaches the AI (Issue #2018; #1566 Q5: 2, Q1: 2, Q3: 1, Q4: 1)

- **Decision:** a photo under 512 px on its shorter side is refused at every upload (meme, library, friend, profile photo, the Google picture) by the browser and by the server, and a smaller photo already stored is refused whenever it is chosen for AI work (an Overhype, its photo check) or as a new profile photo, while it still makes a plain meme. The one minimum lives in `lib/api-zod/src/photoMinimum.ts`; an animation is measured by its canvas; a size that cannot be read is refused as retryable, never as "too small". Older profile photos recorded as 0 × 0 are measured, and the backfill that records them writes a shared database only with David's go-ahead at the moment it runs.
- **Why:** the AI needs enough pixels of a face to draw a recognisable person, and a check on a photo that can't work is a paid call that achieves nothing (David, #1566: "we should have a minimum photo size to ensure the AI model can work with it"). Profile photos are included because they reach the paid photo check at upload and can be chosen for an Overhype (Q1: 2); a small library photo can't become the profile photo, though one already set stays (Q3: 1, over Astra's reading of Q2: 1 as allowing it). Plan: [`PLAN_MIN_PHOTO_SIZE.md`](../plans/PLAN_MIN_PHOTO_SIZE.md); Max it for memes enforces the same minimum under its own plan.
- **Revisit if:** the engines' reference size changes, or members report that good photos are refused.

### 2026-12-17 · A failed sign-in says the same thing for every address; sign-up still says an address is taken (Issue #1717, part 2; Q12: 1, Q13: 1)
- **Decision:** every failed email-and-password sign-in answers `401` "Invalid email or password. If you signed up with Google or Apple, use that button instead.", whether the address has no account, the account has only Google or Apple, or the password is wrong, and each spends the same bcrypt comparison (`SIGN_IN_FAILED_MESSAGE`, `hashToCompareWithoutAccount`, `routes/localAuth.ts`). Sign-up keeps `409` "Email is already in use" for a taken address, bounded by its per-network limit (10 an hour).
- **Why:** David asked for the industry's best practice (2026-12-17). The OWASP Authentication Cheat Sheet, *Authentication and Error Messages*, says sign-in "must respond with a generic error message" whether the password was wrong or the account does not exist, and warns that a quick exit for an unknown account is itself a timing leak. For sign-up it says the same approach "can be applied", treats generic messages as a user-experience cost to weigh against "the criticality of the application and its data", and names rate limiting as the protection where the experience must be kept. Here, a generic sign-up answer would mean no new member is signed in until they click an emailed link, a step added for everyone to hide which addresses use a meme site. The pointer to Google and Apple is said to every failed sign-in, so it discloses nothing.
- **Considered:** a bare "Invalid email or password" (Q12: 2), which strands a Google-only member who types a password; a "check your email" sign-up (Q13: 2), which is feature work changing the sign-up flow.
- **Not covered:** a suspended account's answer is still given only after the right password, as before; the signed-in email change's "Email is already in use" (`routes/users.ts`) is limited to 5 an hour per account and left as it is.
- **Revisit if:** sign-up moves to verify-before-sign-in for another reason, or an account's existence becomes sensitive (an audience whose membership itself is private).

### 2026-12-17 · A push to `main` reuses the merged PR's results when it tested exactly the same tree (Q5)
- **Decision:** A push to `main` skips `Test`, `Frontend Test` and the browser
  shards only when the merged PR's last full, green run recorded exactly the
  tree now on `main` (the `Record tested tree` job's `verified-tree`
  artifact), no `main is red` issue is open, and every lookup succeeded;
  otherwise it runs everything (`scripts/ci-reuse.mjs`). `Main health`
  counts such a skip as a pass, naming the reused run, and a reused result
  never closes a `main is red` issue. This narrows the 2026-08-07 entry's
  "push-to-main always runs": it still always runs to completion, but it no
  longer re-tests code byte for byte identical to what just passed. Also in
  the same change (plan `PLAN_CI_SPEED.md`, Phase 1): `Build` no longer
  triggers on a PR edit (a separate `PR body` workflow re-runs the UAT-format
  guard alone on any edit; a body fixed by an edit after Build failed on it
  still needs a push to clear Build), and `Rendering` runs nightly instead of on
  every push to `main`.
- **Why:** About a quarter of CI minutes were push-to-`main` re-runs, and the
  repository going private makes every minute billed (2026-12-16 entry). A
  squash commit whose tree equals the PR's test-merge tree is the same code;
  running it again only re-rolls flaky tests. When `main` moved on before the
  merge the trees differ and the full run happens.
- **Approved by:** David, 2026-12-17, Q5: "yes as conditioned".
- **Revisit if:** a defect reaches `main` that a full re-run would have
  caught on an identical tree (a flake that matters), or tests start
  depending on something outside the tree (time, external state) in a way a
  second run would expose.

### 2026-12-16 · The code is proprietary now, and the repository goes private before Seed (Q1: 2)
- **Superseded in part (2026-12-22):** the switch to private waits for real revenue, not Seed ([the repository stays public](#2026-12-22--the-repository-stays-public-until-there-is-real-revenue-going-private-is-no-longer-required-for-seed-issue-2131-q4-1)). The `LICENSE` and the reasons stand.
- **Decision:** The repository carries an all-rights-reserved `LICENSE` naming Availeron Consulting, Inc., the operator named in the Terms and the site's copyright line, and `package.json` says `"license": "UNLICENSED"` (npm's word for proprietary), replacing the `"MIT"` the workspace scaffold left there. David switches the repository to private before Seed, on a GitHub plan that keeps rulesets on private repositories (GitHub Pro for a personal account), so the `main` ruleset and the required `Review gate` survive the switch; it is readiness row 13 of `launch-definition.md`.
- **Why:** David asked whether a public repository lets anyone take the app, rename it and launch a competitor. Two findings: `package.json` declared MIT, which reads as permission to do exactly that; and the repository's documents (the product strategy, the launch definition, prices, prompts, the moderation design, this log's legal analysis) are a competitor's playbook worth more than the code. A competitor needs no revenue on our side to act, so this reason does not wait for the 2026-10-12 entry's trigger. Copies already taken keep whatever terms they were taken under, and while the repository stays public its earlier revisions, `package.json`'s MIT line included, can still be fetched; what legal effect that line had is not settled here. Existing public forks survive the switch (GitHub's *Setting repository visibility*). Going private protects what comes after.
- **Considered:** private now (Q1: 1), which protects the documents from today at the cost of Pro and Actions minutes during the build; no change until Full (US) (Q1: 3). David chose the licence now and the visibility switch before Seed.
- **Cost, measured 2026-12-16:** our jobs used 9,633 billable minutes over 2026-12-14 and 2026-12-15 (GitHub bills each job rounded up to a whole minute; 8,209 minutes unrounded), two-thirds of it the `Build` workflow. Public repositories run standard runners free; private ones pay $0.006 a minute on Linux after a $12 (Free) or $18 (Pro) monthly allowance (GitHub's Actions billing page), so about **$849 a month after Pro's allowance** at today's pace, before the plan's fee of about $4, and more in practice because a private repository's standard runner has 2 CPUs where a public one has 4 (GitHub's hosted-runner reference). David chose to cut CI minutes first (Q2: 1, 2026-12-17): the heavy checks are made cheaper, billable minutes re-measured, then the switch happens before Seed with a known bill.
- **Budget, not surprise:** GitHub blocks Actions once the allowance is spent with no payment method, and a budget can be set as a hard stop or as an alert only (GitHub's *Budgets and alerts*). A hard stop halts the required checks, so nothing merges until it is raised; the switch records which kind is set and at what amount.
- **Checks that stop at the switch:** on a personally owned private repository, CodeQL code scanning (`.github/workflows/codeql.yml`), the dependency review action (`dependency-review.yml`) and secret scanning with push protection stop working without GitHub's paid security products, which need an organization (GitHub's *Setting repository visibility* and *Dependency review* pages). None is a required check, so merges would continue silently without them. Whether they are replaced by free tools in our own CI, paid for, or retired is decided in the CI work's plan, before the switch. Dependabot alerts and the dependency graph remain.
- **Proof after the switch:** a representative PR that runs the heavy suites (not one the path classifier lets skip them) goes through the ordinary Claude workflow to merge, with its required checks and Codex review passing, and the close-out's Replit sync confirms the Repl still pulls `main`.
- **Effect on the 2026-10-12 entry:** that entry's trigger and the disclosure check are unchanged. Once the repository is private its public-leak premise largely disappears, which is the moment to revisit it.
- **Reference:** this session's Q1, 2026-12-16; `LICENSE`; `launch-definition.md` readiness row 13.
- **Revisit if:** the product is open-sourced on purpose, or the code turns out to be owned by someone other than Availeron Consulting, Inc.

### 2026-12-15 · The currency is Hypium wherever a person reads it; "credit" stays the internal name (Issue #1566; Q44, Q52, Plan 2's Q61: 1)
- **Decision:** Every screen, email, help page, Manual chapter and legal page says **Hypium** for the currency as a mass noun and **Hy** after a number ("10 Hy", "1 Hy"), never "Hypiums" or "a Hypium"; the pack is a **Hypium pack**. Admin screens included (Q61: 1 of Plan 2's scope, 2026-12-13). In the lore Hypium is an element: symbol Hy, atomic number ∞, atomic mass Exaggerated, naturally occurring only in Legends, told once in help's "What is Hypium?". Its icon is a six-sided coin stamped Hy in three drawings: soft corners for the balance, thick on Pricing's Legendary card, a stack on packs and "Get more Hypium" (Q52, 2026-12-12; sources on Issue #1566). Internal names keep "credit": tables, columns, ledger kinds, routes, URL parameters and anchors, test ids, Stripe metadata keys. The help page moved from `/help/credits-and-membership` to `/help/hypium-and-membership`; the old address and the renamed passages' old anchors still open their answers. The Terms and Privacy pages took editorial versions (2026-12-15 and 2026-12-15.2) that nobody re-accepts.
- **Why:** David, Q44 (2026-12-12), renamed the currency in the walk-through; a named currency with a story is part of the product's voice, and "credit" reads as accounting. Internal names stay because renaming them is a migration with no visible effect.
- **Enforcement:** `scripts/check-currency-word.mjs` (CI step *Currency word check*) fails the build on "credit" in a string literal, template text or JSX text of the client, the API server and the shared words module, and in help, Manual and legal prose. It is a detector for the habitual shape, not a proof. Three non-currency senses are named line by line in its allowlist: Stripe's proration credit in the plan-switch preview and Stripe's fee credits on the Costs page (both "a Stripe credit", plan A1), and the praise sense in two sign-in wall voice lines ("Great lines deserve credit"), which the plan's A1 did not list and the build took on its recommendation. "Credited to a former member" is another word and is not matched.
- **Reference:** `lib/api-zod/src/creditLedger.ts` (`HYPIUM`, `HY`, `hy`, `HYPIUM_PACK`); `artifacts/overhype-me/src/lib/creditWord.ts`; `artifacts/overhype-me/src/components/ui/HypiumCoin.tsx`; `artifacts/overhype-me/src/components/help/memberHelpMoved.ts`; `docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md`, A.
- **Revisit if:** the name changes again (one words module and the check's word list), or a fourth non-currency sense of "credit" is needed on a screen.

### 2026-12-13 · Launch prices, the redo, and who sets the Stripe catalogue (Issue #1566; Q48: 1, Plan 2's Q61 to Q68)
- **Decision:** A Hypium pack is $2.99 for 10 Hy, up to 99 in one checkout (Q68: 2); Legendary is $4.99 a month with 20 Hy each paid month, or $39.99 a year with 240 Hy up front; one free picture per verified account. Every Legendary member, lifetime and complimentary included, can return one Overhype delivered during the current membership month for 1 Hy back, once per membership month, renewing on their own anniversary (Q64: 2, Q66: 2); the returned Overhype and its links stay (Q69: 2). A picture that arrived unusable goes through the contact form and support adds 1 Hy (Q65: 1). The app sets the Stripe catalogue from a checked-in definition and refuses to sell an offer that differs from it (Q62: 2); applying to the live account asks David each time. Pricing shows no cents per picture, savings as a percentage, monthly first (Q43: 1).
- **Why:** The prices are the consensus of the 2026-12-12 debate with Astra (Issue #1566), the only structure found that survives full redemption at about $0.075 to $0.09 a picture and a 30% app-store cut. The redo is David's redefinition (2026-12-13): "an extra free Hy that they can invoke to essentially 'return' an image that they weren't happy with".
- **Dissent:** Q62: Claude and Astra recommended setting the catalogue by hand with a read-only check. Q64: both recommended the redo for paying members only. Q66: both recommended the calendar month. Q68: Claude recommended 10 packs at most. Recorded, not pursued.
- **Reference:** `docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md` (approved 2026-12-13, sha256 1fea9fb4…e0e6); increments 2 and 3 build the catalogue, quantity checkout, Pricing and the redo.
- **Revisit if:** real bills at screen size move the cost of a picture outside the range the prices were set against.

### 2026-12-12 · Upsells match the action in hand, and no raw error reaches a member (Issue #1566, the walk-through's standing rules)
- **Decision:** Every upsell names the thing the member is doing at that moment (an Overhype being made offers Hypium for that Overhype), and every Legendary lock has one. No text from a response body or an exception is ever shown to a member, anywhere; errors are worded from one table (`artifacts/overhype-me/src/lib/failure-copy.ts`), plain, with the next step.
- **Why:** David's walk-through of the ten journeys (2026-12-08 to 2026-12-12) found both as repeated failures; recorded as standing rules in the 2026-12-12 hand-off on Issue #1566 and built by Plan 1's increments 1 and 5.
- **Reference:** `scripts/check-member-error-text.mjs`; `docs/plans/PLAN_PHASE17_UX_POLISH.md`.
- **Revisit if:** a surface needs an upsell that cannot name the action (none known).

### 2026-12-15 · Buying happens on Overhype.me's own checkout page; no purchase leaves the site (Issue #1903; PLAN_OWN_CHECKOUT_PAGE.md)
- **Decision:** Legendary membership and Hypium packs are bought on `/checkout`, our own page, with Stripe's embedded form (`ui_mode: "form"`) inside it. No purchase path sends a buyer to checkout.stripe.com; Stripe's hosted page is no longer used for purchases. "Manage billing" still opens Stripe's own billing portal, unchanged.
- **Why:** David's plan, approved 2026-12-15: the hosted page could take only our colours, one font and a logo, so paying felt like leaving the product, and a future phone app needs a purchase page at an address of ours. Both phases merged (PR #1905 — Checkout, Phase 1: move Stripe to the Dahlia API version; PR #1909 — Checkout, Phase 2: the checkout page on overhype.me) and David's UAT on the dev site passed on 2026-12-15: a Legendary purchase, a pack with a bank-verification card and a declined card, none leaving the site.
- **Reference:** `artifacts/overhype-me/src/pages/Checkout.tsx`; `artifacts/api-server/src/routes/stripe.ts` (both starts create form-mode sessions); `docs/plans/PLAN_OWN_CHECKOUT_PAGE.md`.
- **Revisit if:** the phone app's purchase flow (the plan's *Next*) needs a different surface, or a custom checkout domain is taken up.

### 2026-12-15 · Link's "save my information" stays on inside the checkout form (Issue #1906; David, overriding Claude's recommendation)
- **Decision:** The Checkout Sessions behind our checkout page no longer set `wallet_options.link.display: "never"`, so Stripe's form offers Link's "Save my information for faster checkout" (email and mobile number) under the card fields. Card remains the only payment method (`payment_method_types: ["card"]` at Dahlia); Link's express button stays off on the page.
- **Why:** David, 2026-12-15, in the Phase 2 UAT session: "Please turn Link on". Claude had turned it off in PR #1909 — Checkout, Phase 2: the checkout page on overhype.me, as a reversible choice, and recommended keeping it off (it is Stripe's branded sign-up inside our page, and the scope said card only). A sandbox payment through the form with Link's sign-up ticked, under the enforced page policy, produced no policy reports and a payment method of `type: "card"` with `card.wallet.type: "link"`, brand and last four present, so card-only, webhooks and the card emails are unaffected.
- **Dissent:** Claude's recommendation was to keep it off for launch; recorded, not pursued.
- **Reference:** `artifacts/api-server/src/routes/stripe.ts` (both form-mode starts); `artifacts/api-server/src/__tests__/checkoutPage.attempts.test.ts`.
- **Revisit if:** Link's sign-up is seen to hurt conversion or confuse buyers, or Link arrives as its own payment method type rather than a card.

### 2026-12-15 · While a child-safety matter holds a fact, nobody with an Overhype on it is told anything in Activity (Issue #1566; Q95: 1)
- **Decision:** While a child-safety matter (a `child_safety` cause, or a report about a minor) holds a fact, no Activity entry is written for any Overhype made from it, whoever owns the Overhype and on every branch: not "fact taken off the site", not hidden, removed or back, a takedown included. Owners other than the fact's submitter are treated like the submitter, who is never told, as with the owner's report email.
- **Why:** David, 2026-12-15, Q95: 1, on PR #1900 — Launch Phase 17, increment 6b: Activity tells you when your content is hidden, removed or back, and when your Overhype's fact goes off and comes back. It confirms the default that PR's round 1 had already taken (its FYI on the issue, 2026-12-14: "the safe default"), which follows the existing rule that an uploader is never told about a child-safety matter, as with the owner's report email.
- **Reference:** `artifacts/api-server/src/lib/itemStatus.ts` (`settleItemStatus`, the `told` decision: `factSays?.childSafety`); `docs/ai-context/community-and-engagement.md`, *Hidden, removed, back on the site*; increment 6b.
- **Revisit if:** the child-safety process gains a member-facing message of its own that Activity should carry.

### 2026-12-14 · An Overhype whose fact comes off the site stays with its owner; a removed picture returns its credit once (Issue #1566; Q61: 1, Q92, Q93: 1)
- **Decision:** When a fact is taken off the site (deactivated, or held or restricted by a report), the paid Overhypes drawn on it stay their owners': each owner can open the page, download it and delete it, and nobody else can, admins included on the ordinary surfaces. Everyone else gets the answer they got before ("removed", or "isn't available right now" while the fact is under review, only for an Overhype that was public). While the fact is off, the owner cannot share it, make it public, or make a meme from it; the stored visibility is kept for when the fact comes back. A fact restricted by a report keeps its words withheld from the owner too. An Overhype leaves its owner only when a decision removes the picture itself (an upheld report and every Overhype it restricts, copyright, child safety at confirmation, an admin takedown), and then the credit it cost returns to the lot it was spent from, once per spend, as its own history line ("Credit returned: Overhype removed"). A reversed removal keeps both the picture and the returned credit, and a second removal returns nothing more (Q93: 1). No refund for a fact's removal or the owner's own delete, and none for removals before this shipped.
- **Why:** David, 2026-12-13, Q61: 1: "the paid Overhypes drawn on it stay with their owner … An Overhype leaves its owner only when the picture itself is removed (copyright, safety, a report against the picture), and then its credit is refunded." Approved as Amendment 1 of `docs/plans/PLAN_PHASE17_UX_POLISH.md` on 2026-12-14 (Q92), with Q93: 1, which Astra and I both recommended: taking the credit back could push a balance below zero, and the member did nothing wrong when a removal is reversed.
- **Reference:** `artifacts/api-server/src/lib/memeVisibility.ts` (`itemAccess`'s `retained`); `lib/factWriteGuard.ts`; `lib/memberPictures/removalReturn.ts`; `lib/credits/pictures.ts` (`returnRemovedPictureCredit`); migration 0231; increment 5b.
- **Revisit if:** removals become frequent enough that returned credits are a real cost, or a removal reason appears that should not refund.

### 2026-12-13 · In the moderation review window `j` is Previous and `k` is Next (Issue #1594; overrides Q1 of 2026-12-12)
- **Decision:** `j` opens the previous fact and `k` the next. The window's buttons read "← Previous (j)" and "Next → (k)", and the shortcut sheet says "j / k — Previous / next fact".
- **Why:** David, 2026-12-13, at UAT step T1 of PR #1851: "I still think you have it backwards. J should be previous and K should be next. Think about how the keys are laid out on the keyboard and how the buttons are laid out on the screen." `j` sits left of `k`, and Previous sits left of Next, so the keys map onto the buttons in place.
- **Dissent:** I had recommended keeping `j` = next. It is the convention in vim, Gmail and most keyboard-driven list tools, where `j` moves down the list. David weighed that and overrode it in words. The override ends the argument.
- **Revisit if:** another keyboard-driven list is added to the admin console, since the two should agree.

### 2026-12-11 · The Fact of the Day email shows the fact above its picture, set as the site sets it (Issue #1833; overrides part of PLAN_FOTD_PICTURE)
- **Decision:** In the Fact of the Day email the fact comes first and the day's picture follows, in one card styled like the site's fact card (`HeroFactCard`, its full-width layout): Oswald, bold, upper case, tight, in straight quotes, the member's name in orange, on the site's card colour with its orange border; the picture fills the card's lower part and still opens the fact's page. The italic grey quote in a dark box with an orange left border is gone. The plain-text part is unchanged.
- **Why:** David, failing T7 of the UAT of PR #1823 on 2026-12-11, in his words: "Change the visual of the fact text to match the way it looks on the site. Put the fact text above the Overhype." His override of the approved plan `docs/plans/PLAN_FOTD_PICTURE.md`, which put the picture above the quote and listed the text as must-not-change. No dissent recorded: matching the site makes the email read as the product.
- **Reference:** `artifacts/api-server/src/jobs/factOfTheDay.ts` (`factCard`, `factRunsFor`); Issue #1833; workstream #1817.
- **Revisit if:** a mail client David reads in breaks the card (the font, the rounded corners or the orange border), or the site's fact card changes its look.

### 2026-12-11 · An admin can end a membership record whose Stripe object no longer exists; ended is permanent, and no email is sent (Issue #1820, Q2: 1, Q3: 1, Q4: 1)
- **Decision:** On a check item saying Stripe does not have a membership subscription or lifetime payment our record names, an admin can **End this record** with a reason. The server asks Stripe for that exact object again first and acts only on Stripe's "no such object"; the ending is set-once provenance on the record (who, when, why), never a cancelled or refunded lifecycle Stripe did not report. The record stops granting access, the tier is recomputed, one History entry is written, and the check closes and never re-raises the superseded items about it. Both record kinds are covered (Q3: 1); the member gets no email (Q2: 1); an ended record stays ended even if Stripe later has the object again, and access then comes from a new purchase or an admin grant (Q4: 1).
- **Why:** The daily check flagged such records every day and no admin action could settle them; the only remedy was a direct database write (Issue #1820's report). An admin's decision should not be undone silently by a later sync; reconnecting an old Stripe account is deliberate and can be followed by grants.
- **Ruled out:** ending a missing object automatically; inferring eligibility from the item's wording; reviving an ended record from a later refresh; ending credit-pack and membership-invoice-credit records (left as today).
- **Reference:** plan `docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md`; migration 0227; `artifacts/api-server/src/lib/stripeCheck/endRecord.ts`, `endedRecords.ts`; [`membership-entitlements.md`](./membership-entitlements.md), *An admin ending*.
- **Revisit if:** an old Stripe account is to be reconnected with its records restored in bulk, or credit records Stripe no longer has need the same settlement.

### 2026-12-10 · Every member surface is built as if it were already an installed phone app: nothing opens in a new tab (Issue #1731, version 4)
- **Decision:** Member-facing screens keep the member inside the product. A picture, a detail or a choice opens in a modal or a sheet over the page, with a large, easy-to-find X or Close, never in a new browser tab. A step that must leave the product (an outside payment page, a link to another site) is the exception and says so. First application: a fact page's picture opens large in a modal that keeps its face cut-out, replacing the new tab version 4 first shipped.
- **Why:** David, 2026-12-10: once launched with critical mass, Overhype.me becomes an app installed on the phone, and "the idea of multiple browser tabs doesn't translate well there so we should think about what the UX will be like as an app." A new tab also showed the bare image file, without its oval. A modal behaves the same on the web and in an app shell.
- **Ruled out:** opening pictures or pages in a new tab; a separate full-screen picture page.
- **Reference:** `artifacts/overhype-me/src/components/facts/hero/PictureLightbox.tsx`; the `overhype-design` skill, *Interaction guidelines*.
- **Revisit if:** the app plan is dropped, or the app shell gives a native way to open a picture that replaces the modal.

### 2026-12-10 · A meme photo keeps every pixel but none of its embedded data (Issue #1744, Q6: 2)
- **Decision:** A meme upload's JPEG is stored with its picture data byte for byte as sent and its embedded data cut out: EXIF (a phone's location and camera among it), XMP, IPTC, comments, extra embedded pictures and anything after the end of the image. The colour profile, JFIF and Adobe segments a decoder reads are kept, and so is the orientation tag, rewritten on its own, so the photo still shows the right way up. The moderation scans still see the JPEG as it arrived, and the admin trace finds a member's original by the hash it would be stored under. This replaces "the bytes are stored verbatim" for the meme route; "every available pixel survives" still holds exactly.
- **Why:** Any meme upload can be made the public profile photo, so its location must never reach storage. Cutting the data out at upload closes every route to the public at once, keeps nothing private about a member that the product does not use, and costs no picture quality. Considered: a cleaned copy only when a photo becomes the profile photo (the launch session's pick), which keeps every location at rest and needs every future public path to repeat the fix; and re-encoding every meme photo, which loses quality.
- **Ruled out:** keeping locations at rest in private storage; re-encoding meme photos.
- **Reference:** `artifacts/api-server/src/lib/jpegEmbeddedData.ts`; `artifacts/api-server/src/lib/userImageUpload.ts`; [`overhype-studio.md`](./overhype-studio.md).
- **Revisit if:** a feature needs a photo's own metadata (its date or place), which would then be read at upload and kept as data, never left in the file.

### 2026-12-09 · The cut-out's label always reads "YOUR FACE HERE", in one colour a moderator picks (Issue #1780, Q13: 1, Q14)
- **Decision:** Every face cut-out label reads "YOUR FACE HERE", whatever name the visitor gave or none; the visitor's name stays in the fact text only. The whole label is one colour, white by default, chosen per placement in the cut-out editor (three swatches, white, black and brand orange, and a full colour picker), wherever the editor appears: moderation's Approved Renders and the fact admin's Gags panel. The label's outline is whichever of the dark ink and the light cream stands out more against that colour. The arrow keeps its orange fill and dark outline. The colour is an optional `labelColor` (`#rrggbb`) on the stored placement, refused on save and left out on read when malformed.
- **Why:** David, at T2 of PR #1769's UAT: "we should change the behavior of "{subj} face here" and just make it "Your face here" because the length of the name can cause an issue on the label. The fact text is already customized and having it say "David Franklin's face here" doesn't add a lot of value and makes the text too small on the card in a list." On Q14: "keep it all as the same color, but I need a color picker in the moderation and fact admin panels in case we end up with a white background in the image." The outline is chosen by contrast rather than a brightness cut-off because a cut-off gave orange and mid-grey labels the weaker light outline (Astra, plan round 1).
- **Ruled out:** the name on the label in any form; colouring the arrow with the label (the agreed scope keeps the arrow as it was).
- **Reference:** `docs/plans/PLAN_EXAMPLE_MASK_LABEL.md`; `artifacts/overhype-me/src/components/facts/example-mask/drawCutout.ts`; `lib/api-zod/src/exampleFaceMask.ts`.
- **Revisit if:** a picture needs a label colour that neither outline makes readable, or moderators ask to colour the arrow.

### 2026-12-09 · Every example picture the public sees carries a "face here" cut-out a moderator placed; a fact cannot go live without it (Issue #1733, Q10: 1, Q11: 1, Q12: 1)
- **Decision:** Every gag's hero (male) example carries a cut-out over the face: an oval, a label ("YOUR FACE HERE" in one colour, superseded by the entry above, Issue #1780) and a thick curved arrow, each placed by hand by the moderator on Approved Renders (the same tool, in the moderation workflow, Q8). It shows on the hero card in every layout and in the fact page's examples, never on a member's own picture. A fact cannot go live (first approval, Publish changes, Reactivate) while a gag's hero render has no placement; Clear is allowed on a live fact, which is then held to the rule at its next publish or reactivation (Q12: 1). If the cut-out cannot be drawn in a visitor's browser, the plain picture shows and the failure is reported (Q11: 1). Declared production 2026-12-09 (Q10: 1); the prototype's ledger and questions file are retired, their answers recorded here.
- **Why:** The prototype's answers (versions 1–3): the cut-out makes it clearer the picture is for your face (5 of 5), fits the site's tone, and placing it is quick enough to do for every example. On Q11, David: "There will be no concept of having an image without a cut-out because that's the policy." The go-live rule is what enforces that policy; the plain-picture fallback is only a reported safety net for a browser that cannot draw.
- **Ruled out:** pixelating the face (privacy was never the reason); face detection or model-drawn masks; a visitor-facing switch between the cut-out and the plain picture (the prototype's).
- **Reference:** `docs/plans/PLAN_EXAMPLE_MASK.md` (prototype), `docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md`; `artifacts/overhype-me/src/components/facts/example-mask/`; `artifacts/api-server/src/lib/gags/goLive.ts`.
- **Revisit if:** placements are wanted on the female and pet examples, or the reported draw failures are more than rare.

### 2026-12-22 · Connecting Google or Apple asks you to sign in again in the same dialog; an account with no way in creates a password there (Issue #2050, Q1: 2)
- **Decision:** Pressing Connect (or Confirm) on Profile without a recent proof opens the same *Sign in again* dialog the email change uses: the password for an account with one, or Continue with the account's own Google or Apple in a popup for one without. After the popup sign-in, connecting carries on by itself, only for the account that started it. An account with no password and no Google or Apple creates its first password in that dialog, which then proves it as any password does. Who may connect is unchanged (`hasConnectProof`).
- **Why:** David, UAT of PR #2008, step T1: "None of this ridiculous hoop-jumping for the user. We built a solution to this already!" On the no-way-in account, David, 2026-12-22: "This is really an error condition. It's only possible in our dev environment as a shortcut hack." **Dissent (Claude):** recommended letting such an account connect directly, since it can already set a first password with no check; agreed to 2 on David's point that the state should not exist, so the server rule should not bend for it.
- **Reference:** `artifacts/overhype-me/src/components/account/SignInAgainDialog.tsx`, `SignInMethods.tsx`.
- **Revisit if:** the dev-admin shortcut is shut down (the create-a-password path then serves no one), or passkeys ship.

### 2026-12-09 · Changing your email asks you to sign in again in a dialog, and nothing else (Issue #1717, Q10: 1)
- **Decision:** A member changing their email who has not signed in on this session in the last 10 minutes gets a *Sign in again* dialog over the profile page, offering the account's own methods — password, Continue with Google, Continue with Apple (a passkey later). Google and Apple open in a popup. Once they have signed in, the verification link goes to the new address. No code is emailed, and the member is never told to sign out and back in or to know when they last signed in. An account with no way to sign in again gets one plain line telling it to add one (Q10: 1).
- **Why:** David, 2026-12-09: the check exists for a shared or public computer someone forgot to sign out of, and "all you need to do is pop open a sign-in again dialog for re-authentication … make it simple for the user." It replaces the in-card panel of PR #1758 and reverts the emailed code of PR #1768. **Dissent:** none.
- **Reference:** [`accounts-and-auth.md`](./accounts-and-auth.md), *Asking for an email change proves it is the owner*; `artifacts/overhype-me/src/components/profile/EmailAddressCard.tsx`.
- **Revisit if:** passkeys ship (add them to the dialog), or Google/Apple sign-in turns out not to ask the person again on a browser already signed in to them.

### 2026-12-08 · A first-time visitor meets a welcome screen; a shared fact shows first; a nameless visitor reads "Your Name" (Issue #1731, Q23: 1, Q24: 1, Q25: 1, Q26, Q27: 1, Q28: 1)
- **Decision:** A signed-out visitor with no name, at the front door or a Facts list, meets a welcome screen of its own (no site behind it, one layout on phone and desktop): one welcome line, the #1 G.O.A.T fact large with its picture and no buttons, the name with pronouns that pick themselves from it, "Hype me", the #2 and #3 facts as text and a count of the rest, all rewriting as the visitor types, and "Just look around". A shared fact, meme or Overhype shows first (the small "Make it about you" prompt it carried was removed in versions 3 and 4 of 2026-12-10, where it repeated the make buttons); **this reverses the 2026-11-04 rule that a fact page asks on arrival.** A nameless visitor reads "Your Name" wherever "David Franklin" or a blank showed. Signed out, every "make" button goes straight to Create account, which says why (David, 2026-12-10; until then it asked for the name first). When the name gives no clue, the pronouns picked are he/him.
- **Why:** David, walking Journey 1 of the Phase 17 pass: the old first screen "assumes that the user knows what overhype.me is all about"; the stranger a friend sent should see the product working on their own name within seconds. A shared item is the product's best advertisement, so nothing stands in front of it. On the pronoun fallback, David: "Very, very few people actually use they/them as their true pronouns." **Dissent (Claude):** he/him is wrong for roughly half of the visitors whose name is not recognised, where they/them reads correctly for anyone; the choice sits one tap away under the name.
- **Reference:** `docs/plans/PLAN_WELCOME_SCREEN.md`; `artifacts/overhype-me/src/components/welcome/`; made production 2026-12-22 (the entry of that date).

### 2026-12-08 · The phone Facts page is hero-size cards that snap one per swipe; a landscape picture sits under the fact (Issue #1673, Q15: 1, Q17: 1, Q18, Q20: 1, Q21: 1, Q22: 1)
- **Decision:** On a phone (below 768px) every fact is a hero-size card, about half the screen. The picture runs down the right, with the fact, rank and hashtags beside it and the action row full width at the foot; the next card peeks below. A swipe moves exactly one card (40 px of travel or 0.3 px/ms; shorter and slower goes back), with no native momentum, on a critically damped spring (ω 13 rad/s) that starts at the finger's speed. The picture is the member's own newest finished, live Overhype of themselves, never a friend or a pet (Q17: 1). Failing that, it is the first offered gag's approved male example, the one the fact page shows first; then a placeholder until every fact has its example (Q18). A landscape picture (David, 2026-12-08: "If they have a landscape image it should go to the bottom. Square can stay on the right.") runs whole under the fact, the card about three fifths of the screen so the fact keeps its room (Q21: 1). Long facts that overflow the card's text box stay cut off for now; tapping opens the fact page (Q22: 1). Above the first card and below the last, scrolling is free, so pull-to-refresh works at the top. Reduced motion places a card instead of gliding it. Desktop keeps its two-column full cards (Q15: 1).
- **Why:** David's answers across prototype versions 1–7 (PRs #1680–#1710): "looks and feels great. Sometimes simple is best." Declared production 2026-12-07 (Q20: 1).
- **Ruled out:** a pinned hero that later facts scroll over and blur ("too different from standard UX to work"), full-screen paging, native momentum, tap-to-make-hero on compact cards, and a left/right picture switch. The compact expand-in-place card (`CompactFactCard`) was removed.
- **Reference:** Issue #1673; `docs/plans/PLAN_FACTS_HERO_CARD.md` (prototype), `docs/plans/PLAN_FACTS_HERO_HARDENING.md`; `public-site-and-sharing.md`.
- **Revisit if:** Q22's measurement shows many facts overflow, or a member wants to choose which Overhype a card shows.

### 2026-12-08 · Facts page ranks never repeat a number; ties go older first; unrated facts number on; the fact page shows its rank (Issue #1646, Q13: 2, Q21: 1, Q22: 1, Q23: 1, Q24: 1)
- **Decision:** a Hot Now or G.O.A.T fact's number is its place in the tab's complete order over the unfiltered public catalogue: the tab's key, then the older fact (`created_at`), then the lower id. No two facts share a number, an unfiltered list counts 1, 2, 3 … with no gap, and only a filter makes the numbers skip. Unrated facts number on at the bottom of G.O.A.T. A fact's own page shows its G.O.A.T number. A list left open while facts move may skip a number after "Load more" until refreshed.
- **Why:** David, Q13: 2 (2026-12-05, UAT of PR #1640, T5: "The numbers duplicate"); restated 2026-12-07: *"Hot Now is numbering sequentially properly, GOAT is not. The only time there should be non-sequential numbers is when the list is filtered."* Q21: 1, Q22: 1, Q23: 1 and Q24: 1 answered 2026-12-08. "Older" is the creation time Freshly Minted uses; nothing records when a fact reached its score.
- **Supersedes:** `PLAN_FACTS_PAGE_FOUR_TABS.md`'s Settled Decision "Rank ties follow the fact page's rule … equal facts share a number … Unrated facts therefore share one last-place number (Q11: 2)" and its invariant "tied facts share a rank". The plan file is not edited.
- **Reference:** `docs/plans/PLAN_FACTS_RANK_SEQUENTIAL.md`; `artifacts/api-server/src/lib/factTabs.ts` (`numbered`).
- **Revisit if:** a stored "reached its score" time is wanted for ties, or open lists must stay gapless while facts move (Q24: 2).

### 2026-12-07 · Several reactions per person per item; 👎 exclusive; emotions shown, people ranked (Issue #1625, Q8, Q9)
- **Decision:** A verified member may hold any of 👍 🔥 😂 ❤️ 🤯 on one item at once, each turned on and off by itself; 👎 is held alone (turning it on clears the five, and turning on any of the five clears it). An emoji's count is the people who chose it, and every number shown (an item's total, a creator's "reactions received") is the sum of the five counts. Anything that ranks or heats counts a person once per item: a fact's Wilson up (people holding any of the five) and down (people holding 👎), the "top" sorts of a fact's memes and comments (`reaction_people`), and heat. A person's reactions to an item stay one row, now holding a set (`reactions.reaction_types`, migration 0223), so "one person" stays a row count everywhere, departed members included. The full row replaces the compact single-emoji button on a fact's meme gallery, the Library's meme grid and comments. This supersedes Phase 6's "one switchable reaction per person per item" (`PLAN_PHASE6_THE_LOOP.md`, *Settled Decisions*). Collapsed phone fact cards keep their one total (#1616, Q9: 1).
- **Why:** David, 2026-12-05 (Q8): "I'm not too concerned with the count being a measure of how many "people" liked something. I think it's more accurate to say how many times anyone has felt that emotion and a single person can feel multiple emotions." Q9: "I agree with your refinement" (👎 exclusive), so nobody is both up and down on one item. One row per person was chosen over one row per emoji because every "count a person once" rule then holds by the existing unique index.
- **Reference:** Issue #1625; `docs/plans/PLAN_REACTIONS_MULTI.md`; `lib/db/migrations/0223_reactions_set.sql`. The legacy single `reaction_type` column was dropped by the plan's increment 2 (`lib/db/migrations/0225_reactions_drop_reaction_type.sql`, Issue #1736), before Seed.
- **Revisit if:** a public number is wanted that counts people (a "N people reacted" line), or a reaction needs a weight of its own in ranking.

### 2026-12-07 · The Mythos lane runs as an early pass, ahead of the freeze; the freeze review and the delta review still run (Issue #1306)
- **Decision:** the Mythos lane of launch Phase 15, increment 7, ran on 2026-12-07 on `main` at `7baca8389013fa6498ed99e7e9e8d9f0016da2af`, before the freeze, on `claude-mythos-5-2`. Nothing else in Block B moves: at the freeze, `/security-review` still runs on the Seed-candidate head, everything merged after `7baca83` gets the plan’s delta review, and rotation (increment 6) stays late. Readiness row 5 goes green only on the freeze record, not on this pass.
- **Why:** David, 2026-12-07, in the session "Get to Launch inventory and next steps": *"I think we’re close enough to done that we can start the Mythos security review."* An early pass finds what needs fixing while there is still time to fix it through the ordinary loop, rather than under the freeze rule.
- **Supersedes:** for the Mythos lane only, the plan’s "the analysis runs once, on the frozen Seed-candidate head" (David, 2026-11-25; `docs/plans/PLAN_PHASE15_SECURITY_HARDENING.md`, increment 7 and *Implementation Steps*). The plan file is not edited; this entry and the record on Issue #1306 carry the change.
- **Reference:** the pass’s record on Issue #1306 (comment of 2026-12-07); its findings are Issues #1714, #1715, #1716 and #1717, and it reproduced Issue #1711.
- **Revisit if:** the freeze’s delta review turns out larger than a fresh Mythos pass on the frozen head would be; then the lane runs again there.

### 2026-12-07 · The Configuration page is removed; the payment check's brake moves to Billing, the other levers into code (Issue #1707, Q1: 1)
- **Decision:** David, during the UAT of PR #1694 (answer "Q1: 1"): the admin Configuration page and its menu entry go, and `/admin/config` opens Billing. The payment check's removal brake (`stripe_check_removal_brake`) stays an admin setting, as Phase 10 Q5: 1 decided, and is set on Billing under the check it governs. The two daily photo-upload caps and the AI spend allowed per credit move into code (`CODE_SETTINGS.uploadDailyLimitFree` 20, `uploadDailyLimitPaying` 200, `budgetPerCreditCeilingUsd` 0.30) at production's values, read 2026-12-07 (equal to dev's). Stripe live mode's read-only mirror goes; its switch is Billing's. Migration 0224 archives each of the three rows in `retired_settings_capture` and refuses if a stored value differs from code. Two levers remain, both on Billing.
- **Why:** A setting earns a place there only if it must change mid-incident faster than a release and nothing else covers that incident. The upload caps and the spend ceiling fail that test, because read-only mode, suspension and the AI pause cover those incidents. The brake passes it, but belongs with the payment check. Stripe live mode was only a duplicate. **This supersedes part of the entry below** (the approved Phase 13 plan's increment 6, *the short settings page*), which kept five levers on a settings page; the rest of that entry stands. No dissent recorded: the builder's assessment agreed.
- **Reference:** Issue #1707; `lib/db/migrations/0224_configuration_page_into_code.sql`; `artifacts/api-server/src/lib/settingsRegistry.ts` (`MOVED_SETTINGS_0224`).
- **Revisit if:** an incident needs one of the three values changed faster than a release and no switch covers it (it becomes a lever again, with bounds, shown beside what it governs).

### 2026-12-07 · Settings move into code; five incident levers stay editable (launch Phase 13, increment 6; Issue #1507)
- **Decision:** Every admin setting that is not an incident lever or running state moved into code at the value production held on 2026-12-07 (`lib/codeSettings.ts`, `heat.ts`, `membershipTiming.ts`, `featureAccess.ts`'s `ENTITLEMENT_GRID`). The settings page lists five levers from `lib/settingsRegistry.ts`, with bounds in code: the two daily upload caps, the per-credit ceiling, the Stripe check's removal brake, and Stripe live mode (switched on Billing). Migration 0222 archives each moved row in `retired_settings_capture` and refuses if a stored value differs from code. The entitlement grid is read-only on the Features page.
- **Why:** The approved Phase 13 plan (Q10: 1). The plan listed three levers; the Stripe check's brake is a fourth because David made it "an admin setting" for incidents in Phase 10 (Q5: 1, 2026-12-03), which a move into code would have reversed. Two NCMEC keys with no reader (`ncmec_backlog_audit_*`) stay as running state until the legal-safety review decides; `ncmec_report_classifier_hits`, also unread, moved to code at production's `false`. Dev's hand-set NSFW fail-open (`true`, 0113's note) is archived as a development value rather than refused, so dev boots; production holds `false` and dev now fails closed like production.
- **Reference:** `docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md`, increment 6; `lib/db/migrations/0222_settings_into_code.sql`.
- **Revisit if:** a value needs changing faster than a release (it becomes a lever, with bounds, in the registry).

### 2026-12-07 · AI gag ideas return on an approved fact's sheet, writing only to its draft (Issue #1684, Q1: 1, Q2: 1)
- **Decision:** the moderation screen's gag ideas panel (Generate, three ideas, "Use as another gag" / "Replace Gag N", the humor note) is on the Gags tab of an approved fact's sheet. Using an idea changes only the fact's draft; members see nothing until "Publish changes". Generation is refused while a review is open. The moderation screen is unchanged. It keeps moderation's correction call and retries, so one Generate can cost more than one paid call (Q1: 1), and a fact-sheet batch may replace a closed review's unused leftover ideas (Q2: 1). This restores, in a new form, the Draft more gags the 2026-11-21 entry removed (that part of it is superseded): the owner is `fact:<factId>:<uuid>` and the source `fact_sheet`; live editing outside the draft stays retired.
- **Why:** David, 2026-12-07: adding gags after approval is otherwise blank-page authoring. The draft-and-publish model the 2026-11-21 entry built is what makes this safe now: an idea can no longer reach members unreviewed.
- **Reference:** Issue #1684; `docs/plans/PLAN_FACT_SHEET_GAG_IDEAS.md`; `visual-pipeline.md`, *Gag ideas on an approved fact's sheet*.
- **Revisit if:** fact-sheet generations need their own budget or rate limit apart from moderation's.

### 2026-12-05 · The per-pass dependency sweep runs only for an unparked High or Critical production advisory (`/maintenance`, Q2: 1)
- **Decision:** David, 2026-12-05, answered Q2 with 1. A `/maintenance` pass runs `pnpm audit --prod` every time, and runs a grouped in-range sweep only when that audit shows a High or Critical production row that is not parked elsewhere in `deferred-work.md`. Moderate and low rows are left to Dependabot.
- **Supersedes:** "the `/maintenance` sweep stays" (David, 2026-10-13, `deferred-work.md`, *~40 lower-severity Dependabot alerts*) and that entry's trigger "At each `/maintenance` pass, run a sweep".
- **Dissent:** none. Claude recommended 1, as did both assessors on PR #1649.
- **Why:** three passes running (2026-11-20, 2026-11-30, 2026-12-05) found no High or Critical row for a sweep to clear, and since 2026-11-25 the Build's production audit step fails on any new one. A weekly sweep would cost a lockfile PR and a review round to clear moderates.
- **Reference:** `docs/engineering/deferred-work.md`, *~40 lower-severity Dependabot alerts*; PR #1649.
- **Revisit if:** a moderate or low production row sits unfixed by Dependabot long enough to matter, or the Build's audit gate is removed.

### 2026-12-05 · Sign-up asks each mailing list on its own (Issue #1535, Q2: 1, Q3: 1)
- **Decision:** David approved `docs/plans/PLAN_SIGNUP_PER_LIST_CONSENT.md` (sha256 `3439563cf3a71392f383430f23f535d4e97ee68fb6a257766fea0e1508273dda`) on 2026-12-05.
  - **The screen:** set-up shows one checkbox per mailing list, named and described as Profile → Email shows them, from one shared list copy.
  - **The record:** each list's answer is recorded on its own (how it was given, the wording shown, the time) as the member's one `signup` history row for that list. The account's single-answer `marketing_consent_*` columns are no longer written; they are frozen history, to be dropped later.
  - **Q2: 1.** The US pre-ticked default applies to every box.
  - **Q3: 1.** A rollback to the previous release accepts two limits: its counts show newer sign-ups as "not recorded", and a half-finished per-list draft resumed under it can be overwritten.
  - **Supersedes:** Phase 12's "both set from the sign-up marketing answer" (2026-12-02 entry, Q2: 1), for sign-up only. The two lists and stopping one without the other stand.
- **Why:** David at UAT of PR #1496 — "that needs to be broken out into whatever lists we have." First-time consent should be per list before launch. Astra's scope exchange and two assessments added: a sign-up record independent of the current choice, a one-`signup`-row-per-list index, the repair before the counts, and old-tab draft handling. Nothing was settled over a dissent.
- **Reference:** Issue #1535; migration 0216.
- **Revisit if:** a list needs a different default from the others, or a jurisdiction needs per-list wording versions.

### 2026-12-04 · Only accounts an admin allows can make test-card purchases; Soft launch takes real cards only (Issue #1604, Q14: 1, Q15, Q16: 2, Q17: 1)
- **Decision:** David, 2026-12-04, approving `PLAN_TEST_PURCHASE_PERMISSION.md`.
  - **Q16: 2.** While Stripe is in test mode, only an account with "May make test purchases" on can start a purchase (membership or credit pack). An admin turns it on or off in Admin → Users. Admins have it on by default and can be turned off: *"That's the whole point. We need users who aren't admins to be able to test the system out."* In live mode the switch does nothing.
  - **Q17: 1.** A signed-in buyer without it keeps the buy buttons, and tapping one shows "Buying is open to testers only right now." Nothing is charged.
  - **Q14: 1.** The test-mode exposure stayed accepted until this closed it (the 2026-11-30 entry's dated line).
  - **Q15.** Soft launch takes real cards only: *"lock down the site from now through seed. Once we get to Soft Launch, we'll only allow real cards."* Its consequence is recorded with it: the live-payment configuration checks are due before Soft launch's first payment, not at Full launch (`launch-definition.md` row 3; `PLAN_GET_TO_LAUNCH.md` Phases 18–20).
- **It is an account permission, never a membership entitlement.** "Entitlement" here means membership sources; the switch is no input to tier, role, entitlement or credits. Existing memberships, credits and grants, a checkout already open at Stripe, webhooks, refunds and disputes are untouched.
- **Why:** the dev site's address is public and registration is open, so anyone could buy credits with Stripe's public test card and spend them on real AI pictures; testers David picks, admin or not, still need to buy.
- **Reference:** Issue #1604; `artifacts/api-server/src/lib/testPurchasePermission.ts`; migration `0211_may_test_purchase.sql`.
- **Revisit if:** Stripe goes live (the switch then does nothing and can be removed), or testers need buying without an admin's step.

### 2026-12-04 · Changing the tripwire's level moves a re-armed day's figure with it (Issue #1572, Q1: 1)
- **Decision:** David, 2026-12-04, answered Q1 with 1. On a day a resume re-armed the tripwire, its trip figure stays the unpaid total at the resume plus one level, and the level is whatever is set now. A raise or a cut takes effect at once; a cut below what is already spent trips within the minute. Another day's re-arm is never touched.
- **Supersedes:** "today's re-armed figure, if any, stands until the day ends" (`setUnpaidLevel`, Launch Phase 11, increment 4). `PLAN_PHASE11_SPEND_CONTROLS.md` did not say what a level change does after a re-arm.
- **Dissent:** none; Claude recommended option 1.
- **Why:** on 2026-12-03 a resume at a $0.01 test level re-armed the day at $0.12, the level was raised to $25 five seconds later, and the tripwire still paused paid AI at $0.56 that evening. The level typed should be the level that applies.
- **Reference:** Issue #1572; `artifacts/api-server/src/lib/costLedger/pause.ts` (`setUnpaidLevel`).
- **Revisit if:** a level cut tripping at once proves surprising in practice.

### 2026-12-03 · The name sheet can be closed; a closed tab browses as David Franklin (Issue #1557, Q15: 1, Q16: 1, Q17: 1, Q18: 1, Q19: 1)
- **Decision:** David, 2026-12-03: *"Actually, I changed my mind. We really do need a close button. If someone closes it without setting a name, default to "David Franklin" "he/him"."* He then answered Q15–Q19 with 1 and approved `PLAN_IDENTITY_SHEET_CLOSE.md`.
  - The sheet has a × (and Escape) on phone and desktop. Closing it saves nothing.
  - **A closed tab renders as David Franklin, he/him** (the default example person, #983), only for the halves nobody supplied. Signed in, the account's own halves come first. It is never saved to the browser or an account, and it never makes the identity complete (Q15, Q17).
  - **Tab lifetime** is the browser's session storage: a reload keeps it, a freshly opened tab or a later visit asks again, and a tab the browser duplicates or restores carries it over (Q19). Sign-out clears it.
  - **Creation still asks** (Q16). The meme and Overhype builders under a fact open the sheet again, and closing it there cancels the creation and returns to the fact page (Q18).
- **Supersedes:** the identity flow's "the welcome sheet … cannot be dismissed without saving" (`PLAN_IDENTITY_FLOW.md`, *The prompt is the welcome sheet*).
- **Dissent:** none on the reversal itself. Claude recommended keeping the gate under Q14 (Issue #1547) because a closed sheet would show facts with a blank name; the David Franklin fallback answers that.
- **Why:** a visitor who will not give a name should still be able to use the site.
- **Reference:** Issue #1557; `docs/plans/PLAN_IDENTITY_SHEET_CLOSE.md`; `artifacts/overhype-me/src/lib/identity.ts`, `src/hooks/use-identity-gate.ts`.
- **Revisit if:** David Franklin starts appearing in shared content, or visitors close the sheet so often that personalisation suffers.

### 2026-12-03 · Someone Else ships behind a switch, off on the published site, United States only; Illinois is served (Issue #1521, Q43: 2, Q50: 1, Q52: 1)
- **Decision:** David, 2026-12-03, answering the plan "A friend's photo goes live at launch: the protections" (`PLAN_FRIEND_PHOTO_PROTECTIONS.md`): *"q43 2. … q50 1"*, then at approval *"q51 1. q52 1. approved"*.
  - **The switch (Q50: 1).** Someone Else (an AI picture made from a friend's photo) is off unless an administrator turns it on, on the admin Operations page. It ships first and is off on the published site at merge. Off means: not offered on any page, a link asking for it (Fact of the Day's "Overhype It") lands on Me, and the server refuses a friend's photo upload, "Check again" on a friend's photo and the Someone Else command, each before any outside call or credit. A picture already admitted finishes. Me is unaffected. David turns it on himself at the end of the plan.
  - **United States only (Q52: 1).** When on, a Someone Else request is admitted only when Cloudflare reports the country code US: the 50 states and DC. Puerto Rico, Guam, the US Virgin Islands, American Samoa and the Northern Marianas have their own codes and are refused at first. The refusal has its own reason and message: "Overhyping someone else is available in the United States only for now".
  - **A missing location** is refused on the published app and admitted in development and tests, where no edge supplies one (on Claude's recommendation, Astra's C3).
  - **Illinois is not excluded (Q43: 2).**
- **Supersedes, for this one feature:** the pre-launch "No rollout-flag gating" entry below. The switch is David's own decision, kept as an incident lever after launch, and not a precedent for other features.
- **Unchanged:** the 2026-11-19 geography entry: deliberately going around Cloudflare to defeat a country rule is accepted before Full US launch, and this rule inherits that.
- **Dissent (Q43, David's override):** Claude recommended excluding Illinois. Its Biometric Information Privacy Act (740 ILCS 14) gives the person pictured a private right of action ($1,000 per negligent violation, $5,000 per intentional or reckless one) and requires that person's written release. No court has ruled on whether an image-to-image model takes a "biometric identifier", and suits pleading that theory were filed against Gemini (March 2026) and Grok (October 2026). The permission tick, the retention statement and storing no face template are what we have, and they do not supply the pictured person's written release. David chose to serve Illinois; the risk is his, accepted by this decision, and only counsel could say more. Texas and Washington are not excluded either, on their texts (the plan's *Settled Decisions*).
- **Why:** David, the same day: a friend's photo is the heart of the product and goes live at launch with every protection we can reasonably build (the entry below). The switch means turning it on is a deliberate act after the protections are live, and it gives an incident a lever. The United States limit is Q35: 1 (2026-11-28).
- **Reference:** Issue #1521; `docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md`, increment 1; `artifacts/api-server/src/lib/memberPictures/someoneElse.ts`.
- **Revisit if:** an Illinois claim or demand arrives, or counsel is engaged (the trigger in the entry below); a court rules on image-to-image models under BIPA; or the territories are to be served (a change to one list).

### 2026-12-03 · No law firm before launch; counsel waits for real revenue; a friend's photo is on at launch
- **Decision:** David, 2026-12-03, in the `/next` session "Get to launch inventory and roadmap": *"I am not going to pay a law firm prior to launch so we need to assume that the legal stuff is good enough until there's real revenue."*
  - **No law firm reviews anything before any launch stage** (Seed, Soft, Full US, Full Global). The legal pages as built and approved by David (Phase 14, Q13) are the launch versions. Phase 14's counsel package (increment 8) is dropped, and nothing waits on counsel's sign-off, including readiness row 7's Full (US) column and Full Global's GDPR checklist, which David signs off himself.
  - **Counsel review is deferred, not cancelled.** The questions the research and the phases raised for counsel are kept as a list deferred to after revenue (`launch-definition.md`, *Deferred to counsel, after revenue*), not answered and not built against.
  - **Unchanged:** the statutory obligations — NCMEC registration and reporting, the DMCA agent registration (David files it), evidence retention; and the geography — GDPR territories and OFAC countries blocked at Cloudflare. What OFAC asks beyond that block is answered "the geography block only", revisited with counsel after revenue. Anything that was waiting on counsel stays as conservative as it is today unless David says otherwise.
  - **A friend's photo in an AI picture (Someone Else) is on at launch** — David, answering Q5 of the same session (relayed by that session to the Phase 14 session, 2026-12-03 ~18:35 UTC): *"q5 2. A friend's photo is the heart of the product so if it turns out to be illegal, the whole product is useless. We must have it but make sure we're putting in whatever protections we can reasonably have to protect users."* It is limited to the United States (Q35: 1, 2026-11-28), goes out on David's judgement with no counsel review, and must carry every protection that can reasonably be built. There is no switch for it today: it is built with no rollout flag and no country check (`PLAN_OVERHYPE_WHO.md`), so it already works wherever the site is open. The US limit and the protections David conditioned it on are owed before launch, and are planned in their own session ("Someone Else at launch: the protections"); this entry changes no code.
- **Supersedes:** "off until counsel answers" (the 2026-11-11 strategy entry), "Phase 14's legal read" (the 2026-11-10 image-tracing entry), "switched off at launch until counsel answers" (the 2026-11-28 entry) and Phase 7's Q1 "until counsel answers" (the 2026-11-25 entry); Q5's "the counsel package is written to be ready whenever one is" and every "Revisit if: counsel …" clause above, which now wait for the trigger below; the counsel lines of `PLAN_GET_TO_LAUNCH.md` (Phase 14's outcome, Phase 21's dependency, readiness row 7, the legal-residual risk) and of `PLAN_PHASE14_COMPLIANCE.md` (Product intent 10, the "awaiting counsel's review" line on each legal page).
- **Not in its reach:** asking a lawyer about a specific legal demand when one arrives — a subpoena, law-enforcement process, a preservation request, a lawyer's or regulator's letter. The child-safety procedure's "with counsel" for an evidence transfer under legal process is that case and stays.
- **Why:** David's call on cost against risk before there is revenue to protect. He has already approved the texts (Q13); the remaining exposure is accepted until revenue makes a firm's fee proportionate.
- **Trigger to revisit (counsel review):** the first calendar month in which Stripe shows $1,000 or more of net revenue — my recommendation for "real revenue", David's to change; or a legal demand of the kind named above. Lifting the EEA or UK block is not a trigger: Full Global's GDPR checklist is David's to sign. At the trigger, the deferred list goes to David as a 🛑 ask: choose a firm and send it the package, or defer again.
- **Dissent:** none recorded.

### 2026-12-03 · Launch Phase 10: the check against Stripe is automatic, repairs what it can and escalates the rest; removals above five members per run wait for David (Issue #1494, Q3: 1, Q4: 1, Q5: 1)
- **Decision:** David approved `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md` on 2026-12-03.
  - **The reconciliation is automatic, overriding the 2026-07-30 deferral and the launch plan's "operator-run, weekly" line.** David: *"It is unreasonable to expect an admin to check the Billing page and click a Check now button on any regular basis. Requiring a human in the loop for this is unacceptable. This must be an automated check with escalation if something can't be fixed automatically."* A daily leased job compares Stripe with our records in both directions, repairs every repairable finding through the webhook's own verified paths, replays missed events it can, and escalates the rest: a push per newly found item, and the payments component of the combined health check, which pages on going unhealthy and on recovery.
  - **Q5: 1.** If one run would remove access or credits from more than five members, all those removals are held and David is alerted to confirm them; restorations and grants continue. Five is an admin setting and a judgement, not a measured boundary.
  - **Q3: 1.** Outside the published deployment no live-mode Stripe client is constructed; the dev app refuses live mode.
  - **Q4: 1.** The three "- Test" membership products in the live Stripe account were archived on 2026-12-03; Replit's sandbox-to-live sync toggle is to be turned off.
  - **Payment issues on the admin dashboard** (David, on approving): items waiting on him in the dashboard's "Needs you" list and the last week's automatic repairs beside it; Phase 13 (Issue #1507) owns the dashboard, and whichever lands second wires them.
  - Credits bought in one Stripe mode, with every ledger row naming their lot, are invisible in the other; free and admin-granted lots count in both, so a used one stays used.
- **Why:** a control that depends on someone remembering to press a button is a weak one; Claude had kept the operator-run screen only because the launch plan named it. The brake exists because, with no person approving each change, a fault that makes many wrong removals look individually right is visible only as a pattern.
- **Dissent:** none outstanding. Claude had recommended the operator-run screen before David's instruction; Astra reviewed the automatic design over four assessments and supported offering Q5: 1.
- **Reference:** Issue #1494; the plan above; `docs/ai-context/membership-entitlements.md`, *The daily check against Stripe*.
- **Revisit if:** a run is held by the brake for a legitimate backlog more than once, or the account grows too large for a daily full read.

---

### 2026-12-03 · Replit's front end sends the site's one HSTS header; the app sends none (Issue #1306, Q21: 1)
- **Decision:** the "always use HTTPS" header (HSTS) comes from Replit's front end alone, `max-age=63072000; includeSubDomains`. The API's own weaker copy is removed (Launch Phase 15, increment 3e), and Cloudflare's HSTS setting stays off.
- **Why:** increment 1 measured that the two-year header was Replit's, not Cloudflare's, so the plan's settled decision "HSTS from Cloudflare alone" rested on a false premise. Visitors are protected the same either way. Replit's header needs nothing configured, while Cloudflare owning it would need a rule to strip Replit's copy and its own setting, kept in step.
- **Rejected:** Cloudflare strips Replit's header and sends its own (Q21 option 2). It is ready for preload and survives a move off Replit, but protects no better today.
- **The cost and its guard:** Replit can change its header without notice. `scripts/check-cloudflare.mjs` fails on a missing, weakened, narrowed or doubled header, and `.github/workflows/cloudflare-check.yml` runs it daily from outside.
- **Next:** preload is Phase 20's question. Choosing it moves the header to Cloudflare, since preload needs a header we can edit.
- **Supersedes:** the plan's settled decision "HSTS from Cloudflare alone" (`PLAN_PHASE15_SECURITY_HARDENING.md`), as David's override in words.

### 2026-12-03 · Launch Phase 9: comments, reports and takedown (Issue #1488)
- **Decision:** David approved `docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md` (sha256 `e4c0f80a74b31c7a7686616b366f4794f8d1c760c713d1ba3d0f29a048db0b34`) on 2026-12-03 (*"q8 1. q10 1. q11 1. q12 1. q13 1. approved"*). His answers on Issue #1488:
  - **Q1: 2.** A member's first 3 comments are held for his approval; after that a comment posts unless the AI screen holds it.
  - **Q2: 1.** Report categories: Spam; Harassment or hate; Sexual or violent content; Involves a minor; It's a picture of me, or about me, without my permission (with an "intimate or sexual" tick); Copyright; Something else.
  - **Q3: 1, and Q6: 1.** Only intimate images carry a published time: 48 hours, in clock hours, weekends included, as the TAKE IT DOWN Act requires (David asked for "business hours"; the law's clock prevailed on Q6). Everything else says "promptly".
  - **Q4: 2.** Anyone may report in the legal categories (picture of me, copyright, involves a minor); members only for the rest.
  - **Q5: 1.** Only intimate-image and involves-a-minor reports hide the item at once; a comment hides itself after 3 different members report it.
  - **Q7: 1.** When the AI screen is unavailable, a trusted member's comment is held and the member is told.
  - **Q8: 1.** A hidden item stays in its owner's library, marked, and cannot be opened, shared or reused.
  - **Q10: 1.** Legal reporters who leave an address are told the outcome; ordinary reports get an on-screen thank-you.
  - **Q11: 1.** Only pre-existing comments with a recorded human approval count toward trust; all stay visible.
  - **Q12: 1.** A confirmed involves-a-minor report is preserved straight into manual handling and filed by hand; automated filing stays scanner-only.
  - **Q13: 1.** Legal reporters' contact details are kept 3 years after the matter closes; handling copies 30 days after an intimate-image or picture-of-me matter closes and 12 months after a copyright removal, unless another open matter needs them.
- **Why:** the launch inventory's C6 and C9; Astra's scope exchange and two assessments shaped the reversible restrictions, preservation at intake and the child-safety boundary. No choice was settled over a dissent.
- **Reference:** Issue #1488; `docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md`.
- **Revisit if:** counsel advises that hiding is not removal under the TAKE IT DOWN Act, or report-originated child-safety cases become more than rare.

### 2026-12-02 · Launch Phase 12: email and the list (Issue #1439; Q1–Q7)
- **Decision:** David approved `docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md` (sha256 `c94da37ace774b32346eba654625d504d6bf9c5a9be2642bf6ccf01319e4c9fe`) on 2026-12-02. His answers:
  - **Q1: 1.** Fact of the Day goes daily at 8am US Eastern, free, to every member who has it switched on, whatever their tier.
  - **Q2: 1.** Two list choices, Fact of the Day and Product news, both set from the sign-up marketing answer; stopping one leaves the other as it was. *(Sign-up part superseded 2026-12-05, Issue #1535: each list is now asked on its own.)*
  - **Q3: 1.** Resend audience sync moves to after launch. Our database is the list; Fact of the Day goes through our own queue, because Resend's broadcasts cannot render a fact in each member's name and pronouns.
  - **Q4: 1.** A welcome goes to every new member when onboarding completes, as an account message, whatever their marketing answer.
  - **Q5.** The welcome's wording, approved as drafted.
  - **Q6: 1.** "8am Eastern" is 08:00 `America/New_York` all year, not a fixed UTC hour.
  - **Q7: 1.** When every active fact was sent in the last 30 days, the least recently sent goes again (Astra preferred skipping the day; David took 1).
- **On my recommendation, within those answers:** account mail is never withheld by a list choice or a bounce; no open-tracking pixel; the unsubscribe credential is a stored random token per address, so no new signing secret; list mail is queued behind account mail; a bounce or spam report is kept after the account is deleted, as the bare address and reason.
- **Why:** consented, unsubscribable and attributable email before the seed; the launch inventory's G5, G11 and G+.
- **Reference:** Issue #1439; `docs/ai-context/email.md`; PR #1453, PR #1468, PR #1470, PR #1496, PR #1506.
- **Revisit if:** Product news gets a sender (it then needs its own cadence decision), or volume outgrows one queue (Issue #1469).

### 2026-12-02 · The unsubscribe page shows the address it acts for, offers one-click "Unsubscribe from all", and its Oops restores what the server had (Issue #1471, Q10: recommended, Q11: 1)
- **Decision:** David, 2026-12-02, after failing UAT step T3 of PR #1453 (Launch Phase 12, increment 1: email choices and unsubscribe) on friendliness. The standalone `/unsubscribe` page:
  - shows the member's current email address in every confirmed state;
  - says "Oops, don't unsubscribe" in place of "Undo";
  - shows a Subscribed/Unsubscribed pill and an opposite-action button per list;
  - offers a large one-click "Unsubscribe from all" with no confirmation, after which every list reads Unsubscribed under "You have been unsubscribed from all mailing lists".
  - **Q10:** that click's Oops restores exactly the lists that were on immediately before it, read on the server under lock (`previous`).
  - **Q11: 1:** David accepted one residual limit. When the click committed but its answer was lost and the visitor retried, Oops falls back to what the page last showed, which can undo a change made in another tab meanwhile.
  - **Q9:** Profile → Email keeps its switches.
- **Why:**
  - David: *"we absolutely should show the email that is being unsubscribed. Many people keep multiple email addresses and knowing which is tied to the platform is important"*; *"If the user has gotten to this page, they have already made up their mind… we should make it as clear and easy as possible."*
  - Showing the address reverses the Phase 12 plan's line that the token "reveals nothing but those choices". It is accepted because the token reaches a visitor only inside an email sent to that address, and the address shown is the member's current one, read under the same lock that decides the token speaks for them.
  - Exact undo after a lost answer would need a server-kept record of each bulk change; three unlikely events must coincide, and the fix is one click.
- **Reference:** Issue #1471; `docs/plans/PLAN_1471_UNSUBSCRIBE_PAGE.md`; `docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md`, *Unsubscribing without signing in*.
- **Revisit if:** the token starts reaching visitors by any route other than an email to its own address, or more than a few lists exist (the page lists them all).

### 2026-12-02 · The AI pause: a tripwire on unpaid spending and a stop, not a ceiling (Issue #1427, Q1: 1, Q2: 1, Q3, Q5: 1)
- **Decision:** David, 2026-11-30 and 2026-12-02 (plan `docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md`, Settled Decisions). Launch Phase 11 builds no spending ceiling. One pause state with a reason: **the stop**, by hand, for teardown, refusing every new paid AI call (Q1: 1); and **the tripwire** (Q2: 1), which pauses new paid AI work and rings David's phone when a UTC day's AI spending that no purchase paid for passes a level ($25 to start, set on the Costs page). Resuming a tripwire pause re-arms it for the day at the total plus one level. Readiness row 4 is reworded to match (Q5: 1).
- **While paused:** a member's picture ends with its credit returned and the message "AI pictures are paused for a moment. Nothing was taken from your credits. Please try again later." (2026-12-04, on Claude's recommendation: that message is the live refusal; the picture's own failure record, which the Library replays for a day, reads in the past tense — "AI pictures were paused when this one was asked for, so it wasn't drawn." — so it never reads as a pause still on after a resume); a system job waits for the resume without using an attempt; an upload that needs a safety check is refused, never let through; a request already sent is still collected.
- **Taken on Claude's recommendation (reversible):** Q3's "net cash flow" read as *spending not backed by a purchase* (a day's revenue and the spending of credits bought earlier do not line up); admin-started work counts as unpaid; a recurring task that met the pause is recorded as run, so a deliberate pause does not also page as an overdue task; resuming a stop keeps today's figure unless the total has passed it; a member picture is refused at admission, before a credit is spent; a request that met the pause and answers 5xx answers 503 with the pause's message.
- **Why:** David: *"We need to prevent runaway spend due to fraud or a miscalculation on free accounts"* and *"If we get 100 new users all purchasing packs of credits, we don't want to trip the tripwire because they're spending those credits."* A ceiling on all spending would refuse paying customers; the site cannot function without AI.
- **Accepted:** the tripwire is not a limit (about a minute and a half to act; running calls finish); a card thief's pack counts as paid, and Stripe's fraud screening is the guard there.
- **Supersedes:** the 2026-11-30 test-mode exposure entry's "Phase 11's service-wide spend ceiling": the tripwire on unpaid spending is what Phase 11 built; a purchased test-mode credit counts as paid and does not trip it.
- **Revisit if:** a false trip pauses pictures on an ordinary day, or paid-credit fraud shows on the Costs page.

### 2026-12-02 · Each look has one universal sample; styled examples on a gag are dropped from Phase 7 (Issue #1289, Q14: 1)
- **Decision:** David, Q14: 1 (2026-12-02). The Phase 7 plan's optional styled examples on a gag (`docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md` §6) are not built. Each look has one site-wide sample, chosen from an evaluation picture (PR #1446 — Launch Phase 7, increment 6b), and that sample is the look's example everywhere. Increment 6 is complete without them.
- **Why:** David: *"We're going to use a universal example of each style rather than one for each gag."* The plan assumed a gag's required examples were the man, the woman and the pet; since #1345 only the man's is required and the fact page shows only that one, so nothing would show a styled example, while building them touched the examples table and about ten read paths. Claude recommended 1.
- **Reference:** Issue #1289 (Q14 and David's answer); Issue #1438; plan §6.
- **Revisit if:** the fact page shows more than one example per gag, or members ask to see a look on a particular gag before spending a credit.

### 2026-11-30 · Test-mode cost exposure on credits is accepted until Phase 11 (Issue #1289, Q2: 1)
- **Decision:** David, Q2: 1 (2026-11-30). While Stripe runs in test mode, anyone who reaches the dev preview can buy credit packs with Stripe's public test card and spend them on AI pictures drawn on the real engine account (about six cents each, with no overall cap). No brake is built before Launch Phase 11's service-wide spend ceiling.
- **Why:** pre-launch the exposure is small and bounded by who knows the preview's address; a dedicated brake now would duplicate the ceiling Phase 11 builds for every paid path. Raised by the Fable assessor on PR #1413 (the credit pack).
- **Revisit if:** the preview's address is shared beyond the team, the engine bill shows unexplained test-mode spend, or Phase 11 slips past the seed.
- **2026-12-04 (Q14: 1, Issue #1604):** the preview's address is public, so this entry's first revisit condition has fired. David kept the exposure accepted only until #1604 closes it, before real customers: *"q14 1 but once we're ready to seed let's close it so that the only way purchases can be made is through real cards in a live environment."* From #1604 on, test-mode purchases are limited to accounts an admin allows; see the 2026-12-04 entry below the top.

### 2026-11-30 · The meme builder previews an Overhype in the browser; the marks are burned in only when Make my meme saves it (Issue #1399)
- **Decision:** David, at the UAT of PR #1377 (T2): *"Do not burn in the Made with AI or overhype.me watermarks until AFTER the user clicks the Make my meme button!"* The builder previews a meme on an Overhype like a photo, locally and instantly, from the unmarked picture, which `GET /api/memes/ai-picture/:aiImageId/original?factId=` serves to its owner only, under the save's own ownership check and never cached. Asked in this session how the two marks show on the live preview, he chose **both as overlays** on the canvas, drawn by the shared `drawMeme` where the save will put them, so the caption sits where the saved one will; nothing is in the picture itself until the save's server bake draws both marks into the file.
- **Supersedes:** the 2026-11-30 Overhype-marks entry's consequence in plan `PLAN_OVERHYPE_WHO_2.md` that *"members and visitors only ever receive the marked picture"*, and its server-drawn builder preview (`useServerPreview` → `POST /api/render-preview`, paced at one request every 2 seconds), for the owner's builder only. The Overhype page, its image route, link previews, downloads and the picker's thumbnails still serve the marked copy, and every saved meme on an Overhype still carries both marks.
- **Why:** the server preview made the builder unusable: every drag or caption move waited on a paced round trip and came back with the marks already in it. The owner made the picture, so their own browser holding the unmarked original costs nothing the marks protect: a shared or downloaded file is still always marked.
- **Revisit if:** the unmarked original must stay off every browser after all (for example a provenance requirement); the price is the slow server preview this replaced.

### 2026-11-30 · Someone Else from a stored photo; "Made with AI" drawn into every AI picture; overhype.me removable for Legendary (Issue #1367)
- **Decision:** David, at the UAT of PR #1363 and in answers Q37, Q39–Q42; plan `docs/plans/PLAN_OVERHYPE_WHO_2.md`, approved 2026-11-30 ("q41 1. q42 1. approved").
  - **Someone Else** offers the member's stored photos (not their profile photo, nothing picked by default) beside a new upload. A stored photo used for someone else **stays in their photos** (Q37: 1); its engine copy is made on the 3-day lifetime, recorded on the attempt, and deleted once the attempt settles. A new upload keeps the friend's-photo lifecycle.
  - **Every Overhype carries two drawn marks** (Q39): "overhype.me", drawn as the meme watermark is, and a very small sparkle with "Made with AI" in the lower left. **Every meme on an Overhype carries both** (Q40: 1), with the caption kept clear of the AI mark. A photo meme is unchanged.
  - **"Include Overhype.me watermark"** ships now (Q41: 1): the 2026-11-25 rule, on the Overhype page and in the meme builder, gated on the new `remove_watermark` key (Legendary and admin on). **"Made with AI" is never removable.**
  - **The engine's original is kept untouched and private** (Q42: 1): no metadata is spliced into it, so its own content credential survives there; its provenance record keeps its hash. The marked copy, the only file members and visitors receive, has its own record chained to the original's, our stamp and the invisible watermark. The engine's C2PA credential does not verify on the marked copy.
- **Narrows:** the 2026-11-10 image-tracing decision's "AI renders carry the id and the engine name in metadata", for a member Overhype's original only: it is traced by its exact hash instead. The marked copy carries the stamp.
- **Why:** David, Q39: *"We don't need duplicate Overhype.me marks. Let's keep the existing watermark and add this as a second watermark … very small in the lower left corner and just say 'Made with AI'. A Legendary user can choose to remove the Overhype.me watermark but not the 'Made with AI' watermark."* A label beside the picture is lost the moment it is saved or shared; the mark in the pixels is not. The engine's invisible marks (C2PA, SynthID) are for tools, not people.
- **Revisit if:** a requirement arrives for a verifiable credential on the marked copy (Q42: 2), which needs C2PA signing of our own.

### 2026-11-30 · Plan 1b, the permission grid's database write boundary, is retired: Launch Phase 13 moves the grid into code (Issue #405)
- **Decision:** David, Q1: 1 (2026-11-30). Plan 1b (PR #422; `SECURITY DEFINER` functions, triggers and an ownership runbook guarding writes to `tier_feature_permissions`) is not built, and workstream #405 closes with Plan 1a (PR #425) as its whole delivery. PR425's remaining UAT steps stay parked under #562 on their launch-phase owners.
- **Why:** Launch Phase 13's *Settings into code* (amendment v9, David, 2026-10-30) moves the entitlement grid out of editable configuration into code. A database boundary around a table that is about to stop having a runtime writer protects nothing, and would cost a privilege-boundary migration plus a manual hardening procedure. Until Phase 13 lands, the grid's invariants hold by convention: `featureAccess.ts` is its only writer.
- **Revisit if:** Phase 13's plan approval keeps the grid editable at runtime. Then the write boundary is a question again, starting from PR #422's plan and its *Accepted by construction* reasoning.

### 2026-11-28 · Pre-launch, a legal page change asks no account to re-accept, and the question is not asked again before seed
- **Decision:** David, answering Q32 at approval of `docs/plans/PLAN_OVERHYPE_WHO.md`: *"q32 no. We're pre-launch. This is all fake data. Stop asking until we get to seed."* Until the seed, every change to a legal page (Terms, Privacy, Community Guidelines) ships as an **editorial** version (the `editorial: true` mark, PR #1349), so no account is asked to re-accept, and no agent asks David whether accounts should re-accept.
- **Why:** pre-launch every account is a test account and all data is fake; re-acceptance protects nobody and costs his testing time.
- **Revisit at:** the seed. From then on, a substantive legal change takes a new version that accounts accept again, and the question is his again.

### 2026-11-28 · "Who are we Overhyping?": a friend's photo, with fewer guardrails (Issues #1356, #1360)
- **Superseded in part (2026-12-25):** a friend's new photo may also back an Overhype made on the photo itself ([The builder starts with who](#2026-12-25--the-builder-starts-with-who-and-the-free-photo-is-offered-only-at-the-end-issues-2295-2384)).
- **Superseded in part (2026-12-03):** a friend's photo is on at launch, US only, with no counsel review; "switched off at launch until counsel answers" no longer holds ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).
- **Decision:** David, at the UAT of PR #1349 and in answers Q28, Q30, Q33–Q35; plan `docs/plans/PLAN_OVERHYPE_WHO.md`, approved 2026-11-28.
  - The Overhype Me page asks **"Who are we Overhyping?"** — Me (default) or Someone Else. The name and pronoun picker follows that choice, not a token in a gag; the full chosen name is stored with the Overhype and seeds the meme.
  - A friend's photo (Someone Else) keeps: permission confirmed each time, now also attesting **18 or older** for a person (Q30: 1) or the owner's permission for a pet (Q33: 1); photos used for that Overhype only and deleted soon after; a visible **"Made with AI" label now** (Q34: 1); a fast takedown route; never in our marketing.
  - **Removed** (Q28): the friend sees it privately first, fixed gags only, styled looks by default, and adults-only as a rule beyond the checkbox — *"That's impractical"*, *"That's not real protection of any kind."*
  - **US-only** is deferred to launch (Q35: 1), and the feature stays **switched off at launch until counsel answers**; both are on the launch checklist.
- **Supersedes:** the corresponding guardrails in `product-strategy.md`, *A friend's photo* (amended in the same PR), and the "Name in the image" token rule of `PLAN_PHASE7_OVERHYPES.md`.
- **Dissent recorded:** I recommended keeping adults-only; David kept it as an attestation in the permission checkbox (Q30: 1).

### 2026-11-28 · Overhypes: an AI picture is made from the fact page, has its own shareable page, and a gag needs only its male example (Issues #1345, #1346)
- **Decision:** David, at UAT T1 of PR #1340 — Phase 7 amendment (screens): the AI picture flow, the builder button and hand-off, and then in answers to Q20–Q24. Plan `docs/plans/PLAN_PHASE7_OVERHYPES.md`, approved 2026-11-28 (sha256 `c0d20a12…dc7f`).
  - **Naming.** A member's AI picture is an **Overhype**. "AI picture" leaves every member-facing surface.
  - **Entry.** The fact page leads with **"Overhype me"**, with "Make a meme" beside it (Q22: 1). The meme builder no longer opens the Overhype page. Its picker has Photos and Overhypes tabs.
  - **The finished Overhype** has a permalink and share options, plus "Turn this into a meme".
  - **Visibility works exactly like a meme's** (Q21: 2): public by default; private only with the meme-private entitlement; a private one opens for its owner and admins, and shows anyone else a private page.
  - **Existing pictures stay private** until their owner publishes them (Q23: 1).
  - **Examples.** A gag needs only its approved **male** example. Female and pet examples are optional, and new examples draw the male version. Enforced in `lib/gags/goLive.ts` (`REQUIRED_GAG_EXAMPLE_KINDS`) and by the example-set trigger (migration 0177).
  - **Photo checks.** A photo's person-or-pet check runs once, when the photo is ingested, and its answer is stored. Choosing a photo never runs it.
  - **The Privacy page** is renamed now, as an editorial version that asks nobody to re-acknowledge it (Q24: 2, *"but no re-acknowledgment. We're not live."*).
- **Why:** David, 2026-11-28: *"We need to redo the flow for how the user gets into the picture builder vs. the meme builder … Only show the male version of the visual gag. It's too confusing with the three options. We need to change the moderation page to make it so that the female and pet versions are optional. From now on, all examples will default to the male version."*
- **Supersedes:** the three-example requirement of [the 2026-11-15 entry](#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates) (male, female and pet stay the supported kinds), and the picture-inside-the-builder flow of the PR #1340 plan (`PLAN_PHASE7_AI_PICTURE_FLOW.md`).
- **Revisit if:** members need the female or pet example to choose between gags, or an Overhype needs to be reusable on another fact.
- **Superseded in part (2026-12-24):** the *Naming* line no longer holds. The finished, captioned thing is an Overhype and the bare AI picture is an AI Image ([The word "meme" leaves the site](#2026-12-24--the-word-meme-leaves-the-site-the-finished-thing-is-an-overhype-the-bare-ai-picture-is-an-ai-image-issues-2295-2297)); read this entry's "Overhype" as "AI Image".

### 2026-11-27 · Production's app uses Replit's database login; the audit ledger's guard is accepted as unenforced against it (Issue #1306, Launch Phase 15, 5c)
- **Decision:** David, Q20 → 1. In every environment the app connects with `DATABASE_URL`, the login Replit supplies (production: the database owner, `neondb_owner`). The NCMEC audit ledger's append-only triggers and guard function stay exactly as they are. David accepts that the guard is not enforced against the application's own login, which closes Phase 15 plan item 7 by acceptance. The separate login 5b created (`overhype_app`, `APP_DATABASE_URL`) is retired by `lib/db/runbooks/app-role-retire.sql`. Plan amendment `docs/plans/PLAN_PHASE15_5C_OWNER_LOGIN.md` (sha256 `0441e50c…430f`).
- **Why:** David: *"I think you're overbuilding and it will result in making supporting the application going forward much more difficult and fragile. You're building against the way that Replit expects."*
  - **The cost was real.** Replit's publish applies its schema diff as the owner, so the first table-adding publish under 5b crash-looped (`must be owner of table fact_gag_descriptions`, Sentry `SENTRY_PROJECT_BACKEND-1E`). The next publish refused to start altogether (`SENTRY_PROJECT_BACKEND-1F`).
  - **The benefit was narrow.** The triggers refuse row changes with or without the split. The split stopped only an attacker who can run arbitrary SQL as the app, and that attacker can already read and change every other table. Code execution on the server reached the owner's credential either way (5b's Q14).
- **Alerting:** the `audit_boundary` alert now fires only when the guard is damaged (a trigger off or rewired, the function changed) or the status query fails. The accepted state is logged truthfully (`boundaryEnforced: false`) and alerts nothing.
- **Dissent:** none. Claude had recommended 5b and, asked to make the case for it, recommended the rollback instead. Astra agreed at the scope exchange.
- **Next (not built):** tamper-evidence for the ledger by a copy of each entry kept outside the database, to be weighed before Full US.
- **Supersedes:** the 2026-11-26 entry below (5b's login model, and its Q14 and Q15 residuals). Q19 (automating the ownership repair) was withdrawn.
- **Revisit if:** Replit lets a deployment's schema diff and its app use different logins, or a threat that needs the ledger protected against the app's own login becomes real before the external copy exists.

### 2026-11-27 · The paid-AI ledger is a runaway tripwire, not bookkeeping
- **Decision:** a paid AI run or task under $1 is not logged on the fleet's `paid-ai-ledger`, reads nothing and is not mentioned to David. A run or task of $1 or more reads the month's total first and is logged. Every paid run has a ceiling set before it starts (here, the recorder's `--allowance`). A run whose worst case is $10 or more, or a task past $10, stops for David with a 🛑. The month past $100 still asks first. The rule's home is the synced [`uat-doc-format.md`](../tests/uat-doc-format.md), *Lanes* (KITT PR #339 — Paid-AI ledger: a tripwire for runaway spend, not bookkeeping).
- **Why:** David, 2026-11-27, in this repository's session holding #1331, after a $0.0000518 top-up acceptance recording (PR #1334) was about to be logged: *"I'm not posting fractional pennies to the ledger. … It's just to keep an eye on unexpected runaway costs."* The $1 and $10 lines were proposed to him and not objected to; they are his to move.
- **Supersedes:** the "no per-run cap" and "reports what it cost on the ledger" parts of [the 2026-11-17 entry](#2026-11-17--paid-ai-runs-100-a-month-across-every-product-no-per-run-cap-no-ask-within-it) below. Its $100 monthly budget stands.
- **Revisit if:** David moves the $1 or $10 line.

### 2026-11-26 · Production's app connects as its own login; two residuals accepted (Issue #1306, Launch Phase 15, 5b)
- **Superseded 2026-11-27** by *Production's app uses Replit's database login* (5c, above): the app went back to Replit's login.
- **Decision:** David approved the 5b plan amendment, `docs/plans/PLAN_PHASE15_5B_AUDIT_BOUNDARY.md` (sha256 `6257c041…f622`). In a published deployment the app connects through `APP_DATABASE_URL` as `overhype_app`, which does not own the NCMEC audit ledger or its guard, and refuses to start without it. `DATABASE_URL` stays the database owner's (`neondb_owner`), which keeps its `INHERIT` membership in `overhype_app` so Replit's publish can alter the app's tables. Tables a publish creates are made usable by the owner's default privileges and handed over by a fixed repair batch (`lib/db/runbooks/`). No migration.
- **Why:** Replit supplies production's `DATABASE_URL` for its managed database and ignores an override (measured twice, 2026-11-26), so the app's role needs a secret of its own. The owner → app membership is the safe direction; app → owner stays impossible, and `ncmecAuditBoundaryStatus()` checks exactly that.
- **Q14 → 1 (accepted residual):** Replit places the owner's credential in the deployment's environment, and removing it from `process.env` leaves it in `/proc/self/environ` (measured). Code execution on the production server can still reach the owner, and through it the ledger's guard. Accepted for Seed. Further isolation (a sanitised launcher, platform isolation) is not investigated.
- **Q15 → 1:** if the boundary later reads unenforced, or objects drift out of the app's ownership, the site keeps running and the `audit_boundary` operational alert fires (it pushes to David's phone). A start-up gate on database state would turn a repairable permission slip into an outage under autoscale. The audit item does not count as done while such an alert stands.
- **Also:** the media backup's portable dump excludes `_system`, Replit's own log of publish-time migrations, which no app code reads and production's point-in-time restore still carries.
- **Reference:** Issue #1306 (5a part 2 comments; the 5b amendment comment); `lib/db/src/connection.ts`; `artifacts/api-server/src/lib/auditBoundaryReport.ts`; `docs/engineering/ncmec-audit-ledger-hardening.md`.
- **Revisit if:** Replit begins honouring a `DATABASE_URL` override or stops injecting the owner's credential into deployments; a publish's schema diff is found to run as a role other than `neondb_owner`; or the residual in Q14 is to be closed before Full US.

### 2026-11-25 · A rejected submission is purged; its rejection record stays (Issue #1304)
- **Decision:** rejecting a submission purges it. Its staging fact, never approved, is deleted with everything that exists only to make it a fact (its renders, gags and their examples, readings, taxonomy runs and hashtag links), and every render's picture file goes onto the durable cleanup list (`stored_file_deletions`, migration 0174) in the same transaction, removed after the commit and retried hourly until gone. What stays: the review row, which is all the submitter's Library reads (text, reason, note), with its staging-fact link nulled; the admin record of the rejection, its fact id kept in its detail; and the provenance records. Submissions rejected before this release are purged once by `scripts/purge-rejected-submissions.ts`, a dry run by default and deleting only with `--apply`.
- **What is never purged:** a fact ever approved (`approved_at` set, which every live fact has), one with another open review, one with member content attached (the permanent delete's rule), or one an engine comparison was drawn from. Each is skipped and counted by reason, and Reject then discards its gags as before.
- **Supersedes:** Issue #1018 increment 1.2c-i's tie-break, taken on Claude's recommendation, that a rejected submission's staging fact and pictures are kept and "never offered" rather than deleted (recorded under [the wording lock](#2026-11-15--a-facts-wording-locks-at-triage-withdraw-ends-a-submission-whose-wording-needs-replacing), *Partly superseded (2026-11-17)*).
- **With it:** the render worker records, stores and links a finished picture under the fact's lock, after checking the fact and the render still exist, so a purge and a running render never leave a file behind (plan D7, Astra C4). An approval's record is now written in the pick's own transaction (D8), and the release that does so marks when that began (`admin_config` `render_approval_audit_complete_since`, its first boot plus one hour).
- **Why:** David, Q52, 2026-11-25: *"We should delete renders associated with rejected submissions… If a fact isn't going to live in the system, it should be purged."* Plan `docs/plans/PLAN_RENDER_HISTORY.md` (D6–D8), approved 2026-11-25.

### 2026-11-25 · The AI spending backstop counts the spend on record, which is kept 13 months
- **Decision:** David, Q9: 1. The per-account backstop (`budget_per_credit_ceiling_usd` times the credits an account has ever been granted) is measured against the cost records on file, and those are deleted after 13 months under the retention decision (Q15, 2026-11-18). No per-account lifetime total is kept, and the privacy page's 13-month promise is unchanged. Spend older than 13 months stops counting against the cap.
- **Why:** The exposure is cents per credit per year, the privacy promise stays exactly as written, and the service-wide ceiling (Phase 11) is the real guard against runaway cost. Either answer could have been built later with no data lost, since nothing differs until a record is 13 months old.
- **Dissent:** Astra recommended keeping a compact lifetime total per account so the plan's "in total" holds for ever. Fable and Claude judged the choice David's, because it changes what the privacy page promises, and Claude recommended this option.
- **Reference:** PR #1300, review thread 4692221129; `budgetGate.ts`; `dataLifecycle.ts`.
- **Revisit if:** an account is seen spending past its grants after its records age out, or Phase 11's ceiling is designed and wants a lifetime figure.

### 2026-11-25 · Launch Phase 7: credits, the free picture, the pack, membership credits, and who keeps the watermark
- **Superseded in part (2026-12-03):** Q1's "until counsel answers" and the counsel clauses of *Revisit if* no longer hold; counsel waits for real revenue ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).
- **Decision:** David approved the Phase 7 plan, `docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md` (sha256 `b25fec82…0615`, Issue #1289), rebased onto the [2026-11-11 product strategy](#2026-11-11--the-product-strategy-made-about-a-friend-credits-two-engines-up-to-three-gags). His answers:
  - **Q1: 1.** No friend-photo consent flow is built, not even switched off, until counsel answers.
  - **Q2: 1.** An annual membership's credits are granted at purchase.
  - **Q3: 1.** Phase 7 builds the credit pack and membership credits; Phase 10 keeps test-versus-live proof, the reconciliation runbook and upgrade messaging.
  - **Q4: 1.** A refund or dispute on credits already spent takes the balance below zero; no new picture until later credits repay it.
  - **Q5: 2.** A meme made for a friend can carry an AI picture too, starring the sender or their pet, behind the friend's name.
  - **Q6: 1.** Existing lifetime and admin-granted members receive no automatic credits.
  - **Q7: 1.** A membership refund is suggested as the price times the share of that purchase's credits still unspent.
  - **Q8: 1.** No refund of unspent paid credits when a member deletes their account or is removed for breaking the Terms, with the loss shown before they confirm and on the purchase screens; when Overhype.me ends an account that did nothing wrong, the unspent share is suggested by the Q7 formula. Free credits are never refunded.
  - **The watermark** (amending the agreed scope's "members' saves do not" carry it): on by default for everyone. A member may uncheck "Include Overhype.me watermark" for a meme; a free account sees the box checked and locked, with a gold lock and a tooltip saying it is a Legendary feature.
  - **Dropped from the launch plan's older Phase 7 text:** hero renders as free backgrounds, the hero-image hard gate, the catalogue-wide hero re-render and AI pictures as members-only. A live fact already needs an approved gag with its examples, and examples are never backgrounds.
- **Taken on Claude's recommendation:** the free picture is one credit granted at first verification; the per-account dollar cap becomes a backstop tied to the credits an account has been granted, the same rule for every account (any fixed figure blocks someone who bought many packs); the watermark checkbox is not remembered between memes.
- **Dissent:** Claude and Astra recommended Q5: 1 (an uploaded photo only for a friend's meme), since a picture of the sender behind a boast about the friend can read as a mistake.
- **Why:** David, 2026-11-25, answering the plan's questions ("q1 1. q2 1. q3 1", "q4 1. q5 2. q6 1. q7 1", "q8 1. approved") and on the watermark: *"Members should have the option to opt out of the watermark. It should be on by default unless they uncheck a box that says 'Include Overhype.me watermark'. For free saves, the checkbox should be there but can't be unchecked."*
- **Reference:** Issue #1289; the plan's *Questions for David*.
- **Revisit if:** counsel answers on a friend's photo; real bills move the cost of a picture far from the placeholder prices; whether prepaid credits are stored value in any state (a question for Phase 14's counsel).
### 2026-11-25 · Every render is drawn on request; nothing draws by itself
- **Decision:** no admin test render starts on its own. Not on saving a gag, creating one, using an idea on one, pre-filling gag 1, approving the Gags step (arrival at Test Renders) or opening the fact sheet. Every render, male included, is drawn when an admin asks for it: a window's own "Draw this render" or "Draw again", or "Render female and pet" together. The explicit route `POST /admin/facts/:factId/gags/:gagId/renders` is the only way a test render starts.
  - **What went:** the automatic-render queue `review_render_scenarios_prepare`, its handler and its producers. Migration 0171 deleted its leftover jobs, counted by status.
  - **What stayed:** a save still leaves a gag's earlier renders unusable for its new content (`saveGagContent`, render approval and `checkGoLive`). Rule 12's three approved renders *(male only since 2026-11-28, [entry](#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346))* before going live or publishing, the `GAGS_STEP` refusal and the budget gate are unchanged.
- **Why:** David, 2026-11-25 (UAT of PR #1227 T1): *"The male render should not start on save. I may want to change the bubbles or other items before render. Make all renders a manual step on both the moderation and fact pages."* Q41: 1, before increment 3.3. A render drawn by itself paid for a version the moderator was still changing.
- **Supersedes:** 2026-11-21, *Test Renders is three render windows per gag*, its bullet "The male render starts on arrival"; and 2026-11-15, *A gag carries a male, a female and a pet example*, its "Saving a gag, or approving the Gags step, draws one male render". Both are marked below.
- **Reference:** Issue #1282; plan amendment `docs/plans/PLAN_RENDERS_MANUAL.md` (amending PLAN_FACT_LIFECYCLE_REBUILD.md item 11 and 1E); its PR.
- **Revisit if:** David wants a "draw all three" button after using it (the amendment's *Next*).

### 2026-11-25 · Seven image engines are retired in code; four families stay able to draw
- **Decision:** FLUX 1.1 Pro, FLUX 2 Pro, FLUX 3, Seedream 5.0 Pro, Nano Banana Pro, GPT Image 2 and GPT Image 2.5, with each one's edit or text-to-image twin, are `isActive: false` in their code definitions (prompt tuner plan `docs/plans/PLAN_PROMPT_TUNER.md`, *E. Retirements*; launch Phase 8, Issue #887).
  - **They stay in the catalogue**, so old comparison results still name them. Nothing can draw with one: routing refuses an inactive engine, even when a caller names it.
  - **Kept:** GPT Image 2.6 (photoreal), Nano Banana 2.1 (styled), Muse Image (reserve) and the Nano Banana 2 control, each as a pair. A test pins exactly this active image set.
  - **The plan's "read the deployed routing values first" step is met by code.** Since 2026-11-14 routing is `IMAGE_ENGINE_IDS` in code, and the `image_engine_t2i`/`image_engine_i2i` rows are no longer read. None of the retired engines appears in it.
  - **The comparison's default family list drops FLUX 3 and Seedream 5.0 Pro**, so the dry run derives 27 panels and 108 cells.
  - **Retiring is a code change, not a migration.** The 2026-11-14 decision deleted the `engines` table.
- **Why:** the engine evaluation settled the two engines; an engine left active is one a mis-set override could still pay for.
- **Reference:** Issue #887; Issue #930.
- **Revisit if:** a retired engine is wanted back for a new comparison: flip its flag in a reviewed PR.

### 2026-11-11 · The engines are settled; prompts are tuned, not engines re-run
- **Decision:** GPT Image 2.6 draws photoreal pictures and Nano Banana 2.1 draws styled ones, with no further engine rounds; Muse Image stays in reserve. The strategy's "provisional" and its three-factor check are withdrawn. Quality work moves to the prompt tuner: a wording version per engine, drawn against the live one, judged blind and promoted. Judging, from its second edition, scores each picture 1–5 on visual quality, gag fidelity, realism, style interpretation (skipped on unstyled) and likeness (on any picture drawn from a photo; David, 2026-11-12), with one pick per panel and a "broken" flag replacing the face-mismatch mark; rounds 1 and 2 keep their old categories. Three retirements go with it (`PLAN_PROMPT_TUNER.md`, *E. Retirements*): the old Eval harness (golden set, eval runs, opportunistic ratings), whose screens and code are gone and whose remaining tables and columns, `eval_runs` and the eval columns on `image_prompt_attempts`, wait for part 4's drop migration, with their data deleted then (decision 4); the unused engines, retired in code on 2026-11-25 ([Seven image engines are retired in code](#2026-11-25--seven-image-engines-are-retired-in-code-four-families-stay-able-to-draw)); and the fact editor's per-fact prompt preview, which is gone (the moderation page's copy stays).
- **Why:** David, 2026-11-11, agreeing the prompt tuner's scope: the two engines are settled, and the work left is making their prompts better, which an engine round does not measure.
- **Supersedes:** the "provisional until a check scores scene fidelity, likeness and style separately" clause of [The product strategy](#2026-11-11--the-product-strategy-made-about-a-friend-credits-two-engines-up-to-three-gags), and its "Revisit if" condition on the three-factor check; for sets made from 2026-11-12, [The engine comparison scores every image 1 to 5](#2026-11-10--the-engine-comparison-scores-every-image-1-to-5-and-ranks-by-the-average) and [Judging marks whether each picture captured the style](#2026-11-11--judging-marks-whether-each-picture-captured-the-style).
- **Reference:** #887 (scope comment, 2026-11-11); `docs/plans/PLAN_PROMPT_TUNER.md`; PR #924, PR #926, PR #927, PR #931.
- **Revisit if:** real bills or member feedback show either engine failing a look it is routed to.

### 2026-11-24 · At publish, a drop of anything a pending migration reads is counted on production before it is approved
- **Decision:** a migration whose data step reads a table or column that the same release drops, in that migration or a later one, is a publish hazard, and its pull request names a one-off publish instruction. At Replit's prompt, a drop of anything a pending migration reads is first checked with a read-only count on production: zero rows, approve; otherwise cancel and run the release's migrations against production first. For every other difference the 2026-10-28 rule stands.
- **Why:** the first publish carrying migrations 0159 and 0160 (Issue #1018) stopped at Replit's "Detected potential conflicts" prompt. Replit's generated migration would have dropped `fact_enrichment_versions`, `enrichment_override_history` and `engine_revision_bumps` before the app's runner, and 0159 exists to copy `fact_enrichment_versions` rows into `fact_taxonomy_runs` before 0160 drops it. Neither offered reading kept the rows: "new table" drops the source before the copy, and "rename" turns an unrelated table into the new one with the wrong shape. David cancelled (Q36: 1); a read-only production count showed all three tables empty; the publish then went ahead on "new table" (Q37: 1), with nothing to lose.
- **Supersedes:** in part, [At publish, approve Replit's generated migration](#2026-10-28--at-publish-approve-replits-generated-migration-the-apps-guarded-migrations-reconcile-the-ledger): "choose the reading that keeps data" is no longer the whole rule, and this is the case its "Revisit if" names.
- **Reference:** Issue #1241; [`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change), the rule's only statement.
- **Revisit if:** Replit's publish gains a way to run the app's migrations before its own generated one.

### 2026-11-24 · A suspended member receives no ordinary mail; billing, lifecycle and the suspension notices still go
- **Decision:** while an account is suspended, ordinary mail to it is skipped at delivery and dropped for good, including mail queued before the suspension and every retry. Still sent: `account_suspended`, `account_reinstated`, `support_ack`; billing (`billing_payment_action`, `billing_renewal_reminder`, `billing_card_updated`, `access_revoked`); account lifecycle (`account_deletion_scheduled`, `account_deletion_cancelled`). The cutoff is the transaction that authorises a send: one authorised before the suspension commits may still go; every later attempt checks again.
- **Why:** David, 2026-11-24, approving the Issue #1212 plan: Q21: 1 (billing mail keeps going: a suspended member may still be charged), Q22: 1 (deletion runs regardless, so the member is told), Q23: 1 (no replay: a reinstated member would otherwise get stale daily facts and old invitations), Q24: 1 (making suspension wait on the email provider buys at most a few seconds).
- **Reference:** Issue #1212; plan `docs/plans/PLAN_SUSPENDED_MAIL.md`; `lib/email.ts` (`SUSPENSION_PERMITTED_KINDS`, `runEmailJob`, `effectiveEmailKind`, which recognises older kind-less billing and access notices by subject); `accounts-and-auth.md` § Suspension.
- **Revisit if:** an appeal flow needs its own mail to a suspended account, or a new kind of mail a suspended member needs is added (it must join the permitted list).

### 2026-11-24 · A suspended member is emailed, with an optional note; the reason stays admin-only
- **Decision:** suspending an account emails the member once: what suspension means, that content and membership are untouched and recurring charges continue unless they cancel, how to reach support without signing in, and, only when the admin wrote one, a separate **note to the member**. Lifting a suspension emails them once that they can sign in again. The internal `suspended_reason` stays visible to admins only and is never an input to either email. Only a real transition sends: a repeated suspend or unsuspend queues nothing. The notice is queued after the change commits, so a queueing problem never undoes a suspension, and the admin is told whether it was queued, not queued (and why), or not owed. The note is not stored on the account; the queued job keeps it.
- **Why:** David, Issue #1110 (2026-11-20): *"there should be [an email] … it should also include any additional admin notes on why the account was suspended."* Q7 (2026-11-21, Issue #628): *"keep the internal reason private and add a separate optional note to the member; lifting a suspension also emails."* Reasons written so far were written under the admin-only promise (Phase 5 plan item 8), so they cannot become member-facing.
- **Reference:** Issue #1110; plan `docs/plans/PLAN_ACCOUNT_SUSPENSION_EMAIL.md`; `routes/accountSuspension.ts`, `lib/email.ts` (`buildAccountSuspendedEmail`, `buildAccountReinstatedEmail`). These two notices are the only mail suspension itself sends; other mail still reaching a suspended account is Issue #1212.
- **Revisit if:** an appeal flow is added, or Issue #1212's suppression rule lands (it must exempt these two kinds).

### 2026-11-24 · Fact wording has one house style: a capital first letter and terminal punctuation
- **Decision:** every fact's wording is saved with a capital first letter and a terminal `.`, `!`, `?` or `…`, with spacing tidied, applied by the system on every save and never asked of the submitter. A first word with a capital inside it (`iPhone`, `eBay`) stays as written (Q3: 1); an emoji ending stays as written (Q4: 1); a trailing comma, semicolon or colon becomes a period (Q5: 1). Nothing between the first letter and the ending changes; it is not grammar repair. Existing facts and awaiting-decision submissions are brought to the rule by a one-time pass (Q1: 1), which may change locked wording as the wording lock's single named exception, lifting it for its own update and restoring it in the same transaction (Q2: 1). A meme with no frozen caption or baked image follows its fact's tidied wording; baked images and frozen captions never change (Q6: 1).
- **Why:** David, 2026-11-23: consistency of every fact, and of the duplicate check, which already ignores case and punctuation so the rule changes nothing it compares. Q3–Q6 (2026-11-24) settled the edge cases the agreed rule left open; Astra recommended capitalizing `iPhone` and adding a period after an emoji, and David chose to leave both.
- **Reference:** Issue #1174; plan `docs/plans/PLAN_FACT_HOUSE_STYLE.md`; the rule is [*The fact wording house style*](token-rendering-and-grammar.md#the-fact-wording-house-style-applyhousestyle). The one-time pass is migration 0165, the wording lock's single named exception: it disables `facts_text_is_locked` for its own update and re-enables it in the same transaction.
- **Revisit if:** a submitter's deliberate lower-case opening or missing period is reported as wrong.

### 2026-11-23 · Your own photo is your picture, for every member; the avatar system is removed
- **Decision:** the photo a member uploads and chooses as their profile photo is their picture everywhere one is shown, free or Legendary; with no photo, their initial. The generated-avatar system goes entirely: DiceBear icons, the style picker, the Avatar/Photo switch, the `custom_avatar` feature and the Legendary photo-avatar perk (migration 0163; recovery tag `pre-cut/avatar-system`). `POST /users/me/profile-image` is the only way a member sets the picture, and a Google picture copied in at sign-in goes through the same step: it becomes a real upload for an adult member with no photo; the provider URL is never stored, and Apple sends none. This supersedes the photo-avatar half of launch inventory F21 and B19.
- **Why:** David on Issue #628. Q1 (2026-11-21): *"a member's own photo is their avatar, for everyone."* Q11 (2026-11-23): *"You should also deprecate the whole avatar system"* (deprecated means removed, 2026-11-17). Q13 (2026-11-23), on provider pictures: *"why can't we copy them into local storage and use them as the default image until the user uploads a new or different one?"* Onboarding asks every member for a real photo of themselves, and then showing them a robot instead was the defect behind #848.
- **Reference:** Issue #849; plan `docs/plans/PLAN_PHOTO_IS_YOUR_PICTURE.md`; ledger `docs/retired/README.md`; the current rule is [*A member's picture*](accounts-and-auth.md#a-members-picture).
- **Revisit if:** a member needs a picture other than a photo of themselves (a privacy-minded member who wants no face shown has the initial today).

### 2026-11-21 · A private meme's link says "this meme is private"; it is no longer a 404
- **Decision:** `GET /memes/:slug` answers a non-viewer of a **live** private meme with 403 `{ error: "This meme is private", private: true }`, and the meme page shows "This Meme Is Private", with a Sign in button (returning to the meme) for a signed-out visitor. There is no "request access" button. A deleted private meme, and every other surface (the image, the OG card, share copy and intents, the heart), still answers a non-viewer as if the meme did not exist. This supersedes the 2026-07 entry below in one respect only: the detail route now confirms that a live private meme exists.
- **Why:** David's answer to Q2 of the backlog plan (Issue #628, 2026-11-21: *"q2 1"*, choosing "say 'this meme is private' (it reveals the meme exists)", no request-access button), after his note on Issue #591: *"I'm not sure I want it to say 'Meme not found' as that hints at an error as opposed to 'This is a private meme' which lets the user know it's a real link but they don't have access."* Anyone holding the link already knows something is there; the content and its state stay hidden.
- **Reference:** Issue #591; launch inventory A16.
- **Revisit if:** private memes ever need to be undiscoverable even to someone holding the link.

### 2026-11-21 · ADMIN_API_KEY is deleted, not scoped; admin actions need a signed-in admin
- **Decision:** the static `ADMIN_API_KEY` header no longer opens any admin route; `set-password`, the backfill launchers, `enable-notifications` and both Stripe sync routes take an admin session like every other admin route (#455). This supersedes the 2026-10-13 placement "scoped, not deleted" in `PLAN_GET_TO_LAUNCH.md` (Phase 15) and `deferred-work.md`.
- **Why:** David's answer to Q4 of the backlog plan (Issue #628, 2026-11-21: *"q4 1"*, choosing "delete the key, so admin actions need a signed-in admin"). The recommendation was the same: a shared master key that can set any account's password is the largest single standing risk on the list, and no tooling in the repository called these routes with it (`grep -rn "x-api-key"` outside tests and the route found none).
- **Reference:** Issue #455; the bugfix PR that removed `requireAdminOrApiKey`.
- **Revisit if:** an operational task genuinely needs an unattended admin call; then it gets its own narrowly scoped credential, never a general key.

### 2026-11-17 to 2026-11-20 · Phase 14 (Compliance): the operator, 18+, the NCMEC path, the published texts and how long data is kept
- **Superseded in part (2026-12-03):** Q5's counsel package and Q10's "until counsel advises", and the counsel and firm clauses of *Revisit if*, now wait for real revenue; no firm is chosen before launch ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).
- **Decision:** David's answers on Issue #1030 — Launch Phase 14 — Compliance, under `PLAN_PHASE14_COMPLIANCE.md` (approved 2026-11-17):
  - **Q2, the NCMEC path:** David files reports by hand; automated filing is built only once there are more than five distinct cases in any 90 days. The trigger starts the build and never delays a manual report.
  - **Q3, age:** an account requires 18+. This replaces the 13+ sign-up gate of launch Phase 5 (#795).
  - **Q4, the operator:** Availeron Consulting, Inc., 745 5th Ave., Suite 500, New York, NY 10151.
  - **Q5, counsel:** no firm is chosen; Seed does not wait for one, and the counsel package is written to be ready whenever one is.
  - **Q6, Cloudflare:** the zone is on the Free plan, with Workers Free.
  - **Q7–Q11, as recommended:**
    - Q7: Crimea and the whole Donetsk and Luhansk regions are refused, because an IP address cannot separate the occupied parts.
    - Q8: child-safety evidence is deleted one year and 30 days after filing unless a hold is recorded.
    - Q9: the published addresses are `legal@`, `privacy@`, `copyright@` and `support@overhype.me`, forwarded by Cloudflare Email Routing to a dedicated Gmail mailbox.
    - Q10: New York law and New York courts, with no arbitration until counsel advises.
    - Q11: code-only exposure around Cloudflare is accepted only if both increment-3 tests fail (serving the web app's files from the protected API, and Replit's private deployment). Q20 later narrowed the whole geography scope (the 2026-11-19 entry).
  - **Q12:** the review gate was waived on PR #1038.
  - **Q13:** the four legal texts as drafted are approved.
  - **Q14:** the analytics notice informs and is not a consent switch.
  - **Q15:** picture costs are deleted at purge and after 13 months; a photo's description is cleared at purge; the payment webhook audit is kept 90 days.
  - **Q16:** one publish, made once three things were true: the mail forwarding (Q9) was set up, the moderation work of PR #1041 was cleared to go live, and PR #1050 had merged.
  - **Q17:** the content purge clears the member's name too.
  - **Q18:** processed Stripe event ids are kept 90 days.
  - **Q19:** made moot by Q21.
  - **Q22:** publish first, then deploy the country rule (done 2026-11-19).
  - **2026-11-20, the Privacy page read at version 2026-11-20.3 (PR #1123's UAT step 1):** approved as it stands. A member's mail in the support mailbox, contact-page copies included, is "kept until we delete it", with no deletion step at account deletion. PostHog stays printed as "up to 2 years", while the line under the table says each figure is the longest the provider allows (the internal list records 1 year on the Free plan this project is on and 2 years on pay-as-you-go: `privacyRetention.ts`).
- **Built or not:** these are decisions. As of 2026-11-23, Q3 (18+) is built by increment 4 (`MINIMUM_AGE = 18`; a submitted date under 18 recorded as a refusal on the account; `accounts-and-auth.md`, § Age), which also records Terms and Privacy acceptance. Q2 and Q8 (the NCMEC path and its evidence period) wait for increment 7, which waits on Issue #1018.
- **Why:** each was David's call on a legal or product consequence no earlier decision covered. The recommendations and their reasoning are in the plan's *Questions for David* and on the issue. The 2026-11-20 read keeps two softer points public rather than adding a mailbox deletion step before Seed.
- **Dissent:** none recorded. Two build reports on the issue (PR #1093, PR #1101) flagged the mailbox's missing end date and the PostHog figure; David read both and kept them.
- **Revisit if:** counsel's review asks for a mailbox retention period or a provider's ceiling; PostHog moves off the Free plan; NCMEC cases pass five in 90 days; a firm is chosen (Q5).

### 2026-11-21 · The submission form is the only way a fact enters, and identical wording is refused
- **Decision:** the three imports are removed — the Facts page's Bulk Import (lines, CSV, JSON), `POST /admin/facts/import`, `POST /admin/facts/import-csv`, the API-key `POST /admin/import/facts` with its `requireApiKey` middleware and OpenAPI operation, and `docs/llm-import-prompt.md` (PLAN_FACT_LIFECYCLE_REBUILD.md, item 1 and 1G, Q6; Issue #1018, increment 1.4; ledger row `pre-cut/fact-imports`). `ADMIN_API_KEY` stays: other admin routes still accept it. *(Superseded 2026-11-21: the key is deleted, entry above.)*
  - **Identical wording is refused at submission** (`POST /facts/submit-review`, 409 `IDENTICAL_FACT`, naming the match). Identical means equal under `duplicateMatchText` (case, whitespace and punctuation ignored, the "exact" the duplicate check already uses), against a fact that is live or was ever approved (`approved_at`), or a submission still awaiting a decision. A rejected submission's never-approved fact does not count, so its wording may be sent again.
  - **Anything less than identical goes in**, and the duplicate verdict after the commit flags it for triage (Issue #1003). The form shows the server's "duplicate" verdict as an on-brand warning with the matching fact, a way back and "Submit anyway"; a preview whose exact pre-check matched shows the refusal before any click.
  - **Past imports stay readable**: the admin-action value `import` is kept for the records already written.
- **Why:** David, Q6 and plan item 1: one entrance, so every fact passes the same form, captcha, rate limit and pending cap; item 2 and 1G for the message and the refusal.
- **Reference:** Issue #1018; the 1.4 PR.
- **Revisit if:** a bulk entrance is wanted (the plan's *Next*: "any bulk import").

### 2026-11-21 · Test Renders is three render windows per gag, and a save on the Gags step buys no render
- **Decision:** the Test Renders step shows each gag as "Visual gag N" and its male, female and pet render windows, and nothing else from the gag setup: no editor, no state lines, no adding or removing a gag (PLAN_FACT_LIFECYCLE_REBUILD.md, item 11 and 1E; Issue #1018, increment 1.3c). A gag is changed on the Gags step, through "Back to gags".
  - ~~**The male render starts on arrival** (`ensureReviewIterationRenders`, as before); female and pet are drawn on request, together ("Render female and pet") or one window at a time.~~ **Superseded 2026-11-25** (*Every render is drawn on request*): every render is drawn on request.
  - **Nothing is drawn while the review is on Gags.** The guard every draw passes (`assertCanRunGagRenders`) refuses there with `GAGS_STEP`, under the fact lock: a save's queued iteration-render job skips, and the draw route answers 409. A job that runs after the review reached Test Renders draws as before. Until now every save on Gags drew a male render nobody on that step could see.
  - **The go-live refusal names gags as "Visual gag N"**, and the queue's ideas-failed label reads "Gag ideas failed", matching the step's names (the 1.3b build report).
- **Why:** David's item 11 ("three render windows per gag and nothing else from the gag setup; male runs automatically") and 1E ("male starts on arrival for any gag without a current male render"); renders drawn on Gags were spend on versions the moderator was still changing.
- **Reference:** Issue #1018; the 1.3c PR.
- **Revisit if:** moderators want to adjust a gag without leaving Test Renders.

### 2026-11-21 · Gag 1 is filled from the first gag idea, and a changed note replaces only gags still exactly their idea
- **Decision:** on the Gags step, gag 1 is pre-filled from the first usable gag idea by a durable job (`gag_prefill`, `lib/gags/prefill.ts`; PLAN_FACT_LIFECYCLE_REBUILD.md, item 9 and 1C; Issue #1018, increment 1.3b).
  - **A gag records the idea it was filled from** (`fact_gags.prefilled_from`, migration 0158): its scene, bubbles and the humor note it was written under. While its draft scene and bubbles still equal that record, it is untouched.
  - **A fact that already has a gag gets none.** A moderator who saves gag 1 before the ideas land keeps it; text typed into the empty card before then stays on screen as an edit over the filled gag.
  - **Saving a changed humor note writes fresh ideas at once** (plan item 7). When they land, every untouched pre-filled gag takes the new idea in its own position, its cast read again and its draft picks dropped; a gag edited by hand is kept, judged as it stands when the ideas arrive.
  - **Only a changed note replaces anything.** Regenerate under the same note writes new ideas and overwrites no gag; an idea the moderator used on a gag is the moderator's choice and is never replaced.
  - **Fills happen on the Gags step only.** A note changed on Test Renders is applied when the review goes back to Gags.
  - **An untouched pre-filled gag is left out of the gag writer's context and input hash:** it is one of the ideas, so filling it does not mark the ideas out of date.
  - **Whether a fill is under way is read from its job** (`fillState`): the ideas call for a write and a `gag_prefill` job for the review is in flight, a retry included. The screen polls for as long as that holds, approving the Gags step is refused while it does (`GAGS_FILLING`), and a fill that failed for good says so, with the idea cards as the retry (PR #1136 round 1).
  - **A fill never discards unsaved typing:** a gag still exactly its idea is marked `prefilledUntouched` on its view, and the editor keeps typing over such a change, open or reopened. A person's save, undo or idea use replaces it as before.
  - **Known gap:** a changed note whose new idea is word for word the old one leaves the gag's recorded note at the old one, so a later Regenerate under the new note can still replace that never-edited gag (Codex 4649903975, recorded on the Fable assessor's tie-break).
- **Why:** a gag cannot be stored without a cast, and reading one is a model call that never runs inside a transaction, so the fill is a job that decides, reads casts, then writes under the lock rule after checking nothing it decided on has changed.
- **Reference:** Issue #1018; the 1.3b PR.
- **Revisit if:** moderators want an idea they used on a gag to follow later note changes too.

### 2026-11-21 · A fact's gags are two sets, published and draft, and only a publish changes what members get
- **Decision:** a fact's gags are one **published set**, which members are offered, and one **draft**, which moderators work on (PLAN_FACT_LIFECYCLE_REBUILD.md, 1F; migration 0157; Issue #1018, increment 1.3a).
  - **The storage reuses the two versions `fact_gags` already held:** `approved_*` with stage `approved` examples is the published set, `pending_*` with stage `pending` examples is the draft, and `draft_removed` marks a published gag the draft removes. A gag with no pending content is unchanged in the draft. No third state exists.
  - **Every gag write goes to the draft:** a save, an add, a render approval (a draft pick, never a publish) and a removal. Approving the third render no longer publishes a gag (this supersedes that part of 2026-11-15's example-set decision below); any gag can be removed, the last one included.
  - **One rule decides going live** (`lib/gags/goLive.ts`): between one and three gags, each with approved male, female and pet renders of its current content *(since 2026-11-28 the male one alone, [entry](#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346))*, checked against each render's own frozen input. It runs on the draft at Approve for production, which publishes the whole draft in the same transaction, and on the published set at activation.
  - **Published content needs a fact approved for production** (`fact_gags_published_needs_approved_fact`, deferred to commit), so a submission can never hold a published gag.
  - **A live fact's gags could not be edited until Phase 3's fact sheet:** between 1.3a and 3.2a the Facts page showed them read-only and a gag write with no review was refused (`LIVE_GAG_EDITING_UNAVAILABLE`). Draft more gags is removed with its routes, its job branch and its stored state (this supersedes that part of the 2026-11-14 three-gags decision below). **Ended by 3.2a (PR #1227, 2026-11-24):** the fact sheet edits an approved fact's draft with no review named, and the store refuses that only for a fact in moderation (its review screen) or one never approved.
  - **Members read one snapshot:** content and examples come from one repeatable-read transaction, so a publish is seen whole or not at all.
- **Why:** the plan makes the fact the unit of publication, so approving a render must not change what members get; reusing the two columns kept the change to one additive column and a data move, rather than a rename across every reader.
- **Reference:** Issue #1018; the 1.3a PR.
- **Revisit if:** Phase 3's "Publish changes" needs a draft state these columns cannot hold.

### 2026-11-20 · The gag writer is relocked: no joke read, no classification, a checklist, and the world keeps its real scale
- **Decision:** the gag writer's locked prompt (`docs/plans/gag-prompt-LOCKED.md`) is relocked with plan 1C's revision (PLAN_FACT_LIFECYCLE_REBUILD.md, increment 1.2d).
  - **Its request** is the fact, the approved humor note, the limits and the fact's gags.
  - **It returns three gags and no joke read.** The note is approved at the Reading step before it runs.
  - **Each scene states** the setting, briefly, and Alex's action, pose and expression. Props, outfit and viewpoint appear only when the joke needs them; lighting and style are left to the look.
  - **Issue #969's scale rules hold.** The hero stays at human scale. The benchmark is never weakened. Everything the fact names keeps its real size unless the caption explicitly says otherwise.
  - **One exception for the hero (David, Q34: 1):** when the caption makes the hero's own size the joke, the hero may be drawn bigger. David: *"For example 'David is so tall he uses city busses as hurdles.' should show a very tall David."*
- **Why:**
  - David judged the revised writer's ideas on the facts that exposed the problems (pushups #32, the Mount Rushmore chin #34746, the grenade #56) beside benchmark facts #41, #34658 and #34749, and relocked it (Q33: 1).
  - The preview run cost $0.56. Its ideas are on Issue #1018.
  - The size exceptions read "unless the caption explicitly says" rather than "or the approved humor note", on Astra's advice: the plan's rule is "unless the fact itself says".
- **Reference:** Issue #1018; Issue #969; PR #1094; the relock PR.
- **Revisit if:** a moderator's approved note keeps having to argue a size change the caption doesn't state.

### 2026-11-20 · Hosting stays portable: no new Replit-only runtime service without a written exit
- **Decision:** the app stays on Replit Autoscale through launch, and nothing is moved before it — not the media bucket, not the production database, and no container image or Kubernetes manifest is built yet. One rule holds from now on: **a new runtime dependency on a service only Replit provides is not adopted until its exit is written down** — in the plan or PR that adopts it, and in this repo's own [`replit-environment.md`](./replit-environment.md): what the app would use instead elsewhere, and how the data it holds gets out. A dependency already in place is not reopened by this rule: the object-storage sidecar (`storageClient.ts`), the `REPLIT_DEPLOYMENT` production signal, and the Anthropic integration's proxy address are the known list, each replaceable without a schema change.
- **Why:** David, 2026-11-20, exploring Kubernetes on Talos Linux and Omni (AWS, or bare metal later) as a possible future and a showpiece: *"What I'm trying to avoid is getting to a production launch, having a ton of users, and then realizing we should have done things differently pre-launch to make our lives so much easier as we move to containerization."* The assessment in that session found the app already has the shape a container platform needs — sessions and the job queue in Postgres, files in object storage, configuration from the environment, health endpoints, a SIGTERM handler — because Autoscale already runs it as stateless copies. Code changes for a move cost the same after launch as before it; only data grows harder to move, and both stores move without a schema change (stored object addresses are logical `/objects/…` paths, not bucket addresses; the database is ordinary PostgreSQL). So the one thing that could turn a cheap move into an expensive one is a future dependency with no way out, and the rule is aimed at that alone. He chose the rule in answer to Q2 of that session (*"q2 1"*).
- **Rejected:** moving the bucket or the database before launch (launch risk for a saving that may never be needed); building images and manifests now (no user benefit before launch; a demo copy on Talos after launch is where they get written).
- **Reference:** Issue #1116.
- **Revisit if:** David decides to run a copy on Kubernetes, or to leave Replit hosting; or Replit's production database stops being reachable for an export from outside the app (its docs describe development databases moving to infrastructure "only accessible from within your app"; whether that reaches production was not checked).

### 2026-11-19 · Geography before launch is a country rule at Cloudflare, not a sealed origin; the dev preview's key guards only the admin shortcut
- **Decision:** increment 3 of `PLAN_PHASE14_COMPLIANCE.md` ships the Cloudflare redirect rule for the blocked places, the script-free `/unavailable` page, a redirect of page requests on Replit's own address (`*.replit.app`) to `overhype.me`, and the monitoring header allowlist. It does **not** ship the plan's settled decision S-e (a secret header Cloudflare adds and the origin requires, with the API reading location only on requests that carry it) or S-e2's second half (analytics and monitoring starting only after the API admits the visit). On the development preview, `DEV_PREVIEW_KEY` guards the dev admin shortcut only; the rest of the dev API is open as before.
- **Why:** David, 2026-11-19: *"I feel like this is extremely overbuilt for a product that hasn't launched yet and it's creating friction for development and testing already … We're not building a system that stores state secrets, we're simply trying to focus on the US market first."* Claude agreed on the merits: a country rule exists to show the service is not offered in those places; a VPN defeats any country rule, and the secret header only stops a visitor who deliberately goes around Cloudflare, at the price of a publish-order dependency and a site-wide outage on any mismatch between Cloudflare and Replit. The admission gate guarded against a blocked visitor running a copy of the app saved before travelling, and had already caused one funnel bug. On dev, the measured hole was the admin shortcut minting an administrator session for anyone; locking the whole dev API to close it caused the testing friction and broke Stripe's test webhook (PR #1066). David chose Q20: 3 and Q21: 1.
- **Supersedes:** plan S-e and the admission half of S-e2; PR #1060's whole-API dev gate (decision 1 of that PR) and PR #1066's webhook exception, which the narrower gate makes unnecessary.
- **Revisit if:** before Full US launch (Q20: 3 records the secret header as a hardening item then); or counsel says the block must resist deliberate circumvention; or the origin draws traffic that goes around Cloudflare's protection.

### 2026-11-17 · The gag writer stops receiving the classification; extra cost and complexity must earn a significantly better outcome
- **Decision:** the gag writer is given the fact and the approved Humor Note only. The classification's joke-mechanism line and its separate reference-meanings block leave its request; reference meanings travel in the note. Applies from plan `PLAN_FACT_LIFECYCLE_REBUILD.md` step 1.2. The general rule David stated with it: **an input, step or piece of machinery that adds cost or complexity stays only if it produces a significantly better outcome**; "no worse without it" is enough to remove it.
- **Why:** the blind check of plan step 1A (PR #1021 — Fact lifecycle rebuild, increment 1.1: the gag-writer blind check, and the approved plan; rerun on the candidate prompt in PR #1023). Run 1 used the locked prompt and David judged it unusable, every pushups idea showing a planet-sized hero (Issue #969's rule was missing). Run 2, both arms on the candidate prompt with #969's scale rules, six facts judged blind: without the classification preferred 3 times, with it 2 times, 1 tie, every margin "slight", "close" or "a bit"; no unusable ideas in either arm. The plan's acceptance rule was "no fact judged worse"; by its letter that failed. Claude recommended treating it as a pass because six close calls cannot separate a real effect from the gag writer's run-to-run variation. David, Q27: *"a pass. Unless the extra cost and complexity are creating a significantly better outcome, they must go."* The tally is on Issue #1018.
- **Supersedes:** the plan's 1A acceptance rule "no fact judged worse"; the gag-writer request's `WHAT THE REFERENCES MEAN` and `JOKE MECHANISM` blocks (`visualConcepts/generator.ts`).
- **Revisit if:** moderators see gag ideas misread a fact in a way an approved note did not prevent.

### 2026-11-17 · Paid AI runs: $100 a month across every product, no per-run cap, no ask within it
- **Decision:** a paid AI run that is needed proceeds without asking David, within the fleet's budget of **$100 per calendar month (UTC) across every product**, with no per-run cap, and reports what it cost on the fleet's `paid-ai-ledger`. Only a run that would take the month past $100 asks first. The rule's home is the synced [`uat-doc-format.md`](../tests/uat-doc-format.md), *Lanes* (KITT PR #305 — Paid AI budget: $100 a month across every product, no per-run cap, no ask within it).
- **Why:** David, 2026-11-17, in this repository's session "Building male, female and pet gag examples": *"Stop asking about spending money. We need to get to launch. Reset the spend amount to $100/month and just do what is needed."*
- **Supersedes:** [No paid AI run happens without David's go-ahead for that run](#2026-10-17--no-paid-ai-run-happens-without-davids-go-ahead-for-that-run) (already replaced fleet-wide on 2026-10-21 by $5 a run and $25 a week, which this replaces in turn). The recorder's own per-invocation allowance (`--allowance`, required for record and capture, $5 by default for live) still bounds a single run as a guard against runaway spend; it authorizes nothing and asks nothing. The `--allowance-raised-by-david` flag and the fixed $5 live and $3 capture caps it guarded are removed, since they restated the retired per-run ask in code.
- **Revisit if:** David says so, or a month's total reaches $100.

### 2026-11-17 · Deprecated means removed: nothing is "retired" and left in the product
- **Decision:** when functionality is deprecated, it is **removed from the product**: its code, routes, screens, settings, enum values, queue handlers, test fixtures and the stored records that only it produced. Nothing stays behind as a "retired" value kept for history, a look-only card, a do-nothing handler, a route answering "retired", or skipped test cases kept "as a record". Pre-launch there is no production data to protect, so stored records of a removed feature are deleted or converted by a migration. Deleted code stays recoverable from git and, for a cut feature, its `pre-cut/<feature>` tag and ledger row (the 2026-10-21 entry below).
- **Why:** David, 2026-11-17, after PR #971 — Compiler review, Phase 2: no picture without a photo, everywhere — kept the no-photo mode, the Generic scenario and the AI-background generator's queue and route in a "retired" state: *"I don't want to "retire" things and leave them around. If we're deprecating functionality, I want it removed from the product."*
- **Supersedes:** the clauses of [Every picture starts from a photo](#2026-11-14--every-picture-starts-from-a-photo-there-is-no-picture-without-one) that keep the no-photo mode, its stored attempts, panels and pictures, and the retired generator's handler. Their removal is its own piece of work.
- **Revisit if:** the product has launched and holds user data a removal would destroy. That case is a decision for David, never a default.

### 2026-11-24 · Every personal name the system uses is one of the four, test inputs included
- **Decision:** every personal name the system uses, in product code, prompts, tests and docs, is replaced by gender: a male name by **David**, a female name by **Raena**, a gender-neutral name by **Alex**, a pet's name by **Mango**. Test inputs are included. Two carve-outs, both his: a test that needs a name ending in "s" (the possessive "James's") keeps **James**; and a test whose point is a spelling or a property none of the four names has keeps its name, with a one-line reason beside it (accented and other-script names in the name rule and the caption-font tests, "Taylor" as a name in both pronoun lists, "Quentin" as a name rare enough to prove a leak). Outside the rule: real people named as themselves (Chuck Norris as the man or the genre, a typeface's designer, a brand); the AI writers' canonical "Alex, they/them"; a visitor's own name; and PR #1249's name-field placeholders. Kept on the builder's recommendation, not by his ruling: the legacy-fixture scrubber's synthetic names, which must never equal a product preset or a scrubbed member would read as a preset (`shapes.ts`).
- **Why:** David, 2026-11-24, Q26: *"Replace all male names with David, female names with Raena, non-gendered names with Alex, and pet names with Mango."* Refined the same day: *"For tests that require James, keep James."*, and, asked whether the other spelling-dependent tests keep their names too (Q27), he chose 1: keep them. Built in Issue #983.
- **What it cost:** Astra and I had recommended exempting all test inputs; his Q26 words withdrew that, and Q27 then kept only the tests whose spelling or property is the point, so no check was lost. Ordinary test names were rewritten onto the four. A lookup that needs one of the four gains it (Raena joined the name-to-pronoun table).
- **Revisit if:** a lost check lets a real defect through, or the product needs international names tested before internationalization.

### 2026-11-17 · David is the product's default person: his name and his photo
- **Decision:** wherever the system needs a stand-in person, it is David, with his name and his reference photo: in samples, demos, moderation test renders and previews, and documentation. Three exceptions, each used only where the need is explicit:
  - a female default is **Raena** (Raena Franklin, she/her, his wife, with her reference photo);
  - a gender-neutral default is **Alex** (Alex Franklin, they/them);
  - a pet is **Mango** (Mango, he/him, his cat, with the pet's reference photo).

  The full sample name stays "David Franklin, he/him", as the preview already uses. "Susan" is his mother and is never a default. The set is closed: no other stand-in name stays anywhere (David, 2026-11-17: *"Who is Jordan Franklin? The system examples should be as follows: Male: David Franklin, Female: Raena Franklin, Pet: Mango (cat)."* and *"Mango is a male cat."*; built in Issue #983).
- **Why:** David, 2026-11-17: *"I'd like to use the name "David" as the stand-in, default name everywhere in the system that isn't explicitly tied to a female, non-binary, or pet name. "Alex" should be used as the default non-gendered name, if needed. "Raena" should be used as the default female name, if needed … The key takeaway is that I want to be the default name and image in the product."* The same day he corrected the wife's sample name: *"My wife's name is Raena Franklin, not Susan Franklin. Susan is my mother."*
- **How it reads where gender must stay open:** the canonical identity that renders a fact's template for the AI writers is "Alex, they/them" (`renderCanonical.ts`, the gag writer's stand-in). It stays Alex under this rule, because there the need is explicitly non-gendered: a fact is written once and rendered for every visitor, so a gendered stand-in would push male-only scenes into gags meant for anyone.
- **Reaffirmed 2026-11-24:** David asked for every "Alex" used with facts to become "David, he/him"; shown this entry's reason, he chose (Q1: 2) to change only what visitors and members see — the name fields' placeholders now read "e.g. David Franklin" and "e.g. David, Raena, Sam…" — and to keep the AI writers' stand-in as "Alex, they/them" and the submit preview's they/them row as Alex.
- **Revisit if:** the product launches with a public sample person other than its owner.

### 2026-11-15 · A picture's subject is a person or a pet: vehicles, objects and mascots are not subjects
- **Decision:** the personalised subject of every picture is a person or a pet, everywhere in the product. The AI prompts (the gag writer's locked prompt, relocked; the planner; the photo classifier; the compiler's pet identity paragraph `identity.pet`) no longer offer a vehicle, an object or a mascot as the subject; photo classification treats a photo whose only subject is one as having no usable subject (analyzer v2), which Phase 7's refusal reads ("Pick a photo of a person or a pet.", Q12); the object/vehicle render scenario, its reference photo and the evaluation's Vehicle photo type are removed. Vehicles, objects and animals stay legitimate as props and other parties in a scene. Under *Deprecated means removed* (2026-11-17), migration 0145 deletes or converts the stored records only those kinds produced rather than keeping them readable, as the 2026-11-15 scope first said.
- **Why:** David, 2026-11-15, Q9: *"We can hand this off to another issue but I want to get this settled and taken care of now so that the product is consistent. This is a core product direction and needs to be done pre-launch."*
- **Supersedes:** `product-strategy.md`'s "themselves, a friend, a pet, a car" (2026-11-11).
- **Reference:** plan `docs/plans/PLAN_GAG_EXAMPLES.md`, increment 2; Issue #964.
- **Revisit if:** users ask after launch to star an object (a car, a mascot) in their memes.

### 2026-11-15 · A gag carries a male, a female and a pet example; renders are drawn as the moderator iterates
- **Superseded in part (2026-11-28):** only the male example is required now; female and pet stay supported and optional ([the entry](#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).
- **Decision:** a gag's examples are one per subject kind, **male, female and pet**, each a moderator-approved test render of that gag drawn from its committed reference photo, held in `fact_gag_examples` (migration 0143). A new gag, or a change to one, reaches users only once all three are approved; outside a refresh the third approval applies the change and its set in one transaction, inside one the picks wait for promotion. The database refuses, at commit, approved content without its three examples unless the gag is **grandfathered**: every gag approved before example sets (`approved_before_example_sets`, or carried over by 0139) stays offered as it is until it first completes a set (Q11). ~~Saving a gag, or approving the Gags step, draws **one male render** of each new or changed gag and nothing else~~ (superseded 2026-11-25, *Every render is drawn on request*: nothing draws by itself); a render is reused for the same content (a render is matched to its input, so a discard back to earlier content shows that content's render); **Render female and pet** draws the other two once the gag works, and any single render can be drawn again. **Approve for Production** asks, per gag, whether every gag that will be offered has its three examples, and names the missing kinds. The review-wide render grid and its checkboxes, the render waiver, the Generic (text-to-image) render, the object/vehicle render and the "How the AI read this fact" panel leave the Test Renders step; the Final hashtags editor keeps a section of its own there.
- **Why:** David, 2026-11-15 (plan `docs/plans/PLAN_GAG_EXAMPLES.md`): Q8, *"Once the gag works, rendering the additional images is trivial."*; Q10, *"An approved fact should have three renders (male, female, pet) for each gag. The waste I'm removing is rendering them all every time I make a change to the gag. Once the gag works, we do the final render of the additional types."*; Q11, gags already live stay offered; on the Generic render, *"We decided we're not doing those anymore"*; on the AI-read panel, *"not useful here"*. The old columns `approved_example_attempt_id` and `pending_example_attempt_id` stay as recovery snapshots, unread, because Replit applies its schema diff before the migration runner; a later migration drops them.
- **Supersedes in part:** 2026-11-14, *Every gag is its own record, approved by its example*: one example from any scenario becomes three, one per kind; and the render-approval waiver for the hero scenario (2026-07, below), retired with the grid it waived.
- **Reference:** Issue #965 (increment 1).
- **Revisit if:** a subject kind is added or a styled look needs its own examples (both "Next" in the plan).

### 2026-11-15 · Variants are retired: every fact stands alone, and the existing ones are deleted
- **Decision:** a fact is never linked to another. The parent link (`facts.parent_id`), the use-case label (`facts.use_case`) and the review's parent field (`pending_reviews.parent_fact_id`) are dropped, with every route, screen and guard that read or wrote them: triage's "Prep as Variant of #N", the fact page's Alternate Phrasings section and "Variant of" banner, and the Facts editor's Parent ID, use-case and add/delete-variant controls. A near-duplicate at triage is rejected as a duplicate or accepted as its own fact. Every existing variant fact is permanently deleted with what it owns (memes, comments, gags, votes and hearts, the reviews that staged or approved it, and the activity entries recording it); a submission that only matched one, or that carried a parent and never became a fact, is kept (migration 0142). Living documentation describes no variant concept; historical records (approved plans, review transcripts, past UAT and test-run records, applied migrations) stay as written.
- **Why:** David, 2026-11-15, asking whether variants earn their keep: *"I don't want to keep variants that require modification to the taxonomy or visual pipeline … the more I think about it the more I feel like it's just added complexity and a source of confusion rather than a real benefit."* Since 2026-07-24 a variant inherited nothing, so each alternate wording of one joke cost its own moderation pass, paid prep and gags for the same picture, split votes, and showed only as Alternate Phrasings on one page. Q1, option 1: *"Let's just retire the entire concept. There's no production data we need to worry about. Delete all existing variants and remove all mention from documentation."* Q2, option 1: living documents only.
- **Supersedes:** [Variants are independent facts](#2026-07-24--variants-are-independent-facts--parent_id-is-kinship--showhide-only-never-metadata-inheritance) (2026-07-24), and the parent clauses of [Fact lifecycle closed](#2026-07-23--fact-lifecycle-closed-one-entrance-one-exit--activation-is-moderation-only-and-deactivation-is-reversible-through-moderation-not-a-direct-toggle) (activation's active-root check, the reparent guard, cascade deactivation).
- **Reference:** plan `docs/plans/PLAN_RETIRE_VARIANTS.md`; Issue #962; ledger `docs/retired/README.md`.
- **Revisit if:** users ask after launch for a choice of wording. The recorded shape is alternate caption strings on one fact, sharing its gags, visual plan and votes — never a second fact linked to the first.

### 2026-11-15 · A fact's wording locks at triage; Withdraw ends a submission whose wording needs replacing
- **Decision:** a fact's wording is edited only at triage, before the submission is accepted; acceptance locks it first, and from then on nothing changes it. The database refuses any change to `facts.text` (trigger `facts_text_is_locked`, migration 0141). The confirmation-gated edit of a live fact's text and the staging-fact text edit that re-ran prep are removed; `PATCH /admin/facts/:id` refuses a changed wording (`WORDING_LOCKED`), and past text-edit history stays readable. A live fact with a wrong wording is deactivated and the corrected wording submitted as a new fact. A first-time submission past triage gets one new ending, **Withdraw: wording needs replacing**, from acceptance until production approval: the review is terminal, its staging fact stays inactive for good (CHECK `facts_withdrawn_stays_inactive`) and cannot be resubmitted.
- **Why:** David, 2026-11-14, Q5: *"Remove the ability to change a fact's text. If there's an issue with the fact it should be removed and a new one created."*; Q6: *"Live facts only. If it's a new fact and it's in moderation, an admin should be able to edit it before any enrichment happens. Once it's locked, that's it. Locking should be the very first thing that happens as part of step 1."* Withdraw exists because nothing could otherwise close a submission past triage: it could not be rejected there, and deleting its fact left the review parked and counted against the submitter's pending limit (plan `docs/plans/PLAN_THREE_GAGS.md`, section G).
- **Supersedes:** the approved-fact text lock of PR #228 (a typed phrase and reason allowing an edit of a live fact's text) and the staging-fact text edit; the rule that a first-time submission cannot end after triage, for this one reason only.
- **Reference:** Issue #959 (increment 3).
- **Partly superseded (2026-11-17):** Withdraw is removed. Reject, with a required reason, is now available on every step until a fact goes live (plan `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md`, oracle item 13, Q2: 1; Issue #1018, increment 1.2c-i). A submission past triage whose wording needs replacing is rejected, which also discards its gags and renders and emails the submitter. The wording lock itself stands.
- **Partly superseded (2026-11-25):** a rejection now purges the submission's never-approved staging fact with its renders and their files ([the purge](#2026-11-25--a-rejected-submission-is-purged-its-rejection-record-stays-issue-1304)).
- **Revisit if:** a token or normalisation repair needs to rewrite stored wording; that takes its own migration lifting the rule, on David's say. *(Used once: migration 0165, the fact wording house style's one-time pass, David 2026-11-23, Q2: 1; entry of 2026-11-24.)*

### 2026-11-15 · The gag writer sees every gag; a live fact can draft more; one generation owns a fact's ideas at a time
- **Decision:** the gag writer's request lists every gag the fact has, each one's version being worked on (a review's pending change over the approved version), leaving out a gag marked for removal, and the candidates' input hash covers the same list, so a change to any gag stales them (prompt version 4; the locked system prompt is unchanged). **Draft more gags** runs the same writer on a live fact from the Facts editor, outside any review, and is refused while a review is open. `facts.visual_concept_owner` (migration 0140) names the one generation that may write a fact's candidates and their status, and opening a review takes it, so a live draft finishing late writes nothing. **Keep this gag** cancels a refresh's removal and touches nothing else; **Discard the saved change** drops only the change.
- **Why:** plan `docs/plans/PLAN_THREE_GAGS.md`, increment 2, section F ("one owner per generation") and step 7. The pending change during a refresh is listed, rather than only the approved version as before, because it is what the fact will have, and an idea that repeats it is no use. The keep and discard split follows Codex's round-4 finding on PR #956 and Fable's three-state reading of it: the existing discard was right for only one of the three states.
- **Reference:** Issue #957 (increment 2).
- **Revisit if:** a review needs ideas that ignore its own pending changes.

### 2026-11-14 · Every gag is its own record, approved by its example; a fact has one to three
- **Decision:** a fact's gags move out of its enrichment into their own table, `fact_gags` (migration 0139), one row per gag in slot 1, 2 or 3, and every gag follows the same rules whatever its slot. A gag has an approved version and may carry a pending change; a new gag or a change reaches users only once a moderator approves one of its test renders as its **example**, and approving the render is what approves the gag. Every test render records the gag it drew (`image_prompt_attempts.gag_id`). The database holds the rule that a live fact always has an approved gag. During a refresh, gags change only inside its review, as its last step, and its picks and removals land at promotion; approved gags stay offered throughout. A visual idea is used **instead of the default gag**, **as an additional gag**, or **in place of a named gag**, and any gag can be replaced. Additional gags are optional; anything that draws without a picker uses the default gag (the lowest-slot approved one), and wherever more than one is available users get a picker, built in launch Phase 7 with the user AI-picture flow. Existing live facts stay live, their gag carried over approved and marked "no example yet". The moderation step is called Gags.
- **Why:** David, 2026-11-14 (plan `docs/plans/PLAN_THREE_GAGS.md`, decisions 7-17): *"Nobody is using the system currently so shouldn't we just do it right the first time?"*; *"I strongly feel that additional gags should be first class citizens in the code. All gags are gags. Doesn't matter if it's the first one or the third one. They all use the same rules, same systems, same approvals, etc."*; *"When the admin approves a test render for a gag, that test render becomes the 'example' image of that gag."*; *"Gags get written as the last step of a refresh."*; *"Be sure that if there are multiple gags available that there is a picker for the user to choose which one they want to use."*; Q3, existing live facts: *"Stay live."*; Q4, the picker's screen waits for Phase 7: *"Yes."*
- **Settled with it:** a fact's wording never changes once accepted at triage (Q5, Q6); that lock is the plan's increment 3.
- **Supersedes:** the gag stored at `enrichment.visualPromptStrategyOverride` and the `facts_active_requires_concept` CHECK (2026-07 entries below); the candidate-enrichment PATCH, retired (`410`).
- **Reference:** Issue #943 (sequencing step 2); Issue #951 (increment 1).
- **Superseded in part (2026-11-15):** a gag's example is now three, male, female and pet, and the gags approved before then stay offered until they complete a set; see [A gag carries a male, a female and a pet example](#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates). *(Since 2026-11-28 only the male one is required: [entry](#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346).)*

### 2026-11-14 · Every picture starts from a photo; there is no picture without one
- **Decision:** No part of the product draws a picture without a reference
  photo. The no-photo render mode is refused at the queue and in the worker;
  the analysis of an unusable photo asks for a better one; the planner's brief
  and the compiler lose the mode; moderation's required renders are David's
  photo and his wife's, with the cat conditional; the comparison and
  evaluation draw photo panels only; the legacy AI-background generator is
  retired. Stored no-photo attempts, panels and pictures are kept and stay
  readable; nothing is migrated.
- **Why:** David, 2026-11-14: *"There will be no future concept of 'no
  picture'. The entire point of this site is that it's about bringing the
  user into the fact. Anything other than that doesn't serve the function of
  the software. For example images, we're going to use me, my wife, and my
  cat."*
- **Reference:** the compiler review, Phase 2 (`docs/plans/PLAN_COMPILER_REVIEW.md`,
  Issue #955); [`visual-pipeline.md`](./visual-pipeline.md), *Every picture
  starts from a photo*.
- **Revisit if:** David reopens it.

### 2026-11-14 · The stored AI settings and the engines table are deleted; a read-only page shows the values
- **Decision:** migration 0138 deletes the retired AI-setting rows from `admin_config` and drops the `engines` table. Engines exist only in the code catalogue (`artifacts/api-server/src/lib/engines/`): every reader, from the image routing and the three model resolvers to the Eval page and the prompt tuner, reads an engine's record from code (`engineById`, `imageEngines` in `engineInterpreter.ts`), and the boot-time reconciler that copied the catalogue into the table is deleted. An engine's on/off, tier and order are fields of its code definition, so switching one off is a code change. The admin console gains a read-only **AI Settings** page (`/admin/ai`) showing, from code, each AI step's model, its parameters as the request sends them ("not sent" where the model accepts none), and every system prompt. It has no controls.
- **Why:** David, 2026-11-14: *"Why are we maintaining the old database entries? Shouldn't we clean that up? It's just detritus at this point. On the admin screen, instead of a configuration page that lets you SET the values, we should have a page that SHOWS the values."* Then, asked whether the engine table itself should go: option 1, remove it all. The stored copies had been kept only so a revert of PR #946 restored the old behaviour; once it merged and verified, that was not worth a second copy that could only drift from the code. History tables keep the engine id as plain text with no foreign key, so dropping the table loses no history.
- **Deleted rows:** the seven engine choices, `nsfw_classifier_endpoint`, the six system prompts, 0137's recovery copy `fact_visual_concepts_engine_id_before_0137`, and `fal_safety_tolerance_pulid`. The last was an AI call parameter the first audit missed; it is now `FAL_SAFETY_TOLERANCE` in code, at the "1" dev and production both held.
- **Checked before deleting:** every engine's on/off, tier, order and feature flag, read on dev (25 engines) and production (12) on 2026-11-14, equal the code's, so no engine switched on or off.
- **Rollback:** not by revert. The deleted values are in git history; restoring the table would be a new migration and the reconciler from before this change.
- **Supersedes in part:** the entry below, where it kept the stored copies "so a code revert restores the old behaviour exactly", read call-shaping fields through `effectiveEngine`, and removed the read-only view of the prompts.
- **Reference:** Issue #943 (scope agreed 2026-11-14).

### 2026-11-14 · AI call settings live in code, never in database rows
- **Decision:** every setting that shapes an AI call is defined in code and read from code: which engine or model a step uses, its endpoint, reasoning effort, temperature, token limits, and prompt text. By default none is read from `admin_config` or from an engine row's admin-tunable fields at run time; a sensible exception is named below with its reason. A change is a code change, reviewed and merged like any other.
- **Why:** David, 2026-11-14, verbatim: *"Remember that all API calls, model selection, reasoning effort, etc. should now only be stored in code, never in database entries."* Measured the same day: the gag writer's reasoning effort was an admin-tunable engine field, so changing its code default left dev's row unchanged until it was edited by hand.
- **The exceptions the 2026-11-14 audit found, removed the same day (Issue #943, plan `docs/plans/PLAN_AI_SETTINGS_IN_CODE.md`):**
  - engine selection by `admin_config` keys (`fact_visual_concepts_engine_id`, `fact_enrichment_engine_id`, `fact_image_prompt_engine_id`, `fact_source_classifier_engine_id`, `image_engine_t2i`, `image_engine_i2i`, `nsfw_classifier_endpoint`): each step's engine is now a code constant, and the rows are no longer read, seeded, shown or writable;
  - the engine rows' model parameters and the utility LLM chosen by `is_default`: every call-shaping field (endpoint, family, mode, size vocabulary, allowed options, parameter schema, temperature, token limit, reasoning effort, default resolution and aspect ratio) is read from the code catalogue (`effectiveEngine`), and the utility engine is `UTILITY_LLM_ENGINE_ID`. The stored copies stay untouched, so a code revert restores the old behaviour exactly; deleting them is a separate destructive step.
- **The admin UI for AI settings is removed (David, 2026-11-14):** *"The admin UI that defines engines or other AI settings are all retired and removed so an admin doesn't see them anymore."* The Engines page, its routes (including the engine test bench and Set default), and the AI settings on the configuration screen are gone. An engine's stored on/off flag still applies where the code reads it, so switching an engine off is a reviewed migration.
- **The parameter audit (David, 2026-11-14):** *"if something doesn't support temperature, we're not trying to send a temperature setting."* Every dispatchable engine's request was checked against its vendor's published inputs; temperatures that were never sent came out of the catalogue, and `engineParameterAudit.test.ts` fails if a request carries a parameter or value the audit did not record as accepted.
- **A guideline, not an absolute (David, 2026-11-14):** *"Don't take "never" and "always" as being such strong absolutes. We should probably use language like "prefer" and "default" for decisions like this. There are exceptions to the rule that make sense, so don't make the rule too strict. It's a guideline, not a hard and fast must follow rule."* AI call settings default firmly to code. A sensible exception is fine, and is named here with its reason. (The title's "never" is kept only because 22 links depend on its anchor.)
- **A named exception (David, 2026-11-14):** the prompt tuner's stored and promoted wording versions stay in the database. David: *"4 is not a configuration setting"*. Its versions are reviewable records, and promoting one is a deliberate admin act.
- **Supersedes in part:** 2026-11-06, *The image engine is chosen per render mode by a config key* (the choice moves into code; each attempt still records its engine); and 2026-10-13, *Utility helpers run on GPT-6 Luna* (its helpers that take the engine row's default effort read it from code instead).
- **Reference:** Issue #935; PR #941.
- **Superseded in part (2026-11-14):** the stored copies are deleted and the engines table dropped, so an engine's on/off is a field of its code definition and switching one off is a code change, and a read-only page shows the values; see [The stored AI settings and the engines table are deleted](#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values).

### 2026-11-13 · The gag writer runs on GPT-6 Astra with a locked prompt, a per-fact humor note, and no fallback model
- **Decision:** candidate visual gags are drafted by the `openai-gag-writer` engine (GPT-6 Astra) under a system prompt David locked on 2026-11-13 (`docs/plans/gag-prompt-LOCKED.md`). The model writes the subject as "Alex" and the existing tokenizer converts it. Each generation returns a joke read. A moderator's confirm or correction saves it as the fact's humor note, which only a moderator writes. An unusable engine fails generation; nothing falls back to a weaker model. A note survives later edits to the fact's wording.
- **Why:** David, 2026-11-13: *"we'll use that, in conjunction with Astra 6 as the model that generates the gags in the app"*; on the note, *"understanding the nuance of visual humor is a big challenge"* (he chose AI-drafted, human-corrected); on tokens, *"we should have it use a generic name that we then tokenize using the function we already have"*; on the fallback, *"This is an admin function so doesn't need high availability."* The prompt's content came from four Claude–Astra exchanges and David's taste across eleven worked facts. It covers the absurd played straight, the hero as a stoic force for good, and restraint.
- **Cost:** about $0.25 per generation (estimate at plan time, to be replaced by measured usage), on each fact entering paid preparation, each refresh and each Regenerate; accepted by David.
- **Reference:** `docs/plans/PLAN_GAG_GENERATOR.md`; #935.
- **Revisit if:** the moderator-confirmed share of joke reads stays low, or Astra's availability starts holding up moderation.
- **Superseded in part (2026-11-20):** the gag writer no longer returns a joke read; the humor note is approved at the Reading step before it runs. See [The gag writer is relocked](#2026-11-20--the-gag-writer-is-relocked-no-joke-read-no-classification-a-checklist-and-the-world-keeps-its-real-scale).

### 2026-11-12 · The prompt ceiling rises to 10,150 characters; the room goes to tunable wording
- **Decision:** `PROMPT_TOTAL_BUDGET` / `MAX_PROMPT_CHARS` go from 6,900 to 10,150, and the whole rise goes to `FIXED_REQUIRED_RESERVE_BUDGET` (1,750 → 5,000). Today's wording still measures 1,704, so a prompt-tuner version can add about 3,300 characters instead of about 46. The moderator Concept, additions and balloon pools and the 750 outer margin are unchanged. No prompt sent today changes: the longest dev prompt in the last 60 days was 4,958 characters, under either ceiling.
- **Why:** David, 2026-11-12: *"There's no good reason we have such a strict length limit. It was really about working around limitations in the engines. … If so, increase the length limit to accommodate. It shouldn't be such a hinderance."* The engines' own limits, read from fal's schemas that day: GPT Image 2.6 32,000 characters, Nano Banana 2.1 50,000. The ceiling was always ours (the 2026-07 entries call it an editorial forcing function), and it left the tuner close to rewording-only.
- **Alongside it:** David also asked whether our prompts over-direct the engines. OpenAI's GPT Image 2.6 guide is comfortable with labelled sections for complex requests; Google's Nano Banana guide asks for narrative prose and positive framing ("empty street" rather than "no cars"); community guides favour a short paragraph. Dev prompts run 2,643–4,958 characters, median about 4,300. Raising the ceiling makes room to test both directions; whether to shorten is for blind comparisons to answer, not this entry.
- **Supersedes:** the 6,900 total and the 1,750 fixed reserve in the 2026-07-21 and 2026-07-22 entries below.
- **Reference:** the prompt tuner, `docs/plans/PLAN_PROMPT_TUNER.md`; #925.
- **Revisit if:** a promoted version's prompts start being trimmed or refused at render, or a blind comparison shows shorter prompts win, in which case the ceiling could come back down.

### 2026-11-10 · Every image that leaves Overhype.me is traceable, and its provenance record outlives deletion
- **Superseded in part (2026-12-03):** no law firm reads the retention before launch, so "Phase 14's legal read" is now the list deferred to counsel after revenue ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).
- **Decision:** every picture the system produces — each meme image (baked, live-rendered, previewed or downloaded), each AI render (product, moderation, eval, comparison, engine workbench) and each member upload — gets a provenance record at creation: who made it, when, from what, the engine and the full request sent, and the source commit each stage ran under. Meme images carry an invisible watermark (TrustMark, model Q) holding the record's opaque id, and the id in file metadata; AI renders carry the id and the engine name in metadata, comparison pictures the id only. No file ever carries settings or prompts. The record is not content: it survives deletion of the meme, the upload and the account, by the member or by an admin, and is kept indefinitely behind one retention setting that defaults to never expiring. After account deletion it keeps the account id and the email address the account had at the time. There is no visual fingerprint and no backfill of images made before this ships. Overhype.me has no hand-numbered product or generator version: the commit is the version, shown on the trace screen with its date and pull-request title.
- **Why:** David, 2026-11-10: *"if, God forbid, there's some issue with content, with copyright, with CSAM, any of those things, I need to be able to trace it back to how it came into being."* Sharing strips file metadata, so the pointer has to live in the pixels; a spike on 24 real memes recovered the exact id through 10 of 12 simulated share paths with no false reads, and David saw no difference in a marked meme. A 256-bit perceptual hash found the fact and background but not whose meme it was, and failed where the watermark failed, so it was dropped. On retention: *"It's just database rows which are very cheap and that way we'll always be able to go back."* On backfill: *"All images will be new from the time we launch."*
- **Extends:** the 2026-11-02 entry below (what account deletion keeps): pictures, memes, uploads and generations are still destroyed; the provenance record, including the maker's contact address at the time, now stays.
- **Dissent:** Claude recommended a fixed retention period (seven years) on privacy-law grounds; David chose indefinite, and the period is one setting so Phase 14's legal read can change it. Claude first recommended a fingerprint fallback and withdrew it on the spike's numbers.
- **Reference:** #905; `docs/plans/PLAN_IMAGE_TRACING.md` (approved 2026-11-10, sha256 `1b92ae4f5324cd3ad81e11a2ca21c26331705bcc93094fd272ada3120eefcc21`).
- **Revisit if:** Phase 14's legal read requires a retention period or a narrower retained identity; the watermark proves visible or too slow in the meme preview; or cropped pictures turn out to matter enough to justify a fingerprint.

### 2026-11-10 · An engine whose content policy refuses this product's facts on retry is ruled out
- **Decision:** David, 2026-11-10, on FLUX 3 refusing all five of fact 34324's pictures (fal's `content_policy_violation`): *"Give one re-run but if it's rejected again, that's critical information. We can't use an engine that has a strict policy."* A candidate whose content filter refuses a fact on its first try **and again on its one re-run** cannot be adopted for that mode, whatever its average score. Its refusals still count as 1s in the results.
- **Why:** members write the facts. An engine that refuses ordinary product content, here a gas-station joke whose concept names a car brand, fails members in a way no picture quality makes up for.
- **Round 1 evidence:** fal's request history shows FLUX 3 refused five requests between 22:02 and 22:12 UTC, all fact 34324, every one `content_policy_violation`. It drew facts 67 and 22587. The re-run is David's to start.
- **Reference:** #887 (comments of 2026-11-10).
- **Revisit if:** a refusal turns out to come from something in our request rather than the content, such as a setting fal rejects for one engine only.

### 2026-11-10 · Round 1's render times are backfilled from fal's request history
- **Decision:** David, 2026-11-10: *"Backfill them please."* Round 1 rendered before migration 0128 recorded times. The fal connector reads the same account the app uses, so each round 1 request's send and end times were read from fal's request history into `artifacts/api-server/scripts/data/comparison-round1-fal-timing.json`. `scripts/comparison-backfill-timing.ts` writes them to the matching cells by fal request id, filling only empty cells, so it is idempotent and never overwrites an app-recorded time.
- **Measure:** fal's `sent_at` to `ended_at`. That is the same span the app records (send to result); fal's queue added under a second in round 1.
- **Reference:** #887.

### 2026-11-10 · The engine comparison records how long each picture took, and the results show it
- **Decision:** David, 2026-11-10: *"If one engine can render an image in 10 seconds and another one takes 2 minutes, that's going to be important to know."* Each comparison cell records when its one request went to fal (`submitted_at`) and when the picture came back (`completed_at`), from migration 0128. The results page shows each engine's median time per picture in each mode, with its slowest beside it.
- **What the figure is:** the wait a caller sees, which is fal's queue plus the drawing. It is not the vendor's pure drawing time, and it is the right figure for a member waiting on a render. A re-run starts its own clock. A job resumed after a restart keeps its first send time, so a restart mid-render lengthens that one picture's time.
- **Not shown while judging:** time is revealed only on the results page with the engine names, because a distinctive render time would identify an engine on the blind page.
- **Reference:** #887; `artifacts/api-server/src/lib/comparison/runs.ts` (`renderCell`), `judging.ts` (`medianSeconds`, `slowestSeconds`).
- **Revisit if:** member renders need the same measure. Production attempts do not record it yet; that is part of the image-tracing work in #905.

### 2026-11-10 · GPT Image 2.6 runs at high reasoning, and a picture an engine could not draw counts as a 1 (David's override)
- **Decision:** David, 2026-11-10, answering PR #902's and PR #903's build reports: *"1. High. Count it as 1."*
  - GPT Image 2.6 is sent `reasoning_effort: "high"`, fal's default, in place of "low", so every engine is judged as its vendor ships it.
  - On a panel David judged, each picture an engine could not draw (lost for good after its one re-run) counts as a score of 1 in that engine's averages, in place of being left out. The results' "Couldn't draw (as 1)" column counts them.
  - The winner's box names how many pictures each leader's average rests on.
- **Why:** both build reports. Low reasoning was the one candidate run below its vendor's default, so a narrow GPT loss could not be read. Leaving failures out let an engine that refuses hard scenes be ranked on the easy ones. A picture that never arrives is the worst outcome for the product.
- **Supersedes:** the reasoning line of the GPT Image 2.6 entry below, and the "lost image is left out of that engine's average, not scored as 1" line of the 1-to-5 entry below. Both were my recommendations.
- **Price:** 2.6's "about $0.058" is now a floor. It was fal's launch quote for the sister variant, Flare, at low reasoning; read fal's bill for round 1's GPT pictures before a value call turns on it.
- **Reference:** #887; the Trivial PR that enacts it, declared Trivial by David (*"This change is trivial, don't run it through the code review loop."*).

### 2026-11-10 · The engine comparison scores every image 1 to 5, and ranks by the average
- **Decision:** David, 2026-11-10: *"Set up the judging such that each image is rated on a scale of 1 - 5. That way, we can calculate a ranking that makes more sense."* The blind judging page scores every image of a panel 1 (worst) to 5 (best), and a panel saves only when every image shown has a score. The results page ranks each mode's engines by their average score, equal averages sharing a rank, with how many images were scored, how many the engine could not draw, and the price of one image beside them.
- **Why:** a single "best" pick per panel counts only first places. A close second scores the same zero as a poor last, so the "80% as good at 20% of the cost" trade that stage 2 exists for could not be read from the results (PR #901's build report). A score per image measures every engine on every panel.
- **A lost image (on my recommendation):** an engine whose image is lost for good no longer holds its panel back. The image shows as missing, naming no engine, and the rest are scored. The lost image is left out of that engine's average, not scored as 1, and the ranking shows a "Couldn't draw" count beside the average so a failure is visible rather than silently forgiven. This replaces the single-pick rule that a panel was judgeable only with all six images, and settles the open question of 2026-11-10 about showing a lost panel's finished pictures.
- **Supersedes:** the plan's *Proposed Design* E "best plus a per-image 'not the person' mark", and the wins-based ranking in the stage-2 entry below. The face marks, the blind tokens and the two stages are unchanged.
- **Reference:** #887; migration 0127 (`comparison_picks.ratings`); `artifacts/api-server/src/lib/comparison/judging.ts`.
- **Revisit if:** David's scores drift across a long session (the same image would score differently later). Then normalise each panel's scores, e.g. rank within the panel, before averaging.
- **Superseded in part (2026-11-11):** it describes the first judging edition, which sets made before 2026-11-12 keep; later sets are judged on five categories, a pick and a broken flag. See [The engines are settled](#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run).

### 2026-11-10 · GPT Image 2.6 Sunburst, at low reasoning, replaces 2.5 as the comparison's GPT candidate
- **Decision:** David, 2026-11-10: *"2.6."* The engine comparison's GPT family is `gpt-image-2-6` (text-to-image and edit on fal's `openai/gpt-image-2.6/sunburst/*`), sent with `reasoning_effort: "low"` at `quality: "high"`. GPT Image 2.5's definitions stay in the catalogue, inactive for users as every candidate is, until increment 4 sweeps the losers.
- **Why:** the plan's own rule was "GPT Image 2.6 replaces 2.5 if its fal price settles before the runs". What kept 2.5 was D2's bound, which needed a published reasoning ceiling; that gate went with the 2026-11-07 override. Low reasoning is the setting whose price was measured at launch (about $0.053 for a 1024x1024 image), the same as 2.5's image.
- **Price:** shown as about $0.058, or $0.066 for an edit, on the results page. The per-call bound carries a 4,000-token reasoning allowance that is not a documented maximum, since none is published; pricing gates no comparison run, so the bound is a record only.
- **Reference:** #887 (pre-run checks, 2026-11-10); `artifacts/api-server/src/lib/engines/gpt-image-2-6.ts`.
- **Revisit if:** 2.6 wins a mode and its real bills, read in fal's dashboard, run well above the measured figure (higher reasoning spent than "low" suggests).

### 2026-11-11 · The product strategy: made about a friend, credits, two engines, up to three gags
- **Superseded in part (2026-12-03):** "a friend's photo … off until counsel answers" no longer holds: it is on at launch, US only ([No law firm before launch](#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).
- **Decision:** David approved the strategy record [`product-strategy.md`](./product-strategy.md) on 2026-11-11 (*"Approved."*). In short: the friend is the star; one free AI picture per verified account; one credit balance sold as a pack or included with a monthly or annual membership that also carries the perks; GPT Image 2.6 for photoreal and Nano Banana 2.1 for styles, provisional until a check scores scene fidelity, likeness and style separately; pictures near screen size; up to three gags per fact, one required; examples per gag and per look, one unstyled per gag required; a friend's photo designed for but off until counsel answers; video, several people per picture, then printed cards and merch after launch.
- **Supersedes:** "no consumer credits" (`product-brief.md`, *Paid / free model*); "monthly only at launch" (launch-feature-inventory F2/F6/F10); AI pictures as a members-only feature; the free tier captioning a fact's hero renders (launch definition, *Image memes*); one gag per fact; the catalogue-wide hero re-render (D1, carried to Phase 7); choosing a text-to-image winner in the engine evaluation.
- **Why:** the comparables that made money (JibJab, ElfYourself, Moonpig) sell something made about someone else and sent to them; bursty use and weak AI-subscription retention (RevenueCat 2026: 6.1% of monthly AI subscriptions retained at 12 months) favour credits over a monthly-only contract; David's rounds 1 and 2 split photoreal (GPT Image) from styled (Nano Banana 2.1) once text-only pictures stopped mattering. Evidence is on #887.
- **Dissent:** Claude recommended building multiple gags after launch; David chose optional infrastructure before launch, so effort is controlled fact by fact.
- **Reference:** #887 (comments of 2026-11-11); [`product-strategy.md`](./product-strategy.md).
- **Revisit if:** real bills at screen size move the per-picture cost far from 5¢; counsel rules out friend photos or requires a different consent flow; the three-factor check shows either engine ignoring scene detail.
- **Superseded in part (2026-11-11):** the engines are settled, with no three-factor check and no further engine rounds; see [The engines are settled](#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run).

### 2026-11-11 · Judging marks whether each picture captured the style
- **Decision:** David, 2026-11-11: *"I need a check box that says 'Captured the Style' that I can click next to each image to identify when the AI really understood the style. Some images are not rendered as well, but are very much representative of the style and that's important to know. It may be that for certain styles, we use certain engines."* On every styled panel each picture has a "Captured the style" checkbox, separate from its 1–5 score; marks are stored per cell (`comparison_picks.style_captured_cell_ids`, migration 0132), kept in a re-judgement's history, and the results page shows, per style and engine, how many pictures were marked of how many were judged.
- **Scope:** styled panels only; an unstyled panel has no style to capture and refuses the mark. Declared Trivial by David.
- **Superseded in part (2026-11-11):** it describes the first judging edition, which sets made before 2026-11-12 keep; later sets are judged on five categories, a pick and a broken flag. See [The engines are settled](#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run).

### 2026-11-11 · A comparison set can draw its pictures at member size
- **Decision:** David, 2026-11-11: *"Let's do the next round with GPT Image 2.5 and 2.6 and let's render images at the same resolution that users get so we get accurate pricing."* A comparison set carries `image_size` (migration 0131): `comparison` (about 1 megapixel, the default and every earlier set's) or `final` (about 4 megapixels, the size the request builder gives a member's render). Each cell's request is built at its set's size, so a member-size set's billed column is what a member's picture costs.
- **Why it was needed:** GPT Image is token-billed, so its bill grows with the picture; round 1's $0.040 per edit was for a 1-megapixel picture and said nothing about a member's. Muse Image is flat-priced at its own fixed size, so its figure holds at any size.
- **Limit:** the "at most" figure shown before a run is still priced at comparison size; on a member-size set it can be lower than the bill. Pricing gates no run (2026-11-07), so it is a label, not a limit.

### 2026-11-11 · The engine comparison shows what fal actually billed, read with a billing-only key
- **Decision:** David, 2026-11-11: *"Please backfill all the generations with the actual costs. I want to know for real what GPT Image is costing."* Every comparison cell carries `billed_usd` (migration 0130), the `cost_total` of its fal request from fal's Billing Events API, matched by `fal_request_id`. The results page shows it as "Billed per image" (mean, cheapest and dearest over the pictures drawn) beside the list price.
- **How it is read:** with a second fal key on the BILLING preset in `FAL_BILLING_API_KEY`, which can read usage and invoices and cannot run a model. The rendering key is refused on that API (403). Without the billing key nothing is read and the page shows list prices only. Bills are read when the results page loads, because fal records one a little after the picture returns, and by `scripts/comparison-backfill-cost.ts`.
- **What it corrected:** the 2026-11-10 entry below treated list figures as good enough and put GPT Image 2.6 at about $0.066 per edit. Round 1's bills were $0.040 per edit and $0.034 text-only; Nano Banana 2.1 ran $0.049 to $0.067, above its listed typical. A token-billed engine's `typicalUsdPerImage` is an estimate until a bill replaces it.
- **Scope:** comparison cells only. Product renders are not billed-cost tracked.

### 2026-11-10 · The engine comparison is judged in two stages: quality blind, then price
- **Decision:** David judges value, not looks alone. In his words (2026-11-10): *"I'm not just judging absolute quality, I'm judging quality/dollar. If there's an image that looks 80% as good as another one but cost 20% as much to generate, I may choose that."* And on the shape: *"We'll do two rounds of judging. The first one hides the price and I'm simply choosing based on quality. Then, once we have the quality ranked, I'll look at the associated prices and see how they stack up."* So:
  - **Stage 1** is the blind judging page as built: no engine name and no price.
  - **Stage 2** is the results page, which now ranks each mode's engines by wins with what one of their images costs beside it.
  - The price is exact for a flat-priced engine (Muse Image, FLUX 3, Seedream 5.0 Pro, Nano Banana 2) and marked "about" for a token-billed one: GPT Image 2.5 about $0.058, or $0.066 for an edit; Nano Banana 2.1 about $0.045.
- **Why approximate is enough:** David, 2026-11-10: *"I only need to know approximately how much each image costs. If the price is 10% over or under, that's not going to change my decision."* The exact per-request bill for the token-billed engines is readable only from fal's billing records, which dev's key cannot read (403, 2026-11-07). Neither fal's price list ("$1 per unit") nor the endpoints' responses (images only, no token counts) give it; checked through the fal connector on 2026-11-10. The typical figures and their sources are on the engine definitions (`typicalUsdPerImage`, `typicalBasis`): GPT Image 2.5's image is a vendor constant at $0.0527, and Nano Banana 2.1's bills ran $0.0396 to $0.049.
- **Reference:** #887; `PLAN_PHASE8_ENGINE_EVALUATION.md` *Proposed Design* E, whose results page already "reveals engines … with the face marks and the costs"; this makes the cost per image and puts it beside the quality order.
- **Revisit if:** a close call between two engines turns on a token-billed engine's "about" figure; then read its real bills with a billing-permission key.

### 2026-11-07 · Pricing does not gate the engine comparison's runs (David's override)
- **Decision:** David, 2026-11-07: *"Ignore pricing entirely. Doesn't matter right now."* For the launch Phase 8 comparison's runs this removes (a) reading fal's bills, (b) the D2 first-edit gate on GPT Image 2.5's family, and (c) the $5-a-run and $25-a-week limits, with the week figure the operator typed and the start's "never larger than the plan shown" check. A run takes every pending item of its kind. What stays is everything that keeps a paid call from happening twice: one advisory lock at admission, one reservation row per call as its record (worst case and fal request id), one submission per cell with the request id stored before polling, the `planning` and `requestSettings` restart markers that fail ambiguous rather than call again, no SDK retries on planner calls, and paid dispatch refused in CI. A completed call is recorded at its bound; fal's dashboard is the record of what was billed.
- **Why:** a read-only check on 2026-11-07 showed dev's fal key cannot read fal's billing events (403, "This API key is not permitted to perform this action"), so the bill-based settlement and the D2 gate built on it could never have cleared. The worst case for rounds 1 and 2 is $45.77 against an expected spend under $10, which David accepted rather than add a billing-permission key or read bills by hand. The round-3 gaps on PR #892 (an engine's status or the planner's settings changed mid-run) were about budget accounting, so they stop mattering with it.
- **Supersedes:** for comparison runs only, the D2 condition in the 2026-11-06 entry below and the plan oracle's "Never: a run that starts without the budget rule being met" and *Must not change* budget line. The fleet's paid-run budget for agent-started runs is unchanged.
- **Dissent:** none recorded; the builder's recommendation matched. Removing the gate rather than settling at bound and keeping the week check was chosen as the smaller change that leaves no limit that could refuse David's own run.
- **Reference:** #887 (State of Play and the 2026-11-07 handoff); increment 3's PR; `visual-pipeline.md`, *The engine comparison*; migration 0126 makes `comparison_runs.allowance_usd` nullable.
- **Revisit if:** the comparison runs anywhere but dev, or a run's real bill (from fal's dashboard) is far above its worst case.

### 2026-11-06 · The image engine is chosen per render mode by a config key, and every attempt records the engine that drew it
- **Superseded in part (2026-11-14):** the choice of engine moves from the config key into code; see [AI call settings live in code](#2026-11-14--ai-call-settings-live-in-code-never-in-database-rows).
- **Decision:** `image_engine_t2i` and `image_engine_i2i` (admin config, seeded by migration 0123 to `nano-banana-2` and `nano-banana-2-edit`) name the engine for each render mode; the admin engines screen's Set default is their only writer and validates the engine; an image engine's `isDefault` routes nothing (it still does for `llm` and `utility`). An attempt stores its engine at construction in `image_prompt_attempts.actual_image_engine_id`, and the worker, signatures and diagnostics read that column; the moderation hash folds in the mode's current key. Every selection is validated, never defaulted. Sizes come from one request builder over each engine's declared size vocabulary.
- **Why:** routing is per mode (text-to-image for the hero renders, reference editing for Legendary's face in the scene), and one `isDefault` per kind cannot say two things. The engine had been chosen by string in the worker and derived from the mode at read time, so changing the default would have rewritten what every stored render said drew it. Phase 8 needs six engines rendering the same prompts and a winner per mode adopted without losing history.
- **Migration:** 0123 is expand only. The plan asked for `actual_image_engine_id` NOT NULL in the same migration; that is a contract step under `migrations-and-backfills.md` (the previous release inserts attempts without the column during a publish), so it ships nullable and backfilled, and a later contract migration sets NOT NULL after this release is published. A null meanwhile means an older release wrote the row and routed by mode alone.
- **Reference:** `docs/plans/PLAN_PHASE8_ENGINE_EVALUATION.md` (A, A2, B); #887; `lib/imageEngineRouting.ts`, `lib/imageRequestBuilder.ts`; `visual-pipeline.md`, *Which engine draws a render*.
- **Revisit if:** a render needs an engine chosen per request by something other than its mode (a member-facing engine picker).

### 2026-11-06 · Phase 8 picks a winner per mode, blind and by look, with GPT Image 2.5 as the GPT candidate; the catalogue-wide hero re-render moves to Phase 7
- **Decision:** the engine evaluation renders the same frozen prompts through GPT Image 2.5 Sunburst, Nano Banana 2.1, FLUX 3 Image, Seedream 5.0 Pro, Meta Muse Image and the Nano Banana 2 control, on three facts David names and sets up, in fifteen panels (round 1) and eighteen (round 2, anime, 3D cartoon and caricature), and David picks blind. The winner is per mode. D1: Phase 8 adopts the winners, tunes the compiler and presets and verifies representative renders; the catalogue-wide hero re-render is Phase 7's, after its hero-set, approval-minimum and aspect-ratio decisions. D2: GPT Image 2.5 Sunburst is the GPT candidate, since 2.6 bills reasoning with no documented ceiling and so has no complete per-call bound; 2.6 is admitted only if a ceiling is published before the runs. The GPT 2.5 edit's reference-image charge is a padded measurement, not a vendor maximum, and David accepted it.
- **Why:** David, 2026-11-06: *"We're not really testing how well the engine interprets the prompt yet. Once I decide which engine looks good, we can tune it to better represent the prompt."* Rendering the hero set once in the shape Phase 7 decides avoids paying for it twice. A spending rule that admits only calls with a complete bound cannot admit 2.6.
- **Reference:** `docs/plans/PLAN_PHASE8_ENGINE_EVALUATION.md` (approved 2026-11-06, sha256 `e57a19ea5db8ce3bce852226b6162d88f99b6b4dd1a5afda8cfa8ce9f059f011`), *Questions for David*; #887; `PLAN_GET_TO_LAUNCH.md` v12.
- **Revisit if:** OpenAI or fal publishes a reasoning ceiling for GPT Image 2.6 before the runs, or a candidate cannot be rendered at all.

### 2026-11-06 · The product lane runs 8 → 7 → 6, and Phase 8 runs on the standing paid-run budget
- **Decision:** launch Phase 8 (engine evaluation) builds first, then Phase 7 (the image offering), then Phase 6 (the loop). Phase 8's dependency on Phase 11's spend accounting is replaced by the standing paid-run budget ($5 a run, $25 a week, a run above it asks first). In Phase 6, "Make this about you" starts the meme builder on the fact; it is not a one-click meme.
- **Why:** David, 2026-11-06: *"I really want to be able to feel the experience and the joy that sharing should bring. If the order is somewhat fungible, we might as well do the work from Phase 7 first so that Phase 6 can show me what that UX is like"*, and the AI-rendered background can be the free default only once the engine has been re-chosen: *"The technology has improved so much since we started building."* On Phase 6: *"The creation of the meme is by definition a multi-click thing."*
- **Reference:** #873, #887, #628; `PLAN_GET_TO_LAUNCH.md` v12.
- **Revisit if:** Phase 8's runs cannot fit the weekly budget.

### 2026-11-04 · A fact page asks for the visitor's name before it renders; a meme page still shows content first
- **Decision:** `/facts/:id` is no longer a content-first landing page. A visitor without a complete identity sees the identity sheet on arrival, over the page's loading surface, and the fact renders only once a name and pronouns are saved; a visitor who already has them sees no change. `/m/:slug` keeps content first, with the first in-page action asking (Phase 3). The signed-out name tag shows only pronouns someone supplied, never the "he/him" rendering fallback; signed in, it shows the account's own. This supersedes David's 2026-10-17 answer to the identity-flow plan's Question 3 (*"every first landing on a meme, video or fact page shows content first"*) for fact pages only.
- **Why:** David, UAT of PR #855, 2026-11-04, on a fact link opened with no name set, which rendered as "__ can set ants on fire…" under a name tag reading "AS: (he/him)": *"I feel like even this is wrong and because there is no name set, the name should be the first thing asked, before rendering the page."* And: *"Meme page feels right, content first works here."* A meme's image already carries its creator's name, so it is worth seeing as it is; a fact is a template with nothing to show until it has a name. Asked what "before rendering" means: *"the 'What's your name' modal pops up first. Once they've filled out their name and pronouns then they see the page rendered properly."* The sheet alone opens only after the sign-in read and a further 600 ms, so the page holds its fact until the identity module says it is ready (Astra, plan round 1).
- **Reference:** #856; `docs/plans/PLAN_IDENTITY_FLOW.md`, *Amendment — Phase 4*; #719.
- **Revisit if:** a fact page gains content worth showing without a name, or meme pages are reconsidered (David tested both on 2026-11-04).

### 2026-11-02 · One custom-pronoun parser for the browser and the server (David reversed my recommendation)
- **Decision:** `splitCustomPronounSet` (`lib/api-zod/src/resolvedIdentityForms.ts`) is the only parser of the six-part custom pronoun format. The browser's `parseCustom`, its renderer, the server's resolver and the server's validator all use it.
- **Why:** PR #832 kept the browser's own, more lenient parser on my recommendation, since the server only ever stores the strict shape. David, 2026-11-02: *"I'm not sure why you're allowing the browser's signed-out custom pronoun parser to have different logic from the server. Shouldn't they match?"* Two parsers of one format is the drift the identity flow's one-module rule exists to prevent, and nothing was gained by keeping two.
- **Reference:** #719; PR #838.
- **Revisit if:** never, short of a second pronoun format.

### 2026-11-02 · What account deletion keeps is split by who asked, not by data type
- **Decision:** when a member deletes their own account, or an unfinished
  sign-up is cleaned up, the purge keeps what they gave the community —
  comments, submissions awaiting review and fact links, credited to a former
  member, and their votes and hearts in every total without their name
  (`reactions.user_id` null). When an admin removes the account, those are
  deleted and the surviving totals recounted. Facts persist forever either
  way, credited to a former member; memes, photos and generated images go
  either way. Every kept contribution carries a former-member marker column
  rather than a bare null, because a null author also means "system import".
  Members get their own comment-delete button in Phase 9, before launch.
- **Why:** David's answers 1 and 2 of 2026-11-02, after Claude's research
  into what deletion keeps elsewhere: Reddit and Stack Overflow keep
  community content and anonymise it, while Facebook and YouTube delete it;
  GDPR Recital 26 puts truly anonymous data outside the law. An admin's
  removal is the likely-abuse case, where keeping the content would keep the
  abuse.
- **Reference:** #795; PR #833 — Launch Phase 5, Increment 5b: leaving and
  staying from the screens, and what deletion keeps; PR #834 — Launch Phase
  5, Increment 5b follow-up: an admin's removal overrides a member's own
  deletion request; `docs/plans/PLAN_PHASE5_ACCOUNT_IDENTITY.md` (amended
  2026-11-02).
- **Revisit if:** Phase 14's privacy text or a regulator requires erasure of
  a departing member's contributions, or the "Former member" credit is
  abused.

### 2026-10-30 · Joining and leaving: a known age, a recorded consent, and a deletion that is hard to do and slow to finish
- **Decision:** every account verifies its email, then onboards once — date
  of birth required with no attestation fallback (under 13 refused, nothing
  stored and nothing destroyed), pronouns confirmed, and marketing consent
  recorded as a record (when, how, which wording), pre-ticked for US
  visitors only. Deleting your own account re-authenticates (the password, or
  a fresh provider sign-in), starts cancelling the subscription at once, signs
  you out and hides your memes, photos and generated images, and purges after a **14-day** cooling-off unless
  "Keep my account" is pressed. Sign-ups that never finish onboarding are
  cleaned up through the same engine after 30 days. *(The age threshold is superseded by the Phase 14 entry above: 18+, and
  since increment 4 a submitted date under 18 is recorded as a refusal on the
  account. Still nothing is destroyed for it.)*
- **Why:** David, 2026-10-30, picks and answers 2, 4, 6 and 7 on the Phase 5
  plan: deletion *"should be HARD to do without really meaning to,
  especially if there's anything that is irreversible."* Under 13 is
  refused rather than deleted because a mistyped year on an established
  account would otherwise destroy it (plan S4, from Astra's review).
- **Reference:** #795; `docs/plans/PLAN_PHASE5_ACCOUNT_IDENTITY.md`, *David's
  answers* and settled decisions S4, S5, S14.
- **Revisit if:** Phase 14 (age law per territory) or Phase 21 (GDPR's 13–16
  consent age by country) changes the thresholds.

### 2026-10-30 · Suspension and the deletion engine replace admin deactivation; the NSFW opt-in is withdrawn
- **Decision:** the admin "deactivate" (`is_active=false`, the soft
  delete) and its reinstatement are retired. A banned account is
  **suspended** (its own columns, every session ended, every sign-in and
  every write refused, content and billing untouched); a departing account
  goes through the **one deletion engine**. Nothing writes `is_active =
  false`. In the same phase, the live NSFW opt-in (`nsfwModeEnabled`) is
  made unavailable: every classifier caller passes `false`, the classifier
  keeps the parameter, and the column was dropped by the contract migration
  (0122) once the release that stopped declaring it was published.
- **Why:** one switch meant both "banned" and "leaving", so nothing could
  tell the two apart or treat them differently — *"one state machine for
  leaving, one flag for being removed"* (the Phase 5 plan's settled
  decisions). The opt-in withdrawal follows the settled decision that NSFW is
  post-launch (`launch-definition.md`, the cut list), so it was named in the
  plan rather than asked (S13).
- **Reference:** #795; PR #835 — Launch Phase 5, Increment 6a: account
  suspension; PR #836 — Launch Phase 5, Increment 6b: NSFW readiness, and the
  NSFW opt-in withdrawn; PR #837 — Launch Phase 5, Increment 7a: retire the
  admin soft delete and set-inactive edit.
- **Revisit if:** adult content is planned (the `audience` columns and
  `adult_verified_at` are the model it builds on).

---

### 2026-11-02 · Names are English-script only until internationalization; no fallback fonts at launch
- **Decision:** the shared name rule (identity-flow Phase 2,
  `lib/api-zod/src/personalNameRule.ts`) admits only names that can be
  written in English: Latin letters (A–Z and the accented Latin-1 and Latin
  Extended-A letters), digits, space, `'`, `-` and `.`, at most 50 visible
  characters. Other scripts are refused. No fallback fonts are bundled: the
  meme font, Anton, draws every admitted character. This supersedes the
  "letters in any script" clause of the 2026-10-21 name rule. No
  older-name compatibility path is built.
- **Why:** David, 2026-11-02: *"Since we're starting US only, I don't think we
  need to go crazy with fonts for every script. In fact, I think we want to
  explicitly keep the site in English only and meant to support names that can
  be written in English. Internationalization will be a whole effort that we can
  take on after launch."* And on older names: *"We're starting from scratch.
  There will be no older names."* A read-only count on 2026-11-02 found no
  account name that fails the rule, in either the development database (26
  accounts) or production (1). Measured the same day, the renderer drew every
  non-Latin script as missing-glyph boxes, so "any script" would have needed
  roughly 20–40 MB of fonts to keep its promise.
- **The length limit is enforced by the field, not at save** (David,
  2026-11-02, the same day): *"It simply shouldn't allow them to type more
  than 50 characters. Make it clear that there's a length limit … Don't throw
  errors, simply don't allow the bad behavior."* Every name input stops at 50
  visible characters, typed or pasted, shows a running count from 40 and
  says when the rest of a paste wasn't added. This replaces the plan's "a
  paste is never cut silently; the field reports it".
- **Reference:** #719; `docs/plans/PLAN_IDENTITY_FLOW.md`, *Amendment — Phase 2*.
- **Revisit if:** internationalization begins, or the site launches outside
  the US.

---

### 2026-10-31 · A saved meme is a stored file, baked once at save; the recipe stays as metadata
- **Decision:** from launch Phase 5, increment 4, the server renders a meme once
  when it is saved and stores the image; `GET /memes/:slug/image` serves that
  file. The recipe (source, text options, framing, aspect) stays on the row for
  remixing and provenance, and the source photo is no longer a dependency:
  deleting a photo touches no meme. Existing recipe memes on dev are baked by a
  one-time backfill.
- **Why:** David, 2026-10-30: *"The photo is used to generate the meme, but the
  same photo may generate multiple memes against different facts. Once the meme
  is generated it has its own life and should not be tied back to the source
  photo in any way."* He asked for a researched decision rather than a default.
  Systems that publish images store them: Imgflip's API answers with a
  permanent file URL; Cloudinary, the archetype of on-demand rendering,
  persists every derived image after its first render and bills it as storage;
  Canva and non-destructive photo editors keep a recipe for editing and export
  a flattened file for sharing. The recipe model also let a published meme
  change its look whenever the renderer changed (`MEME_RENDER_VERSION` exists to
  force that), served bytes the NSFW classifier never scored, and kept the
  source photo alive for the renderer after its owner deleted it. The storage
  it saved is cents a month at Google's Standard rate.
- **Reference:** #795; `docs/plans/PLAN_PHASE5_ACCOUNT_IDENTITY.md` S16.
- **Revisit if:** meme storage cost becomes material against render compute, or
  a feature needs a published meme to change after it was saved.

### 2026-10-30 · Everything a user puts in My content is undoable for 30 days
- **Decision:** deleting any upload, generated image, derivative or meme from
  My content moves it to Recently deleted for 30 days, restorable in one click,
  then a purge job removes it; account deletion has its own 14-day cooling-off.
- **Why:** David widened the earlier "generated content only": *"Photos that are
  taken at the time of upload may not be stored locally on the user's device.
  They might be using a webcam. … ALL user uploaded content needs to be
  un-deletable."*
- **Reference:** #795; the Phase 5 plan's oracle item 6.
- **Revisit if:** storage held in the window becomes material.

### 2026-10-30 · No Terms or Privacy text before Phase 14 writes it properly (David overrode the recommendation)
- **Decision:** Phase 5's onboarding records marketing consent but no Terms
  acknowledgement; Phase 14 adds the pages, the acknowledgement and a one-time
  re-ask through the same onboarding redirect.
- **Why:** David: *"no point in writing something useless now. We'll do it right
  once."* **Dissent, recorded:** Astra and Claude both recommended minimal
  versioned text in Phase 5 so Seed's first accounts carry a recorded
  acknowledgement; the cost of the override is that accounts created before
  Phase 14 acknowledge nothing until they are re-asked.
- **Reference:** #795; the Phase 5 plan's S5.
- **Revisit if:** Seed is scheduled before Phase 14 lands.

### 2026-10-29 · Photos are preserved before every change from launch, and deleted ones stay in the backup 7 days
- **Decision:** a delete or access change of a stored photo first copies the
  state it destroys into a separate backup bucket, and is refused with "try
  again shortly" when that copy cannot be made; new uploads are written once
  and never held up by the backup. A published deployment with no backup
  configured refuses such changes rather than making them unprotected.
  Deleted and replaced photo states stay in the backup for 7 days, matching
  the database's point-in-time restore, then the backup's own expiry job
  erases them. Child-safety evidence is never copied into the backup and
  keeps its own retention.
- **Why:** David, 2026-10-28, on question 2: *"Until we're actually live,
  nothing matters. If this has an effect on post-launch pictures, then those
  must never be lost."* So the wait is a launch requirement, built in Launch
  Phase 3's increment 5 to be in force at launch; before launch a lost photo
  is acceptable, and development without a backup proceeds unpreserved. On
  question 3 he chose 7 days. Replit's App Storage has no object versioning
  or lifecycle rule, so the app owns both.
- **Reference:** #770 (David's answers, comment of 2026-10-28 23:13 UTC);
  plan `docs/plans/PLAN_PHASE3_DATA_ENVIRONMENTS.md` §4;
  [`media-backup-and-restore.md`](../engineering/media-backup-and-restore.md).
- **Revisit if:** Replit's App Storage gains versioning or retention rules
  the app could use instead, or a longer window is wanted (Replit's paid
  plans offer up to 28 days of point-in-time restore).

### 2026-10-28 · At publish, approve Replit's generated migration; the app's guarded migrations reconcile the ledger
- **Decision:** when a publish finds dev's catalog different from
  production's, Replit generates one migration and offers Approve and
  publish, Create preview deploy or Cancel. **Approve it.** Where Replit asks
  per difference (it does only when a difference is ambiguous: a rename or a
  drop-and-add, delete columns or drop a table), choose the reading that
  keeps data. The app's migrations, all guarded, find Replit's structure in
  place at boot, do the rest and record themselves in the ledger.
- **Why:** David's screenshots of the 2026-10-28 publish showed no option to
  keep production unchanged; Cancel only blocks the publish. That publish
  approved Replit's 16-statement diff (0112's checks, foreign keys and
  indexes, and the audit foreign key's rename), and the boot then logged
  `Done: 3 applied, 111 already up-to-date (114 total in journal)`, doing only
  0111's two `async_jobs` renames. The rule written the same day in Launch
  Phase 3's increment 6 ("keep production as it is") assumed a choice that
  does not exist and is replaced by this one.
- **Reference:** #770 (comments of 2026-10-28 23:13, 23:16 and 23:40 UTC);
  [`migrations-and-backfills.md`](../engineering/migrations-and-backfills.md),
  *How a database receives a change*;
  [`replit-environment.md`](./replit-environment.md).
- **Revisit if:** Replit's publish offers a way to skip its own migration, or
  a generated migration ever drops data the app's migrations would have kept.

### 2026-10-28 · One Stripe account, dedicated to Overhype.me — over a recommendation of a separate account
- **Decision:** the live Stripe account (`acct_1TGk96PUPouDdcHb`) is
  Overhype.me's alone. The 2026-10-10 $145.00 in-person payment
  (`AVAILERON CONSULTING`) was a one-off mistake by David, is valid, and is
  neither refunded nor carried by the production reset. No separate account
  is created (David, 2026-10-28: *"I really shouldn't have run that other
  transaction through this Stripe account. This account really is dedicated
  to Overhype.me."*).
- **Dissent (Claude's recommendation, overridden):** a separate account for
  the consulting business would make the separation structural. Under this
  decision it is a policy: nothing stops a future non-Overhype payment
  landing in the account, so the reset's inventory must still tell this
  app's payments from anyone else's.
- **What follows:** Launch Phase 3's increment 8 tags every Stripe object
  Overhype creates (customers, checkout sessions, `payment_intent_data` and
  `subscription_data` will carry `app: "overhype"`; until then nothing is
  tagged, and subscriptions carry no metadata today,
  `artifacts/api-server/src/routes/stripe.ts`), and the same increment
  scopes its live-payment check to tagged or app-originated
  payments, reporting anything else as "not this app's" for a look instead
  of blocking the reset. The Availeron charge stays in the account's history
  and in the app's mirrored `stripe` tables; the carry-forward ignores it.
- **Reference:** #770 (comments of 2026-10-28 23:16, 23:23 and 23:27 UTC).
- **Revisit if:** another non-Overhype payment appears in the account.

### 2026-10-28 · The dev-to-production copy is retired; every database is built and changed by its migrations
- **Decision:** copying one database into another is no longer a route for
  building or updating any environment. The two copy tools are deleted:
  `scripts/db-sync-prod.mjs` (dev → production, through admin dump and restore
  routes that no longer exist in the server) and the root `package.json`'s
  `db:pull-prod` and `db:pull-prod:schema-only` (production → dev). Every
  database is built from the schema baseline and changed by migrations that
  leave the previous release working (on production, Replit's own generated
  migration at publish comes first; see the entry above)
  ([`migrations-and-backfills.md`](../engineering/migrations-and-backfills.md),
  *The migration policy*).
- **What this does to the 2026-08-28 entry below:** its copy route is closed
  from today. Its other half, that production's product data is disposable
  until launch with four excluded row classes, still holds, because one act
  still rests on it: the production reset in Launch Phase 3's increment 8,
  which replaces production with a code-built database through the excluded-
  classes sequence (plan `docs/plans/PLAN_PHASE3_DATA_ENVIRONMENTS.md` §5,
  §7). **That reset fulfils the 2026-08-28 decision and closes it**; from then
  on production holds real data and nothing replaces it.
- **Why:** production is now built from code (Phase 3, increments 2 to 4), so
  a copy is no longer the clean migration path the 2026-08-28 entry called it:
  it would carry dev's ledger, operator values and test rows into a database
  whose shape the runner already owns. After Seed, production holds real
  users' data, which dev must not receive, so `db:pull-prod` becomes a privacy
  leak rather than a debugging aid. A tool kept "for emergencies" is a route
  someone takes.
- **Reference:** #770; plan §6; PR #772 (the baseline and the runner's state
  rules); `lib/db/src/migrate.ts`.
- **Revisit if:** a debugging need for production data arises after Seed. It
  is met by a scrubbed, purpose-built export reviewed as its own change, never
  by restoring either tool.

### 2026-10-27 · Launch readiness row 8 names its alert sources and is proven by injected faults
- **Decision:** row 8 of the launch readiness table requires alerts from five
  named sources — an unhandled error, the site down, a background job stopped
  or wedged, payment webhooks failing, spend that could not be recorded — each
  proven before Seed by injecting its fault on the deployed site and
  recording, per fault, whether the alert arrived and how long it took, how
  the product degraded against its design, and whether recovery needed a
  human. The rehearsal includes a worker killed mid-render, the image
  engine's key revoked and the Stripe webhook endpoint broken. The queue-health
  plan's alert phase (#288's Phase 2: in-app plus an out-of-band channel) is
  scheduled inside launch Phase 16 as the vehicle for the stopped-or-wedged
  alert. Amendment v8 of `PLAN_GET_TO_LAUNCH.md`.
- **Why:** Sentry alerts on what throws, and the failures that hurt a small
  site quietly throw nothing: a wedged worker lane, a webhook endpoint that
  stopped receiving. The plan already carried the stopped-job and
  unrecorded-spend alerts as Phase 16 items, but row 8 and Phase 16's exit
  evidence ("an alert received on a forced error") did not require them, so a
  go/no-go reading the table could pass without them. One afternoon of
  injected faults is the cheapest proof that each alert fires; it is not a
  chaos-engineering programme. Its records are measurements, not thresholds:
  no notification deadline and no automatic recovery is required, but a
  rehearsal that does not report time-to-alert and human recovery is not
  complete.
- **Rejected:** Prometheus and Grafana at launch. A pull scraper needs stable
  targets and a server we run; Replit autoscale gives neither. The portable
  part is the instrumentation, which already reaches Sentry through
  OpenTelemetry.
- **Reference:** #628; `docs/plans/PLAN_GET_TO_LAUNCH.md` (v8);
  [`launch-definition.md`](./launch-definition.md) row 8.
- **Revisit if:** hosting leaves Replit autoscale, or a metric is needed whose
  history Sentry cannot show.

### 2026-10-22 · The legacy meme studio is deleted; the user generate route survives photo-only until PuLID goes
- **Decision:** launch Phase 4, removal 1 deletes the legacy meme studio
  (`MemeStudio.tsx` and everything only it mounted, the vestigial
  `VITE_MBFO_WIZARD` flag, and the routes only it called: the user AI image
  and delete routes, the admin scene-prompt pair, `analyze-source`,
  `generate-v2` and the user render poll). One route named in the 2026-10-17
  entries as studio-only is not: `POST /memes/ai/:factId/generate` is also
  called by the meme page's remix builder (`components/meme-builder/MemeBuilder.tsx`,
  its PuLID stylise toggle). It survives, photo-only: a request with no
  reference photo is refused with `reference_image_required` before the
  governance gate, and the route goes with PuLID (removal 3). The studio's
  nonterminal user render jobs are retired by provenance (migration 0102).
- **Why:** the plan keeps the product whole (*the removal unit*, rule 4); the
  remix builder is live. Refusing the no-photo branch now closes the exposure
  the 2026-10-17 dissent recorded — that path had no budget gate.
- **Reference:** #744; `docs/plans/PLAN_PHASE4_CUT_AND_PRUNE.md`;
  `docs/retired/README.md`.
- **Revisit if:** never; removal 3 deletes the route.

### 2026-10-21 · The dev-admin-login backdoor stays through Phase 4; Phase 15 redesigns it
- **Decision:** the dev-admin-login route (POST and GET) and its wordmark
  triple-tap are **not** removed in Phase 4. Phase 15 (security hardening)
  owns them and redesigns them as a safe, easy admin entry. David,
  2026-10-21: *"I still want an easy way to get in and see admin screens
  without having to log in the standard way."* Supersedes the 2026-10-14
  entry's "removed before launch (Phase 4)"; its fail-closed gate (2026-07
  entry) still governs until Phase 15.
- **Dissent (Claude), recorded:** the recommendation was to remove the
  gesture and the GET redirect in Phase 4 and keep only the POST seam the
  E2E specs and acceptance driver sign in through. Overridden.
- **Why:** David wants a fast way in to admin screens; the redesign belongs
  with the phase that reviews the auth surface.
- **Reference:** #744 (pre-plan decision 1); `launch-definition.md`, *Cut,
  deleted or deferred*; `PLAN_PHASE4_CUT_AND_PRUNE.md`.
- **Revisit if:** Phase 15 opens.

### 2026-10-21 · A cut feature's record is a ledger row, plus a lessons page only where a rebuild needs one
- **Decision:** every feature the launch programme deletes keeps its
  `pre-cut/<feature>` git tag and gets **one row** in the ledger
  `docs/retired/README.md` (feature, date, the decision it rests on, the
  tag, the deleting PR, and the paths of its Manual chapter, subsystem doc
  and UAT docs at the tag). A lessons page `docs/retired/<feature>.md` is
  written **only** where a rebuild would otherwise have to rediscover
  something the existing docs do not hold — for an agent reader: facts,
  decisions that still stand, what failed. The Manual gets **no** *Retired*
  section: retired narrative lives at the tag, and the live chapter is
  rewritten to describe what exists. Supersedes the 2026-10-06 entry's
  "a record under `docs/retired/<feature>.md`" per cut, and the parent plan's
  move of each chapter to a Manual *Retired* section
  (`PLAN_GET_TO_LAUNCH.md`, Phase 4).
- **Why:** git and the tag already hold the code and the docs; what a
  deletion actually loses is the lessons, so authoring is spent only there.
  The Manual ships into the in-app admin help, so a *Retired* section would
  either ship retired narrative to admins or need generator work. Locations
  derivable from the deleting diff are not hand-written. (David's question,
  2026-10-21: whether the ceremony was worth its tokens; he chose this
  shape.)
- **Reference:** #744 (pre-plan decision 4); `PLAN_PHASE4_CUT_AND_PRUNE.md`,
  *Retirement record*.
- **Revisit if:** a rebuild finds a ledger row insufficient.

### 2026-10-17 · Verification work tied to the legacy meme studio is killed
- **Decision:** no test, journey assertion or UAT step is written, kept open
  or run for the legacy meme studio, or for a route only it calls. Its
  remaining UAT clauses and steps name #628 Phase 4 (Cut and prune), where
  the studio is deleted. The legacy studio is `MemeStudio.tsx` and
  everything only it mounts: `components/MemeBuilder.tsx`,
  `components/meme-builder/MemeBuilder.tsx` through `NewBuilderAdapter`,
  `AiBgPicker`, `SourceImageConfirmModal`, `MemeStudioVideoTab`,
  `MemeMagicVideo` and `VideoBuilder`. The routes only it calls include the
  user AI generate route `POST /api/memes/ai/:factId/generate`, its
  `generate-v2` and `analyze-source`, the render poll
  `GET /api/memes/ai/renders/:renderJobId`, the scene-prompt routes, and a
  look style picked on generate. Behaviour the live wizard
  (`components/meme-builder/wizard/`) or an admin screen also reaches stays
  in scope, even where a legacy component reaches it too. David, 2026-10-17:
  *"If we're deleting the legacy builder, cancel any work associated with
  it,"* then *"Everything that is tied to the legacy builder that we're no
  longer using should be killed."*
- **Why:** the flag that selects the legacy studio is pinned off in every
  build (`overhype-studio.md`), so a check on its paths protects no
  user and spends effort on code Phase 4 deletes.
- **Reference:** #631 (7b part 2), #720; #686, closed not planned on the
  same ground.
- **Revisit if:** the legacy studio is revived, or the wizard is wired to
  one of those routes.
  (2026-10-22: the studio is deleted; `POST /memes/ai/:factId/generate` was
  not studio-only, since the meme page's remix builder calls it, and it
  survived photo-only until PuLID went in removal 3, which deleted it. See
  the 2026-10-22 entry above and the ledger, `docs/retired/README.md`.)

### 2026-10-17 · Acceptance journeys 5 and 6 are removed with the legacy studio
- **Decision:** journeys 5 (a free account refused paid generation) and 6 (a
  paid AI image saved as a private meme) are removed from the acceptance run
  now, with `memesGenerateGeneric.test.ts`; both drove the user AI generate
  route, which only the legacy meme studio calls. The baseline is journeys 2,
  3, 4 and 7, and Phase 2's close reads its acceptance clause against them.
  David, 2026-10-17: *"Kill them now. No point in continuing to confuse
  yourself over old, dead code. Nobody is using them."*
- **Dissent (Claude), recorded:** the route stays deployed until Phase 4
  deletes it, and any signed-in account can call it directly; its no-photo
  path has no budget gate (PR443's notes). Journey 5 and that test were the
  only checks that its paid gate holds. The recommendation was to keep them
  until the route goes. Overridden; not to be re-raised.
- **Reference:** #631, #720 (Codex `4304829031`).
- **Revisit if:** the route is still deployed when Phase 4 closes.
  (2026-10-22: its no-photo branch, the unbudgeted one, is refused from
  removal 1, and the route itself went with PuLID in removal 3. See the
  2026-10-22 entry above and the ledger, `docs/retired/README.md`.)

### 2026-10-17 · No paid AI run happens without David's go-ahead for that run
- **Decision:** every run that spends real money on an AI vendor (the UAT
  capture lane's real renders, `acceptance-run.ts --mode live` and
  `--mode record`, or any other) starts only when David says go for that
  run, in words, after an ask naming what it runs, how many paid calls and
  the worst-case cost. No approval covers a series of runs, and nothing runs
  one automatically. Each mode's per-run cap still bounds the run it covers;
  it authorizes none. This supersedes plan `PLAN_PHASE2_INC8_CAPTURE.md`
  D7's "runs within that bound with no per-run ask". David, 2026-10-17:
  *"There's no point in capping the cost to a few dollars if you're going to
  be running the tests hundreds of times. I don't think there's any need for
  you to automatically be rendering anything else … I foresee an accidental
  unbounded expense potential here that we must control."*
- **Why:** a per-run cap bounds one run, not the number of runs. CI holds
  no vendor keys and every paid mode refuses `CI`, so the only remaining
  route to repeated spend is an agent starting runs; a per-run go-ahead
  closes it. A flag the agent types on the command line would not, since it
  could type it every time. The hard backstop for a mistake anywhere is a
  monthly spend limit at each vendor (fal, OpenAI), which only David can
  set.
- **Reference:** #708 (the real-render runner), #712.
- **Revisit if:** David says so.

### 2026-10-17 · The default reference faces are David's and his wife's, kept on purpose
- **Decision:** the male reference images
  (`artifacts/api-server/src/assets/test-face.jpg`, the bundled default
  male face, and `src/assets/render-references/male.jpg`) are photos of
  David, and `src/assets/render-references/female.jpg` is of his wife. They stay as the default
  faces for the "stock" renders, as an homage, and may be used for any
  testing, the UAT capture lane's real renders included. David, 2026-10-17:
  *"I used a picture of myself as the male image and my wife as the female
  image. I intend to keep those as the default faces … Feel free to use
  those photos for any testing that we need to do."*
- **Why:** plan `PLAN_PHASE2_INC8_CAPTURE.md` D6/D7 asked for a reference
  photo that is "never a person's own photo"; these are the owners' own
  photos, used with their consent, which answers that requirement's
  concern. The phone metadata `test-face.jpg` carries (device, software,
  lens, capture time, a face region; no location) stays: David chose to keep
  it when asked, 2026-10-17 (#712).
- **Reference:** #708 (the first real-render capture, PR223 step 1).
- **Revisit if:** the default faces change, or someone else's photo would be
  needed.

### 2026-10-17 · AI-generated images are checked by David; Claude reads them only for verifiable facts
- **Decision:** a test or UAT reading of an image an AI model generated is
  limited to what anyone would verify the same way (the render completed,
  the image decodes at the size asked for, a speech bubble appears and reads
  a given text). Likeness, scene fit, humour, quality, whether it shows a
  person or any particular thing, and whether the content is acceptable are
  David's to judge, as `human` steps, unless the answer is as plain and
  checkable as a bubble's text. David, 2026-10-17: *"You should only do fully deterministic
  testing such as 'does a speech bubble appear and does it say "hello
  world"' … I'll do all of the checking of generated imagery to make sure
  it matches my desired outcomes."*
- **Why:** interpretive judgement of generated content is where Claude's
  reading is unreliable. The fleet rule lives in KITT's
  `uat-doc-format.md`, *An image an AI model generated* (KITT #219).
- **Reference:** #708 (PR223 step 1 and PR229 step 6), the split of PR223
  step 1 and PR229 steps 2, 4, 5, 6 and 13.
- **Revisit if:** David says so.

### 2026-10-15 · An oversized CSV import's generic error is accepted
- **Decision:** a CSV import whose body exceeds the server's 2 MiB request
  limit gets a generic 500 "Internal server error", not the clear "too many /
  invalid input" message PR218 step 6 and R4 describe, and nothing is changed
  for it. David, 2026-10-15: *"I'm never going to use the CSV import and even
  if I did it would only be for a few hundred rows. It'll never exceed that
  size. If I ever need to do something with it in the future we'll fix it
  then."*
- **Why:** the body-size limit (`app.ts`, `express.json({ limit: "2mb" })`)
  rejects the request before the import route's own size check runs, and the
  fallback error handler answers every unhandled error with a 500. A CSV
  between 2,000,001 characters and 2 MiB still reaches the route and gets the
  clear 400; the 2000-row cap is unaffected. The import is an admin tool used
  far below either limit.
- **Reference:** #690 (7b part 1's re-read found it), PR218 step 6 and R4's
  *Not bugs* note.
- **Revisit if:** the CSV import is used for large batches.

### 2026-10-14 · The dev-admin-login backdoor is cut for launch
- **Superseded 2026-10-21:** it stays through Phase 4 and Phase 15 redesigns
  it (the 2026-10-21 entry above). This entry stays as history.
- **Decision:** the dev-admin-login route and its wordmark triple-tap are
  removed before launch (Phase 4, cut and prune), and are not given further
  checks in the meantime. David, 2026-10-14, on the finding that a flag-off
  preview's triple-tap lands on a bare "Not found" page instead of doing
  nothing: *"We're going to remove that functionality for launch so leave as
  is."* Supersedes the 2026-07 hardening entry's assumption that the preview
  shortcut stays; that entry's fail-closed gate still governs until removal.
- **Why:** the route mints an admin session; the safest launch shape for an
  unauthenticated privilege path is its absence, and scripting a gesture that
  is about to be deleted spends verification on nothing.
- **Reference:** #631 (increment 7a), `launch-definition.md` *Cut, deleted or
  deferred*, `docs/tests/UAT/PR221_DEV_ADMIN_LOGIN_HARDENING_UAT.md` (its
  browser-gesture lines now name Phase 4).
- **Revisit if:** a preview admin workflow is still needed after launch; it
  would need its own authenticated design, not this route.

### 2026-10-13 · Utility helpers run on GPT-6 Luna, with reasoning split by what each helper decides
- **Superseded in part (2026-11-14):** the model and every effort setting are read from code, never an engine row; see [AI call settings live in code](#2026-11-14--ai-call-settings-live-in-code-never-in-database-rows).
- **Decision:** The shared utility LLM (`openai-general`) is `gpt-6-luna`, and
  admin reference research is `gpt-6.1-sol` with web search. They replace
  `gpt-4o-mini` and `gpt-4.1`. Reasoning effort is split per call site.
  - **`low`:** the five helpers that make a judgement. These are the duplicate
    check, comment moderation, the image classifier fallback, video direction
    and scene prompts, pinned in code through `JUDGEMENT_REASONING_EFFORT`.
  - **`none`:** the three quick lookups (pronouns, hashtags, stock-photo
    keywords). They take the engine's default and keep their temperature,
    because a GPT-6 model honours temperature only at `none`.
- **Why:** David asked what is best for the product, not what mirrors the old
  model. Each judgement helper's answer gates something a user sees, so a
  little reasoning is worth its cost. A lookup gains nothing from reasoning
  and benefits from the speed. David: *"1. Split."*
- **Reference:** PR #666 and workstream #665; UAT accepted 2026-10-13.
- **Revisit if:** the content-moderation pipeline is redone on a stronger
  model, which David expects. Moderation's effort then moves with it.

### 2026-10-12 · Pre-launch, security details are not gated; no tokens are spent on leak prevention
- **Superseded in part (2026-12-16):** the repository goes private for competitive reasons (the 2026-12-16 entry), before Seed as first decided then once there is real revenue (2026-12-22), and not at all since 2026-12-25; the disclosure check's own trigger is unchanged.
- **Decision:** Until the trigger below, the canonical disclosure check
  (`workstream-tracking.md`, *What must never happen*) and the private path
  built on it (KITT #204, #205, and the follow-up #206) are **not
  applied here to security details**: unpatched-vulnerability details,
  auth-bypass specifics, payment-fraud abuse paths, and what a subsystem's own
  documents keep out of public prose (the safety subsystem's detection
  specifics included). Plans, issues, PR bodies, oracles, harvests and
  handoffs carrying them go to the public path as normal, and no session
  spends review rounds, sweeps or questions on disclosing them. **Still
  never public:** an actual secret or credential, and private customer or
  commercial data. David's ruling is about vulnerabilities, and those two
  categories are a different risk (a leaked key works the moment it is
  read). David:
  *"The whole privacy issue of disclosing possible security vulnerabilities is
  not yet a problem. We're still pre-launch … I'm not concerned about leaks
  yet. … Until then, let's not keep spending tokens worrying about it."*
- **Why:** Nobody yet has a reason to attack the app, so a leak costs nothing
  today, while the private path has cost several review rounds and still has
  nine open design gaps (#206). The protection belongs to the moment it buys
  something.
- **Reference:** David, 2026-10-12, after KITT #205 merged.
- **Revisit if:** the product has launched, has real revenue, **and** is at
  risk of anyone caring about it, all three, in David's words. Real money
  starts at Full launch (US) (`launch-definition.md`), so Seed and Soft launch
  alone do not trip it. Then David either makes the repository private (and
  pays for it) or sets up a second, private repository for security issues,
  and the check comes back on, with #206 designed against whichever he chose.

### 2026-10-10 · A database is a test database only if it carries the marker; names decide nothing
- **Decision:** Test tooling (`push-force`, both api-server runners, the E2E
  account seed, the production-mode launcher) refuses any database that does
  not carry the stored setting `overhype.test_database = 'yes'`. Whatever
  creates a throwaway database writes it, against a target it names itself;
  production and the dev database are never marked. The protected-name and
  host lists (`heliumdb`, `neondb`, `production`, `*prod*`, `neon.tech`,
  `TEST_DB_PROTECTED_*`) are deleted, not kept beside it. David, on being
  asked whether the name rule was good enough: *"I don't feel like this is a
  good, deterministic way of knowing when we're in our development environment
  vs. our production environment"*; then *"Option 1"* (now, before Phase 2
  increment 3).
- **Why:** A connection string is an address, not an identity, so a blocklist
  of names fails open on every name it has not learned — it already did once,
  protecting dev while production was renamed past it. The marker travels with
  the data and fails closed. It is read from `pg_db_role_setting` so a
  session-level `options=-c …` cannot claim it, and `push-force` itself checks
  it, which also closes the gap where the api-server `pretest` pushed the
  schema before any runner's guard ran. "Where is this code running?" stays a
  platform signal (`REPLIT_DEPLOYMENT`); only "is this database disposable?"
  moved.
- **Reference:** `lib/db/src/testDatabaseMarker.ts`;
  [`TESTING.md`](../tests/TESTING.md#production-guard-safety-critical).
- **Revisit if:** a test database must live somewhere its creator cannot run
  `ALTER DATABASE`, or a second kind of disposable database needs a different
  rule.

### 2026-10-08 · UAT steps carry a verification lane; the Stripe fake gates only Phase 10; the legacy fixture keeps shapes and approved fact text
- **Decision:** Launch Phase 2's plan (#631) approved by David: *"1:
  Approved."* Three consequences recorded here. (1) **Every UAT step names a
  lane** — `ci`, `scripted`, `live` or `human` — and only `human` reaches
  David; a machine-lane step cites the check that runs it, and a step that
  cannot run in its lane yet is `Deferred:` to a named owner and is never a
  pass (`docs/tests/uat-doc-format.md`, now shipped by KITT). (2)
  **The Stripe fake gates only Phase 10** — *"Gate only Phase 10"* — so
  Phases 3–9 start once Phase 2's other increments land; Astra recommended
  keeping the original gate as the agreed order, recorded as dissent. (3)
  **The legacy test fixture is shapes only, committed, with approved live
  fact text kept**: every identity, credential, Stripe id and image becomes
  synthetic; rejected, pending and reported facts get placeholder text; the
  2026-08-28 excluded row classes never leave the source.
- **Why:** David is the slowest verifier and most UAT steps are mechanical;
  a lane makes that visible per step and lets `/uat` show him only judgement.
  The Stripe fake is the slowest, riskiest Phase 2 piece and only Phase 10
  needs it; paid-user journeys run without it because paid users are granted
  through the entitlement model. The fixture's value is old row shapes, the
  repository is public, and approved facts are meant to be public anyway.
- **Reference:** #631; TheAnswerManIsHere/KITT#187 (the lane format).
- **Revisit if:** a step's lane hides a real gap (a `ci` check that does not
  assert what the step expects) — the fix is the check, not a return to
  manual steps.

---

### 2026-10-07 · Country eligibility at the US launch: everyone except GDPR territories and OFAC countries
- **Decision:** David: *"I'm happy to have users from anywhere other than
  GDPR and OFAC countries."* At the Full launch (US) stage the service admits
  every country except the GDPR territories (the EEA — the EU plus Norway,
  Iceland and Liechtenstein — and the UK under UK GDPR) and OFAC
  comprehensively sanctioned countries. The blocks come off region by region
  at the Global stage as GDPR readiness lands.
- **Why:** "US-first" had been read two ways (block everyone outside the US,
  or block only the named exclusions); the two differ for someone in Canada
  or Australia. GDPR is the obligation that needs a readiness build; OFAC is
  the legal line; nothing else requires blocking a visitor. Enforced at the
  deployment edge and proven unbypassable through any other public origin.
- **Reference:** #628 (concern S9 of the planning loop);
  [`launch-definition.md`](./launch-definition.md).
- **Revisit if:** counsel names a further jurisdiction with GDPR-like
  obligations the compliance phase cannot meet by launch.

---

### 2026-10-07 · Every credential is rotated before Seed; Mythos runs the offensive security lane
- **Decision:** David: *"We should probably also rotate all keys."* Every
  credential the server, CI and the edge read is rotated before the first
  real account exists, the old value revoked at the vendor, and the inventory
  is read from the code rather than remembered. David turns the keys only he
  holds; nothing is pasted into chat or the repo. Defensive testing in the
  security-hardening phase uses **Claude Mythos 5.1** — the same model as the
  Fable tier without the cyber-capability safeguards — against a disposable
  copy, never production.
- **Why:** the repository is public and has had a production dump in its
  history; keys have been set in environments many agents can read; and a
  fresh production database already revokes every session by construction,
  so rotating the rest completes the clean slate. Fable silently routes
  flagged security queries to a weaker model, so the offensive half of a
  review done on Fable is done by something weaker than it claims.
- **Reference:** #628 Phase 15; `launch-definition.md` readiness row 5.
- **Revisit if:** a vendor's rotation would break something the launch needs
  and cannot be re-issued in time — then it is an explicit, recorded exception.

---

### 2026-10-06 · Approved hero images are a hard gate; no "no-hero fallback"
- **Decision:** David: *"I don't think there's any concept of a no-hero
  fallback on a fact. We should define a successful fact moderation as having
  confirmed, approved hero images. Without them, the fact cannot go live."*
  The render-approval waiver is retired for the hero scenario and remains an
  auditable override for every other render scenario. This answers the
  standing open question in `product-direction.md` ("should any render
  scenario become a hard gate?") for the one scenario that matters.
- **Why:** the free tier at launch *is* the fact's approved hero renders —
  templates, stock photos and user-facing text-to-image are gone — so a fact
  without them has no meme to offer and the loop breaks at that fact.
- **Reference:** #628 (oracle amendment 6); `moderation-workflow.md`,
  *Test renders, the hero gate, and Pexels*; `launch-feature-inventory.md`
  Journey D round two.
- **Revisit if:** the image offering changes so a fact can carry a meme
  without a hero render.
- **Superseded in part 2026-11-15:** the waiver is gone for every scenario,
  with the review-wide grid it waived; the hard gate is now per gag, its male,
  female and pet examples (the 2026-11-15 entry above); since 2026-11-28, its
  male example alone ([entry](#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).

---

### 2026-10-06 · Deleted features are preserved: a retired-feature record and a `pre-cut/` tag per cut
- **Superseded in part 2026-10-21:** the tag stands; the per-cut record file
  became a ledger row plus a lessons page only where a rebuild needs one (the
  2026-10-21 entry above). This entry stays as history.
- **Decision:** David: *"I'd like to confirm that any features/functions that
  we delete are still in the repository … don't want to throw the baby out
  with the bathwater."* Every feature the launch programme deletes gets a
  record under `docs/retired/<feature>.md` (what it did, why it was cut, where
  the code was, what a rebuild should know) and a git tag
  `pre-cut/<feature>` on the last commit carrying it, before the deleting PR
  merges.
- **Why:** git keeps the code, but not the knowledge of where to look or why
  it was shaped that way; video in particular is to be rebuilt post-launch on
  the image pipeline, and the lessons of the first pipeline should survive
  its deletion.
- **Reference:** #628 Phase 4; `launch-definition.md`, *Cut, deleted or
  deferred*.
- **Revisit if:** never; the cost is a page per cut.

---

### 2026-10-06 · Four launch stages, and the full readiness bar holds before Seed
- **Decision:** Seed → Soft launch → Full launch (US) → Full launch (Global),
  one feature set built once. Seed is the full build on a fresh production
  database behind an invite gate; a trusted group submits facts and makes
  memes from them; 50 approved facts, each from a real user who is not David.
  David: *"Hold the full bar prior to seed. There's no reason to seed prior."*
  and *"Seed should be able to make memes too."* Security review with no open
  highs, the operational safety path, spend controls, the finished admin
  console and every compliance page and consent flow are all Seed gates.
- **Why:** the first draft lowered the bar for an invited trial (security a
  "should", compliance "pages live"); Astra's review (S6) pointed out that
  friends create durable accounts, submit content and upload photographs,
  that public shared pages are reachable outside the group, and that
  test-mode payments remove none of those exposures. The invited trial
  supplies evidence; it does not substitute for protection.
- **Reference:** #628 (S1, S6); `launch-definition.md`, *Four launch stages*.
- **Revisit if:** never silently; a lowered bar for any stage is David's
  explicit call, recorded here.

---

### 2026-10-06 · The Stripe evidence split replaces a live-mode rehearsal
- **Decision:** the monthly lifecycle and every adverse event (failed payment,
  cancel, refund, dispute, duplicate and out-of-order webhooks, interrupted
  processing) are proven **in test mode** with the reconciliation runbook
  demonstrated; retained test purchases are shown unable to grant live
  benefits after the mode switch; the live account, price, credentials,
  webhook and boot guard are verified on the deployed site; genuine payments
  are observed under the launch watch. Accepted limitation, David's: no
  adverse outcome occurs against real money before the first real customer.
- **Why:** Stripe prohibits testing with real payment details in live mode,
  so the oracle's literal "rehearse every adverse event live" was not
  available; manufacturing a live dispute is not a prerequisite anyone should
  meet. Calling test-mode evidence "live" because the app is deployed would
  not satisfy the criterion.
- **Reference:** #628 (S7); `launch-definition.md`, readiness row 3.
- **Revisit if:** Stripe's testing policy changes.

---

### 2026-10-05 · Launch scope: video deferred, the share loop and Open Graph previews launch-critical, and the rest of the feature walk
- **Decision:** 222 features walked item by item; every decision is in
  [`launch-feature-inventory.md`](./launch-feature-inventory.md) and the
  resulting definition in [`launch-definition.md`](./launch-definition.md).
  The two reversals of the written direction: **video is deferred** past
  launch and its pipeline deleted (*"We're going to want to build the video
  pipeline from the ground up on top of the image pipeline"*), and **the share
  loop with Open Graph previews is launch-critical** (*"Sharing by email is
  critical. Any modality for sharing should be supported because growth is
  what will make the site valuable"*; fact-page OG: *"must have"*). Also:
  verified email gates every authenticated action; monthly membership only
  (*"Everything is test data"*); spend controls are their own phase and a
  launch gate (*"super locked down and defined before we launch so that
  there's no runaway cost"*; *"I'm not venture backed and can't afford to
  cover user spend at scale"*); the tester role leaves the docs; Pexels,
  templates, stock photos, merch, Debug mode and PuLID are cut; PostHog and
  Turnstile are the two approved new vendors; Fact of the Day is free for
  everyone; no CSV seeding (*"every fact attributable to a real user who
  isn't me"*); a UX polish pass across every journey closes the build.
- **Why:** the direction had named launch-critical directions with no finish
  line. A per-item walk is the only way a go/no-go can be read against
  something concrete, and it is what let the cuts be decided deliberately
  instead of by neglect.
- **Reference:** #628; the inventory; the definition.
- **Revisit if:** a phase plan finds a decision here cannot be built as
  stated — it goes back to David with the shortfall, never silently.

---

### 2026-09-28 · Membership display reads the app DB first; the Stripe mirror is a fallback, and the reverse-stale case is accepted
- **Decision:** On the Membership card, `membership_entitlements` (the app
  DB) is authoritative for the subscription controls (#600), the plan
  interval and the renewal date (#602). The `stripe.subscriptions` mirror is
  used only when the app DB is silent. The charged amount has no app-DB
  source, so it is shown only while the mirror agrees about the plan. The
  reverse case — the app row stale, the mirror current — is an accepted gap,
  recorded by David's decision on 2026-09-28 (PR #602, Codex round 1).
- **Why:** The mirror is written by webhooks and lagged eleven minutes on the
  reported case. The app row is written by a live Stripe retrieval at the
  moment a checkout or switch succeeds. The bug in #602 came from reading
  "from Stripe" as "live".
- **Rejected:** newer-write-wins by timestamp (the entitlement row's
  `updated_at` moves on any write, not when the plan was observed); "annual
  wins" (relies on nobody moving a subscriber from annual to monthly, which
  the server does not enforce outside its own route); a live Stripe read
  whenever the two disagree (disproportionate for the gap); and moving the
  fix into `GET /stripe/subscription` (returning `null` while the mirror lags
  is truthful — the panel was misreading it).
- **Reference:** PRs #600, #602;
  [`membership-entitlements.md`](./membership-entitlements.md#the-app-database-is-read-before-the-stripe-mirror).
- **Revisit if:** anything other than display reads the mirror, or the
  deferred Stripe↔local reconciliation lands (it is the remedy for the
  accepted gap).

### 2026-09-07 · Build for the 99% case; fix the edge case when it happens
- **Decision:** David: *"Stop worrying about how you can cheat yourself into
  additional rounds! … It's time to stop hardening all of this and let's get
  to building. … focus on building something quickly that works 99% of the
  time and then worry about a small bug when it actually occurs. … Stop
  fighting with Codex over minutia. … It's to get the best intelligence
  working together to build good software efficiently. Anything that isn't
  that is WRONG."* Process machinery is built to the common case. An obscure
  misuse scenario is fixed when it occurs, not fenced in advance. A Codex
  finding about such a scenario is declined in a sentence, not litigated.
- **Why:** On 2026-09-07 one contract PR was stopped three times on
  self-registered conditions about hypothetical bypasses, a one-line bug on
  KITT went unfixed for want of an adjudication, and the day produced
  more issue-filing than shipping. KITT's purpose is efficient
  building, and the loop machinery exists to serve that, not the reverse.
- **Reference:** Overhypeme #615; this file's earlier entries of the same date.
- **Revisit if:** a real defect in product code, payments, auth or a migration
  traces back to a shortcut taken under this rule. That is the one class where
  the pre-hardening instinct still applies.

---

### 2026-09-07 · A loop ends without writing anything after its last review
- **Decision:** A mechanical review round is closed by *arithmetic*, not by a
  closing receipt. The loop commits a `david`-kind receipt granting **two**
  rounds from the spent count and **then** requests the pass, so the pass
  covers the receipt and nothing is written after it. The second round is
  headroom the gate needs; spending it re-raises the gate, so it cannot be used
  to slip past one. David chose this over widening the merge gate, and asked
  for the gate change to come later as its own reviewed PR.
- **Why:** Every receipt-based ending regresses forever — whatever records that
  a loop finished is itself a commit no reviewer has seen. Codex found this
  twice in one loop on #615: first that a positive grant leaves the gate
  standing once spent, then that the `grant 0` receipt written to close it is a
  new unreviewed head. Ordering the one receipt *before* the pass removes the
  regress entirely rather than moving it. Verified against the real functions:
  with `grant 2, asOf 3` and four passes delivered the gate reads 5 and clears;
  at five delivered it stands again.
- **Reference:** `CLAUDE.md` review-loop rule 3;
  [`working-modes.md`](./working-modes.md); Overhypeme #615, KITT #47.
- **Revisit if:** the merge gate learns to accept a bookkeeping-only delta
  (the deferred option). The headroom grant becomes unnecessary then, and
  keeping both would be two mechanisms for one job.

---

### 2026-09-07 · "Ready" is a reserved word, gated on the receipt
- **Decision:** The words "ready", "waiting on you" and "yours to merge" may
  only appear in a message to David that quotes the `pr-ready.mjs` READY
  block. Any other state is reported as what is still open plus what Claude
  Code is doing about it. A receipt that cannot say READY is a blocker to fix
  or escalate, not a caveat to attach to a readiness claim.
- **Why:** David: *"You often tell me that a PR is 'waiting on my merge' but
  it's not yet in a mergable state. You shouldn't tell me that you're waiting
  on me until you're really ready for me to click. Otherwise I'll merge it
  before it's actually ready."* He reads the headline and acts on it; a
  caveat two paragraphs down does not reach the click. Broken twice in one
  day on #614 — once by calling it ready with four unreviewed commits on it,
  once by calling it ready for his click in the same message that admitted
  the receipt said NOT READY — and once on #615, called his while a review
  round was still running. Broken twice means a format requirement, not a
  longer paragraph, which is this file's own rule.
- **Reference:** `CLAUDE.md` close-out section; Overhypeme #614, #615.
- **Revisit if:** the receipt's own accuracy degrades to where READY stops
  tracking the real bar. Then the fix is the receipt, not the vocabulary.


---

### 2026-09-07 · Autonomy: mechanical work is Claude Code's to do, not to ask about
- **Decision:** David: *"I'm granting you a much higher level of autonomy so
  that you don't need to ask dumb questions and you don't need to bother me on
  ceremony where it doesn't help build a better product."* Concretely: a review
  round that exists only to re-cover a head moved by bookkeeping is Claude
  Code's to grant and record, never to ask for; an enabling file whose values
  already exist in the repository is added and reported, not asked about; a
  size or budget consequence of content he has already authorised is decided
  and reported. What stays his: product intent and design forks, priorities
  and scope, and the click on anything that widens Claude Code's own
  authority — that last one because the two share a GitHub account and
  nothing server-side can tell them apart.
- **Why:** *"The point of all these days of development is to build a machine
  that is efficient at building software. If you can't take on simple things
  on your own, we're building the wrong thing."* On this day one pull request
  came back to him three times for blockers a machine should have cleared: a
  missing configuration file whose two values were already committed
  elsewhere in the repository, and a fourth review round needed only because
  the two commits that enabled the independent check had moved the head past
  the last reviewed one. Neither was a judgement; both were presented as one.
- **Reference:** `CLAUDE.md`, *Review loops* rule 3 (the mechanical grant)
  and *Planning* rule 7 (product and design forks escalate to David);
  Overhypeme #614.
- **Revisit if:** a self-granted round is ever used to write for a finding.
  That is the case the adjudicator's leash exists for, and this decision does
  not touch it — loops ran to fourteen rounds before that leash existed.

---

### 2026-09-04 · This org has an account-level security-safeguard adjustment
- **Decision:** Anthropic's Safeguards Team adjusted the default safeguards
  for this Anthropic organization to reflect the dual-use security work
  (defensive testing, vulnerability verification) described in an
  application David submitted. In-scope work is no longer blocked by
  default on this account. The adjustment does not touch Anthropic's
  clearly-prohibited-use categories, which stay blocked regardless. If
  in-scope work is still blocked, the check is that the session is running
  under the approved org, then escalate through Anthropic's standard
  false-positive channel — never route around the block.
- **Why:** avoids re-establishing authorization context from scratch each
  time dual-use security work comes up, and keeps the boundary (approval is
  scoped to one org ID; prohibited categories are untouched) written down
  once rather than re-derived per session.
- **Reference:** approval email from Anthropic's Safeguards Team, 2026-09-04.
  Program name, org ID, and the approval's reference number are kept off the
  public repo; ask David if they're needed.
- **Revisit if:** Anthropic narrows or revokes the adjustment, or a task that
  looks in-scope keeps getting blocked after confirming the org ID matches.

---

### 2026-09-03 · A Codex pass that found nothing is sufficient for the merge receipt
- **Decision:** the merge receipt accepts Codex's structured record of a
  completed pass on the head commit in either of its two shapes — the
  `**Reviewed commit:**` announcement, or the "Codex Review Summary" comment's
  Code Review row reading Completed for that commit (David, 2026-09-03, on
  #608: "a Codex pass that found nothing is sufficient for the merge
  receipt"). A bare 👍 reaction with neither is still not a pass.
- **Why:** #608's automatic round completed with no findings and delivered
  only a 👍 plus the summary row — no announcement — which was the exact flip
  condition `pr-ready.mjs` had pre-registered for asking David. The old rule
  refused reactions because a reaction carries neither the commit nor the
  time; the summary row carries both, so accepting it keeps the head binding
  the rule exists for while no longer blocking a mergeable PR on the
  connector's choice of delivery shape. Claude Code's recommendation was this
  structured form rather than accepting the reaction, and David's decision
  was taken in that form.
- **Reference:** PR #608 (`summaryPasses` in `scripts/review-counting.mjs`,
  used by `pr-ready.mjs` and the round count); `known-failure-patterns.md`,
  the 👍-only row, now closed.
- **Revisit if:** the connector stops editing the summary comment in place or
  changes the row format — the parser is one regex, and its test fixture is
  the measured #608 shape.

---

### 2026-09-03 · `CLAUDE.md` pruned to resident rules; its rationale and history relocated here
- **Decision:** `CLAUDE.md` carries only what must hold with no skill loaded,
  stated as a rule with no story attached. Mechanics live in the skills; the
  reasons and the supersession history live in this log (David, 2026-09-03,
  "I want the contract pruning done now"). The file's own first paragraph had
  said so since July; the pass makes it true. Every paragraph of rationale
  that came out is preserved below, grouped by the section it left, so nothing
  is lost — it is just no longer loaded into every session.
- **Why:** the file had grown to ~730 lines by accretion, each new lesson
  arriving as a longer paragraph and each superseded rule leaving its history
  in place. Attention per rule dilutes with length, and a rule that has to be
  recalled competes with every other one. Claude Code's own assessment (same
  conversation) was that the contract's four dominant failure patterns —
  overweighting text in front of it against fetched state, substituting
  machinery for judgment, changing a rule in one place and leaving stale
  copies, and misjudging cheap-looking changes — were each answered with more
  prose, and that only the rules which collide with an event (a required
  format line, a receipt the guard refuses, a hook) have a working record.
- **Reference:** the pruning PR (2026-09-03), and PR #606 for the advice rule
  it followed.
- **Revisit if:** a rule that was cut turns out to have been load-bearing in a
  way no skill or check covers — the fix is a check or a format requirement,
  not restoring the paragraph.
- **Enforcement (same day, #608):** `scripts/check-claude-md-budget.mjs` holds
  `CLAUDE.md` at the line and byte count that PR landed, in CI, so every
  addition displaces something rather than extending the file. Chosen over a
  bigger prune because the size history says the lock, not the cut, is what
  lasts.
- **A CODEOWNERS file was built alongside it and then dropped** (David,
  2026-09-03, choosing that option after the finding below). **Claude Code and
  David share one GitHub account**: every agent-opened PR is authored by
  David's own login, and every agent merge records `merged_by` as him, so
  GitHub cannot tell an agent PR from a human one. Requiring code-owner review
  would therefore demand an approval the author is not allowed to give, or be
  waived by the same account permissions that let David's Replit pushes reach
  `main` — no constraint on Claude Code either way, and a file naming owners
  would invite the belief that the carve-out was enforced when it was not.
  **Do not re-propose a server-side identity control until Claude Code has a
  GitHub identity of its own**; that is a real project, not a setting. What
  does work is the layer that runs where Claude Code runs: the harness
  classifier, the guard hook, the readiness receipt, and this CI check.

**Relocated rationale, by the section it left:**

- *Interaction preference 11 (defanged trigger, bare request).* Measured
  2026-08-21: a trigger comment with prose attached ALSO started a
  code-writing task on #490, #539 and #472, and did not on #503's seven
  requests — probabilistic, so the only safe input is the bare trigger. On
  #490 the connector's task sandbox prepared a PR, so its "committed X" claims
  are verified against the branch rather than assumed unreachable.
- *Advice is independent.* David's user-preferences block had said "challenge
  my assumptions, first principles" all along and it did not change behavior
  on its own; that is why the rule is a mechanism (assessment-first ordering,
  a required `Recommendation:` line, an override ledger) rather than a
  restatement. Two of his premises were corrected in the same conversation:
  that Claude Code "knows more" (true for general engineering, false for the
  product, its users, and this repo's history — so the rule keys on evidence,
  not role) and that "push back" is the target (it invites performative
  contrarianism — so the rule keys on honesty, not disagreement).
- *Memory lives in files.* A long chat re-reads its whole transcript on every
  return; versioned files don't. That is the whole reason working notes go in
  files.
- *Planning, Preflight.* The routing is to the Preflight as a whole,
  deliberately: an earlier version of that line named two of the four checks,
  and a checklist that lists some of its items invites skipping the ones it
  omits.
- *Write-gate rule (David, 2026-08-22).* It superseded the 2026-08-21 design,
  whose internal tier deliberately ended with the last fixes unreviewed and
  carried machinery to make that mergeable — a mid-budget terminal receipt, a
  distinct-commit proof, a rail look-through. All of it was deleted rather
  than fixed: it existed to make an unreviewed head safe, and an unreviewed
  head is now simply never mergeable. The internal tier's accepted trade is
  rougher edges: its failure mode is wrongly-blocking, which announces itself,
  and `main`'s real protection is GitHub's server-side ruleset.
- *Round count never stored.* A committed tally is a cache of state GitHub
  already holds, and it failed exactly that way when it was tried: the count
  drifted from the record and the guard trusted the drift.
- *Adjudicator from round 3 (David, 2026-08-22, superseding the 2026-08-20
  beyond-the-first cadence).* The loop ledger's 41 reviewed loops contained
  zero clean round 1s and three round-2 convergences, so a dispatch before
  round 3 only ever said "write" — the dead criticality gate reborn. Round 3
  headed the measured runaway tail (26 of 41 loops ran 4+ rounds), which is
  where the one dispatch pays. All in-loop self-refereeing — the criticality
  gate, count trend, growth tripwire and oscillation diagnosis — was 0-for-15
  at stopping loops and the budget replaced it. The verdict lives in the
  defanged context comment and never in a file, because per-round receipts
  would rebuild the receipt machinery this replaced; the 2026-08-21
  internal-tier mid-budget receipt went with the write-gate rule, since a
  stop now precedes any new commit and there is no unreviewed head to unwedge.
- *David gate at budget + 3 (David, 2026-08-26).* Superseded the 2×-budget
  hard stop and the sensitive tier's stop-for-him-at-5, and the internal
  tier's straight-to-David-at-3. "The last round's fixes are unreviewed" is
  not available as an extension's named risk and no such flag exists in the
  record, because under the write-gate rule the round reviewing any pushed
  fixes has already run before the judge is dispatched. Receipt semantics the
  guard enforces (so the prose no longer needs to): every finite grant carries
  `asOf`, the completed-round count when David granted, and opens exactly
  `asOf + grant`, so a direct mid-stage grant discards the interrupted stage's
  unspent remainder rather than stacking under his rounds; a direct stop
  (grant 0 before any gate receipt exists) cites its own mechanical record,
  which is what keeps the merge gate satisfiable.
- *Flip conditions.* The only judgment-shaped device with a working record,
  and it works because it collides with an event instead of waiting to be
  recalled. This is the principle the whole prune rests on.
- *Triage, not auto-fix.* Treating Codex's "Required Revision" as
  automatically meaning *fix* is how a GitHub label write ended up with
  compare-and-swap semantics.
- *`Class:` / `Oracle:` / `Result:` on declines too.* Declining without an
  oracle asserts the class is empty without looking. The two escape valves
  (a design finding with no mechanical oracle, and a finding on a file the
  command cannot reach) are in `pr-watch`.
- *Never stacked (David, 2026-08-20).* A dependent bug waits for its parent
  to merge and branches off fresh `main`, or the two are one bug in one PR.
- *UAT docs.* David confirms a run complete and the doc is deleted in that
  same close-out (David, 2026-08-22), harvesting into the Manual first
  anything recorded nowhere else. Running a UAT became the `uat` skill
  (David, 2026-08-21): a script driven step by step in chat, no longer a file
  he reads alone and no longer an Artifact page.
- *Close-out bar.* CI and Codex catch *broken*; David's UAT catches *wrong*,
  after the sync. For a carve-out PR no hook sees his click, so the receipt
  is the whole control. What the receipt cannot prove: that every requested
  round came back — a permitted retry needs no push, so two requests can name
  one commit and a single pass satisfies both.
- *Git constraints.* David's direct-push path to `main` through Replit's Git
  pane was settled 2026-08-09 (`replit-environment.md`) and retired 2026-10-03
  when he removed every ruleset's bypass; a session once escalated a
  `Replit Agent` commit as an incident, and that false alarm and the lane's
  retirement are recorded in
  `.agents/memory/replit-commits-reach-main-only-through-a-pr.md`. Both of
  `guard.sh`'s jobs live in `guard-decision.mjs` and are absent from the
  node-unavailable fallback. The Replit sweep is bounded by time, never by
  commit count: `-3` was the first shape and it silently drops the fourth
  commit of a busy week, and a missed commit is indistinguishable from a
  swept one. The sweep rides the first-push fetch because `fetch` and
  `checkout` print nothing about authorship, so "a session that touches
  `main` finds one" otherwise describes no actual moment.
- *Never poll GitHub from bash.* `curl`/`wget` are refused by the guard and no
  other bash transport returns usable data:
  `.agents/memory/github-rest-api-blocked-from-bash.md`. If a `send_later`
  ever prompts at the permission classifier, that is new information for the
  workstream issue.
- *Fable to explore, Opus to build (David, 2026-08-28).* Superseded the
  2026-08-15 "session tier is a constant, switch-asks retired in both
  directions", which assumed one tier per session. Cheap-looking is exactly
  when the tier matters: the repo's one-line-that-broke-everything is #582.
  Measured 2026-08-28: `.claude/settings.json` pinned `opus` and the session
  ran Fable anyway, so the pin is not proof of the running tier.
- *Subagent cap.* Opus 5 delegates eagerly; every subagent re-establishes
  context, explores, reports back, and costs a read of its report.
- *Replit.* Publishing is deferred until closer to launch. David's fast lane
  was settled long before any given tweak is met, so a `Replit Agent` commit
  on `main` is never an incident to escalate; the boundary is display vs.
  behavior, not small vs. big (#588).
- *Standing rituals.* The process-health numbers exist so David's
  keep-going-or-re-evaluate call is informed rather than felt. "Recorded
  dissents" joined them on 2026-09-03 as a count of overrides recorded under
  the advice rule. It measures override frequency only: a zero is consistent
  with every recommendation being accepted, so it prompts a question to
  David rather than a conclusion (Codex, #607 round 2, correcting the
  first wording, which read a zero as proof the rule wasn't working).

---

### 2026-08-28 · Pre-launch, the dev database is the source of truth — production data is disposable — copy route closed by the 2026-10-28 entry above
- **Decision:** Until launch, production's *product* data — facts, memes, users,
  membership rows — carries no value and may be replaced by a copy of the
  development database (David, 2026-08-28, during the deploy that shipped the
  entitlement rework). A session that proposes or performs this copy is doing
  the sanctioned thing and should not treat those production rows as data to be
  preserved, migrated, or backfilled. Three consequences are **accepted, not
  overlooked**: every existing production meme permalink stops resolving;
  production inherits dev's Stripe **test-mode** references in place of any
  live-mode ones; and production's own moderation history is replaced by dev's.
- **This is a procedure, not a blanket licence. Four classes of row are NOT
  product data and are not covered by the sentence above** (Codex, PR #594
  rounds 1–2 — each verified before being accepted, and the checks are cheap
  enough that skipping them is never justified by the odds). **The list grew
  once already**: round 1 found three classes and round 2 found a fourth, so
  treat it as the set known today rather than a proof of completeness, and
  enumerate afresh against the current schema before any copy:
  1. **Sessions and environment-bound auth state — purge before the copy is
     exposed.** A session is an opaque `sid` row and authentication resolves it
     by lookup alone (`sessionsTable`, `lib/db/src/schema/auth.ts`;
     `artifacts/api-server/src/lib/auth.ts`), so a dev session row is *valid
     against production* once
     copied. `isDevAdminLoginEnabled()` is fail-closed in production and stops a
     bootstrap-admin session being **minted** there, but it does not reject one
     already copied in. Measured on the 2026-08-28 copy: 107 session rows, **2
     unexpired** (both expiring 2026-09-04), **0 belonging to an admin** — so
     the bootstrap-admin case did not occur, and two non-admin dev sessions were
     nonetheless live against production until purged.
  2. **Non-terminal `async_jobs` rows — drain or clear them.** `pending` and
     `processing` rows are executable work, not history: production workers poll
     `pending`, and boot recovery requeues stranded `processing`. Copied email,
     render, enrichment and paid-backfill jobs would run under **production**
     credentials with real external effects and real spend. Measured on the
     2026-08-28 copy: **0 non-terminal jobs**, so nothing ran — luck, not
     design.
  3. **Child-safety records — inventory before destroying, never assume
     synthetic.** `ncmec_reports`, `quarantined_memes` **and
     `ncmec_safety_audit_log`** are legally significant and
     `legal-safety-moderation.md` requires reports and their supporting evidence
     to be preserved. The audit ledger belongs in this set in its own right: it
     is the sole audit control over destructive safety actions
     ([`ncmec-audit-ledger-hardening.md`](../engineering/ncmec-audit-ledger-hardening.md)),
     its `ON DELETE RESTRICT` link deliberately prevents deleting a handled
     report, and a wholesale copy bypasses that constraint rather than tripping
     it. After any restore, re-verify its append-only triggers — copied tables do
     not necessarily carry them.
     Neither pre-launch status nor a product-level approval establishes that
     every production row was a test artifact — that is a claim about data, and
     it needs looking at. On the 2026-08-28 copy this check was **not performed
     before the fact**; whatever production held is gone and unrecoverable. What
     replaced it: 2 `ncmec_reports` (both `pending`) and 3 `quarantined_memes`.
     **Nothing can be filed from those rows today, and the two config keys are
     not the reason** — `ncmec_ispws_environment` is `test` and
     `ncmec_submission_enabled` is `false`, but the deeper reason is that the
     submission path does not exist: the submission worker is **not built**,
     `submitNcmecReport()` has never contacted NCMEC, and classifier-hit
     reporting is hard-blocked in code (`legal-safety-moderation.md`, phases 4–8
     outstanding). Treating those two settings as the whole activation boundary
     is the mistake to avoid. The filing risk is **future, conditional on phases
     4–8 being wired** — at which point a copy carrying pending reports into a
     submission-enabled environment could file test data to a child-safety
     authority, and this entry must be re-read before that happens.
  4. **Live-mode payment obligations — inventory before replacing, never
     classify as accepted loss** (Codex, round 2). The Decision above accepts
     losing dev's test-mode references in place of live-mode ones; that
     acceptance is only safe if no live-mode obligation actually exists, which
     is a claim about Stripe, not about our launch date. Cancellation and
     authoritative refresh both locate a subscription **through the local row**:
     `getMutationTarget()` (`artifacts/api-server/src/routes/stripe.ts`) starts
     at `selectMembershipSubscription(userId)` and returns `{kind: "none"}` when
     there is no qualifying `membership_entitlements.providerRef`. Destroy that
     row and Stripe keeps billing while the app has **no way to cancel** — the
     customer cannot stop it and neither can an admin. The "revisit at launch"
     clause below does not protect anyone here, because the condition is
     already true the moment a first real payment exists, which can precede any
     formal launch date. So: verify live-mode customers, subscriptions and
     payments at Stripe before a copy, and preserve or reconcile every real
     obligation.
- **Why:** Production has been serving a three-month-old build to essentially no
  one, so there is nothing in it worth the cost of preserving. The alternative —
  reconciling two divergent databases across a large schema change — is real work
  in exchange for data we have already decided we don't want. The same judgement
  that made `0096_drop_legacy_membership_tables.sql` a plain create-and-drop
  rather than a backfill ("the membership tables hold no real data", David,
  2026-07-28) applies to the whole database, not just those two tables.
- **A copy is also the clean migration path, not a shortcut around one.** The
  applied-migration ledger is a table *inside* the database
  (`__drizzle_migrations`, keyed by SHA-256 of each SQL file —
  `lib/db/src/migrate.ts`), so a full copy carries dev's applied-hash record with
  it. `runMigrations()` then finds every entry already recorded and applies
  nothing. This is why Replit's publish-time schema push was correctly cancelled
  on the same deploy rather than answered: it was redundant as well as
  destructive.
- **The asymmetry in tooling is not a signal to the contrary.** `db:pull-prod`
  exists and pushes nothing the other way. That reflects which direction is the
  routine debugging move, not a prohibition on the other one.
- **Reference:** `package.json` → `db:pull-prod`;
  `lib/db/migrations/0096_drop_legacy_membership_tables.sql`;
  [`replit-environment.md`](./replit-environment.md);
  [`security-model.md`](./security-model.md) (session resolution, the
  dev-admin-login gate);
  [`legal-safety-moderation.md`](./legal-safety-moderation.md) (evidence
  preservation); [`architecture-map.md`](./architecture-map.md) (worker polling
  and boot recovery). The three carve-outs came from Codex on PR #594 round 1.
- **Revisit if:** **we launch — then this flips, hard, into its own inverse.** The
  moment a real user's account, meme, payment, or safety report exists in
  production, replacing production from dev is data destruction and needs
  David's explicit per-instance say-so. Treat the launch date as this entry's
  expiry rather than as a prompt to reconsider it: a session reading this after
  launch should assume it no longer holds.

### 2026-08-28 · Fable to explore, Opus to build — switch-asks come back, at one boundary
- **Decision:** David runs **Fable** deliberately for exploring possibilities and
  discussing how and why we do things. **When the work turns to building, the
  session moves to Opus**, and Claude Code names that boundary rather than
  leaving David to remember it. Staying on Fable to build needs a really
  compelling reason — David saying so is one; "this change looks small" is not.
  The ask is **mandatory before product code** and deliberately not required for
  continued discussion, planning, or docs/process edits. This supersedes the
  2026-08-15 decision that the session tier is a constant and switch-asks are
  retired in both directions; the Opus-reserved-execution exception that
  survived it (migration, Tier B fix, security review, dev-infra) is absorbed
  into the new rule as a verify-the-tier step. Fable-dispatched adjudications
  are unaffected — that routing is separate and stays.
- **Why:** The 2026-08-15 rule assumed one tier for a whole session, which no
  longer matches how David works: the thinking half of a session and the
  building half now genuinely want different tiers. Putting the switch on
  Claude Code to *name* rather than on David to *remember* is what makes it
  survive a long conversation, since the boundary is visible to the agent (a
  build is starting) and invisible to a PM mid-discussion. The mechanical limit
  is real and is why the rule is phrased as an ask: **`/model` is David's, and
  Claude Code has no tool to switch the session.**
- **Reference:** `CLAUDE.md` → *Model, cost, and routing*;
  [`.claude/skills/maintenance/SKILL.md`](../../.claude/skills/maintenance/SKILL.md)
  (ops work is exempt — the pass writes no product code). Measured the same
  day: `.claude/settings.json` pins `opus` and this session nonetheless ran
  Fable, so the pin is not proof of the running tier.
- **Revisit if:** the switch-ask starts firing on work that isn't really
  building (the product-code boundary is drawn too wide), or David finds
  himself switching so often that a per-session tier beats a per-phase one
  after all.

---

### 2026-08-28 · The Replit fast lane: David's display-only UI tweaks ship direct, swept after the fact
- **Decision:** David's own small UI changes made through Replit Agent during
  UAT are a sanctioned lane, not an exception to be justified each time. **The
  lane boundary is display vs. behavior, not small vs. big** — anything
  touching data, logic, migrations, auth, payments, or the visual/enrichment
  pipelines goes through the normal pipeline instead. His ceremony is two
  clicks: **Pull before the tweak, Sync after it**, and never Publish while the
  Repl and GitHub disagree. The retrospective sweep that covers the lane now
  runs at **two cadences and David invokes neither** — opportunistically by any
  session that touches `main` (Replit commits are unmistakable there, since
  every other commit carries a squash-merge `(#N)`), with `/maintenance` step 7
  as the weekly backstop. **No sweep ledger**: re-sweeping is the accepted cost.
- **Why:** The direct-push path itself was already settled (2026-08-09) and the
  weekly sweep already existed; what was missing was guidance David could use
  *before* making a change, and a cadence that didn't leave a tweak unread for
  up to a week. Diff size had been the implicit heuristic and it is the wrong
  one — the Review # tweak (`c678a53`) was one display-only line and carried no
  risk, while the Visual Overrides change was also one line and crashed every
  refresh-seeded enrichment job (#582, #585). The ledger was designed and then
  cut: it is a cache of state the git log already holds, the exact shape that
  failed as the review-round tally, and it would have added the overhead the
  lane exists to avoid.
- **Reference:** [`replit-environment.md`](./replit-environment.md) §§ *The
  fast lane* and *The one thing that IS ours*;
  [`.claude/skills/maintenance/SKILL.md`](../../.claude/skills/maintenance/SKILL.md)
  step 7; [`replit-commits-reach-main-only-through-a-pr.md`](../../.agents/memory/replit-commits-reach-main-only-through-a-pr.md)
  for the false alarm that prompted the conversation and the lane's
  retirement on 2026-10-03 (every change to `main` now arrives through a PR;
  a Repl commit is moved to a branch and opened as one).
- **Revisit if:** a sweep finds a real defect that reached David's UAT through
  the lane (the boundary is drawn in the wrong place, or needs a narrower
  definition of "display"), or opportunistic sweeps turn out to be so rare that
  the weekly backstop is doing all the work anyway.

---

### 2026-08-26 · A wrong Stripe account refuses to boot; a Stripe outage never takes the site down
- **Decision:** Each deployment declares its expected Stripe account per mode
  (`STRIPE_ACCOUNT_ID_TEST` / `STRIPE_ACCOUNT_ID_LIVE`). No operational
  Stripe client or sync object is handed to any caller until the account
  behind the mode's key verifies against that id (the lookup itself uses a
  raw client that is never handed out). A **definite** failure — Stripe answered with another account, or
  credentials are present with no expected id declared — is fatal at boot,
  before the port binds. An **indefinite** one — unreachable, timeout, 5xx,
  key rejected, mode unreadable — boots the site without payments, refuses
  the payment paths, and retries until verification succeeds, with no
  restart. Absent credentials still boot without payments, as before. Plan
  approved by David on plan-review PR #572; the posture in his words, as the
  code records it: a Stripe outage never takes the site down.
- **Why:** The trigger (#571) was a key in the wrong variable that still
  reached and mutated the wrong account. Safety comes from no operational client
  existing for an unverified account. Fatality is reserved for a confirmed fact, so it
  is a signal an operator can trust, and an outage at Stripe cannot become
  an outage of the whole site.
- **Rejected:** a fleet-wide verification aggregate for the admin panel
  (needs shared state, which the plan's Must Not Change forbade;
  `worker_lane_heartbeats` was checked and rejected as keyed for worker
  liveness); neutralising the shared "No charge was made" message globally
  instead of adding path-specific ones (strips a true reassurance from the
  six pre-charge paths — the cost is that a future post-charge route inherits
  a default that would be false there); a strict mode read on every call
  (hands an unauthenticated flood one query each) and never re-reading
  (stale after a toggle) in favour of one read per process per interval.
- **Reference:** PR #577;
  [`membership-entitlements.md`](./membership-entitlements.md#the-account-guard--no-operational-stripe-client-until-its-account-verifies).
- **Revisit if:** the deployment stops being autoscale with process-local
  state, or a payment path is added that runs after a charge and so needs
  its own client message.

### 2026-08-26 · The two-tier tripwire: a Fable recommendation at budget + 3-round leash, then the David gate — on every tier, with a product-decision fast path
- **Decision:** David replaced the review-loop stopping shape end to end.
  Tripwire 1 stays at each tier's declared budget (product 5, sensitive 5,
  internal 3) and stays the Fable adjudicator's, but its `continue` grants now
  self-serve at most a **3-round leash** past the budget. At budget + leash
  stands the **David gate**: the same fresh Fable adjudication runs first and
  its verdict is committed as the *recommendation*, granting nothing by
  itself; David reviews it and his `david`-kind receipt decides — a grant
  opens exactly those rounds (default another 3-round leash, the gate
  repeating wherever his grant runs out), and a new **grant of 0** endorses
  stopping while durably recording that he was consulted. This supersedes
  three older shapes at once: the 2x-budget hard-stop rail, sensitive's
  uncapped-with-a-mandatory-stop-at-5 (sensitive now declares budget 5 and
  runs the same tripwires — David chose to include it explicitly), and
  internal's straight-to-David hard cap at 3 (internal now leashes to 6 under
  its strict rubric, David gating at 6). The `selfServe` and `escalateAt`
  tier properties are deleted. **The exception that skips the leash: a
  product decision.** A product-shaped blocker — the adjudicator's
  `escalate`, or the loop's own recognition that a finding is
  product-not-mechanical — goes to David immediately, at any round, and at
  tripwire 1 a product-shaped blocker routes to him instead of into the
  self-serve leash.
- **Why:** The old tier-2 shapes stopped the loop dead to wait for David even
  when the remaining findings were purely mechanical — the exact class of
  decision the Fable adjudicator was added to make. Two tiers of tripwire
  keep the judgment where it pays: Fable owns mechanical-convergence calls up
  to a bounded leash, David is consulted every three rounds past the budget
  with a fresh recommendation in hand rather than a bare "we're out of
  rounds", and product questions never wait for a round count at all. The
  leash replaces the 2x rail because "double the budget" measured nothing —
  three rounds is the cadence David actually wants to be consulted at.
- **Reference:** the `claude/two-tier-tripwire-fable-n0woib` PR (this
  change); `scripts/review-budget.mjs` (`LEASH`, `staged`, the tripwire
  refusal texts), `scripts/pr-ready.mjs` (`checkRail` → the David gate at
  merge time), `.claude/agents/review-loop-adjudicator.md` (gate dispatch =
  recommendation; sensitive rubric note; escalate-on-product mandatory).
- **Revisit if:** David gates fire so often that he is effectively back in
  every loop (the leash is too short for real convergence tails), or a
  measured loop shows Fable extending mechanically past round counts David
  would have stopped — either way the leash length and the gate cadence are
  his dials, not the loop's.

---

### 2026-08-21 · aihero.dev skill set reviewed — main flow declined, wayfinder deferred, three primitives vendored (PR #545)
- **Decision:** David reviewed Matt Pocock's aihero.dev skill set (25 skills,
  [mattpocock/skills](https://github.com/mattpocock/skills), MIT) end to end
  and settled four things at once: (1) the set's main flow (grill-with-docs →
  to-spec → to-tickets → implement → code-review) is **not adopted**; (2)
  **`/wayfinder` is deferred**, not rejected — see Revisit if; (3) exactly
  three primitives — `grilling`, `domain-modeling`, `prototype` — were
  vendored into `.claude/skills/` by **direct file copy, not the Claude Code
  plugin**, alongside repairing `grill-me`'s dangling `/grilling` delegation
  (open since PR #449); (4) `domain-modeling` is re-targeted at our canonical
  homes — terms to `glossary.md`, decisions to this log with
  **settled-by-David as the sole eligibility criterion** (upstream's
  three-gate test survives only as a proactive-offer heuristic that never
  vetoes) — and upstream's `CONTEXT.md` / `CONTEXT-MAP.md` / `docs/adr/*`
  ADR system is **never to be created** in this repo (deliberately
  nonexistent paths).
- **Why:** The main flow is a parallel, less-developed version of the ceremony
  already in place; adopting it would fork the source of truth and swap
  stronger controls (Codex convergence, readiness receipts, workstream
  tracking) for weaker equivalents. Wayfinder is the set's heaviest planning
  flow while this repo's recurring failure has been over-ceremony, not
  under-planning; its decision-map role is mostly covered by direction docs +
  workstream issues, and its sharpest reported failure upstream (verbose
  grilling causing decision fatigue) lands exactly on David's known pain
  point. File copy rather than the plugin because the plugin installs all 25
  skills read-only — including a `/handoff` that collides with this repo's
  own `/handoff`.
- **Reference:** PR #545 (workstream #544; harvest #546).
  `.claude/skills/VENDORED_SKILLS_NOTICE.md` carries per-file
  provenance and verbatim-vs-adapted status.
- **Revisit if:** A launch-readiness effort outgrows ordinary
  direction-doc-plus-conversation planning — that is the named trigger for
  reconsidering `/wayfinder`.

---

### 2026-08-20 · The review apparatus is cut back: internal tooling leaves the ceremony, the ledger and the self-refereeing tripwires are deleted, and an external judge decides every round
- **Decision:** David mandated a meta-review (issue #541) asking whether the
  review-loop apparatus was "building something great or just engineering
  massive delay." Measured from the GitHub record: **~70% of PRs merged in the
  preceding three weeks were process/meta, not product**, and the round-budget
  guard built to stop review churn had become the repo's single largest source
  of it. Ten changes were agreed item-by-item and shipped together:
  1. **Internal tooling is carved out of review loops entirely.** Guards,
     `scripts/`, skills, agent contracts, process docs and harvests get the
     automatic Codex pass, one triage, one-line declines, and no re-requested
     rounds. Enforced by deleting the `internal` tier: internal work declares
     no budget, and no budget already meant no `@codex review`.
  2. **The four self-refereeing tripwires are deleted** — criticality gate,
     finding-count trend, plan-growth tripwire, oscillation diagnosis.
  3. **The dispatch-law sections of `CLAUDE.md` are deleted** (~400 lines
     governing which judgements dispatch), now that the answer is uniform.
  4. **The loop ledger is deleted** — `loop-metrics.mjs` (split: its counting
     library survives as `review-counting.mjs`), `loop-report.mjs`,
     `check-loop-metrics.mjs`, their tests, the per-loop record store, the
     weekly flush and the blind sampling. Process-health numbers are now
     computed fresh from GitHub at `/maintenance`.
  5. **#537 (receipt durability) closed not-planned** — an open-set hardening
     war whose defended asset is a round counter.
  6. **The #532 budget-vs-merge-bar collision is fixed by the adjudicator**
     rather than a special case, and #532 closed.
  7. **No trial period** (David's call): the survivors are simply the standing
     process, and `/maintenance` surfaces the numbers so his keep-going call
     is informed.
  8. **`/document` is batched at `/maintenance`**, with a harvest-notes comment
     on the workstream issue at each close-out as the bridge; Type 1 (how we
     work) learnings stay immediate. Process PRs get no harvest.
  9. **`CLAUDE.md` cut from 2,435 lines to ~550** — every rule keeps its
     operative sentence and loses its history.
  10. **#514 closed not-planned** — a one-round-bounded counting race whose fix
      would drag every PR in the repo into the receipt system.
  Two changes David introduced during the review, both adopted over what was
  originally proposed: **the external adjudicator now runs after every round**,
  not only at the budget (the loop stops refereeing itself entirely); and **the
  adjudicator sizes its own extension** instead of a fixed 2-round ceiling,
  bounded by an outer rail at 2x the declared budget.
- **Why:** the churn's root cause was calibration, not any single script —
  internal tooling reviewed at product rigor, with every finding treated as
  fix-or-formally-decline. The judgment-shaped stopping devices had a measured
  record of **0-for-15**; pre-registered flip conditions were 6-for-6, and the
  fresh-context adjudicator 3-for-3, so the two devices that worked were kept
  and the ones that didn't were deleted along with their tests and their
  contract prose. `CLAUDE.md`'s justification layer was cut on the evidence
  that it does not bind: PR #488 ran 22 rounds with every essay loaded.
- **What is NOT in question:** Codex review of **product code** is David's
  safety net — he does not read diffs — and it is untouched.
- **Reference:** issue #541 (the mandate and the measurements), this PR.
- **Revisit if:** the `/maintenance` process-health numbers show meta share
  climbing back toward 40%, or a product loop is damaged by the reduced
  ceremony (a defect reaching `main` that a second round would have caught).
  The delete list from the #541 review's first report — which would also
  remove the budget guard, the merge receipt and the adjudicator — is on file
  as the next step if the remaining apparatus still costs more than it returns.
---

### 2026-08-20 · #532's merge-bar collision recurred a fourth and fifth time on PR #534 — the closed-adjudication fallback has a fixed baseline, and once its one-time slot is spent, a trailing commit outside its bookkeeping paths needs a fresh round or an exact-SHA reset
- **Decision:** no code change; recorded per #532's own "revisit if" (a fourth
  occurrence), which fired twice more in one PR. The two new occurrences
  surface a real gap in #539's closed-adjudication fallback
  (`checkAdjudicatedCodex` in `scripts/pr-ready.mjs`) that its own design
  didn't anticipate: the fallback's diff baseline
  (`record.sinceLastReview.head`) is fixed at whatever the PR's head was when
  the mechanical record was generated. The fallback's own bookkeeping-only-diff
  check does tolerate later commits confined to the terminal adjudication
  receipt and its cited record (that's how the fallback itself gets committed
  after the baseline) — but any branch movement *outside* those two paths,
  even movement required to resolve a real GitHub merge conflict, invalidates
  it for that PR **in practice**. The check itself is stateless and
  recomputes ancestry and the diff fresh on every call, so it isn't
  mechanically permanent — resetting the branch back to the exact
  post-adjudication, bookkeeping-only commit would make it valid again. But
  doing that means discarding whatever forced the movement in the first
  place, which usually isn't a real option (here, it would mean un-resolving
  a merge conflict that has to be resolved for the PR to be mergeable at
  all). And regenerating a *fresh* adjudication to cover new legitimate
  movement isn't available either: `review-budget.mjs`'s own rule ("a second
  adjudication extension is never valid") means there is no self-serve way to
  do that once one adjudication has been spent.
- **First new occurrence.** PR #534 (a `/document` harvest) had a spent
  self-serve adjudication (`ship-with-gaps-recorded`) satisfying the merge
  bar via the fallback. Resolving a real conflict against `main` (which had
  moved via #539, touching the same file #534 also edited) required merging
  `main` into #534's branch — moving the head past the adjudication's
  baseline. The fallback's own bookkeeping-only-diff check then correctly
  refused (real content, not just receipts/records, had changed since the
  baseline), and — because one adjudication was already spent — there was no
  self-serve recovery. This is a straightforward instance of #532's class,
  now escalating to David not because of the last round's own unreviewed fix
  commit (the original shape #532 documents) but because of a *required
  conflict resolution* landing on top of an already-spent adjudication. David
  authorized one fresh round.
- **Second new occurrence, smaller and more mechanical.** After that fresh
  round landed with real findings and all were fixed, one more trivial
  bookkeeping fix (correcting two numbers in an already-superseded historical
  record file) was pushed *after* the round had already been requested —
  landing one commit past what the live Codex pass actually covered.
  `pr-ready.mjs` correctly reported NOT READY, and this time the fallback
  could not help even in principle: its own kind-check requires the loop's
  *terminal* (highest-sequence) committed extension receipt to be an
  `adjudication` ship-verdict, and by then it was a `david`-kind grant. Once
  a `david` grant supersedes the one spent adjudication, the fallback is
  closed for the rest of that PR's life — every subsequent push, however
  small, needs either a full fresh round or the branch walked back to a
  commit a prior pass actually covered. **A plain revert commit cannot do
  that recovery**: `checkCodex`'s match is by commit *identity*
  (`sameCommit`, comparing SHAs), not tree-content equality, so a revert
  produces a new, uncited SHA that still fails the check. The only recovery
  is `git reset --hard <the exact previously-reviewed sha>` followed by
  `git push --force-with-lease` — verified working end-to-end on PR #534.
  David chose this over spending a sixth round, given the trivial (two
  cosmetic numbers in a superseded audit file) size of what was discarded.
- **Reference:** PR #534; the prior 2026-08-20 entry above (the third
  occurrence, on PR #531); issue #532 (updated with this as occurrences 4–5);
  `.agents/receipts/loop-extension-534-{1,2,3}.json` and
  `.agents/adjudications/534-{2,3}.json` for the concrete receipts/records.
- **Revisit if:** a sixth occurrence lands, or #532's design pass (still
  deferred) finally happens — at which point this entry and the two before
  it are the worked examples a designed receipt kind needs to satisfy.

---

### 2026-08-20 · The round-budget guard's durability check is deleted and rebuilt on the ref, not the working tree — and #532's merge-bar collision recurred a third time, resolved by the mechanism itself
- **Decision:** `scripts/review-budget.mjs` no longer reads the budget or
  extension receipts from the working tree at all. `readDurableJson`/
  `listDurable` read them **only** from `git show`/`git ls-tree` against the
  branch's remote-tracking ref. A budget or extension must now be committed
  **and pushed** before it grants anything — committing alone is no longer
  sufficient, which is a real behaviour change from #503's original design.
  Merged as PR #531 (`f09a17e1`).
- **Why:** the previous design (PR #503's `a19dc6a`, itself already a fix —
  see the *"durable" check that proves a proxy* entry in
  [`known-failure-patterns.md`](./known-failure-patterns.md)) read decisions
  off the working tree and then separately proved those bytes matched git.
  That proof was still a cache-coherence check one layer down from the
  deleted round tally, and every finding against it (5 of #526's 10) was a
  coherence failure — two reads that could disagree, the backing store
  mis-identified, an escaping error path, bytes not comparable under
  `core.autocrlf`, the budget left unchecked while extensions were checked.
  Same diagnosis as the round tally, same fix: read the authoritative copy,
  delete the reconciliation.
- **Known gaps shipped deliberately, tracked in issue #537, not fixed
  further.** `durableRef()` still infers durability from local git
  *configuration* rather than an externally-verified fact, and review found
  three independent counterexamples in one round: a remote with a local
  `pushurl` behind a normal-looking fetch URL, a local-path remote that reads
  as durable *after* its backing repo is deleted (backwards — nonexistence
  was coded as "never local" instead of "the local copy is gone"), and a
  remote name containing `/` breaking the naive parse. Three counterexamples
  to one predicate in one round, not three different predicates, is what
  stopped further patching — see *A predicate inferring an external property
  from local configuration accumulates exception clauses without bound* in
  `known-failure-patterns.md`. #537 also names the likely correct direction:
  prove durability from the GitHub snapshot this module already captures for
  round-counting, not from local git config at all. Still a net hardening —
  the code being replaced accepted a plain uncommitted `HEAD` with no
  adversarial setup required, which all three gaps need.
- **#532's merge-bar collision recurred a third time, and #532's own "revisit
  if" is now satisfied.** Merging #531 (needed to resolve a conflict against
  #539, which landed on `main` while #531 was blocked on an unrelated CI
  outage) moved its head commit past every existing Codex pass, while its
  round budget was already fully spent — the identical structural collision
  #532 describes, recurring for the third time on this same workstream.
  Resolved by running the mechanism as designed rather than routing around
  it: a fresh-context Fable adjudicator, fed only the mechanical record,
  returned `ship-with-gaps-recorded`; that verdict plus its record were
  committed as one bookkeeping-only commit, which #539's closed-adjudication
  fallback (merged the same day, coincidentally addressing exactly this
  class of collision) was able to verify satisfies the merge bar without a
  further round. **#532 itself is still open** — this was the trigger for
  its design pass, not the design pass. No receipt kind for "the merge gate
  required this pass" exists yet; the workaround each time has been a
  hand-authorized extension.
- **Reference:** PR #531 (merged `f09a17e1`, base `main` at `94edcb4a`),
  issues #526 (the 10 post-merge findings that started this), #537 (the two
  deferred durability gaps + the read-from-snapshot direction), #532 (the
  merge-bar collision, now on its third occurrence). `known-failure-patterns.md`'s
  *A "durable" or "committed" check that proves a proxy, not the property*
  (updated) and *A predicate inferring an external property from local
  configuration accumulates exception clauses without bound* (new).
- **Revisit if:** #537's durability gaps are exploited or nearly are (raise
  urgency on the snapshot-based redesign), or #532's design pass keeps being
  deferred past a fourth occurrence.

---

### 2026-08-19 · Review loops get a mechanical round budget, counted fresh from GitHub
- **Decision:** every review loop Claude Code drives declares a **round budget**
  before round 1 — 3 rounds for internal tooling/docs/guards, 5 for product
  code, uncapped-with-a-mandatory-🛑-at-5 for auth/payments/migrations — and
  `.claude/guard.sh` → `scripts/review-budget.mjs` **refuses the `@codex review`
  post itself** past it. The tier picks the number, so a loop cannot declare its
  own cap. **On the internal and product tiers only**, the refusal is released
  once by a fresh-context adjudication (a one-shot Fable subagent ruling on a
  script-generated record, verdict ∈ ship-with-gaps-recorded / split /
  continue +N≤2 / escalate), and after that only by David. **The sensitive
  tier has no self-serve stage at all** — `TIERS.sensitive.selfServe` is
  `false`, so its mandatory stop at 5 escalates directly to David. **No second
  self-serve extension, ever.**
- **Why a check and not more contract prose:** PR #488 ran 22 rounds on a
  ~10-line change. Every round was locally rational — real findings, correct
  fixes — and no event ever put the *aggregate* in front of anyone. The
  judgment-shaped stopping devices already in the contract (criticality gate,
  count trend, growth tripwire, oscillation diagnosis) went **0-for-15** there;
  the two stops that did happen were both a **pre-registered flip condition
  colliding with an event**, 2-for-2. Per the standing rule that a discipline
  broken twice becomes a check, the stopping rule moved onto the action path.
- **The result reproduced live, on the PR that built it.** #503's own loop spent
  every stage of its escalation path in order — budget (rounds 1–3), tripwire 1's
  adjudication (round 4), David's authorization (round 5), then a merge-bar head
  pass and a second David authorization. Each escalation was **forced by the
  guard rather than chosen**. Its four pre-registered flip conditions went
  4-for-4; nothing judgment-shaped stopped it at any point.
- **Sub-decision — rounds are counted fresh, never stored.** The first
  implementation kept a committed tally the guard incremented. It was deleted in
  `0cd6f3c` after round 3 returned 12 findings, 6 against the tally's repair
  machinery: the tally was a cache of state GitHub already holds, so every
  failure was a cache-coherence failure. A round is now a completed reviewer
  pass (the loop-metrics script's `reviewerPasses()`) plus at most one pending
  request, read from a validated snapshot at decision time. Consequences that
  fall out of this and are load-bearing: the gate reads `delivered` and only
  when `pending === 0`, so **a retry of a stalled round is not a new round**;
  and the trigger may only be posted as an **issue comment**, because review
  threads and review bodies are surfaces the pending count cannot see.
  Committed receipts are kept for **decisions** (the budget declaration, the
  extension grants) and not for evidence — "no second self-serve extension"
  has to survive the container or tripwire 2 never fires.
- **Authorship of a David-authorization receipt is deliberately not verified,**
  and the module header says so. Fabrication is a *different failure class* from
  the one being closed (a loop that never notices its own length), and a guard
  that pretends to defend against its own author is a false assurance. The
  control is that receipts are committed, reviewed, and read back in the weekly
  digest.
- **Known residuals, both real:** (1) an automatic Codex review — triggered by
  opening a non-draft PR or marking a draft ready, lifecycle calls the hook
  never sees — can be in flight while `pending` reads 0, bounded at one round of
  overshoot (**issue #514**; the honest fix reaches every PR in the repo). (2)
  **The merge bar can require a pass the round budget has no room for**, and the
  mechanism has no receipt kind for it — this collided twice on #503 and each
  time had to be recorded as an inflated grant with the arithmetic spelled out
  in the receipt's `context`. Exempting merge-bar passes from the count was
  rejected: changing the counting rule mid-loop in the loop's own favour is the
  self-excusing shape the module exists to prevent. Filed as **issue #532**.
- **Reference:** PR #503 (merged `7c56add`), issue #501,
  `scripts/review-budget.mjs`, `scripts/review-loop-record.mjs`,
  `.claude/agents/review-loop-adjudicator.md`, `.agents/receipts/README.md`.
  The contract is [`CLAUDE.md`](../../CLAUDE.md)'s *Every review loop declares a
  round budget*; [`working-modes.md`](./working-modes.md#review-loops-need-a-stopping-rule-not-just-a-convergence-target)
  carries the pointer and still governs everything *inside* a budget.
- **Revisit if:** the guard's fail-closed refusals turn out to block legitimate
  rounds more often than they catch runaway ones (expect some in its first weeks
  — those are flip-condition-1 fixes, not crises), or if the merge-bar collision
  (#532) recurs, since two occurrences already made it a design gap rather than
  a per-loop receipt note.

### 2026-08-18 · The proposed cost reaches `checkBudget` as a thunk, always
- **Decision:** every `checkBudget` call passes its proposed cost as a function,
  never a resolved value — enforced by `scripts/check-budget-gate-thunk.mjs` in
  CI, not by care.
- **Why:** `checkBudget` returns the admin exemption *before* it resolves the
  proposed cost. JavaScript evaluates arguments before entering the function, so
  a caller that resolves eagerly throws that ordering away: a failing cost lookup
  denies an exempt admin who never needed it. **This defect occurred twice** —
  PR #474 round 4 found it and introduced the thunk overload; PR #498 round 3
  found it reintroduced, directly beneath the comment describing it. A rule
  broken twice becomes a machine.
- **Why the rule is bright-line rather than "no `await` in the argument":** the
  second instance passed `estimated.total`, an innocuous property access on a
  value resolved fallibly one line earlier. Telling a safe value from a fallible
  one at the call site needs dataflow analysis; requiring the thunk
  unconditionally needs none, and costs a genuinely-cheap caller one arrow. It is
  also the stronger invariant — an exempt admin never pays for the lookup at all.
- **Residual, stated in the guard's header:** a thunk that closes over an
  already-resolved fallible value satisfies it. `videos.ts` is deliberately that
  shape, safe only because its value cannot fail.
- **Reference:** PR #498, `scripts/check-budget-gate-thunk.mjs`,
  `artifacts/api-server/src/lib/budgetGate.ts`.
- **Revisit if:** `checkBudget` stops resolving the exemption ahead of the cost,
  which is the property the whole rule rests on.

### 2026-08-18 · An unknown cost figure is skipped and counted, never fabricated
- **Decision:** where a writer cannot obtain the figure a generation was gated
  on, it writes **no** ledger row and increments `ledger_write_failures`. It does
  not substitute a hardcoded constant.
- **Why:** a fabricated figure and the lost-write counter assert contradictory
  things about the same job — the ledger claims a cost that was invented while
  the counter says the figure was lost — and an operator reading both gets a
  number with no provenance. Silence plus a signal is honest; a plausible wrong
  number is not. A row recording a **zero** is the worst of the three: it exists,
  passes every guard, contributes nothing to the enforcement SUM, and therefore
  hides itself.
- **Also settled:** each counter increment corresponds to exactly one row
  actually omitted or one insert that actually failed. Counting speculatively —
  before the provider call, or in addition to the writer that will count it —
  produces a false alarm on a key whose own description says non-zero warrants
  investigation.
- **Known exception, not yet closed (PR #509 round 1).** The converse does not
  hold everywhere: `recordStage2Cost` calls `loadEngine` *before* its own `try`,
  so a database failure there propagates to the outer pipeline catch and the
  stage is marked failed having called neither `recordCost` nor
  `noteLedgerWriteFailure`. A paid generation is omitted **and uncounted** on
  that path. Read "every omitted row is counted" as the intended invariant with
  one live gap, not as a description of current behavior.
- **Reference:** PR #498 (rounds 4–5), `videoPipelineRunner.recordStage1Cost` /
  `recordStage3Cost`, `budgetGate.noteLedgerWriteFailure`.
- **Revisit if:** a defensible floor becomes available for these stages — the
  reasoning is the same as the unreadable-`engines` decision below.

### 2026-08-18 · Over-counting spend is preferable to under-counting it
- **Decision:** when a spend-accounting bug can only be resolved in one
  direction under time pressure, prefer the one that over-counts. Applied
  concretely: the stage-1 PuLID double charge (#507) was left in place rather
  than removed mid-review.
- **Why:** the two errors are not symmetric. Over-counting denies a user
  **earlier** than they should be denied — visible, annoying, and safe.
  Under-counting denies them **later**, which is the ceiling silently ceasing to
  bind, and is the failure this whole workstream exists to close. Removing the
  duplicate write looked like a clean fix and created exactly that: PuLID throws
  before its own `recordCost` on a face-detection failure, so the writer being
  removed was the *only* one covering that path, and repeated retries would have
  spent real money against a total that never moved.
- **Also settled:** a pre-existing defect discovered mid-review is not
  automatically in scope for the release that found it. #507 carries the
  constraint that makes it non-trivial so the next attempt starts informed.
- **Reference:** PR #498 round 4, issue #507, David's call 2026-08-17.
- **Revisit if:** a fix covers the failed-invocation path explicitly — that is
  the whole difficulty, not the duplication itself.

### 2026-08-17 · The bash guard refuses curl and wget outright, and ships with its gaps written down
- **Supersedes in part:** the 2026-08-05 entry below, which narrowed the guard
  to *"make the lease mandatory"* and called that its only real job. That
  framing is no longer complete: the guard now has a **second** independent
  responsibility, refusing fetchers, added for a different reason — a silent
  failure mode, not a destructive one. Everything else in that entry stands,
  including its reasoning about why the lease scope stayed narrow.
- **Neither job has a server-side backstop, and an earlier version of this
  entry claimed the lease rule did.** GitHub's ruleset protects **`main`**; it
  does not target `claude/*` or `plan-review/*`, which is the scope the lease
  mandate actually governs. So on the branches that rule is *for*, the hook is
  the only line — not the third one. The correction matters because the false
  version invited exactly the wrong inference: that the lease rule could afford
  gaps the fetcher rule could not, when in fact both fail the same way and
  differ only in *how* (recoverable-but-destructive versus silent). The
  "third line of defence" framing is true of protecting `main` and false of the
  job this hook mostly does. (Codex, #499 round 3.)
- **Decision:** `scripts/guard-decision.mjs` refuses the `curl` and `wget`
  programs entirely, with **no exception for any argument shape** — not even
  the agent proxy's own `__agentproxy/status` probe. It judges the *resolved
  program* and nothing else. The PR shipped with six known under-blocking gaps
  and one over-block **documented in the module header rather than closed**,
  each with a measured reproduction and the fix it would need.
- **Scoped to the `node` path, which the title above does not say and should be
  read as saying.** `.claude/guard.sh` runs `guard-decision.mjs` only when
  `node` is present; without it the wrapper falls back to a regex scan with no
  fetcher alternative, and a `curl` payload exits 0. Measured by hiding `node`
  from `PATH` and running the real hook. Left open deliberately — closing it is
  a behavioral change, and the PR that found it is a documentation harvest —
  but recorded here and in both guard headers, because an unqualified
  "refuses curl and wget outright" is the false assurance this decision is
  otherwise about avoiding. (Codex, #499 round 3.)
- **Why:** the first four revisions tried to decide whether a given invocation
  would actually reach `api.github.com`, so unrelated fetches stayed available.
  That is not a converging problem — doing it correctly means reimplementing
  curl's and wget's argument grammars, and review found real defects in the
  judgement four rounds running, in five different sub-languages of those
  tools. The single allowlisted exception fared no better: three findings
  against it in one round, one of them a `.curlrc` reached via `$CURL_HOME`,
  which adds requests that never appear in argv and so cannot be caught by
  inspecting arguments at all. Refusing the whole program is the only version
  complete by construction. **Shipping with gaps was David's explicit call**
  after 17 rounds: the guard's real job is stopping an accidental silent
  CI-wait loop, which it does; the residual gaps all require deliberately
  unusual invocations, and there is no adversary in this container.
- **What it costs:** ad-hoc one-off fetches, including the proxy probe. That
  fails **loudly** with an explanatory message, which is the opposite of the
  silent 403-inside-a-pipeline failure the rule exists to prevent. Scripts that
  run curl internally are unaffected — the hook sees the command line typed at
  it, not a script's contents.
- **Reference:** PR #488 (merged `f8428770`), 22 review rounds. The module
  header carries the gap register; the abandoned-enumeration pattern is in
  [`known-failure-patterns.md`](./known-failure-patterns.md#one-example-bug-fixes),
  and the transport facts behind the rule are in
  [`.agents/memory/github-rest-api-blocked-from-bash.md`](../../.agents/memory/github-rest-api-blocked-from-bash.md).
- **Revisit if:** an ad-hoc fetch becomes routine rather than exceptional, or
  the container's proxy stops intercepting `api.github.com` — the silent-403
  failure is the entire premise, and without it the trade changes.

### 2026-08-16 · The eval dashboard gets its own manual chapter, not a section inside an existing one
- **Decision:** The render-quality eval dashboard gets **Manual chapter 13**.
  Rejected: a section inside chapter 5 (visual pipeline), and expanding the
  one-clause mention it already has in chapter 11's *Watching the machinery*.
- **Why:** eval is a distinct workflow with its own vocabulary — a golden fact
  set, cost-confirmed runs, per-render rating, run-vs-run comparison — and
  enough substance to fill the chapter template rather than a paragraph. The
  rejected options each bury an admin-facing workflow somewhere a reader
  wouldn't look for *"what is this screen?"*: chapter 5 is about the pipeline
  that produces renders, not about the instrument that scores them, and
  chapter 11 is a map that links out rather than a place for depth.
- **What it costs, which is more than writing:** the four-representation gate
  shipped in PR #472 now enforces chapter numbering, so a 13th chapter also
  flips chapter 12 from *must have no `**Next:**` footer* (it is currently
  last) to *must have one pointing at 13* — alongside the filename prefix, the
  `# Chapter 13 · Title` heading and the README's Contents row, all of which
  must agree in the same commit or the Build job fails. It also needs
  `helpMap.ts` repointed from chapter 5, and probably a `docs/ai-context/`
  spec for eval to link into, since none exists (the manual charter's
  link-don't-fork rule).
- **Reference:** #480 (the workstream, carrying the full constraint list),
  raised as an open product question by the PR #472 harvest (#476).
- **Revisit if:** eval turns out to hold less durable truth than expected once
  someone reads the subsystem — the manual's no-empty-chapters bar wins over
  this decision, and "it's a section after all" is a legitimate finding to
  bring back rather than pad around.
### 2026-08-16 · The claude.ai "Create PRs automatically" and "Autofix pull requests" toggles stay OFF
- **Decision:** Both account-level Claude Code settings (claude.ai → Settings →
  Claude Code → Pull requests) stay **off**. Branch prefix stays `claude`,
  which already matches the `claude/*` convention the guard and branch rules
  assume. Not revisited on discovery — only on the trigger below.
- **Why — "Create pull requests automatically":** it automates something the
  agent already does under a standing rule, while removing the two things that
  carry the value. **Timing:** it fires on *push*, not on *done*, and the
  agent commits in verified slices — so a PR would open mid-build and Codex,
  which auto-reviews every non-draft PR on open, would spend rounds on
  half-finished diffs (the loop cost the criticality gate and stopping rules
  exist to contain). **Body:** an auto-opened PR carries no `Workstream: #N`
  line (parsed by `/status` and `/status-all`), no
  [review oracle](../engineering/code-review.md#the-review-oracle-the-pr-body),
  no post-merge verification section, no checklist. **Branches that must not
  get a PR:** `plan-review/<slug>-combined` deliberately has none, and
  `plan-review/<slug>` needs the loop's own `[PLAN REVIEW]` title and template.
- **Why — "Autofix pull requests":** it collides with the standing
  `subscribe_pr_activity` + `pr-watch` discipline, and does so **silently**.
  Per the subscription tool's own contract, when a PR Steward is already
  watching a PR the agent's subscribe call still *succeeds* while its session
  receives no events — so the agent would believe it was watching while a cold
  agent handled the loop. Cold is the defect: a review loop is stateful (round
  number, cumulative-diff rule, prior declines, finding-count trend, the
  plan-growth tripwire, the criticality gate), and a steward re-establishes
  none of it per event. This is the same trade already rejected in
  [`CLAUDE.md`](../../CLAUDE.md) when delegating the watch to a cheaper
  subagent was considered — except imposed invisibly. Also, "may post comments
  on your behalf" puts comments in David's name outside the attribution and
  review-bar discipline.
- **The gap it would have covered is REAL and has no automatic mitigation** — a
  first draft of this entry claimed the bounded self-check-in contract already
  covered it, which is false and was caught in review on PR #481. A session
  that is archived or dies takes its subscription with it, leaving an open PR
  unwatched (not hypothetical: PR #458 merged with a round outstanding, and 7
  findings landed 47 seconds later). The check-in contract **cannot** be the
  backup, because it schedules session-bound `send_later` one-shots and the
  platform auto-disables a trigger whose bound session is gone
  (`auto_disabled_session_gone` — see [`CLAUDE.md`](../../CLAUDE.md) →
  *Scheduled self-check-ins* → *Permissions*, the same section that documents
  the behavior). The check-in covers "a live session's PR goes quiet"; it
  covers nothing once the session itself is gone. **Recovery from that state
  is manual:** David notices, or `/status-all` surfaces the stalled workstream,
  and a new session re-subscribes. So this decision knowingly accepts an
  unmitigated rare gap.
- **Why the trade is worth taking — two verified bug reports, not just the
  collision argument.** The original reasoning treated the steward's precedence
  (does it claim every PR, or only ones with no live subscriber?) as the
  decisive unknown, and an A/B trial was offered and declined on cost/benefit.
  Research settled it a different way: precedence is undocumented, but two
  reports on `anthropics/claude-code` describe failures that match this repo's
  exact configuration and were verified by reading the issues directly (both
  closed, so treat them as reports rather than vendor-confirmed behavior):
  - **[#62977](https://github.com/anthropics/claude-code/issues/62977)** (closed
    as duplicate) — on Claude Code on the web, with a PR subscribed via
    `subscribe_pr_activity` **and the Autofix setting ON**, sessions stop
    receiving **bot-authored** review events, naming
    `chatgpt-codex-connector[bot]` explicitly. Human comments and CI events
    still arrive; bot reviews are silently dropped. Since Codex *is* the review
    signal in this repo, enabling Autofix plausibly blinds the loop to the only
    reviewer that matters — and note this is a property of the **setting being
    on**, not of a steward claiming a PR, so it is not avoidable by winning the
    precedence question.
  - **[#65488](https://github.com/anthropics/claude-code/issues/65488)** (closed
    as not planned) — Autofix monitoring subscribes only to the **first** PR
    created in a session; later same-session PRs receive no review-comment or
    CI events. This repo routinely opens several PRs from one session (#469,
    #470, #471 and #481 all came from a single session), so most PRs would go
    unmonitored.
  Together these make Autofix strictly worse than the status quo for this
  workflow: it would degrade the common case (live review loops) via a
  documented regression while covering the rare case unreliably. The
  collision/cold-watcher argument above stands, but it is no longer what the
  decision rests on.
- **Reference:** `CLAUDE.md` → *Always open a PR when work is done*, *Watching
  the PRs I open*; the `pr-watch` skill; this decision was taken in the
  session that shipped PR #471, and refined by the review on PR #481.
- **Revisit if:** [#62977](https://github.com/anthropics/claude-code/issues/62977)
  is fixed (bot-authored review events delivered to subscribed sessions with
  Autofix on) **and**
  [#65488](https://github.com/anthropics/claude-code/issues/65488) is fixed
  (all session-created PRs monitored, not just the first) — those are the two
  concrete blockers, and both are checkable rather than judgement calls. A PR
  actually going unwatched because its session ended is the other trigger: a
  demonstrated incident, not a calendar date. Documented steward precedence
  favouring live subscribers would remove the collision argument but **not**
  the #62977 problem, so it is no longer sufficient on its own.

---
### 2026-08-16 · An unresolvable generation cost degrades to a defensible estimate, but an unreadable authoritative source denies
- **Decision:** The generation spend gate runs on every generation. When the fal
  price cannot be resolved, the call site degrades to the engine's configured
  estimate and **still** calls `checkBudget`; it never skips the check. But when
  the *authoritative source for that estimate* — the persisted `engines` row —
  cannot be read, the gate **denies** (`BudgetGateError`) rather than
  substituting the code catalogue's seeded value.
- **Why:** The two cases look alike ("we cannot determine the true cost") and
  were deliberately split. A pricing miss still leaves a defensible,
  model-specific figure available: the operator-configured estimate for that
  exact engine — from the persisted row where one has a **usable** figure, and
  **falling back to the code catalogue's entry for that same model whenever it
  does not**: no row for that model (which happens legitimately), or a row whose
  cost is null or non-numeric, both of which `costOrNull` sends down the same
  path. An unreadable `engines` table leaves nothing
  defensible — if you
  could not read the persisted values, no number derived from the catalogue is
  provably above them, so a $0.04 seed can silently displace an admin-set $0.08
  and let a call through. "Fall back to something that cannot undercut" was
  considered and is **not achievable** in that branch, which is what makes
  denying the only sound option rather than merely the more cautious one. The
  failure modes are also uncorrelated: an `engines` read can fail transiently or
  by table-scoped permissions while `checkBudget`'s own queries still succeed,
  so "the database is broken anyway, checkBudget will fail too" was an assumption
  that did not hold.
- **Also settled:** a deliberate `0` cost is honored rather than overridden — the
  admin validator accepts any non-negative value, so a waived or promotional
  engine is real configuration, not a missing value.
- **Reference:** PR #474 (rounds 2–3), `artifacts/api-server/src/lib/aiMemePipeline.ts`,
  [`security-model.md`](./security-model.md)'s generation-spend section.
- **Revisit if:** the estimate/deny split proves confusing in practice, or if a
  future change makes a provably-conservative floor available in the unreadable
  branch (which would make degrading defensible there too).

- **Superseded in part (2026-11-14):** there is no `engines` table, so the "unreadable persisted row" case no longer exists; an engine's estimate is its code definition's. See [The stored AI settings and the engines table are deleted](#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values).
### 2026-08-16 · Unpriced generations will be recorded to the cost ledger behind an `is_estimated` flag
- **Decision:** `user_generation_costs` gets an `is_estimated` column, and a
  generation whose price could not be resolved is recorded with the gating
  estimate, flagged. Ships as its own migration PR, sequenced after PR #474.
- **Why:** On both synchronous paths (image and video) `recordCost` is guarded on a real
  price, so an unpriced generation is not recorded at all. Across a sustained
  pricing outage recorded spend stops growing, which means the restored ceiling
  is measured against a stale total and a user under their limit can keep
  generating indefinitely — the gap PR #474 closes per-request but not
  cumulatively. Two alternatives were put to David with their ramifications and
  rejected: recording estimates into the existing columns with no flag (cheaper,
  no migration, but `unit_price_at_creation` and `pricing_fetched_at` would
  carry synthetic values and cost reporting would permanently lose the
  measured-vs-estimated distinction), and leaving it (free now, window stays
  open). Pre-launch is when a schema change is cheapest.
- **Correction, found in review of the harvest that recorded this (PR #477):**
  the decision was taken on the belief that the ledger held measured prices
  only, and **it does not** — the async video pipeline already writes
  operator-configured figures for some of its stages, indistinguishably. The
  per-writer detail lives in
  [`deferred-work.md`](../engineering/deferred-work.md) and is deliberately not
  repeated here; it was restated in several docs and corrected three times in
  one review, which is what a fact with no single home does. So the rejected
  "no flag" option was
  not a choice between clean data and dirty data — the video path had *already*
  made that choice implicitly, and the flag's real value is larger than the
  decision assumed: it retires an existing ambiguity rather than only preventing
  a new one. The decision stands; its scope grows. Implementation must cover the
  video-pipeline writers and take an explicit position on historical rows rather
  than defaulting them to `false`.
- **Reference:** PR #474's "known residual"; David's call, 2026-08-16; scope
  correction from PR #477 round 1.
- **Revisit if:** the three ledger consumers (`checkBudget`, the user
  monthly-spend endpoint, the admin per-user spend panel) need estimates
  *excluded* rather than labelled — an open product question at the time of the
  decision, to be settled when the migration ships.

### 2026-08-16 · A `docs/` → code generator puts its freshness gate in the always-on Build job, never in a test suite
- **Decision:** The admin help system renders `docs/manual/` in-app from a
  **committed generated artifact** (`artifacts/overhype-me/src/generated/help/`,
  built by `artifacts/overhype-me/scripts/generate-help-content.ts`) — the
  `generate:field-docs`
  shape, but with the **direction inverted**: source in `docs/`, artifact in
  code. Because of that inversion its drift check runs as a step in the
  **always-on Build job**, not in Frontend Test. Generation also **fails
  loudly** rather than emitting a plausible-but-wrong artifact: on disk/table
  disagreement, on chapter-number disagreement across any of its four
  representations, on an unclassifiable link or a `#fragment` that doesn't
  resolve **in its rendered destination**, on markdown outside the declared
  vocabulary, and on anything executable in the output.
- **Why:** `scripts/classify-ci-paths.mjs` classifies `docs/**` as **inert**,
  so a chapter-only PR skips Test, Frontend Test and E2E Smoke entirely. A
  staleness assertion living in the frontend suite would therefore never run on
  the exact change that can invalidate the artifact — the gate would be
  structurally incapable of firing when it mattered, while looking fully wired
  up.
- **The general rule has two answers, not one — pick by where the check must
  live.** When a generated artifact's source or output sits under an inert
  path, either (a) **move the gate to the always-on Build job**, or (b) **make
  that specific path non-inert** so the heavy suite runs. This repo already
  does both, deliberately: `isInertPath()` carries an explicit
  `docs/ADMIN_FIELD_REFERENCE.md → false` exception precisely so
  `fieldDocs.test.ts` (Frontend Test) keeps asserting byte-parity against it.
  The deciding question is what form the check takes — a **script** you can run
  as a Build step chooses (a), a **vitest assertion** that has to run inside a
  suite chooses (b). Help content is a `--check` script, so it took (a);
  the field reference is a parity test, so it took (b). Reading "all of
  `docs/**` is inert" as a blanket fact — as the first version of this entry
  did — would send a future gate to the wrong job.
- **Also settled here:** the README renders at `/admin/help` (so every
  intra-Manual link has a rendered destination, and fragments validate against
  that destination rather than the source file), but is **not** search-indexed
  — David, 2026-08-16: *"Ignore the readme."* Accepted cost: readable in-app,
  not findable by search; the benefit is that every search result names a
  chapter and a section with no exceptions.
- **Reference:** PR #472 (plan-review PR #464, workstream #463).
  [`admin-console.md`](./admin-console.md) holds the subsystem shape;
  [`docs/manual/README.md`](../manual/README.md) tells chapter authors what the
  gates mean for them.
- **Revisit if:** `classify-ci-paths.mjs` stops treating `docs/**` as inert, or
  a second docs→code generator appears and the placement rule is worth
  extracting rather than repeating.

### 2026-08-16 · Client-side routing is not a confidentiality boundary — "admin-only reading" was withdrawn as unenforceable
- **Decision:** The admin help system makes **no claim** that the Manual's prose
  is confidential to admins. The plan originally asserted admin-only *reading*;
  that claim was withdrawn during plan review rather than implemented, and
  replaced with an **input-boundary invariant**: the generator reads only
  `docs/manual/`, which is already public in a public repo, so the exposure
  delta is exactly zero.
- **Why:** the content ships as a static chunk, and a static asset is served
  **before** any client-side role check runs. `AdminLayout`'s gate controls what
  the *console renders*, not what the CDN hands out — so no amount of routing
  work could have made the claim true. The honest fix was to stop claiming it
  and to constrain the **input** instead: if nothing non-public can enter the
  generator, nothing non-public can reach a publicly-fetchable asset,
  regardless of who can reach the URL.
- **The generalizing form:** for any client-rendered surface, ask *"is this
  content confidential, or merely inconvenient to find?"* Only a server-side
  boundary answers the first. A privilege gate in the client is a **navigation**
  control, and treating it as an access control is how a false confidentiality
  claim gets written into a plan and then into a doc.
- **Reference:** PR #472 settled decision 11; plan-review PR #464.
  [`security-model.md`](./security-model.md) is the deep doc for the real
  boundaries.
- **Revisit if:** the Manual ever needs to hold something genuinely non-public,
  in which case it needs a server-side surface — not a client-side gate.

### 2026-08-15 · Scheduled self-check-ins return under a bounded contract, scoped to the behavior rather than a tool name
- **Decision:** The 2026-07-07 blanket ban on background self-check-ins is
  replaced by a bounded contract. **Scope: a timer or trigger the agent
  arms** — externally delivered events (GitHub webhooks, task notifications)
  are explicitly excluded, since they carry none of these requirements and
  the standing PR-watch workflow requires processing them. Scheduling is
  allowed **only** against a named external state that won't reliably wake
  the agent (CI that may never report success, a PR gone quiet before merge,
  a long Replit operation), and every scheduled check-in carries four things:
  a named condition, a cadence matched to that condition, an exit condition,
  and **two caps — 3 consecutive no-op wakes, and 6 wakes or 24 hours in
  total.** The second exists because the first doesn't bound a *churn* loop:
  when the watched state keeps changing without becoming terminal, no wake is
  a no-op and the consecutive counter never trips. Hitting either cap means
  disarm and report. A no-change wake is silent, **except a terminal one** —
  when a wake both changes nothing and trips a cap, the report wins over the
  silence rule. **Self-wake cost is currently unmeasured** (see the honest-gap
  note below). A recurring "poll for work" heartbeat remains forbidden, and a
  **Codex security-review bounce is not a qualifying case** — it says nothing
  about code-review availability, so the response is to request the code
  review, per
  [`code-review.md`](../engineering/code-review.md#codex-has-two-usage-limits--a-security-review-bounce-is-not-a-code-review-outage).
- **Why now:** David's diagnosis on revisiting the ban — that the original
  token burn was poor loop tracking and scoping rather than check-ins as
  such — holds up against the record. The canonical burn case (PR #333: six
  rounds and a 660-line plan for two markdown files) had nothing to do with
  check-ins, and the loop ledger, stopping rules, criticality gate and
  ceremony tiering that now catch that class all postdate the ban. **What
  made it newly necessary rather than merely affordable** is the same-day
  close-out change: with the merge click no longer David's, he is no longer
  looking at PRs as a matter of course, so a PR that goes quiet has nobody
  watching it. The live example arrived during the change itself — PR #458
  was merged with a review round outstanding and 7 findings landed 47 seconds
  later, with nothing watching for them. (An earlier draft cited a Codex
  usage-limit bounce as the example; that is void — a security-review bounce
  says nothing about code-review availability and calls for a request, not a
  scheduled wake.)
- **Why the rule is keyed to behavior, not to a tool:** David reported the
  agent applying the ban inconsistently — binding in some contexts, ignored
  in others. The cause was structural, not judgment: the old rule named
  `send_later` and the PR-watching context, while the capability exists
  behind at least four doors (`send_later`, `create_trigger`,
  `ScheduleWakeup`, `/loop`). A rule keyed to one tool name is silently
  inapplicable whenever a different door is used. The replacement governs
  **any timer or trigger the agent arms**, across all four doors — but *not*
  externally delivered events, which an over-broad first draft ("any
  mechanism that starts a future turn without David typing") wrongly swept in.
- **What the ban was actually protecting, and what replaces it:** the wake →
  find nothing → re-arm → repeat loop, where each wake pays a full context
  read. The ledger doesn't measure that, so the caps are the specific
  substitute — the part to keep even if the rest is later loosened.
- **Honest gap: self-wake cost is not measured.** An earlier draft of this
  entry claimed self-wakes are counted in the loop ledger. They are not:
  the loop-metrics script persists eight GitHub-derived mechanical fields with no
  wake count, and the loop-report digest derives cost from review interval and
  preflight time only. Closing the gap needs a new persisted field plus a
  reporting path. Until then "is this worth it" is a judgement on
  recollection, and this decision should not be revisited on the strength of
  counts that don't exist.
- **Superseded sub-decision (2026-08-16): the allowlist does not govern these
  prompts, and `send_later` one-shots are the only trigger tool autonomous
  sessions may use.** This entry originally recorded allowlisting all five
  trigger tools with a "volatile UUID prefix" fragility note. That theory was
  refuted empirically (Overhypeme issue #468): a fresh session's
  `create_trigger` prompted under a tool name exactly matching an allow rule;
  PR #469 (re-pointed entries) changed nothing, and PR #470 (`autoMode.allow`)
  was closed unmerged because the official auto-mode docs say the classifier
  deliberately ignores both repo-resident `autoMode` keys and, per
  anthropics/claude-code#38834 (closed, not planned), does not honor allow
  rules for MCP mutations in auto mode. The standing rule now lives in
  `CLAUDE.md` → *Scheduled self-check-ins* → *Permissions*: schedule with
  `send_later` exclusively; never create/update/delete triggers (one-shots
  self-disable after firing, and the platform auto-disables triggers whose
  session is gone, so skipped cleanup costs at most one no-op wake).
- **Explicitly NOT authorized by this:** scheduling `/maintenance`. A weekly
  ritual is a heartbeat, not a wait on external state. Automating it stays a
  separate decision, which David's one-shot ~4-week reminder (around
  2026-08-19) exists to revisit.
- **Reference:** `CLAUDE.md` → *Scheduled self-check-ins*; the `pr-watch` and
  `plan-review-loop` skills.
- **Revisit if:** caps are observed being hit routinely (the condition being
  waited on is the wrong one) — observed, not counted, per the honest gap
  above — or if
  check-ins reappear as a measurable share of token spend.

---

### 2026-08-15 · The session model is a constant (Opus); tier changes route to subagents instead of asking David to switch
- **Decision:** Three changes, superseding the model-switching half of the
  2026-07-24 entry below:
  1. **`.claude/settings.json` default model → `opus`** (was `opusplan`).
     The **web/builder** session — pre-plan conversation, planning, the
     plan-review loop, building, PR-watching, ops — starts and stays on
     Opus. **Scoped deliberately:** an in-Repl session is pinned to
     `sonnet` by a gitignored `settings.local.json` that outranks the
     project file (see
     [`replit-environment.md`](./replit-environment.md)), and a session
     still running under the old `opusplan` value keeps it until restart.
     Both stay as they are; the contract's response is to verify the tier
     actually in play before Opus-reserved work rather than inferring it
     from the settings file.
  2. **The Sonnet gate on PR-watching is retired.** Claude subscribes to a PR
     it opens immediately, on whatever tier the session is on, for
     implementation and `[PLAN REVIEW]` PRs alike. Claude no longer asks for a
     model switch **in any direction — with one narrow exception**: when a
     session is genuinely below Opus (an in-Repl session, or one still on
     `opusplan` until restart) and the work itself is Opus-reserved
     (migration, Tier B fix, security review, dev-infra), routing a
     *judgement* to a subagent does not satisfy the reservation, so Claude
     says so and asks David to run that work from an Opus session. The
     retired asks were about Claude's convenience; this one is about work the
     contract reserves, which is why it survives.
  3. **Cheaper and stronger tiers are reached by subagent routing only.**
     Sonnet downward for stateless, bounded work (documentation **drafting
     from an already-complete handoff**, codebase Q&A, mechanical multi-file
     edits from an approved plan, bounded research sweeps); Fable and Opus
     upward as already practised. Every dispatch is announced, in both
     directions. **A `/document` harvest is explicitly NOT routable** — its
     first source is the build session's own decisions, which a subagent does
     not inherit; only the judgement of whether to run one is bounded enough
     to route. An earlier draft of this line said "documentation passes",
     which would have sent the harvest to a cold worker.
- **Why:** David reported the switch-ask was "a real blocker," and it was
  structural rather than occasional: the contract carried asks pointing *both*
  ways — up to Opus for planning (because `opusplan` only covers plan-mode
  turns, missing the pre-plan conversation and the whole plan-review loop) and
  down to Sonnet before watching a PR. Each landed exactly where work should
  have flowed. The downward one directly contradicted the same-day SOW-gate
  decision above: David's scope approval is what authorizes an autonomous run,
  and the first thing that run did was stop and block on a model switch. The
  gate also only ever protected **cost, never safety** — and the safety
  argument now runs the other way, since the post-round adjudication moved the
  loop's real judgment (continue/stop, declines, tripwires) onto Claude.
- **Considered and rejected — delegating PR-watching to a Sonnet subagent.**
  This was David's own proposed mechanism and it looks ideal (high-volume,
  mostly mechanical), but a review loop is long-running and *stateful*: round
  number, the cumulative-diff rule, declines and their reasoning, resolved
  threads, finding-count and plan-growth tripwires. A subagent starts cold and
  would re-establish all of it per webhook event, while the main loop stays
  engaged anyway because the adjudication is Claude's. Plausibly *more*
  expensive than simply watching on Opus. Recorded so it isn't re-proposed as
  an obvious optimization.
- **Considered, initially rejected on a factual error, now available —
  dialing effort instead of tiers.** The first version of this entry said
  Claude Code has **no persistable effort setting**, and called that
  "checked rather than assumed." It was wrong: the check read the settings
  **docs page** (which omits the key) rather than the settings **JSON
  schema** (which carries `effortLevel`: `low` | `medium` | `high` |
  `xhigh`, *"Persisted effort level for supported models"*). Corrected the
  same day, before merge. So `model: opus` + `effortLevel` **is** a real
  session-wide cost dial requiring no ask from David — it does not reverse
  this decision (the tier gate was a *blocking-ask* problem, not a cost
  problem), but it is the first lever to reach for if Opus-everywhere gets
  expensive, ahead of reinstating any switch-ask. **Durable lesson: for
  settings questions the schema is the source of truth; a docs-page absence
  is not evidence of non-existence.** Per-subagent `effort` was always
  available and is unaffected.
- **Reference:** `CLAUDE.md` → *Token / cost discipline* and *Watching the PRs
  I open*; the `model-routing` and `pr-watch` skills. Note the `model` key is
  read once at session start, so the change lands on the *next* session.
- **Revisit if:** cumulative quota usage becomes a real constraint again (the
  honest cost of this decision is that ops-shaped turns now run at Opus
  rates). The first response then is **`effortLevel`**, not a switch-ask —
  see the corrected bullet above.

---

### 2026-08-15 · `/next` ranks by closest-to-done, with priority inheriting down `Blocked by:` chains — built on two new coupled primitives
- **Decision:** A new `/next` skill answers "given where we are, what should
  we work on now?" — the third tracking skill, and the only one that ranks
  rather than reports. It needed two conventions that didn't exist yet,
  built first as prerequisites:
  1. **Phase-tracking for multi-PR features**, finally implementing the
     design settled 2026-08-05: a parent issue carries a **Phases
     checklist**; each phase is a sub-issue with its own labels, PR, and
     merge, opened uniformly by `overhype-implementation` (not
     `plan-review-loop`, whose lifecycle ends at plan approval and never
     runs again for phase 2 onward — a review-round finding, not something
     designed in upfront). **Supersedes the 2026-08-05 entry's parent-level
     UAT checkpoint**: per-phase UAT is the only UAT, and the parent moves
     straight from its last phase's close-out to its own close-out — no
     separate parent-level UAT gate exists (see the note added to that
     entry, above).
  2. **The backlog + the `Blocked by: #N` marker.** Queued-but-unstarted
     work is a `queue:now`/`next`/`later`-labeled issue with no `stage:`
     label — curated, not computed from roadmap prose, so the nuance in an
     issue body isn't lost. `Blocked by:` is mechanical, read with the same
     anchored-marker convention as `Workstream: #N`.
  3. **Ranking is one rule: closest to done wins**, pulling from the right
     of the lifecycle board. **Priority inherits down every `Blocked by:`
     chain** — an item's effective rank is the highest rank of anything
     transitively blocked on it. This is what makes bugs need no rank of
     their own (they inherit whatever they block), and what makes a deep
     rabbit hole correctly outrank fresh work.
  4. **The UAT-descent stack.** When David's UAT surfaces a bug that turns
     into real work (the PR #213 → admin-permission-rebuild shape), the
     `Blocked by:` chain **plus a State-of-Play note on the interrupted
     issue** is the call stack recording the way back — the chain is the
     link, the note is what records *which UAT step failed* (the chain
     itself carries only issue numbers). `bugfix` flips the interrupted
     issue's `waiting:` to `claude` (stashing the prior value) so
     `/status-all`, which doesn't parse `Blocked by:`, stops showing a
     blocked UAT under NEEDS YOU; `pr-watch` restores it on the blocker's
     close-out, mirroring the flip onto a phased parent too if the
     interrupted workstream is itself a phase.
  5. On **zero Actionable candidates** — not merely an empty backlog, since
     a `waiting:david` UAT, a stalled workstream, or any other actionable
     item still wins first — `/next` makes an **argued feature
     recommendation**, always on **Fable** tier, rather than a menu:
     escalate-don't-absorb for the one step here that's genuinely a
     product-priority call.
- **Why:** David's standing constraint is that he answers specific
  questions well but can't track state across ~10 concurrent sessions —
  `/status`/`/status-all` report state, but nothing previously took a
  position on what to do next, or reliably remembered a rabbit hole's way
  back to an interrupted UAT.
- **Reference:** PR #453 (three review rounds, 10→4→3 findings, all fixed;
  a mandated adversarial adjudication at round 3 verdicted STOP/converge and
  surfaced one more small gap, folded in directly), workstream #452. See
  [`workstream-tracking.md`](./workstream-tracking.md) for the full
  mechanics.
- **Revisit if:** the async-queue hardening work (PR #288, predates
  workstream tracking entirely) still has no tracked parent issue — its
  Phases-checklist retrofit was deliberately deferred to `/maintenance`
  rather than reconstructed here from prose. Also revisit if the
  UAT-descent park escape hatch (for a rabbit hole that outgrows the UAT it
  interrupted) turns out to need real-world tuning once it's actually used.

---

### 2026-08-15 · SDLC autonomy: the SOW gate + in-loop adjudication replace per-round check-ins; Claude self-merges; the ledger flushes weekly
- **Decision:** Six related changes, agreed in one conversation, that move
  David's control points to the bookends of each loop instead of inside it:
  1. **The scope-of-work gate.** Before a plan-review loop opens, David
     explicitly agrees to the scope of work (direction, intent,
     must-not-change, settled decisions, now/next/never boundaries, ceremony
     tier, criticality). That agreement authorizes the loop to run to
     convergence without per-round check-ins.
  2. **The post-round adjudication.** The 2026-08-07 per-round David
     check-in is retired for plan and code loops alike. Every substantive
     round still triages before fixing and produces the full round record,
     but the continue/stop decision is made in-loop — gated by the
     adversarial-subagent pass at every judgment moment — with noteworthy
     adjudications surfacing as non-blocking FYIs and the whole decision
     trail summarized at the loop's close. Still blocking, always: product/
     design forks, mid-loop scope additions, splits (they change the agreed
     SOW), and disclosure questions. Loop-count-based pauses are gone; the
     judgment rubric (bucket sort, tripwires, criticality gate, oscillation)
     is the whole decision rule.
  3. **General self-merge.** Claude merges any of its own PRs that meet the
     ready bar (CI green, Codex converged, threads resolved) and runs the
     full close-out (merge → Repl sync → SHA + clean-worktree verification →
     evidenced report). Carve-outs that stay David-merge-only: anything that
     widens Claude's guardrails or authority, `[PLAN REVIEW]` PRs (never
     merged), and publishing (separate act, unchanged).
  4. **The ledger flushes at `/maintenance`.** Loop records are written and
     delivered at the weekly maintenance pass — where David actually
     consumes them, in the "how are we doing" conversation — not at each
     loop's close. Standalone ledger-only PRs are retired; meta-artifact PRs
     carry a stated review-scope oracle and convergence-by-decline in one
     pass is convergence for that class.
  5. **The standalone TEST_RUN file is retired; post-merge verification
     moves into the PR body and the close-out sequence.** The checks that
     only Replit's live environment can verify are written into the PR
     body's *Post-merge verification* section (reviewed by Codex with the
     diff they verify — a stronger review point than the old standalone
     criticality-1 doc), and executed by the driving agent through the
     Replit connector after merge + sync, results reported in the merge
     report. The `test-run-completion.yml` Action and
     `sync-test-run-completion.mjs` are retired with the file pattern —
     both existed because file presence was the only owner of "has this
     run yet," and close-out now has an owner. The content rules
     (read-only by default, Replit owns the DB connection, clearly-labeled
     mutating deploy steps executed by the agent at close-out) survive in
     `test-run-contract.md`, relocated, not weakened. Legacy TEST_RUN
     files on `main` run out under the old pattern: the agent drives each
     run and deletes the doc on a full pass. (An interim version of this
     item, superseded within the same conversation, merely moved the
     deletion click from David to the agent — stepping back showed the
     file itself was a relic of the pre-connector, David-as-courier era.)
     UAT docs are deliberately untouched: they are David's personal done
     list, file-based on purpose, and only he deletes them.
     **Superseded 2026-08-22** on the second half only: the docs stay
     file-based, but `/uat` deletes one once David confirms its run
     complete, rather than waiting on a manual click. The reasoning that
     survived is the file's *signal* — a surviving doc means a run still
     owed — which a synchronous deletion makes more reliable, not less.
  6. **Docs-only loops continue on consequence, not count.** The
     2026-08-14 hard cap (first pass + one re-request) lasted a day:
     David flagged it as count-thinking in a contract that had just
     replaced counts with judgment everywhere else, and its
     counter-example arrived on this very PR — a second pass of eight
     behavior-changing contract defects whose fixes the cap shipped
     unverified. The rule now: a docs round earns a successor only if it
     surfaced behavior-changing defects and the re-request names the
     specific fixes it verifies; a polish-only round is convergence
     regardless of finding validity; out-of-diff findings still file as
     issues; a third round fires the adversarial-adjudication tripwire;
     the criticality-1 floor tier keeps zero re-requests (a criticality
     judgment, not a count). Flip condition recorded in the contract: if
     the ledger shows docs loops running long on "behavior-changing"
     findings that turn out to be polish, the hard cap returns narrowly.
- **Why:** the per-round check-ins were scaffolding that forced the judgment
  rubric to be applied while it was still being built; a year of David's
  corrections is now encoded in the rubric itself (the bucket sort, the
  tripwires, the flip-condition rules, the adversarial subagent — the
  mechanism that caught both wrong recommendations is preserved, its
  audience moved). The merge click and the per-close ledger ceremony were
  pure time cost with no judgment attached: merging is what makes work
  testable, not shipping (production sits behind the separate publish step
  David manages), and ledger data was only ever read weekly. Blast-radius
  principle applied to the process itself.
- **Reference:** [`working-modes.md`](./working-modes.md)'s *scope-of-work
  gate*, *post-round adjudication*, stopping-rule and loop-ledger sections;
  [`CLAUDE.md`](../../CLAUDE.md)'s *Close-out is mine, end to end*;
  [`test-run-contract.md`](../tests/test-run-contract.md) and the PR
  template's *Post-merge verification* section; the `plan-review-loop`,
  `pr-watch`, `pr-docs`, `maintenance`, and `model-routing` skills.
- **Revisit if:** an autonomous loop ships a miss that the retired
  check-ins would have caught — the agreed response is reinstating the
  narrowest rule that would have caught it, not wholesale reversion — or
  David finds the bookend reports (SOW gate, loop-close trail, merge
  report) insufficient to audit what the loops decided in his absence.

### 2026-08-14 · Keep the sharded api-server test runner; fix its diagnostics instead of removing it
- **Decision:** `artifacts/api-server/scripts/run-tests-sharded.sh` (parallel
  `node --test --test-shard` workers, each against its own cloned Postgres
  database) stays. David asked whether it was still worth its complexity now
  that Replit Agent's fast-inner-loop feedback need — the reason it was
  originally built — no longer describes how the repo is worked. The answer
  was no on the premise, yes on the tool: the per-worker DB isolation and
  wall-clock parallelism are real, independent of which agent originally
  motivated them, and CI still pays for every second of serial test time on
  every PR. What was actually costing time wasn't the sharding architecture —
  it was thin diagnostics (a crash or a signal mid-run gave no attribution to
  which shard/worker, and cleanup could leave orphans) making failures hard
  to read.
- **Why:** removing sharding would trade a real, ongoing parallelism win for
  removing a diagnostics problem that was fixable on its own. PR #427 fixed
  it directly — FIFO-based per-shard log prefixing, and a signal-safe
  critical-section pattern around each worker spawn so `SIGINT`/`SIGTERM`
  during a run reliably cleans up every worker and prefixer, however far the
  loop got (see
  [`bash-signal-safe-spawn-critical-section.md`](../../.agents/memory/bash-signal-safe-spawn-critical-section.md)).
  That same investigation also surfaced and fixed a genuine, previously
  undiscovered persistent-test-database bug: `drizzle-kit push --force`
  silently dropping two undeclared Postgres sequences on repeat pushes
  against a long-lived database (Replit's `heliumdb_test`, a persistent
  sandbox) — GitHub CI's ephemeral, single-push-per-database shape never
  reaches the second push that exposes it. Production was unaffected; this
  command never reaches Neon production. The gap had been quietly causing
  16-19 unrelated test failures attributed to flakiness rather than a schema
  gap (see the known-failure-patterns.md sequence-drop entry).
- **Reference:** PR #427.
- **Revisit if:** the working pattern changes again such that per-PR CI time
  stops being a real cost (e.g. CI moves off a model where wall-clock matters),
  or a simpler runner emerges that gets the same DB isolation without the
  signal-handling surface area sharding currently requires.

### 2026-08-14 · The permission-chokepoint guards are scoped as a tripwire against habitual mistakes, not a proof against adversarial evasion
- **Decision:** `scripts/check-permission-chokepoint.mjs` and its frontend
  sibling catch the inline tier/role comparisons a developer or agent would
  actually write by habit (`===`, `!==`, a formatter-wrapped multi-line
  comparison) — not every syntactically possible way to write one. A
  round-7 finding on PR #425 that a reversed operand (`"legendary" ===
  membershipTier`) still passes was confirmed accurate and declined rather
  than fixed. Both guards' headers now state this scope explicitly.
- **Why:** this was the fourth round to find a new gap in the same two
  guards, across a five-round span (round 3: file-vs-line allowlist scope;
  round 4: `!==`; round 5 was unrelated, a different admin-lockout finding;
  round 6: multiline; round 7: reversed operand) — the same shape as every other
  instance of "chasing completeness against an adversarial reviewer past
  the artifact's real risk" (see
  [`known-failure-patterns.md`](./known-failure-patterns.md#chasing-completeness-against-an-adversarial-reviewer-past-the-artifacts-real-risk)).
  Rounds 4 and 6 were real, worth fixing: those are forms an author reaches
  for without thinking. A reversed Yoda condition is not — nobody on this
  team or Codex writes one in this codebase — and the space of
  syntactically-valid-but-never-written forms is unbounded regardless: even
  a full AST parser would still miss a new helper function or an
  `.includes()` check, so "catch every form" was never a reachable goal.
  The actual defense is architectural, not lexical: `can(principal,
  '<feature_key>')` / `useAuth().can('<feature_key>')` is the obvious,
  documented, already-modeled-everywhere path, so the guard's real job is
  catching an accidental reach for a raw tier comparison, not defeating a
  reviewer deliberately trying to write an undetectable one.
- **Reference:** PR #425 round 7 (declined finding + guard header update,
  commit `99bf7bc`).
- **Revisit if:** a real (not adversarially-constructed) inline tier/role
  gate is later found in one of these two guards' habitual-form blind spots
  — that would mean the "what a developer/agent would actually write"
  scoping judgment was wrong, not just incomplete.

### 2026-08-11 · Claude drives PR close-out (merge + Repl sync); David's UAT gates nothing pre-merge
- **Decision:** Once a PR is CI-green, Codex-converged, and every review
  thread is resolved, Claude asks David for an explicit go, then owns the
  mechanics end to end: squash-merge, trigger the Repl's git sync, and verify
  both the synced SHA and a clean worktree before reporting done. David's UAT
  happens **after** that, not before — it is not part of the merge bar.
- **Why:** the first version of this contract gated the merge on David's UAT
  passing, which is structurally impossible — the app runs from the Repl,
  the Repl tracks `main`, so code on a branch exists nowhere David can click
  until *after* merge and sync. Merging is what makes the work testable, not
  a reward for having already tested it. CI and Codex review catch *broken*;
  David's UAT catches *wrong*, and it can only run once the sync has put the
  build in front of him. A failed UAT afterward is a normal fix-forward PR,
  not a crisis — the merge already happened, and production is untouched
  either way because publishing stays a separate, explicitly-asked step.
- **Reference:** [`CLAUDE.md`](../../CLAUDE.md)'s close-out section (then
  titled *Close-out is mine; the go is David's* — renamed *Close-out is
  mine, end to end* when the 2026-08-15 entry above retired the go).
- **Revisit if:** the Repl ever stops being the thing David actually tests
  against (e.g. a staging environment is introduced), which would change
  what "makes the work testable" means.

### 2026-08-11 · The Replit connector's mutating tool is governed by request class, not banned outright
- **Decision:** `update_app_using_prompt` (the Replit MCP connector's only
  mutating channel — every action that *changes* something in the Repl, from
  triggering a git sync to a file edit, goes through it) is allowed for
  ops/diagnostics/debugging and for file edits in service of debugging or
  the Repl's own configuration; it is never used to build product features.
  **Factual correction, 2026-08-14 — the decision is unchanged, but this
  clause originally read "every action in the Repl, from a `git log` to a
  file edit," which mis-stated the tool's mechanics.** A `git log` is a
  *read*, and `update_app_using_prompt` never returns answer text — reads
  go through `ask_question`, the connector's synchronous read channel. See
  [`replit-environment.md`](./replit-environment.md#githubrepl-sync-and-publish-shared-fact-not-tool-specific)
  and `CLAUDE.md`'s connector policy for the return-shape split and the
  command-output-vs-understanding distinction that governs how far an
  `ask_question` answer can be trusted. The dividing line is **whose work
  dodges review**, not whether a file changed on disk — Replit Agent's own
  direct pushes to `main` are a separate, already-sanctioned path because
  Replit brings its own judgment and live verification to that act.
- **Why:** the first version of this policy was a blanket ban on the tool,
  written the same day the connector was first evaluated. It didn't survive
  contact with real use: the tool is the connector's *only* way to reach the
  Repl at all, so banning it bans the environment, including the diagnostic
  and verification uses that are the entire reason to have the connector.
  The real risk was never "a file changes" — it was Claude routing its own
  implementation work through a second AI to dodge the PR → Codex review →
  squash-merge pipeline. Naming that boundary directly, instead of banning
  the tool that happens to be adjacent to it, let genuinely valuable live
  diagnostics (which caught a materially wrong claim about Replit's own
  sync behavior within the same session) stay available.
- **Reference:** [`CLAUDE.md`](../../CLAUDE.md)'s *The Replit connector
  (MCP) — policy* section.
- **Revisit if:** a future incident shows the class boundary itself is
  undecidable in the moment it matters (the debugging-edit vs.
  product-behavior-change tie-breaker already added once, per Codex review
  on PR #413, is the model for tightening it further if it recurs).

### 2026-08-09 · Bugfix-mode entry is routed and announced, not explicit-only
- **Decision:** Claude classifies each work request by shape: clearly
  bugfix-shaped requests enter the bugfix workflow with a one-line
  announcement (David's veto surface); `/bugfix` survives as an explicit
  override that forces the light path; genuinely ambiguous requests get one
  numbered question, as they always did. Classification is per-request —
  the sticky mode state, exit phrases, and "is this message the next bug or
  a pivot?" machinery are retired. Codex is unchanged (prompt-prefix
  declaration, structurally necessary — it has no skill routing).
- **Why:** The explicit token never carried the safety weight it appeared
  to. Misclassification protection lives in tier-after-diagnosis, Tier C's
  exit, and pause-and-ask — all downstream of entry and identical under any
  trigger; David's `/bugfix` was always a hypothesis diagnosis could
  overturn. What explicit-only actually bought was contract clarity, which
  the announcement preserves at lower cost. Meanwhile the system was
  already half-routed (the skill triggered on "just fix this" phrasing),
  feature mode was already intent-routed ("let's build X"), and the
  original rationale for the asymmetry — defaulting to the heavier path is
  safe — was overtaken by the repo's own learnings that over-ceremony has
  been the expensive failure (PRs #333, #356). The mode's stickiness was a
  legacy of the retired batching era; per-request classification handles
  "here's another one" naturally.
- **Reference:** [`working-modes.md`](./working-modes.md#how-each-agent-enters--exits-a-mode),
  the `bugfix` skill.
- **Revisit if:** a routed entry misclassifies in a way the announcement +
  Tier C fail to catch before real work ships wrong — that's the evidence
  the pre-declaration was load-bearing after all.

### 2026-08-08 · Review loops get a criticality gate; findings reported to David are product-English; documentation PRs get a light review
- **Decision:** Three related rules governing how Codex/Claude review loops
  run and report, all triggered by the same incident:
  1. **Criticality gate.** Before requesting round 2 of any review loop, rate
     the artifact 1–100 on "what breaks in production if this ships wrong,
     and who would notice?" and say the number out loud in the check-in.
     Single-digit artifacts never get a round 2. Transient single-use process
     docs (TEST_RUN checklists) are a floor tier: Codex's automatic first
     pass, one triage, no re-request — but the cap is on **rounds**, never on
     **fixes**: that one triage still fixes anything that would let the doc
     instruct a live-state mutation, since a TEST_RUN's criticality-1 rating
     is conditional on staying read-only (see rule 3 below).
  2. **Product-English finding reports.** Every finding put in front of
     David — a post-round check-in, a 🛑 banner, an FYI — is run through his
     own template ("what are you building, why do we need it, why does Codex
     object, what's the production ramification") and written as an outcome,
     never a mechanism. Self-test: a good sentence survives a change of
     technical root cause unchanged (the failure "quietly wrote to your real
     database" reads the same whether the cause is shell expansion, a
     wrapper script, or env-var precedence); if the sentence would have to
     change when the mechanism changes, it's mechanics, not meaning.
  3. **Light review for documentation-only PRs.** The bar drops to
     "generally correct, no glaring issues" — a glaring issue being a
     misleading instruction, a contradiction with real behavior, or a
     safety error. Grammar, phrasing, and minor numeric drift ("~25 lines,
     file has 24") are explicitly not findings. Paired with a new
     **TEST_RUN read-only contract**: these checklists may never instruct
     re-running a suite CI already ran, or anything that mutates
     cluster-global or live state — only read-only checks, plus a
     rejected-request probe or a captured-before/restored-after write.
- **Why:** PR #356's TEST_RUN doc for PR #293 — a checklist Replit runs once
  and David deletes — absorbed five Codex review rounds and 36 findings,
  almost all against instructions to re-run test suites that had already
  passed in CI on the same code. Two of those suites create PostgreSQL
  roles, which are cluster-global, so four successive attempts to write safe
  isolation for a live Replit workspace each introduced a new defect; round
  5 found the actual root cause (`pretest` and
  `artifacts/api-server/scripts/lib/test-db.sh` silently override any
  `DATABASE_URL` a doc tries to export with
  `TEST_DATABASE_URL` when it's set — see
  [`test-db-isolation.md`](../../.agents/memory/test-db-isolation.md)).
  Every finding across all five rounds was individually correct — the doc
  as drafted genuinely risked live-cluster damage, not just a confused run,
  which is exactly what a criticality-1 rating requires ruling out (rule 1
  above). The loop's mistake was trying to make that inherently risky
  section safe through four rounds of iteration instead of removing it: the
  suites it told Replit to re-run had already passed in CI on the same
  code, so the section bought no verification for the risk it carried.
  Cutting it (not fixing it a fifth time) is what actually made the
  shipped doc criticality 1. Separately,
  a check-in in that same loop reported a finding to David as *"bash expands
  `$DATABASE_URL` using the already-exported value before applying the
  command-local assignment"* — technically accurate and meaningless to a
  product manager who doesn't read shell semantics, prompting the
  product-English rule.
- **Reference:** PR #363 (all three rules; the canonical homes are
  [`working-modes.md`](./working-modes.md#review-loops-need-a-stopping-rule-not-just-a-convergence-target)
  for the gate and the check-in contract,
  [`code-review.md`](../engineering/code-review.md#documentation-only-prs-get-a-light-review-david-2026-08-08)
  for the light-review bar, and
  [`test-run-contract.md`](../tests/test-run-contract.md) for the
  read-only requirement); PR #356 (the incident); the fourth instance on
  [`known-failure-patterns.md`](./known-failure-patterns.md)'s "chasing
  completeness against an adversarial reviewer past the artifact's real
  risk" entry — the first instance where the loop's subject was achievable
  and simply not worth achieving, rather than an unachievable guarantee.
- **Revisit if:** the light-review bar or the criticality floor tier lets a
  real safety-relevant defect ship in a documentation PR — that would mean
  the "glaring issue" bar itself is drawn wrong, not that the gate concept
  is wrong.

---

### 2026-08-08 · The loop-metrics settling window is removed outright — superseding its own same-day 14-day-to-1-hour shortening
- **Decision:** `--write`'s terminal-point wait and `missingRecords()`'s
  settling floor (added in PR #343, shortened from 14 days to 1 hour earlier
  the same day in PR #358) are both removed entirely, not shortened further.
  A loop is recordable the moment its PR closes; a closed PR with no record
  is flagged as missing immediately, with no wait.
- **Why:** David's instruction: "remove that guard entirely unless it
  happens completely automatically without me needing to keep a session
  open or do something special." Nothing in this pipeline is automatic —
  `--write` requires an agent to run it in a live session, and the digest
  requires David to invoke `/maintenance` — so a time-based wait was never
  actually guarding against anything happening *too soon*; the only real
  effect was a window during which a genuinely missing record went
  unreported. The concrete problem that motivated recording discipline in
  the first place — PRs #327 and #335 both claiming the same ledger rows —
  was a collision from concurrent *writes to one shared file*, already
  fixed structurally by one JSON record per loop (PR #343). The settling
  window was solving a narrower, separate concern (a late reviewer pass
  landing after a record already exists) that doesn't need a wait gate: the
  documented recourse — re-derive and edit the record, an ordinary commit —
  covers it without one.
- **Reference:** PR #358 (this change); working-modes.md's terminal-point
  rule, restated without a wait; `.claude/skills/maintenance/SKILL.md` §6.
- **Revisit if:** a late review actually causes a recorded loop's numbers to
  go unnoticed-stale in practice (not hypothetically) — the fix then is
  making the re-derive-and-edit step something an agent reliably remembers
  to do, not reintroducing a wait.

---

### 2026-08-08 · NCMEC backlog-audit ceremony dropped — pre-activation rows are test artifacts, not evidence
- **Decision:** The approved plan's backlog-audit ceremony — a cutoff-scoped
  human review of legacy `ncmec_reports` rows before automated filing could
  activate, with `identity_omission_approved_at` release stamps, §7's audit
  rollout step, §5.8's audit endpoints, and invariant 8's "unaudited backlog"
  waiting branch — is dropped entirely, not deferred or descoped. Phase 3
  (PR #349) ships `isSubmittable`/`classifyWaitingState` with no audit branch
  at all: seven waiting states, not the plan's eight. The activation runbook
  (not yet written — lands with phase 6/7) deletes every pre-activation
  `ncmec_reports` / `quarantined_memes` row and its evidence bytes before the
  filing switch is ever thrown; no tooling ships to audit, disposition, or
  individually release such a row, and none should be built.
- **Why:** the platform has never gone live, so every row in the database
  today is a test artifact from development and QA, not an incident that
  happened to a real user. The plan (approved 2026-07-30) predates this fact
  being stated explicitly and assumed a live backlog might exist that a human
  needed to review before automated filing could safely sweep it — a
  reasonable assumption for a product that's shipped, wrong for one that
  hasn't. Building a review pipeline for zero real rows is ceremony with no
  referent; deleting the rows is simpler, correct, and removes an entire
  class of surface (audit endpoints, release stamps, a waiting-state branch)
  that would otherwise need building, testing, and reviewing for a case that
  can't occur.
- **Reference:** PR #349 (phase 3 of 8, squash-merged as `b720d6f`; the drop
  landed in that PR's second commit, pre-squash), superseding sections of the
  plan approved via plan-review PR #280 on 2026-07-30. The code carries the
  same record: `ncmecWorker.ts`'s module header and `isIdentityUnresolved`'s
  docstring both state "do not reintroduce the branch — a row predating
  activation is deleted, not classified."
- **Revisit if:** the product goes live before NCMEC phases 4–8 ship and real
  quarantine rows start accumulating before the activation runbook's
  pre-activation deletion step exists to clear them. At that point some rows
  would be genuine evidence rather than test artifacts, and either the
  runbook needs to exist and run before any further phase lands, or an
  equivalent review gate needs designing from scratch — this decision does
  not carry forward past the moment real usage begins.
- **Superseded in part (2026-12-02):** the 7b plan's A8
  (`docs/plans/PLAN_PHASE14_7B_NCMEC_API.md`, approved by David) replaces
  the deletion step: at activation David reviews every unfiled case on the
  Safety screen, records any filed by hand, and marks one that is not a
  real case not reportable with a reason (an audited action, undone by
  Reopen into manual handling; PR #1450). Still no audit ceremony, cutoff
  or waiting state.

---

### 2026-08-07 · Loop metrics move to one record per loop, adjudication samples *loops*, and the insight is delivered by a digest — superseding the 2026-07-27 ledger decision
- **Decision:** Three changes to how review-loop efficacy is recorded, all
  superseding parts of *2026-07-27 · The loop ledger* below (which stays in
  place as history):
  1. **Storage.** One JSON record per loop at
     one JSON record per loop, keyed by PR number, written by the
     loop-metrics script. The markdown table is
     **frozen** at rows 1–46, pinned by `loop-ledger.sha256`, and never
     appended to again. **There was no migration** — the old rows stay
     exactly as written, and the analysis in *What the ledger's adjudicated
     rows now show* remains the record of what those 46 loops showed.
  2. **Adjudication scope.** Blind adjudication now runs on a deterministic
     **sample of loops** — `pr % 5 === 0` or `findings >= 30` — instead of on
     every loop. **Every adjudication that runs still covers that loop's full
     finding population.**
  3. **Delivery.** the loop-report digest renders a digest that
     `/maintenance` narrates to David in plain language. The `[LEDGER]` PR
     type is retired; a record rides any PR except the one it measures
     (narrowed 2026-08-15 to *mergeable* PRs only, never a `[PLAN REVIEW]`
     PR — see that date's SDLC-autonomy entry above).
- **Why:** Three failures, all observed. **(a)** The single-table design
  forced concurrent sessions to collide: PRs #327 and #335 both claimed rows
  24–26 with different contents and each made the other un-mergeable, because
  CI *required* every `[LEDGER]` PR to carry every owed row. **(b)** The
  guard had grown to ~970 lines, almost all of it policing problems that
  design created — and its own PR (#304, 61.1% self-inflicted over 7 rounds)
  and the ledger's bootstrap (#270, 64.7% over 16 rounds) are two of the four
  worst loops in the dataset, making the measurement system a top generator
  of the pathology it measures. **(c)** The insight never reached its
  consumer: it lived in a ~2,500-word analysis section inside a file David
  does not open, and he learned the rows were duplicating by stumbling into
  it. The measurement half had shipped; the delivery half never had.
- **On the sampling reversal specifically** — the 2026-07-27 entry removed
  sampling, so this needs to answer it directly rather than quietly differ:
  - That entry's sample was **within a loop** (30% of one loop's findings),
    and the two bias defects that killed it were *selection* defects — an
    id-sort that oversampled round 1's disproportionately-new-ground
    findings, then a round-robin that silently dropped the latest rounds,
    where the self-inflicted numerator lives. **This samples loops, not
    findings.** Each sampled loop is adjudicated in full, so the
    disagreement gate stays exact and neither defect can recur.
  - That entry's stated rationale was **cost** ("full coverage costs tokens
    once per loop close, not anyone's time"). That reasoning still holds and
    is **not** why this changed.
  - What changed is the **observed outcome**, which did not exist as evidence
    in July: roughly 40% of adjudicated rows landed `unmeasured` and were
    discarded by the >20% disagreement gate. The repo was paying full
    dual-classification cost on every loop and throwing away two rows in
    five. Sampling loops keeps a recurring calibration signal at a fraction
    of that cost.
  - David's 2026-08-07 scope directive — *"this is an internal tool that has
    a simple task of tracking how effective our loops are… We're not curing
    cancer"* — is the authority for accepting a slightly weaker guarantee in
    exchange for a much simpler system.
  - The old entry's **"Revisit if"** clause is unaffected and still stands:
    if the blind adjudicator ever becomes a human rather than a subagent, the
    cost calculus flips again and this should be reconsidered.
- **Two guarantees were deliberately dropped**, both recorded as accepted
  risks rather than solved: records are **no longer append-only** (they can
  be edited or deleted in an ordinary commit; PR review is the control), and
  **coverage is no longer a CI gate** (missing records are named in the
  weekly digest instead of failing an unrelated PR's build). Enforcing the
  first required a corrections-overlay system whose own review produced more
  defects than it prevented.
- **Reference:** the approved plan, committed as `PLAN_LOOP_METRICS_STORE.md`
  under the plans directory on the never-merged `plan-review/loop-metrics-store`
  branch (commit `6a15e9d`; plan files never land on `main`), reviewed across four
  Codex rounds on the closed plan-review PR #340 (14 → 14 → 12 → 12 findings,
  48 fixed, 2 declined with recorded reasoning). Contract in
  `working-modes.md`’s loop-ledger section (deleted 2026-08-20).
- **Revisit if:** the digest goes unread for a month (the delivery half would
  have failed the same way the ledger's did, and the answer is a different
  surface, not more data); or missing records accumulate past a handful,
  which would mean the no-CI-gate trade was wrong and coverage needs teeth
  again.
- **The implementation loop was stopped at four rounds by David, not run to
  convergence (2026-08-08).** Round counts were 1 → 11 → 6 → 9, and the rise
  at round 4 tripped
  [`working-modes.md`](./working-modes.md#review-loops-need-a-stopping-rule-not-just-a-convergence-target)'s
  stopping rule. All 27 findings were real and all but one were fixed, but
  they had converged on a shape — one-line validation tightenings on
  hand-editable JSON fields (a negative number here, an omitted key there) —
  where each fix exposed the next variant. **Accepted risk:** the guard does
  not exhaustively validate every field of a hand-edited record. The
  realistic failure modes are covered (a malformed record that would crash
  the digest, a state contradiction, a stale doc pointer); an exotic
  hand-typed value may still pass CI and produce one wrong number in one
  weekly digest. That is the correct trade for an internal tracking tool per
  the *engineer to the blast radius* rule, and the alternative — grinding to
  a clean Codex pass on a metrics guard — is the exact over-engineering that
  rule exists to stop.

---

### 2026-08-07 · A migration cannot manufacture a privilege boundary above itself — NCMEC audit-ledger hardening moved to a superuser runbook
- **Decision:** Migration `0097` (NCMEC CyberTipline reporting, phase 1) no
  longer attempts to make the `ncmec_safety_audit_log` append-only guarantee a
  real PostgreSQL privilege boundary. It creates the table, the guard function,
  and both `ENABLE ALWAYS` triggers, then stops: no ownership transfer, no
  `CREATE ROLE`, no `REVOKE`. Closing the boundary — so the application role
  cannot disable its own guard trigger — is now
  [`docs/engineering/ncmec-audit-ledger-hardening.md`](../engineering/ncmec-audit-ledger-hardening.md),
  a runbook run by a superuser after the migration applies.
  `ncmecAuditBoundaryStatus()` (`lib/db/src/index.ts`) is unchanged and still
  reports the residual state, which phase 6's activation gate **will** read
  before allowing production filing — phase 6 hasn't shipped yet, so no
  caller reads it today. Until then, production filing stays blocked by the
  seeded-off `ncmec_submission_enabled`/`ncmec_ispws_environment` switches
  alone.
- **Why:** the migration runs *as the application role*, so it owns
  everything it creates — a migration cannot grant itself a boundary it
  cannot already cross. Every path toward one collapsed to the same shape:
  `ALTER TABLE ... OWNER TO` requires the ability to `SET ROLE` to the new
  owner, so the transfer succeeds exactly where it buys nothing (the
  application can take ownership straight back) and is blocked exactly
  where it would matter. Worse, having the migration `CREATE ROLE` the new
  owner/maintenance roles made this actively unsafe rather than merely
  futile: on PostgreSQL 16, a non-superuser `CREATEROLE` role that creates a
  role is auto-granted it **WITH ADMIN OPTION**, grantor the bootstrap
  superuser — so the migration was handing the application a membership in
  the very role its own trigger gates on, and then trying (and failing) to
  revoke it. `REVOKE` issued by a non-superuser who isn't the grantor doesn't
  raise; it emits a `WARNING` and changes nothing — only the grantor itself
  or **any** superuser (not necessarily the specific bootstrap one) can
  actually remove the row — so five rounds of "revoke the automatic grant"
  fixes were each individually correct and none of them worked, because the
  migration runs as the application role, which is neither.
  Nine review rounds spent refining exactly this reachability model
  (`usage` → `member` → `SET` → `ADMIN OPTION` → an inherited admin-option
  chain → schema ownership → guard-function schema ownership) accounted for
  roughly three-quarters of this PR's 90-plus review findings before David
  cut the scope. See the third instance under
  [`known-failure-patterns.md`'s "Chasing completeness against an
  adversarial reviewer past the artifact's real
  risk"](./known-failure-patterns.md#chasing-completeness-against-an-adversarial-reviewer-past-the-artifacts-real-risk)
  for the general pattern this is an instance of, and
  ["PostgreSQL role/constraint verification traps"](./known-failure-patterns.md#postgresql-roleconstraint-verification-traps-that-look-safe-and-arent)
  for the specific mechanics (the `CREATE ROLE` auto-grant, and
  `pg_get_constraintdef` not being a fixed point, which independently
  defeated the audit-log action-vocabulary CHECK five times before it was
  rebuilt unconditionally instead of verified).
- **Reference:** PR #293 (`a376f2cc`, the scope-cut commit);
  `docs/engineering/ncmec-audit-ledger-hardening.md`.
- **Revisit if:** a future PostgreSQL version changes REVOKE-by-non-grantor
  semantics, or the deployment model changes so migrations genuinely do run
  with elevated, non-application credentials (in which case the removed
  transfer logic in this PR's history, before `a376f2cc`, is the starting
  point — don't re-derive it from scratch).

---

### 2026-08-07 · CI cancels superseded PR runs and skips the heavy suites on provably docs-only changes
- **Decision:** `build.yml`/`codeql.yml` now cancel an in-progress run when a
  newer push lands on the *same PR* (never a push-to-main or the weekly
  CodeQL schedule run — those always run to completion), using a group key
  that falls back to `github.run_id` for those non-PR events so they can
  never collide with each other. `dependency-review.yml` gets the same
  cancellation unconditionally — it only ever triggers on `pull_request`, so
  there's no push/schedule case to protect. Separately, `Test` / `Frontend
  Test` / `E2E Smoke` skip entirely on a PR whose full changed-file list is
  provably inert for those suites, via a fail-safe allowlist classifier
  (`scripts/classify-ci-paths.mjs`) gated with **job-level `if:`**, not
  workflow-level `paths:` filtering. `codeql.yml`'s `python` matrix entry
  was also dropped: the repo has exactly two `.py` files, both tooling
  helpers under `.claude/skills/` (semgrep, sarif-parsing), no product
  Python — that job scanned nothing that ships, on every single push.
- **Why:** A fast-iterating, Codex-driven review loop can push many times to
  one PR in a single day (PR #334: 11 pushes in one day, ~8–9 parallel jobs
  each) and every prior push's CI was obsolete the moment the next one
  landed but still ran to completion. Separately, this repo's PR mix
  includes a lot of genuinely docs-only work — `/document` harvests,
  `[LEDGER]` PRs, UAT/TEST_RUN docs, skill and `CLAUDE.md` edits — that
  provably cannot change the integration/e2e suites' outcome, and each was
  still booting Postgres twice, downloading Chromium, and running the full
  suites. **This is a wall-clock/queue-pressure optimization, not a cost
  one** — Actions on standard runners is free/unmetered for this repo since
  it's public; see
  [`github-actions-outage-mimics-quota.md`](../../.agents/memory/github-actions-outage-mimics-quota.md)
  for how that got misdiagnosed as a billing problem along the way. The
  classifier is deliberately an allowlist (not a heavy-path denylist): its
  failure mode on an **unrecognized** path is wasted minutes, never a skipped
  regression, since anything it doesn't recognize defaults to heavy. That
  guarantee does **not** extend to a path that's already on the allowlist
  when a heavy suite later starts depending on it — a PR touching only that
  path would still skip the suite that could have caught the regression,
  exactly the shrink case the `Revisit if` line below exists to name. A
  generated artifact living inside an otherwise-inert directory
  (`docs/ADMIN_FIELD_REFERENCE.md`, whose byte-parity with
  `renderAdminFieldReference()` is asserted by `Frontend Test`) is carved out
  as an explicit exception rather than weakening the directory-level rule —
  it's the first instance of exactly this shrink case, caught before merge
  only because a reviewer happened to know the test existed.
- **Reference:** PR #334 (rounds 17–20 of its review loop).
  `scripts/classify-ci-paths.mjs` +
  `scripts/__tests__/classify-ci-paths.test.mjs`. Two GitHub Actions
  mechanics this hit along the way, now recorded so they aren't
  rediscovered:
  [`github-actions-required-checks-job-if-vs-paths-filter.md`](../../.agents/memory/github-actions-required-checks-job-if-vs-paths-filter.md)
  (a `paths`-filtered workflow that never triggers leaves a required check
  stuck at "Expected" forever) and
  [`github-actions-concurrency-group-key-and-queue-max.md`](../../.agents/memory/github-actions-concurrency-group-key-and-queue-max.md)
  (`github.ref` collides across every push to the same branch; `queue: max`
  can't combine with a `cancel-in-progress` that can evaluate `true`).
- **Revisit if:** the classifier's allowlist needs to grow (a new top-level
  directory that's genuinely inert for the heavy suites) or shrink (a new
  test starts reading something currently allowlisted, the way
  `fieldDocs.test.ts` already forced the field-reference exception).
  Separately: if this repo ever gains genuine product Python (not just a
  tooling script under `.claude/skills/`), restore the `python` entry to
  `codeql.yml`'s language matrix — its removal was scoped to "nothing that
  ships," not "Python is out of scope forever."

---

### 2026-08-05 · The Bash guard is narrowed to "make the lease mandatory," then review-loop iteration stops after round 4 widened instead of narrowed
> **Superseded in part by the 2026-08-17 fetcher-refusal entry above.** The
> scope claim here — that making the lease mandatory is the guard's only real
> job — was true when written and is no longer: the guard also refuses `curl`
> and `wget`. The rest of this entry, including why the lease scope stayed
> narrow, still stands.
>
> **One clarification rather than a supersession**, because this entry states
> both halves correctly and they are easy to combine wrongly: the ruleset that
> makes this hook the *third* line covers `main`, while the job described below
> is scoped to `claude/*` and `plan-review/*`. Both facts are here; the
> inference "therefore the lease requirement is server-backed" is not, and is
> false. On the branches this rule governs, the hook is the only line — which
> strengthens rather than weakens the narrowing argument below, since a lease
> is cheap and the branches it protects have no other protection at all.
> (Codex, #499 round 3.)
- **Decision:** `.claude/guard.sh` (via `scripts/guard-decision.mjs`) was rewritten
  from a single inverted grep — it blocked `git push --force` while waving
  through the equivalent `git push -f` — into a token-level parser, then
  deliberately **narrowed in scope rather than removed**, after David supplied
  a screenshot proving GitHub's ruleset on `main` (Block force pushes, Restrict
  deletions, Require linear history, Require a pull request before merging,
  Require status checks to pass — verified ON 2026-08-05) already blocks force
  pushes server-side, for every actor, regardless of this hook. That reframed
  the hook as the **third** line of defense (behind the harness classifier,
  which still refuses to let this session edit its own guardrails without
  David approving the write, and GitHub's ruleset), whose only real job left is
  making `--force-with-lease` **mandatory** on the branches this session owns
  (`claude/*`, `plan-review/*`) — the container is ephemeral, so an
  overwritten remote branch has no local reflog to recover from. Three Codex
  review rounds on PR #329 then found 34 concrete parser gaps and fixed 31
  (round 1: 11 found / 9 fixed, 2 disclosed as known limits; round 2: 11 / 11;
  round 3: 12 / 11, 1 disclosed as a policy question). Round 4 found **19**.
  Rather than open a round 5, David stopped the loop there; round 4's gaps are
  recorded in `guard-decision.mjs`'s docstring (`ROUND 4, AND THE DECISION TO
  STOP`) as accepted, not fixed. **Corrected 2026-08-07** (loop-ledger row 35,
  built from a fully-paginated live re-check of PR #329's actual review
  threads): this entry originally said round 3 found 14, itself an error —
  re-derived from commit `d3bbe54a`'s own miscounted commit message rather
  than live GitHub data, and caught only after PR #331's first attempt to fix
  a *different* wrong figure ("9, 11, 12") landed on this equally wrong one.
  The true count is 12.
- **The finding counts never fell — 11, 11, 12, 19 across four rounds.** Worth
  stating precisely, because the intuition that a review loop is "converging"
  is exactly what this decision is a correction to. Each round's *fixes*
  landed and were real, but the number of newly-discovered gaps was flat and
  then rising, which is the falsifiable signal that the defense was the wrong
  shape rather than merely unfinished.
- **Why:** A hand-rolled recognizer trying to prove "no way this string
  executes a force push" is effectively reimplementing Bash's own parser and
  expander, and Bash's surface for "ways to dispatch a command" (wrapper
  commands like `sudo`/`time`/`timeout`/`coproc`/`env -S`, alternate quoting
  forms, script-dispatch mechanisms like heredocs/here-strings/`eval`, git's
  own alias system) is not practically enumerable — every round a reviewer
  thinking adversarially about Bash found a new class, not a shrinking one.
  The guard was never the actual protection for `main`; continuing would have
  kept spending review rounds hardening a backstop against a threat model
  (deliberate adversarial evasion) that does not match how the hook is
  actually exercised — an honest agent mistake in a normal-shaped command,
  which the shipped version already reliably catches.
- **Reference:** PR #329. `scripts/guard-decision.mjs`'s docstring carries the
  full three-layer model and the itemized list of round 4's 19 documented (not
  fixed) gaps.
- **Revisit if:** a real incident shows the guard misses a normal, non-adversarial
  command shape (not one of the documented edge cases); or GitHub's ruleset on
  `main` is ever weakened or removed, at which point this hook stops being a
  backstop and the cost/benefit of closing the remaining gaps changes.

### 2026-08-05 · Multi-PR features get parent-issue-plus-phase-sub-issue tracking, and I ask before declaring a split
> **Superseded in part 2026-08-15** (see that entry, below): as built, there
> is no separate parent-level UAT checkpoint — per-phase UAT (already named
> here) is the *only* UAT, and the parent goes straight from its last
> phase's close-out to its own close-out. The "🛑 Plan approval, 🛑 UAT,
> close-out" list two lines down should be read as "🛑 Plan approval,
> close-out" for the parent.
- **Decision:** When a feature is too large for one PR (the pattern PR #293
  hit, self-documented mid-flight as "phase 1 of 8"), the **parent issue**
  carries the plan and the checkpoints that only make sense once — 🛑 Plan
  approval, 🛑 UAT, close-out — while each **phase** becomes its own
  **sub-issue** with its own PR, carrying only 🛑 Merge. A phase PR's oracle
  section gets an added **scope line** naming which of the parent plan's
  sections that phase delivers vs. defers, so a reviewer isn't left guessing
  whether a missing piece is out-of-scope-for-this-phase or dropped. UAT is
  **per-phase**, wherever a phase is itself product-visible, rather than one
  UAT deferred to the last phase. Phases **merge sequentially, never
  stacked** — no phase PR bases on another still-open phase PR. Splitting a
  feature into phases is something I **propose to David**, not something I
  declare silently mid-build. #310 and #293 are named retrofit candidates for
  this structure once it's built.
- **Why:** Without sub-issue tracking, a multi-PR feature's per-phase state
  (which phases are done, which is active, what the next one still owes)
  lived only in PR titles and chat memory, with no structural place to see it
  at a glance. Sequential-only merging matches this session's guard-work
  finding that force-push/stacking tooling isn't something to reach for
  routinely — phases don't need stacked-branch mechanics if they land one at
  a time. David chose "ask before declaring a split" over "split silently
  when a plan looks too big," revisitable if it becomes cumbersome in
  practice.
- **Reference:** Design settled in conversation 2026-08-05, alongside the
  `/status` redesign below. **Built 2026-08-15** as the prerequisite slice
  for the `/next` skill, which needs a machine-readable answer to "what's
  the next phase of something we already started" — the contract is
  [`workstream-tracking.md`](./workstream-tracking.md)'s *Phased features*
  section (the parent's **Phases checklist** is the durable record of what a
  feature still owes), with the trigger points wired into
  `plan-review-loop` (writes the checklist at approval, and never opens a
  phase itself — its lifecycle ends at that handoff), `overhype-implementation`
  (opens each phase sub-issue uniformly as it starts, including the first),
  `pr-watch` (mirrors the parent's `waiting:` at every toggle on the active
  phase, ticks a phase at close-out, advances the parent), and `pr-docs`
  (per-phase UAT, plus the scope line on a phase PR's oracle).
- **Revisit if:** the ask-before-splitting step becomes friction in practice
  (David's own stated condition for revisiting).

### 2026-08-05 · `/status` ships as report-and-offer, superseding the write-through design below
- **Decision:** Per-session `/status` **reports** the workstream's state and,
  when stored `stage:`/`waiting:` labels or the `## State of Play` block
  disagree with live GitHub, **offers** to correct them — David confirms,
  then it writes. It does **not** write unattended on every invocation, which
  is what the entry immediately below this one originally specified and
  approved.
- **Why:** The write-through design went through a Codex plan-review loop
  (PR #333) that reached round 6 before two findings showed the unattended
  write couldn't be made safe on this platform: (1) this repo is public and
  PR bodies are attacker-controlled, so the write-target discovery rule
  (`Workstream: #N` in a PR body) could be steered by a forged fork PR into
  rewriting a maintainer's issue; (2) GitHub's label API has no
  compare-and-swap, so a race between `/status`'s read and its write could
  silently erase a `stage:done` David had just set, with no way to recover
  it. Both are fixable *in principle* with enough specification, but round 6
  was already specifying acceptance cases with no harness to execute them —
  the guarantee had outrun what a status check justifies building. David's
  call: make the write **confirmed, not unattended** — a single "want me to
  fix this?" in a session already open — which removes both findings at the
  root instead of patching around them, and costs one tap.
  This also closed PR #333 unmerged and prompted the shared **ceremony
  scales to blast radius** rule in
  [`working-modes.md`](./working-modes.md#feature-mode-ceremony-scales-to-blast-radius-not-to-phrasing-david-2026-08-05):
  the six-round loop was ceremony mismatched to two markdown files, not a
  defect in the design being reviewed.
- **Reference:** PR #333 (plan review, closed unmerged); PR #336 (shipped
  implementation, `.claude/skills/status/SKILL.md`); the
  [known-failure-patterns entry](./known-failure-patterns.md#chasing-completeness-against-an-adversarial-reviewer-past-the-artifacts-real-risk).
- **Revisit if:** a GitHub API adds conditional/CAS-style label updates, which
  would remove the race that made unattended writes unsafe and reopen
  write-through as an option.

### 2026-08-05 · `/status` splits into a write-through per-session skill and a fleet-wide `/status-all` — superseded by the entry above
- **Decision:** The existing fleet-wide `/status` skill (cold-open summary of
  every open workstream) becomes **`/status-all`**, unchanged in behavior.
  A new, separate **per-session `/status`** answers the narrower "what am I
  working on right now and how does it fit the bigger picture" question, and
  is **write-through**: every invocation refreshes the workstream issue's
  State of Play block and discloses that write each time (never a silent,
  read-only summary). It reports state using a fixed 5-state vocabulary —
  **WORKING / WAITING ON YOU / WATCHING / STALLED / DONE** — where **WATCHING
  may never be claimed from memory**, only after an actual live GitHub check
  in that invocation (stale memory of "I was watching PR #X" is not enough to
  report WATCHING). In a Discovery-stage session that has no workstream issue
  yet, `/status` offers to open one rather than reporting "nothing to show."
- **Why:** The single fleet-wide `/status` conflated two different questions
  a session needs answered — "what's the state of everything" (David's,
  cross-session) vs. "what am I doing right now" (a session's own, cheap,
  frequent check) — forcing the cheap question through the expensive
  fleet-wide scan every time. The write-through design keeps the workstream
  issue as the durable source of truth for session state rather than letting
  it drift out of sync with what the session actually believes about itself.
  The WATCHING-only-from-live-check rule exists because a session's memory of
  "I subscribed to that PR" can go stale (the PR merged, closed, or the
  subscription silently dropped) in exactly the way CLAUDE.md's PR-watch
  rules already warn against for webhook events — "never judge from text
  alone" applies to self-reporting status too.
- **Superseded 2026-08-05** (same day, entry above): the write-through half
  did not survive plan review. The 5-state vocabulary, the WATCHING-only-
  from-live-check rule, and the `/status-all` split all shipped unchanged.
- **Reference:** Design settled in conversation 2026-08-05.
- **Revisit if:** n/a — superseded.

### 2026-08-05 · Workstream tracking runs on GitHub's own project management, with labels — not the board — as the source of truth
- **Decision:** Every unit of work (feature, bugfix, docs harvest) gets a
  **GitHub issue as its spine** — *except* sensitive/disclosure-carve-out
  work, which never becomes a public issue and instead lives as a private
  draft Project item, per `plan-review-loop`'s existing disclosure check
  (this repo is public, so an issue body is public even though the Project
  itself is private). For everything else, the issue is opened from
  Discovery onward — before any branch exists — carrying a **State of Play**
  block (defined in the routed contract below) and exactly one label
  from each of three prefixes: `stage:` (the ten lifecycle stages),
  `waiting:` (david/claude/codex/replit/ci), and `mode:`. Those issues are
  tracked on a private Project board whose `Status`/`Waiting On`/`Mode`
  fields are populated from the labels by a CI Action
  (`.github/workflows/project-sync.yml` → `scripts/sync-project-fields.mjs`),
  and read back by a `/status-all` skill. **Labels are the writable truth; the
  board is a projection of them.** Four skills — `plan-review-loop`,
  `bugfix`, `pr-watch`, `pr-docs` — each own a specific label transition at
  a trigger point they already hit, rather than any agent carrying a
  standing "go check the board" habit, plus one automated exception: the
  `test-run-completion.yml` Action (PR #334) is the sole non-agent label
  writer, moving `stage:test-run` to `stage:uat`/`stage:close-out` the
  moment a PR's TEST_RUN doc is deleted — nothing with write access was
  otherwise guaranteed to ever notice that event. Because that Action
  writes labels with `GITHUB_TOKEN`, whose events GitHub deliberately does
  not cascade to other workflows, it cannot rely on `project-sync.yml`'s
  own `issues:labeled` trigger firing from its write — it calls the same
  reconcile function directly instead. The full contract is
  [`workstream-tracking.md`](./workstream-tracking.md).
- **Why:** David runs ~10 concurrent Claude Code sessions and could not tell
  which needed him without opening each one; the session list shows a name
  and a timestamp, and has no field for stage or whose-turn, so it cannot
  answer that question no matter how sessions are named. Three alternatives
  were considered and rejected. **A status file in the repo:** the session
  container is ephemeral, so a local file dies with the session; committing
  one requires a branch (which a pure Discovery conversation doesn't have),
  and a *shared* board file written by many concurrent squash-merged
  branches is the worst possible git shape — a failure this repo has already
  recorded once in
  [`document-ceremony-concurrent-docs-pr-conflict.md`](../../.agents/memory/document-ceremony-concurrent-docs-pr-conflict.md).
  **A second Project for `/document` harvests:** fragments exactly what this
  exists to unfragment; harvests are **sub-issues** of their parent
  workstream instead, since each has its own branch, PR, and review loop and
  therefore needs its own row rather than a status value on the parent.
  **Reading the board directly:** no available MCP or REST tool can read
  *or* write a Projects v2 item field — confirmed twice independently — so
  labels are not a stylistic choice but the only writable surface an agent
  has, and `/status-all` recomputes the board's view from them rather than
  querying the board. `Waiting On` is deliberately a field **separate from**
  `Status` because the two diverge: a blocking question mid-build leaves
  `stage` at `coding` while the turn passes to David, and that divergence
  *is* the interruption that was being lost. The Project's built-in
  `PR merged → Done` workflow stays **off** because a merge is followed by
  TEST_RUN and UAT — proven correct in practice by #311, which merged and
  correctly stayed at `🛑 UAT` rather than claiming verified work. For the
  same reason PR bodies link with `Workstream: #N`, never `Closes #N`.
  A downstream consequence worth stating: because the State of Play block
  now holds a workstream's context durably *outside* any session, **sessions
  became disposable** — resuming cold in a fresh session is the intended
  path, not a loss, which is what makes the "ran out of tokens, come back
  tomorrow" case cheap instead of requiring an old transcript to be re-read
  uncached.
- **Reference:** PRs #318 (sync mechanism), #322 (field-name matching fix),
  #323 (`/status` skill, later split by #336 into per-session `/status` and
  fleet-wide `/status-all` once those turned out to be two different jobs at
  two different costs), #324 (label maintenance wired into the four
  skills + the shared contract), #334 (`test-run-completion.yml` — the
  automated TEST_RUN-completion trigger, added after Codex flagged that
  transition's missing owner twice reviewing that PR); workstream #317;
  [`workstream-tracking.md`](./workstream-tracking.md). Board:
  *Overhype.me Workstreams* (private, user-owned project 1).
- **Revisit if:** a tool appears that can read or write Projects v2 item
  fields directly — that would let `/status-all` read the board and could retire
  the sync Action entirely, collapsing labels and fields into one surface.
  Also revisit if the number of genuinely concurrent workstreams drops far
  enough that the board costs more ceremony than it saves.

---

### 2026-08-04 · Global CodeQL rate-limiter backstop ships on a custom bounded in-memory store, not a DB-backed `Store`
- **Decision:** The global, API-wide rate-limiter mounted to satisfy CodeQL's
  `js/missing-rate-limiting` query (`artifacts/api-server/src/lib/rateLimit.ts`'s
  `createGlobalLimiter`) is backed by `globalRateLimitStore.ts`'s
  `BoundedMemoryStore` — a **custom** class mirroring `express-rate-limit`'s
  own stock `MemoryStore` two-map rotation, but with a hard cardinality cap
  (`MAX_TRACKED_KEYS`, spanning both maps combined) and FIFO eviction added —
  instead of a store backed by the existing `rate_limit_counters` Postgres
  table. The stock, unbounded `MemoryStore` is what the original 213→0
  CodeQL-clearing proof used and is **not** what ships to production; the
  cardinality cap is the security-relevant difference and must not be dropped
  in a future cleanup that "simplifies" back to the stock store.
- **Why:** The original plan (`plan-review/codeql-rate-limiter`, PR #299)
  spent review rounds 4–14 building a DB-backed `Store`, and each attempt
  produced a new P1 on the same boundary — what the store does when a
  database call doesn't complete — across rounds 9, 11, 12, 13, and 14, with
  P1 counts going 8 → 6 → 6 → 10 (worsening, not converging). Round 14's
  version was worse than the bug it replaced: a hung query would wedge the
  in-process admission counter and 503 every request indefinitely, turning a
  database stall into a total outage. The CodeQL alert itself only requires
  the package to be mounted in the recognized shape — the original 213→0
  local-scan proof used the stock `MemoryStore` and needed none of the DB
  machinery; production adds the bounded-cardinality hardening the stock
  store lacks. David's call: ship the proven-shape store (bounded, not stock),
  and route the genuine repository bugs the 14-round detour surfaced to their
  own `/bugfix` PRs rather than lose them with the code they were found in —
  see [`deferred-work.md`](../engineering/deferred-work.md#code-level-tech-debt)
  for the `adminConfig` stampede, `getStripeSync` pool-leak-on-disposal, and
  `rate_limit_counters` cleanup entries, and its
  [Security & patching](../engineering/deferred-work.md#security--patching)
  section for the autoscale instance cap and `IP_HASH_SALT` production
  fallback.
- **Accepted trade-off, stated rather than smoothed over:** `MemoryStore`'s
  `localKeys = true` semantics (which `BoundedMemoryStore` inherits) means
  this is a **per-instance** ceiling, not a bounded fleet-wide one — on
  autoscale infrastructure with no configured instance cap, the effective
  allowance is `instances × ceiling`. **At least 13 of 31 route files** had
  some pre-existing rate/quota limiting before this PR — 7 DB-backed with an
  **atomic** guarantee (`facts.ts`, `reviews.ts`, `admin.ts`,
  `adminTaxonomyHealth.ts`, `ai.ts`, `localAuth.ts` via
  `checkSharedRateLimit`/`createRateLimiter`'s single
  `INSERT ... ON CONFLICT ... DO UPDATE`; `storage.ts` via
  `checkUploadRateLimit` → `checkSharedRateLimit`, same guarantee); 2
  DB-*observed* but **not atomic** (`videos.ts` and `memes.ts`, which each
  `SELECT count(...)` from `videoJobsTable`/`memesTable` and only *then*
  `INSERT` the new row as a separate statement — under a genuinely
  concurrent multi-instance burst, multiple requests can all pass the read
  before any insert commits, a classic TOCTOU race; DB-persisted and
  fleet-*visible*, but not fleet-*correct* the way the atomic family is); 2
  in-process/per-instance only (`share.ts`, `shareCopy.ts`, sharing this
  backstop's own per-instance limitation); and 3 **budget/quota gates, a
  different protection class from rate-per-window** (`videos.ts` *also*
  returns 429 from `checkBudget()` — a per-user cost cap, a second,
  independent 429 source in the same file as its `videoJobsTable` check;
  `pulidJobs.ts` returns 429 from `isUserAtImageLimit()`, a per-user image-
  count cap; `videoJobs.ts` — a *separate* route file from `videos.ts`,
  mounted independently via `routes/index.ts`'s `router.use(videoJobsRouter)`
  — delegates to `startVideoJob()` in
  `artifacts/api-server/src/lib/videoPipelineRunner.ts`, whose pre-flight
  `checkBudget()` call throws the same 429 before a job is
  created). **This budget/quota-gate list is non-exhaustive on gates, even
  though the file count isn't affected:** `memes.ts` (already counted above,
  among the DB-*observed*-but-not-atomic pair) also rejects AI generation via
  `isUserAtImageLimit()`/`BudgetExceededError`
  (`artifacts/api-server/src/routes/memes.ts:1333-1452`), and `reviews.ts`
  (already counted among the atomic DB-backed group) rejects fact
  submissions once `FACT_SUBMIT_PENDING_CAP` is reached
  (`artifacts/api-server/src/routes/reviews.ts:193-208`) — a quota gate
  distinct from that same file's `checkSharedRateLimit`-backed rate limit.
  Neither changes the 13/31 count (both files already counted), but a future
  quota/budget hardening pass using this note as a source of truth would
  miss both if it only read the three named files above. **A fourth layer,
  not a fourth file:** `videos.ts` and
  `memes.ts` also call `enforceGovernance()`
  (`artifacts/api-server/src/lib/resourceGovernance.ts`) before generation,
  which 429s from its own process-local `usageEvents`/`inFlightByUser`
  in-memory counters (requests/spend/concurrency caps) — a third protection
  layer on top of those two files' existing DB-observed and budget-gate
  429s, sharing this backstop's own per-instance limitation. Doesn't change
  the 13/31 file count (both files are already counted), but a future audit
  hardening per-instance controls specifically would miss this layer if it
  only looked at the `share.ts`/`shareCopy.ts` in-process bucket. `render.ts`'s preview/download endpoints are separately
  protected at the Cloudflare WAF edge layer (infrastructure, not
  application code — not counted in this tally either way; see
  `docs/cloudflare-rate-limits.md`). **No single number in this note should
  be trusted as final** — this count has been revised upward across five
  separate Codex review rounds on the same PR (6 → 9 → 11 → 12 → 13), each
  finding a real case the previous pass missed (a route-file symbol grep,
  then `lib/`-delegated protection, then a non-`checkSharedRateLimit`
  DB-backed check, then a budget/quota gate distinct from rate limiting,
  then a same-topic sibling route file the grep never visited because it
  isn't named `videos.ts`). Treat every count here as a lower bound on
  pre-existing protection and an upper bound on "newly covered by this
  backstop," not a verified-exhaustive audit — a further pass could
  plausibly find more. Since "existing" can only grow as more are found,
  **"18 route files getting their first application-level rate limiting
  from this PR" (31 − 13) is correspondingly an upper bound, not a lower
  one** — treat it as approximate, and as likely to shrink on a future
  audit, not grow.
- **Reference:** Plan-review PR #299 (16 rounds, approved 2026-08-04),
  implementation PR #308. Full context:
  [`codeql-missing-rate-limiting-csrf-false-positive.md`](../../.agents/memory/codeql-missing-rate-limiting-csrf-false-positive.md).
- **Revisit if:** the per-instance ceiling proves too permissive under real
  multi-instance autoscale traffic (would need either an enforced instance
  cap or a return to a fleet-wide store design — this time scoped to avoid
  the hot-path DB-failure boundary that sank the first attempt), or CodeQL's
  query model changes to recognize custom stores/controls directly.

---

### 2026-08-01 · Dispute alerts fire on every delivery attempt, accepting duplicates
- **Decision:** The admin dispute-created alert fires on every webhook delivery
  where an advisory `eventAlreadyProcessed` check says the event hasn't
  committed yet — including two deliveries racing before either one commits,
  where both see "not yet processed" and both alert. No attempt is made to
  reserve the alert atomically across that race.
- **Why:** Reserving it atomically would mean claiming the event during
  *prepare*, which is the ordering PR #287 specifically removed — a claim that
  outlives a failed prepare permanently acks an event whose domain write never
  happened, and Stripe never redelivers it. On a response window Stripe
  measures in days, a duplicate chargeback warning is noise; a missing one is
  an undefended chargeback. The advisory check still suppresses the common
  case (a sequential redelivery of an already-committed event), so the
  remaining duplicate-alert cost isn't only two deliveries racing before
  either commits — a *sequential* redelivery re-alerts too whenever the
  earlier attempt's prepare threw before the claim landed (e.g. a retryable
  `source_unknown`/`retrieval_failed`), since an uncommitted event still
  reads as "not yet processed" on the next attempt. The alert itself is sent
  during *prepare*, before the idempotency claim is ever inserted (the claim
  commits later, inside apply) — the alert call is separately wrapped
  best-effort (`try`/`catch`, so a notify failure can't take the entitlement
  write down with it), so an ordinary `sendEmail`/enqueue failure there drops
  the alert with no retry regardless of whether the claim that follows ever
  commits; that's a different, pre-existing failure mode this decision
  doesn't cover.
- **Reference:** PR #287 review round 9 (finding: "Claim webhook idempotency
  before sending notifications"); mechanics in
  [`membership-entitlements.md`](./membership-entitlements.md#concurrency--leases-fencing-and-the-prepareapply-split).
- **Revisit if:** duplicate alerts become an operational nuisance. Closing the
  gap is smaller than it first looked, but is not a bare config toggle:
  `notifyAdminsOfDispute` calls `sendEmail`, and `sendEmail` (`email.ts`)
  already calls `enqueueJob({queue: "email", ...})` internally, so the alert
  already reaches `async_jobs` — the queue enqueue is not the missing piece.
  What's missing is a deterministic dedupe key on that enqueue call: `sendEmail`
  doesn't currently thread one through, so nothing yet stops two racing
  deliveries from producing two queued alert emails. And even a dedupe key
  wouldn't fully close it as-is — `async_jobs`'s partial unique index on
  `(queue, dedupe_key)` covers only non-terminal (`pending`/`processing`) rows
  by design, so it wouldn't stop a second alert once the first has already
  completed, which is exactly the race this decision accepts. The real
  remaining work is plumbing a dedupe key through `sendEmail`'s enqueue call
  and widening the index's scope (or adding a separate "already alerted for
  this event" check), not routing the alert into the queue for the first time.

### 2026-08-01 · Membership config relational writes lock the whole config set, not just the touched key
- **Decision:** `PATCH /admin/config/:key` for a membership-timing key (lease
  TTL, waiter timeout, sweep interval/threshold) locks and validates **every**
  membership config row inside the write transaction, not only the key being
  changed.
- **Why:** The relational invariants are between *pairs* of settings — a lease
  must outlive the retrieval-plus-apply budget it protects, a waiter must not
  outlive the lease it waits for — so validating one key against a value read
  outside the transaction lets two concurrent writes each pass individually
  and commit an unsafe pair together. Locking the whole set closes that at the
  cost of contention between concurrent config writers, which is theoretical
  here: there is one admin, and will only be one for a while.
- **Reference:** PR #287 review rounds 4–5 (escalated finding: concurrent
  `PATCH /admin/config/:key` writes can each validate a safe intermediate
  state and commit an unsafe pair); `lockAndLoadMembershipConfig` in
  `membershipTiming.ts`.
- **Revisit if:** more than one admin account becomes routine and the lock's
  contention cost stops being theoretical.

### 2026-07-30 · Reconciliation is deferred out of the entitlement-model PR; the gap is accepted
- **Superseded (2026-12-03):** the reconciliation is built and automatic, a daily check against Stripe that repairs and escalates (*Launch Phase 10: the check against Stripe is automatic*, above; [`membership-entitlements.md`](./membership-entitlements.md#the-daily-check-against-stripe)).
- **Decision:** PR #287 ships the settled core of the payments/membership
  rewrite — the entitlement model, its derivation, every write path, read-path
  enforcement — **without** the Stripe↔local reconciliation job the original
  plan called for. The job existed, was built, and was pulled out.
- **Why:** Four Codex review rounds on reconciliation did not converge
  (15 → 13 → 6 → 14 findings, per the loop ledger's script-derived recount —
  the loop's own contemporaneous narration said 15 → 13 → 7 → 15, off by one
  at rounds 3 and 4), and round 4's surface was almost entirely the
  reconciliation subsystem plus regressions in the previous round's fixes *to
  that subsystem* — not the settled core, which had stopped generating
  defects. Narrowing scope shipped the part that was actually done instead of
  letting an unconverging subsystem hold up a correct one.
- **Reference:** PR #287 body ("Scope narrowed after review round 4"); the gap
  itself and why it's harder than "write the job" (it can't enumerate from
  local rows) are recorded under "Stripe↔local membership reconciliation" in
  [`deferred-work.md`](../engineering/deferred-work.md#code-level-tech-debt).
- **Revisit if:** a real membership is observed out of step with Stripe with
  no explaining event, or before scaling paid signups materially — whichever
  comes first (same trigger recorded in `deferred-work.md`).

---

### 2026-07-30 · Queue-health classification persists the retry ceiling at finalization instead of re-deriving it live
- **Decision:** When an `async_jobs` row transitions to `failed` (either
  exhausting retries or hitting a `terminalFailure()`), `processClaimedJob`
  now persists the **resolved** effective `maxAttempts` onto the row itself,
  instead of leaving the historical `0` sentinel ("follow whatever the
  queue's live config says") in place. A row still `pending`/mid-retry keeps
  the sentinel untouched — only a `failed` transition writes the resolved
  value. This is a narrow, deliberate exception to Phase 1's own stated
  scope ("instrument before changing the machine — no claim/finalize
  changes"), approved by David after being presented as a genuine fork
  (touch finalize minimally / accept the classification gap / silently drop
  the distinction for sentinel rows) rather than decided unilaterally.
- **Why:** The Queue Health surface (below) classifies a `failed` row as
  `abandoned_no_retry` — distinct from plain `failed` (either retries
  genuinely exhausted, or a legacy `0`-sentinel row too old to classify
  safely; see below) — via either of two branches: `effectiveMax <= 1` (no
  retry budget at all, regardless of *why* the one attempt failed) or
  `attempts < effectiveMax` (the row failed before its ceiling was reached,
  only reachable via a deterministic `terminalFailure()`). Both branches
  compare against the row's effective retry ceiling. For the common case —
  a row enqueued without a per-row override — that ceiling lived only in
  `admin_config`, which is mutable and cache-busted. Re-resolving it **live** at read time meant a
  historical row that legitimately exhausted retries under an *old, lower*
  ceiling could be silently reclassified as `abandoned_no_retry` — "the
  worker won't retry this," not "retries were exhausted" — the moment an
  admin later raised that queue's ceiling — an
  internally plausible but wrong answer, and worse, one that degrades
  *after* the fact with no code change to explain it. Persisting the
  resolved value at the one moment it's actually known (finalization) makes
  an already-computed, already-terminal fact durable instead of
  re-derivable-and-therefore-re-answerable-differently-later — the same
  general lesson as [freezing a value at the point it's fixed instead of
  re-resolving it live later](./known-failure-patterns.md#un-frozen-input-re-resolved-live-after-its-freeze-point),
  applied at a later pipeline stage (finalization, not enqueue). The automatic worker never re-claims or
  re-processes a `failed` row, so persisting one more field on it cannot
  affect any future *automatic* retry decision — the one exception is the
  admin's manual `/admin/email-queue/:id/retry` route, which deliberately
  resets a row back to `pending` **and** resets `maxAttempts` to the sentinel
  (round 5 of PR #288's review), restoring live-config semantics for a job an
  admin is knowingly reopening; see the manual-retry test coverage in
  `asyncJobs.test.ts`. Migration 0094 does not backfill existing rows, so a
  pre-deploy `failed` row keeps the `0` sentinel until something touches it —
  forever if it's never retried, or until the manual-retry exception above
  reopens it and it fails again, at which point finalization persists a
  resolved ceiling like any other row. Until then, the classification logic
  treats a `0`-sentinel row conservatively (plain `failed`, never the
  derived `abandoned_no_retry` state) rather than risking the same
  misclassification on data it cannot resolve safely.
- **Reference:** PR #288 (`artifacts/api-server/src/lib/asyncJobs.ts`'s
  `processClaimedJob`, `artifacts/api-server/src/lib/queueHealth.ts`'s
  `deriveDisplayStatus`). See
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues) for
  the surface this feeds.
- **Revisit if:** a future phase adds a backfill for legacy `0`-sentinel
  rows (making the conservative `failed`-only treatment for them
  unnecessary), or the `abandoned_no_retry` distinction needs to move
  earlier in the pipeline (e.g. onto the job payload at enqueue time)
  instead of living on the finalize write.

### 2026-07-30 · Async-jobs DB connection pool `max` raised to 20, explicit and derived — supersedes PR #216's deferral
- **Decision:** The shared Postgres pool's `max` (`lib/db/src/index.ts`) is
  now an explicit constant, `20`, instead of pg's implicit default of 10.
  20 is the offline-computed result of `min(20, floor(398 / max_instances))`
  at the observed fleet size — the code hardcodes the result, it does not
  evaluate that formula against a live `max_instances` at runtime.
- **Why:** PR #256's five-lane expansion (on top of PR #216's original
  fast/render/bulk split) raised the lanes' default combined concurrency to
  10 — exactly at the old implicit `max`, leaving zero spare **within this
  same process's own pool** for anything else this process itself runs
  concurrently (admin HTTP queries, the Queue Health reads, non-lane
  background work) — a different boundary from `lib/db/src/index.ts`'s
  separately-reserved 5 connections for migrations/console/one-off scripts,
  which are their own processes on the *global* `max_connections` budget,
  not consumers of this pool. Rather than wait for the pool-acquisition-wait
  or rate-limit symptom the #216 entry named as the trigger to revisit,
  PR #288 measured actual `max_connections` headroom (450 total, 7
  superuser-reserved, ~13 in use outside the pool) and derived a `max` that
  doubles the lanes' default worst-case demand with margin — closing the
  gap proactively rather than reactively. Raising this pool's `max` does
  consume more of that same global budget, narrowing the margin left for
  everything else on it (including the separately-reserved migrations/
  console/script connections) — it is not creating headroom for those
  consumers, only for this process's own non-lane queries. See
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues)
  for the full arithmetic.
- **Reference:** PR #288 (`lib/db/src/index.ts`).
- **Supersedes:** the pool-`max` clause of [2026-07 · Split the async-jobs
  worker into fast/render/bulk lanes](#2026-07--split-the-async-jobs-worker-into-fastrenderbulk-lanes)'s
  "Revisit if" note, which left raising `max` "explicitly out of scope" —
  that entry's other clause (a future queue needing its own lane) is
  unaffected and stands.
- **Revisit if:** the five lanes' *combined* concurrency (no aggregate cap
  ties their individually-configurable settings together — see the
  glossary's Lane entry) is raised enough to **reach** 20 — the defaults
  sum to 10, so a single small increase (e.g. `fast` 2→3, demand 11) merely
  narrows the margin and is advisory, not an immediate resize trigger; but
  combined demand hitting 20 exactly already consumes the whole pool with
  zero spare for HTTP queries, claims, or heartbeat writes — the same
  zero-headroom problem this decision fixed at the old 10/10 boundary, so
  the trigger is reaching 20, not waiting to exceed it. Also revisit if the
  autoscale ceiling exceeds ~19 instances at default lane settings — a
  different threshold,
  since that one threatens the *global* 398-connection budget
  (`max_instances × 20`) rather than any single instance's demand.

### 2026-07-29 · Codex "Exhaustive code review" ON, review trigger stays "On PR open" — and the switch is a dated boundary in the ledger
- **Decision:** In the Codex connector's code-review settings, **Exhaustive
  code review is enabled** ("keep looking for additional findings until it
  stops finding new issues") and the **Review trigger stays `On PR open`** —
  not `On every push`, and not `Smart Trigger`. Because this changes review
  behaviour repo-wide, **2026-07-29 is a boundary line in the loop ledger**:
  rows for loops that closed before this date and rows after it are not
  measuring the same reviewer, and any trend drawn across the boundary must
  say so.
- **Why:** The two settings cut in opposite directions against this repo's
  workflow. **Exhaustive** attacks a weakness the convergence rules already
  name and cannot otherwise close — a round that runs short and emits no
  defect is indistinguishable from a genuinely complete pass, and the only
  mitigation available was running many rounds under different stated lenses,
  which is an expensive workaround for shallow rounds. It also changes depth
  per round rather than cadence, so it disturbs neither the trigger discipline
  nor the ledger's round accounting. **On every push** was rejected because
  the manual `@codex review` trigger is not merely a trigger: the plan-review
  contract requires each round's comment to state the lens and name the prior
  findings to reconcile, and `code-review.md`'s re-review invariants require
  asking for the cumulative branch diff after 2+ fix rounds. An automatic
  push-triggered review carries none of that and sees only the incremental
  commits — strictly the weaker review those rules exist to force. It would
  also corrupt the ledger: `rounds` counts completed reviewer events, and
  convergence criterion (c) requires each round to have had a trigger comment
  naming a fresh lens, so push-triggered rounds would inflate the count while
  contributing no lens, and a silent clean auto-round would be
  indistinguishable from real convergence.
- **What would reopen the trigger question:** whether draft PRs are exempt
  from auto-review. Every plan-review PR is a draft, so if drafts are exempt,
  `On every push` would only affect implementation PRs — where automatic
  re-review of fix commits *is* a real gain, since that is exactly the code
  that currently reaches a squash-merge unreviewed when a manual trigger is
  forgotten. Checked on 2026-07-29: OpenAI's published Codex GitHub docs
  document neither the trigger options nor draft handling; the only relevant
  line is that Codex reviews "whenever someone opens a new PR **for review**."
  This repo's own ledger independently records that draft plan-review PRs
  receive zero auto-reviews on open — evidence for the *open* case only. The
  push case cannot be established without enabling it and observing.
- **Reference:** Enabled by David 2026-07-29 in the ChatGPT → Settings → Code
  review panel (personal preference; the repository row inherits it via
  "Follow personal"). The connector's review behaviour is not versioned in
  this repo, so this entry is the only durable record of when it changed. See
  [`.agents/metrics/loop-ledger.md`](../../.agents/metrics/loop-ledger.md) for
  the rows either side of the boundary.
- **Revisit if:** post-boundary rows show round counts falling without the
  self-inflicted finding share falling (exhaustive is finding more per round
  but the extra findings are our own churn, not new ground); or if the
  draft-exemption question above is ever settled, which reopens `On every
  push` for implementation PRs specifically.

---

### 2026-07-28 · The "lifetime-only upgrade" bug's real root cause was a silently-failed Stripe sync, not plan-selection logic
- **Decision:** When `/api/stripe/plans` or the admin Billing page appears to
  be missing plans that exist and are correctly tagged in Stripe, check the
  sync's own persisted per-resource status (`stripe._sync_status`, surfaced by
  `GET /admin/stripe/sync/status`) **before** touching `selectPlanPrices` or
  the `overhype_membership` allowlist again. A sync that completed short of
  the live catalog looks, after a page reload, identical to one that completed
  correctly — see the known-failure-pattern below.
- **Why:** The upgrade page showed only the $99 "Forever" plan for months, and
  was independently "fixed" twice — PR #255 (classify each price by its own
  `recurring` field, not the parent product) and PR #260 (apply the same
  `overhype_membership` filter to `SubscriptionPanel`'s fallback path). The
  symptom survived both, because neither was the cause. Diagnosis (2026-07-28):
  Stripe's sandbox catalog held all three membership prices (Monthly, Annual,
  Forever); the app's synced local catalog held one. A from-scratch
  reproduction of the sync library's storage/read layer — its own 53
  migrations applied to a local Postgres, its own upsert SQL run against three
  fixture products, `listProductsWithPrices`'s query run verbatim — returned
  all three, correctly classified, ruling out the pricing-selection code
  entirely. Re-running "Sync Stripe data" in the admin Billing page then
  pulled all three products, with no other change: the sync had simply failed
  partway through at some earlier point, and nothing in the app surfaced that
  failure.
- **Reference:** Diagnosed 2026-07-28; no code shipped yet (the fix was
  re-running the sync). Visibility work — always render the sync's persisted
  failure state; stop `selectPlanPrices` from silently dropping a duplicate or
  unusual-cadence price — is planned but not yet built; see
  [`current-roadmap.md`](./current-roadmap.md#in-progress-slices). See the
  retired mistake in
  [`known-failure-patterns.md`](./known-failure-patterns.md#persisted-syncjob-failure-invisible-after-reload).
- **Revisit if:** the planned visibility work ships — replace this entry's
  Reference with the PR number rather than leaving this diagnosis as the
  terminal account of the bug.

---

### 2026-07-27 · The loop ledger: every review loop gets a permanent, falsifiable row — adjudicated over the full population, not a sample
- **Decision:** Every AI-agent-driven review loop (feature, bugfix, plan-review,
  or any ad-hoc thread that escalated into a reviewed change) gets one
  permanent row in [`.agents/metrics/loop-ledger.md`](../../.agents/metrics/loop-ledger.md),
  appended when the loop closes, by **both** Claude Code and Codex. Mechanical
  columns (rounds, findings, size, review hours) are derived by
  the loop-metrics script and never typed by hand; judgment columns (cause
  per finding, breakers fired, preflight time) are hand-entered and visibly
  marked as such. The causal classification is checked by **blind
  adjudication over the full finding population** — not a sample — using a
  five-category rubric (new ground / propagation / wrong fix / re-raised /
  invalid) with explicit precedence rules.
- **Why:** David asked directly whether a mechanism existed to track all
  loop-invoking activity and confirm the workflow is optimizing the right
  things, calling it "extremely important." At the time, nothing recorded a
  single review round, so every efficacy claim about the workflow — including
  claims that it was *degrading* — was unfalsifiable; three prior attempts to
  characterize review history by recollection were each wrong and withdrawn.
  Adjudication started as a 30%-of-findings sample (to bound *human*
  effort), but the loop that built this ledger caught the assumption
  underneath that: the adjudicator here is a subagent, so full coverage
  costs tokens once per loop close, not anyone's time. The sample selection
  rule also produced two confirmed bias defects in two consecutive review
  rounds before being removed entirely (an id-sort that oversampled the
  first round's disproportionately-new-ground findings, then a round-robin
  whose "every round contributes" guarantee was false whenever a loop had
  more review rounds than the sample size — silently dropping the *latest*
  rounds, exactly where the metric's self-inflicted numerator lives).
  Full-population adjudication deletes that whole class of defect and makes
  the disagreement gate exact instead of estimated.
- **Reference:** PR #270. Full contract and rubric in
  `working-modes.md`’s loop-ledger section (deleted 2026-08-20); the ledger itself,
  including the seed rows and their provenance notes, at
  [`.agents/metrics/loop-ledger.md`](../../.agents/metrics/loop-ledger.md).
  PR #270's own row (16 review rounds, 34 findings, 64.7% self-inflicted,
  confirmed by blind adjudication at 14.7% disagreement — under the 20% gate)
  is the first row the mechanism produced rather than recalled into, and is
  itself the acceptance test for the pipeline: snapshot → script → row →
  independent adjudication, all in one pass.
- **Revisit if:** the blind adjudicator is ever a human instead of an agent
  (the cost calculus that justified full-population coverage would flip
  back toward sampling), or the pending acceptance replay of PR #268's 40
  findings disagrees with its retrospective classification beyond 20% (per
  the ledger's own row-provenance notes) — that would mean the rubric isn't
  trustworthy yet and needs another pass before its output is treated as a
  measurement rather than an account.

---

### 2026-07-26 · TEST_RUN checklists are scoped to what only Replit's live environment can verify
- **Decision:** A `docs/tests/Replit/PR<N>_*_TEST_RUN.md` checklist runs, always: live-DB
  migration state, post-merge repo-health gates (**both**
  `pnpm --filter @workspace/db validate-snapshots` — matches CI's
  `build.yml` — **and** `check-snapshots` — catches a migration that shipped
  with neither a generated snapshot nor an explicit `SNAPSHOT_EXEMPT_TAGS`
  entry, which `validate-snapshots` silently skips), behavior checks against
  live config/data, and a test list scoped to the touched surfaces. The full
  sharded suite (`pnpm --filter @workspace/api-server test`) is **conditional
  on an explicit shared-infra verdict** — required only when the PR touches
  the test runner, DB layer, migration runner, codegen pipeline
  (`lib/api-spec`, `lib/api-zod`), or shared middleware — not a default step.
  Every api-server targeted test command must route through
  `bash artifacts/api-server/scripts/run-test.sh`, never raw
  `node`/`pnpm exec tsx --test`; frontend Vitest commands aren't DB-backed and
  have no equivalent wrapper, so they're invoked directly.
- **Why:** Replit's own feedback after executing the PR223/PR224 checklists:
  roughly half of each one re-verified things that already passed pre-merge,
  and PR224's unconditional full-suite run cost ~40 minutes fighting test-DB
  contention for zero new signal. The `check-snapshots`/`validate-snapshots`
  split resolved a real back-and-forth: `check-snapshots` was initially
  dropped as "currently broken" (`SNAPSHOT_EXEMPT_TAGS` already existed with
  entries through `0088` when PR228 and PR229 each added a migration —
  `0089`/`0090` — without adding the required exemption tag or a generated
  snapshot, an omission on their part, not a pre-existing gap in the
  discipline itself; the check then failed on plain `main` for reasons
  unrelated to whatever *later* PR was being checked) — but that failure was
  real signal, not noise, and a later commit closed the gap by tagging both.
  Once closed, `check-snapshots` was restored as required alongside
  `validate-snapshots`, since it catches a failure mode
  `validate-snapshots` structurally can't (a missing snapshot with no
  exemption at all). Separately, a Codex review round caught that four of the
  applied checklists used raw `node --import tsx/esm --test` /
  `pnpm exec tsx --test` for their targeted commands — both bypass
  `run-test.sh`'s production-DB guard entirely (the guard never executes on a
  direct invocation), which is the exact danger `docs/tests/TESTING.md` already
  documents. Several shared-infra verdicts (does this PR touch the codegen
  allowlist / a shared worker / shared middleware?) were also initially
  judged from the PR's own description rather than its actual commit diff,
  and had to be corrected once verified.
- **Reference:** PR #263 (new contract:
  [`docs/tests/test-run-contract.md`](../tests/test-run-contract.md))
  and PR #264 (applied to the 6 still-live checklists: 224, 228, 229, 234,
  242, 256 — 221/222/223 had already been executed by Replit and deleted
  before #264 merged, per the transient-doc lifecycle).
- **Revisit if:** the `check-snapshots`/`0089`/`0090` gap reopens (a future
  migration ships without a snapshot or exemption again), or CI's `build.yml`
  changes which snapshot gate it runs.

---

### 2026-07-25 · Stripe plan selection classifies by each price's own `recurring` field, and only from membership-tagged products
- **Decision:** The customer-facing pricing page (and any future code that
  turns Stripe's product/price catalog into "which plan is this?") must
  classify **each price** by its own `recurring` field (`null`/absent →
  one-time/lifetime, `interval: "month"` → monthly, `interval: "year"` →
  annual) — never by guessing a whole **product's** plan type from its name
  or defaulting to only its first price. It must also filter to prices
  belonging to a product tagged `overhype_membership=true` (the same
  allowlist `/stripe/checkout` and the grant layer already enforce, see
  [`security-model.md`](./security-model.md#payment-trust--membership-grants-c6))
  **before** classifying — display must not advertise a plan the grant layer
  will refuse.
- **Why:** `Pricing.tsx` classified a whole Stripe *product* into
  monthly/annual/lifetime by sniffing its name, falling back to only its
  cheapest price's interval when the name didn't match. Stripe's natural
  dashboard setup is **one product, several price points** (e.g. a single
  "Legendary" product carrying monthly, annual, and one-time prices) —
  classifying by product silently collapsed all three onto one bucket and
  dropped the other two, which is what made the upgrade screen show only the
  "Forever" (lifetime) option. Fixing that surfaced a second, adjacent gap in
  Codex review: `/api/stripe/plans` returns every active product in the
  catalog, not just membership ones, so once selection stopped being
  name-gated it would have started flattening prices from **any** future
  non-membership product (render credits, merch, tips) straight onto the
  pricing page — advertising a plan that `/stripe/checkout`'s
  `overhype_membership` allowlist would then reject.
- **Reference:** PR #255. `artifacts/overhype-me/src/pages/pricingPlans.ts`
  (`selectPlanPrices`) is now the single place this classification happens;
  `Pricing.tsx` consumes it. See the retired mistake in
  [`known-failure-patterns.md`](./known-failure-patterns.md#stripe-plan-selection-classify-by-price-identity-not-product-identity).
- **Known existing exception, not yet migrated (Codex review, PR #258):**
  `SubscriptionPanel.tsx`'s `findAnnualPriceId()` is a second, pre-existing
  plan-selection surface (the "switch to annual" upgrade flow) that predates
  this decision and does not yet follow it — its fallback path (current price
  not found in the synced `plans` list) returns the **first** annual-recurring
  price across *all* products with no `overhype_membership` check. In that
  stale-sync scenario it can select a non-membership product's annual price;
  `switch-preview`/`switch-plan` still reject it at the grant layer, so this
  is a broken-UX gap, not a membership-bypass. Not fixed here — this is a
  docs-only PR; flagged to David to decide whether it's fixed now or
  deferred.
- **Revisit if:** any plan-selection surface — including migrating
  `SubscriptionPanel.tsx` above — is added or touched; it should reuse or
  mirror `selectPlanPrices`, not re-derive its own heuristic.

---

### 2026-07-25 · Code review gets an oracle too: implementation PRs carry the approved plan's intent, not just the diff
- **Decision:** Three additions to code review, extending the same "review
  against an oracle, not just the artifact" principle already applied to plan
  review:
  1. **The PR body carries an oracle.** The PR template's new **Approved-plan
     oracle** section holds the approved plan's Product Intent / Must Not
     Change / Settled Decisions verbatim — from the `[PLAN REVIEW]` PR body
     for the normal automated loop, or from the final approved plan document
     when the plan went through the manual/private review path instead — for
     any PR built from a plan; "n/a — no plan" for a trivial change with no
     plan and no bug behind it. *(Superseded 2026-07-26 for bugfix mode: a
     Tier A/B bug fix now carries its own **bugfix oracle** — reported
     symptom, intended behavior, must not change, root cause, blast radius,
     fix tier — instead of "n/a — no plan." A trivial Tier C schema fix
     (also no longer "n/a — no plan") uses a separate dedicated oracle block
     instead — symptom, root cause, why it's trivial, David's go-ahead, the
     migration-ceremony checklist. See
     [`working-modes.md`](./working-modes.md#the-bugfix-oracle-what-the-pr-body-must-carry).)*
     `code-review.md` now instructs reviewers to check the diff
     against that oracle and flag a dropped or narrowed requirement even if
     the code itself never mentions it.
  2. **Fix-round re-reviews request the cumulative diff after round 2+.** A
     per-round `@codex review` only shows the new commits since the last
     pass; a fix in file A can silently break something in file B from the
     *original* diff that isn't re-shown. Past the first fix round, the
     re-request explicitly asks Codex to check the full branch diff against
     `main`, not only the incremental commits.
  3. **`code-review.md`'s output section gets the same two-surface split as
     the plan-review contract** — a full-document shape for a human reviewer
     or an agent free to post one document, and a GitHub-structured-review
     shape (diff-anchored findings only, no status label, no top-level
     write-up) for the `@codex review` transport. Unlike the plan contract, a
     clean round *is* treated as sufficient evidence on code — it's backed by
     compiling, passing tests, and CI, which a plan has none of.

  Two follow-up gaps surfaced by Codex's own review of this change (real
  findings, not rubber-stamped) and fixed in the same PR:
  - The oracle-source paragraph in `CLAUDE.md` named only the `[PLAN REVIEW]`
    PR body, but a plan can also reach approval via the manual/private review
    path (the disclosure carve-out or a broken-loop fallback) with no such PR
    to copy from. Broadened to name both sources — the PR template already
    did.
  - `agent-working-rules.md`'s "reviewers use review-status labels" rule was
    stated flat, with no carve-out for the GitHub structured-review transport
    that `code-review.md` and `plan-review-contract.md` both already document
    as having no label channel at all. Qualified it to point at both.
  - `.agents/PLANS.md` (the canonical plan template) had only a combined
    Product Intent section, so the manual-fallback oracle path had nowhere
    to paste a distinct Must Not Change / Settled Decisions from. Split into
    three sections, matching the `[PLAN REVIEW]` PR body template's shape.
- **Why:** a code diff can be internally sound — well-tested, correctly
  scoped, cleanly reviewed — and still be the wrong PR, because it quietly
  narrowed or dropped part of what David approved. Reviewing the diff against
  itself can't catch that; only an external oracle can, same reasoning
  already applied to plan review's PR-body oracle. The cumulative-diff fix
  closes the equivalent "diff is not the scope" gap on the fix-round loop.
  The output-format split closes a gap `code-review.md` had that
  `plan-review-contract.md` already fixed for itself in PR #254: asking a
  transport for a shape it cannot post degrades into silent partial
  compliance rather than a visible refusal. The three follow-up gaps are the
  same class of problem one level down: a policy refined in one shared doc
  needs its other statements (a template, a second doc's flatter restatement
  of the same rule) checked for the same refinement, not just the doc it was
  first written in — Codex's own review of this PR is the concrete evidence
  that check doesn't yet happen by default and is worth staying alert for.
- **Reference:** PR #257 (docs-only; a same-session second Codex round caught
  the three follow-up gaps above before merge). Companion contract:
  [`plan-review-contract.md`](./plan-review-contract.md#the-review-oracle-the-pr-body);
  full checklist: [`code-review.md`](../engineering/code-review.md); template:
  [`pull_request_template.md`](../../.github/pull_request_template.md);
  canonical plan template: [`PLANS.md`](../../.agents/PLANS.md); ceremony:
  `CLAUDE.md`'s *Always open a PR when work is done* and *Watching the PRs I
  open* sections.
- **Revisit if:** the oracle section proves to add PR-body overhead without
  catching real scope drift after a few real plan-derived PRs, or Codex's
  GitHub connector gains a channel that makes the two-surface split
  unnecessary.

---

### 2026-07-24 · Model policy rebuilt for Opus 5 + Fable 5: `opusplan` by default, effort as a second dial, Fable reached by subagent — and delegation capped
- **Decision:** Four changes to how Claude Code is configured and steered, after
  Opus 5's release:
  - **`.claude/settings.json` default model → `opusplan`** (was pinned
    `claude-sonnet-5`). Ops-shaped turns still run Sonnet; plan mode auto-upgrades
    to Opus with no ask. **Known gap, accepted:** `opusplan` upgrades *plan-mode
    turns only*, and most of our planning cycle happens outside plan mode — the
    pre-plan conversation, and the Codex plan-review loop, which **cannot** run in
    plan mode because it commits, pushes, and opens a PR. Claude must speak up and
    ask for Opus at those two moments.
  - **Effort (`low`…`max`, default `high`) is adopted as a second dial** alongside
    model tier. Opus 5 at `low`/`medium` is strong enough that "Opus is too
    expensive for this" is no longer automatically true.
  - **Fable 5 is reached via subagents (`model: fable`), not session switches** —
    a deliberate escalation for ambiguous/root-cause/multi-sitting work that has
    already resisted a cheaper tier. It is **not** the session default, and the
    `best` alias is explicitly rejected as a persisted default because it would
    put every ops turn on the most expensive model.
  - **Subagent delegation is capped**, and the three vendored skills that
    encouraged fan-out (`dispatching-parallel-agents`,
    `subagent-driven-development`, `verification-before-completion`) carry local
    calibration blocks.
- **Why:** Opus 5 inverts two of its predecessor's biases. It **over**-delegates
  where 4.8 under-delegated, and it **self-verifies** where 4.8 needed reminding —
  so guidance tuned for 4.8 now amplifies the wrong behavior and spends quota with
  no product-visible symptom for David to catch in UAT. Separately, much of the
  recommended Opus 5 prompt tuning (scope discipline, corrections, parallel-agent
  guidance) is **already applied by the Claude Code harness itself**, so
  duplicating it into `CLAUDE.md` would be redundant — only the repo-specific caps
  were added.
- **The verification split is the subtle one:** Anthropic's guidance is to delete
  verification instructions on Opus 5. We kept the skill's *truthfulness* core
  (no completion claim without fresh evidence — David can't read diffs, so
  Claude's word is his only pre-UAT signal) and dropped only the *verify-more*
  framing (every positive statement a gate, re-checking verified work, verifier
  subagents). Deleting the whole skill would have removed a guard David actually
  depends on.
- **Settled by verification, not recall:** hooks **cannot** switch the session
  model — `SessionStart` can *read* a `model` field, but no hook output, skill
  field, or env var writes it. Only David switches the session model. Don't
  relitigate this.
- **Reference:** `CLAUDE.md` → *Token / cost discipline* (the `opusplan` default,
  the effort dial, Fable routing, the delegation cap, and the
  what-can-switch-models note); `.claude/skills/VENDORED_SKILLS_NOTICE.md` records
  the three upstream deviations.
- **Revisit if:** (a) **Fable becomes available as an advisor** — Claude Code
  currently rejects `/advisor fable` and shows it as `temporarily unavailable`
  pending a rollout; a Fable advisor would automate mid-task escalation and is the
  single change that would most replace this manual policy; (b) `opusplan`'s
  plan-mode-only boundary proves too leaky in practice, in which case pin Opus for
  whole planning cycles instead; (c) an effort sweep shows Opus at `medium` is a
  strict improvement over Sonnet at `high`, which would simplify the tier table
  considerably.

---

### 2026-07-24 · Variants are independent facts — `parent_id` is kinship + show/hide only, never metadata inheritance
- **Superseded (2026-11-15):** variants are retired and the parent link dropped; see [Variants are retired](#2026-11-15--variants-are-retired-every-fact-stands-alone-and-the-existing-ones-are-deleted).
- **Decision:** A variant is a fact expressing **the same concept** as its root in
  slightly different words. `facts.parent_id` exists for exactly two purposes:
  recording that kinship, and letting the UI show or hide variants. It is **not**
  an inheritance link. A variant owns its own memes, taxonomy/enrichment, Visual
  Concept, and stock/AI images, and **inherits no metadata** from its root.
  Specifically: **enrichment classifies a variant on its own text only** (the
  root's wording is *not* passed as classifier context), so **re-wording a root
  does not invalidate or re-enrich its variants**. David, verbatim: *"the only
  thing that we should be doing with variants is tracking them as having a
  parent-child relationship to the master fact… other than being able to show or
  hide variants I don't want them to be dependent upon their parents for any
  metadata. A variant can have its own memes, can have its own visual taxonomy,
  can have its own enrichment, can have its own visual concept."*
- **Why:** The code had drifted into a partial-inheritance model that was never
  stated anywhere in the docs, so it kept getting re-derived and deepened —
  `GET /facts/:factId/pexels-images` **unconditionally replaced** a variant's own
  stock images with its root's (so a variant could never use its own), fact detail
  filled in the root's images for whichever kind the variant lacked, and
  `enrichmentJobs.ts` classified variants with the root's text as context (putting
  `parentId` + parent text in the staleness fingerprint, which cascaded
  re-enrichment on a root re-word). Because no canonical statement existed, a
  reviewer reading only the code asked for the inheritance to be **mirrored into a
  new save path** — evidence that undocumented drift propagates. Structural
  cross-references stay legitimate (the link itself, show/hide grouping,
  `factActivation.ts`'s reparenting `HAS_ACTIVE_VARIANTS` guard, related-facts
  exclusion); *metadata* cross-references do not.
- **Reference:** `docs/ai-context/taxonomy-and-enrichment.md` → *Variants are
  independent facts* (canonical rule) + glossary entry "Variant (of a fact)".
  Offending sites at decision time: `routes/facts.ts:233-243`,
  `routes/facts.ts:587-590`, `lib/enrichmentJobs.ts:140-206,354-386`. Correct
  existing pattern: `enrichmentVersioning.ts`'s field-preservation invariant.
  **`sendFactBackToReview`'s `HAS_ACTIVE_VARIANTS` guard, also removed:** it
  rejected sending a root back to review while it had an active variant,
  justified by the same now-fixed assumption ("refreshing a root out from
  under active variants could silently invalidate them"). Once variants
  classify from their own text only, that justification no longer holds, so
  the guard — and the bulk-picker pre-skip, the skip-reason surface, and the
  client-side error code that mirrored it — were removed too. The
  differently-motivated `HAS_ACTIVE_VARIANTS` on `factActivation.ts`
  (reparenting a fact that itself has active children) is unrelated and
  still stands; it shares the error-code name, not the reasoning.
  **Root-edit invalidation mechanism, also to remove (Codex review, PR #251):**
  the parent-context classification model spawned its own machinery to protect
  it, which becomes dead weight once enrichment stops using parent text —
  `factTextEditProtection.ts`'s `loadDirectVariantDependencies` (blocks a
  root text edit while any direct variant has an unresolved review or an
  active enrichment job, "since their enrichment was classified with the
  parent's text as context") and `confirmedFactTextEdit.ts:200-204`
  (clears every child variant's `lastProcessedSignature` on a confirmed root
  edit, marking them `stale_for_reprocess`). Once classification is
  independent, a root re-word has nothing left to invalidate in a variant, so
  this dependency-tracking path should be removed, not merely left unfired —
  a currently-blocking guard silently going dead is exactly the kind of drift
  this decision exists to prevent.
  **Root-only media generation, also to fix (Codex review round 2, PR #251):**
  several endpoints currently reject or silently skip variants outright, which
  is a more direct violation than the readers above — a variant can't get its
  own images at all today, not just "falls back to the root's":
  `admin.ts:1990` (`POST /admin/facts/:id/refresh-images` — explicit 400,
  "Images are only stored on root facts, not variants"),
  `admin.ts:1999-2013` and `2015-2034` (the `backfill-images` /
  `backfill-pexels` bulk jobs both filter to `isNull(parentId)`, silently
  never touching variants), and — user-facing, not just admin —
  `memes.ts:1324-1332` and `pulidJobs.ts:217-233` (AI meme/PuLID generation:
  explicit 400, "AI meme generation only supported on root facts"). The
  last two mean a legendary user cannot generate an AI visual for a variant
  fact **today**, which is the exact capability David asked for. Also
  `admin.ts:2077-2091` (`POST /admin/facts/backfill-ai-memes` — a separate
  route from `backfill-pexels`, missed in the first pass of this list; both
  its `force` and non-`force` branches query `isNull(factsTable.parentId)`
  only, Codex review round 3).
  **This enumeration is illustrative, not exhaustive** — two consecutive
  review rounds each found a root-only site the previous pass missed, which
  is itself the signal: the follow-up code PR must do its own repo-wide sweep
  (e.g. every `parentId`/`isNull(factsTable.parentId)` site that touches
  images, enrichment, or AI generation) rather than trust this list as
  complete.
- **Revisit if:** we ever want a deliberate "concept-level" shared-metadata layer.
  That would be a **new explicit entity** (a concept/cluster the root and variants
  both point at), not a revival of parent-inheritance through `parent_id`.
- **Status: DONE (PR #256).** Every site enumerated above is fixed, plus the
  bulk-backfill routes converted to a durable async queue (new `fact_pexels`
  and `fact_ai_meme_backfill` lanes) and a bounded repeated-failure circuit
  breaker added to bulk-send-back so a persistently-failing fact can't create
  an unbounded number of retry cycles nor be silently declared "migration
  complete" while still excluded. See
  `docs/tests/Replit/PR293_NCMEC_CYBERTIPLINE_TEST_RUN.md`
  for the verification record. (The PR256 UAT script was retired unrun on
  2026-11-18 with variants themselves, PR #970; David's Q2 on Issue #562.)
  This entry was a forward-looking "sites to fix" list at decision time — it
  now describes fixed behavior, not a plan.

### 2026-07-24 · Deferred engineering work gets one durable backlog, split from the product roadmap
- **Decision:** Created [`docs/engineering/deferred-work.md`](../engineering/deferred-work.md)
  as the single home for engineering/security/maintenance work consciously
  deferred — parked dependency bumps, security-hardening follow-ups, toolchain
  deprecations, code-level tech debt, infra/operational tuning. Scope is
  **engineering only**: deferred *product/feature* work stays in
  [`current-roadmap.md`](./current-roadmap.md)'s "Explicitly deferred work"
  section, cross-linked, not duplicated. Every entry carries four required
  fields — **what / why-deferred-now / cost-of-waiting / revisit-trigger** —
  so an item with an unfired trigger reads as *correctly parked*, not
  forgotten debt. The weekly `/maintenance` skill gained a step that re-checks
  every trigger and reports fired ones as decision items (never auto-acts on
  them — an explicit, narrow exception lets it commit backlog-doc updates
  directly, since that's docs-only with zero behavior change).
- **Why:** David asked directly for a way to track deferred maintenance/
  security/cleanup work without either building up invisible technical debt
  or blocking launch chasing an idealized codebase — the four-field format is
  the answer to both failure modes at once (a "why deferred" line gives
  explicit permission to wait; a "revisit trigger" as a condition, not
  "someday," keeps it from rotting into a graveyard). Everything security- or
  maintenance-shaped that had been scattered across the roadmap and
  `security-model.md` (the C5/C9 hardening follow-ups, the async-jobs pool-max
  deferral) was consolidated in — "keep everything in one place" (David).
- **Reference:** PR #245 (the doc + `/maintenance` wiring), PR #246 (the first
  real use of the process — see below).
- **Revisit if:** the engineering/product split proves awkward in practice
  (an item genuinely straddles both), or the four-field format proves too
  heavy for trivial items — surface either to David rather than quietly
  drifting the format.

### 2026-07-24 · Dependabot alert triage found the "safe patch" bumps parked in PR #243 were actually 9 disclosed CVEs, including a SQL injection in the production ORM
- **Decision:** Split `drizzle-orm` (0.45.1→0.45.2), `vite` (7.3.1→7.3.6,
  fixing 3 dev-server CVEs), `esbuild` (0.27.3→0.28.1, a direct
  `artifacts/api-server` devDependency), and `fast-uri` (3.1.0→3.1.4 via a
  pnpm `overrides` entry, fixing 4 CVEs, transitive through `ajv`) out of the
  parked Dependabot group PR #243 and shipped them immediately in PR #246 —
  zero code changes, verified via typecheck/build/codegen-drift and PR #243's
  own already-green `Test`/`Frontend Test`/`E2E Smoke` runs against the same
  resolved versions. `sharp`/`esbuild`'s original blocker (sharp 0.35's
  typings regression) stays untouched and parked — see the sharp entry in
  `deferred-work.md`, which was also corrected: it had claimed sharp 0.34.x
  "has no known CVE," which was wrong (libvips-inherited CVEs, alert tagged
  `Direct`).
- **Why:** A full manual triage of all 54 open Dependabot alerts (screenshots
  — this environment has no API/tool access to the Dependabot Alerts
  endpoint) found that three of the four packages bundled in #243 close real,
  disclosed High-severity CVEs — most importantly
  [CVE-2026-39356](https://github.com/advisories/GHSA-gpj5-g38j-94v9), a SQL
  injection in `drizzle-orm`, our direct production ORM. Waiting on the
  unrelated `sharp` blocker would have left a live SQL-injection fix sitting
  unshipped indefinitely.
- **Reference:** PR #246 (full CVE list, GHSA links, and verification in the
  PR description); `deferred-work.md`'s "Dependencies & toolchain" section.
- **Revisit if:** never — this specific decision (the 9-CVE split-and-ship) is
  closed. The ~40 remaining lower-severity alerts are a **separate, still-open
  question** — tracked with an actual weekly-checked revisit trigger in
  `deferred-work.md`'s "Dependencies & toolchain" section, not just mentioned
  here, so `/maintenance` doesn't lose track of them.

### 2026-07-23 · Fact lifecycle closed: one entrance, one exit — activation is moderation-only, and deactivation is reversible through moderation, not a direct toggle
- **Superseded in part (2026-11-15):** the variant parts (activation's active-root check, the reparent guard, cascade deactivation, variant creation as an ingestion path) went with variants; see [Variants are retired](#2026-11-15--variants-are-retired-every-fact-stands-alone-and-the-existing-ones-are-deleted).
- **Decision:** Two invariants, now enforced end-to-end (Phase 2 fact-lifecycle
  closure):
  - **One exit.** A fact can only become `is_active = true` through a single
    chokepoint, `activateFact` (`artifacts/api-server/src/lib/factActivation.ts`),
    called from exactly one place (`approveForProduction`). It re-validates, inside
    the activating transaction, that the fact carries a non-empty Visual Concept and
    that a variant's parent is still an active root — backstopped by a DB CHECK
    constraint (`facts_active_requires_concept`) so no writer, present or future,
    can create a live fact without a concept even by mistake. David, verbatim: "in
    order for the fact to be released into production, it must have a Visual
    Concept so that the image and video engines have something to work with when
    we make memes."
  - **One entrance.** Every way a fact enters the system — manual submission, bulk
    import, and variant creation — funnels through one primitive,
    `createTriageReview` (`artifacts/api-server/src/lib/moderationStaging.ts`), so a
    fact can never be born active or already enriched; it always starts at Stage 1
    (triage). `facts.is_active` defaults to `false` now (was `true`). David,
    verbatim: "there should only be two ways that a fact gets into the system...
    manual path where a user submits a fact... [and] a bulk import. In both those
    cases, the ingestion of the fact should put it on stage 1 of the moderation
    flow where it needs to be triaged, then enriched, then activated."
  - **The admin Active toggle is deactivate-only, and activation is
    moderation-only** (David-confirmed: "There's no point in having a fact in the
    database if it hasn't gone through moderation"). Deactivating a fact — directly,
    cascaded from a deactivated parent, or swept by the one-time grandfather
    backfill for pre-existing facts with no valid concept — is enforced for its
    *lifetime*, not just at activation: `cascadeDeactivateActiveChildren` runs on
    every write path that can flip a root inactive (PATCH, DELETE soft/hard,
    approved-text edits), so an active variant can never be stranded under an
    inactive/missing root.
  - **Deactivation is not a dead end.** Closing the direct-reactivate toggle
    initially left no path back for a deactivated fact at all (Codex found this
    gap in review — `sendFactBackToReview`, the only "send back to review"
    primitive, requires the fact to already be active). David asked for the fix
    rather than deferring it:
    `POST /admin/facts/:id/resubmit-for-moderation` re-enters an inactive fact at
    `prep_pending`, exactly like a first-time staging fact, reusing its existing
    id/history (no duplicate row) and riding the same pipeline back to production
    approval.
- **Why:** without both invariants closed together, a fact could still reach
  production without ever being triaged (a direct `POST /facts`, now removed) or
  without a Visual Concept (a stale enrichment, a hand-edit, a future writer that
  forgets the check) — the DB CHECK and the single chokepoint make both
  structurally impossible rather than merely policy.
- **Reference:** PR #242. Spec:
  [`moderation-workflow.md`](./moderation-workflow.md). Manual:
  [`3-moderation.md`](../manual/3-moderation.md).
- **Revisit if:** a future ingestion path is added (e.g. a partner API) — it must
  funnel through `createTriageReview` too, or this invariant silently breaks for
  that path alone.

---

### 2026-07-23 · Recurring failure patterns become CI guards, not just doc updates
- **Decision:** When a mistake already recorded in `known-failure-patterns.md`
  happens a **second** time, the default response is a deterministic CI check
  in `.github/workflows/build.yml` that makes the mistake impossible to merge
  — not a stronger doc warning or a one-off correction. This applies to any
  reviewer (Codex or Claude), not just the agent that adds the guard.
- **Why:** the `api-zod`/codegen-revert entry in `known-failure-patterns.md`
  already existed, was correct, and was consulted by nobody at the moment it
  recurred (PR #228) — a docs-only warning can't stop a mistake that happens
  before anyone thinks to check the doc. A CI guard can't be skipped that way.
  `scripts/check-codegen-drift.sh` (wired into the `Build` job as
  `pnpm run check:codegen-drift`) is the first instance of this principle.
- **Reference:** PR #236; the extended entry in
  [`known-failure-patterns.md`](./known-failure-patterns.md); the review
  checklist addition in
  [`code-review.md`](../engineering/code-review.md).
- **Revisit if:** never — standing engineering practice, not a one-off.

---

### 2026-07-22 · Visual Strategy Override is presence-based (no enable toggle); Visual Concept is required to save AND to release — one card is its only surface
- **Decision:** Three linked changes to the moderator Visual Strategy Override (VSO):
  - **Presence-based activation — the `enabled` boolean is retired.** Every VSO
    sub-field applies on its own whenever it is non-empty; there is no master
    switch. The two compiler gates that read `ov?.enabled` (`activeOverride()` in
    `nanoBanana2.ts`, `resolveRenderPolicy()` in `imagePromptGeneration.ts`) now do
    a plain presence check. **Keystone invariant:** an all-empty override compiles
    byte-identically to the old `null`/absent override (every consumer no-ops on
    empty). No migration — Zod strips the legacy `enabled` key from stored rows on
    parse (pre-launch, and David is re-doing all facts anyway).
  - **The Visual Concept (`coreSceneOverride`) is REQUIRED and blocking.** A blank
    concept blocks the admin **save** itself — the enrichment PATCH and the
    review-candidate PATCH reject it `400 visual_concept_required` — **and** blocks
    **production approval** (`CONCEPT_MISSING` on approve-visual-concept and the
    first-time/refresh production-approval paths). This **supersedes D1** of the
    "mandatory human gate" entry below: the gate no longer keys on a *saved,
    **enabled**, non-empty* concept — `enabled` is gone, and the requirement now
    also bites at save time, not only at approval. Rationale (David, verbatim): "in
    order for the fact to be released into production, it must have a Visual Concept
    so that the image and video engines have something to work with when we make
    memes."
  - **One editing surface.** The core-scene field was removed from the Advanced
    Options `VisualStrategyOverridePanel`; the prominent `VisualConceptCard` is now
    the single scene-editing surface, on both the Moderation Step-2 flow and the
    Facts page (Option 1 — David dislikes the duplicate/confusing surface).
- **Why:** The enable toggle added a confusing "populated but off" state with no
  real value — presence is a clearer, self-evident model. Requiring the concept at
  save (not only at approval) makes "a fact can't be released without something for
  the engines to render" a hard, early invariant.
- **Consequence accepted:** partial/hashtag-only admin saves that touch enrichment
  now require a non-empty concept — David explicitly accepted this blast radius.
- **Scope note (fast-follow):** the system-wide *activation guard* (no
  `isActive:true` without a concept) and the *ingestion→Stage-1 routing* principle
  (below) are a deferred pre-launch fast-follow ("Head 2"), not this change.
- **Ingestion principle (recorded now, David verbatim):** "there should only be two
  ways that a fact gets into the system. The first is the manual path where a user
  submits a fact. The second is a bulk import. In both those cases, the ingestion of
  the fact should put it on stage 1 of the moderation flow where it needs to be
  triaged, then enriched, then activated. If we ever have a future way of ingesting
  a fact (API for example) then it should also just be filling the front of that
  production pipeline."
- **Reference:** this PR (VSO presence-based + required concept, Head 1); see
  [`visual-pipeline.md`](./visual-pipeline.md) and
  [`moderation-workflow.md`](./moderation-workflow.md).
- **Revisit if:** the two ways a fact enters the system change, or the concept is
  later split per-scenario (as D1's revisit note already contemplates).

### 2026-07-22 · Speech & thought bubbles: a dedicated 900-char budget pool, funded by raising the prompt ceiling (not by shrinking an existing reserve)
- **Decision:** moderator-authored (and AI-proposed) speech/thought bubbles get
  their **own** rendered-length budget pool, `BUBBLE_DIRECTIVES_RENDERED_MAX =
  900`, funded by raising the engine prompt ceiling `PROMPT_TOTAL_BUDGET` 6000
  → **6900** — not by shrinking `CORE_SCENE_RENDERED_MAX`,
  `MODERATOR_ADDITIONS_RENDERED_MAX`, or `PROMPT_OUTER_MARGIN`. Bubbles are
  measured (and budgeted) completely separately from the existing "moderator
  additions" pool, so the two can never double-count and a bubble-heavy save
  can never silently eat another field's guaranteed capacity.
- **Why:** the merged pre-bubble budget (PR #224) was already fully allocated
  with zero spare margin, so *some* reserve had to move for bubbles to exist at
  all. Every existing reserve had already been set deliberately (each behind
  its own approval gate) — reducing one to make room for a brand-new feature
  would silently change a contract David already approved for unrelated
  content. NB2's actual context window (~131K tokens) has ample headroom below
  6900 chars, so raising the ceiling costs nothing at the engine level; the
  ceiling exists purely as editorial discipline against bloated authoring, not
  an engine capacity limit.
- **Reference:** PR #229 (plan rev 5, David-approved 2026-07-22). See
  [`visual-pipeline.md`](./visual-pipeline.md#render-time-prompt-budget) for
  the mechanics (measurement method, the escaping-precision follow-up fix).
- **Revisit if:** render evidence shows 900 chars is too tight for the bubble
  count/length the product actually needs (revisit the pool size, not the
  "separate pool, ceiling raise" funding model), or a future feature needs
  budget headroom and 6900 no longer has slack to give.

---

### 2026-07-22 · Plan review automated via a Codex draft-PR loop (replaces the manual ChatGPT paste)
- **Decision:** plan review now runs through **Codex on a dedicated,
  never-merged draft PR** instead of David hand-pasting each plan into ChatGPT.
  Claude commits the plan to a `plan-review/<slug>` branch, opens a
  `[PLAN REVIEW] … — DO NOT MERGE` draft PR, and iterates (revise → explicit
  `@codex review`) until Codex has **no substantive objections, minimum 3
  rounds**; the PR is then **closed unmerged**. Codex reviews against a shared
  contract, not its default code-review persona. **Codex convergence is not plan
  approval — only David approves.**
- **Why:** it removes the iPad copy-paste loop, gives the reviewer direct repo
  context (structurally better than a detached markdown upload), and leaves a
  durable, attributable review trail. Same OpenAI models as ChatGPT — but the
  reviewer **harness/contract matters more than the model**: the default Codex
  GitHub reviewer is tuned for serious *code* defects and can stay silent on a
  plausible-but-incomplete plan, so the loop gives Codex an explicit plan-review
  contract instead of relying on that persona.
- **Doc-routing principle applied:** the *review contract Codex executes* is
  **shared** ([`plan-review-contract.md`](./plan-review-contract.md), routed
  from [`AGENTS.md`](../../AGENTS.md)); the *workflow ceremony Claude drives* stays
  **Claude-specific** — detailed in the `plan-review-loop` skill
  (`.claude/skills/plan-review-loop/SKILL.md`), with only the guardrails that
  must fire without the skill loaded resident in `CLAUDE.md`. Instructions
  live where the agent that runs them reads — a narrower, correct split than
  mirroring one agent's whole workflow into the shared docs.
- **Guardrails (each a deliberate why):** a **public-repo disclosure check**
  keeps security-sensitive/confidential plans off the public PR channel (a
  closed-unmerged PR is still public history — see
  [`known-failure-patterns.md`](./known-failure-patterns.md#not-merged--not-disclosed-public-repo-pr-history));
  **external API/SDK/pricing claims are verified by Claude** (which has web
  access) and recorded in the plan, since Codex's review environment may be
  network-restricted; **model tier** — the whole plan-review loop is *planning*
  and stays on Opus, the only downshift to Sonnet being execution of a *simple*
  approved plan.
- **Reference:** PR #226. Operational contract: the `plan-review-loop` skill
  (`.claude/skills/plan-review-loop/SKILL.md`); reviewer contract:
  [`plan-review-contract.md`](./plan-review-contract.md).
- **Revisit if:** the loop ledger (`.agents/metrics/loop-ledger.md`) shows
  Codex's plan reviews are too shallow — e.g. a self-inflicted share that
  climbs without bound, or rounds converging on zero findings that a manual
  read would have caught. The PR **transport** stays good regardless; the fix
  would be to swap the **reviewer** (a dedicated Codex task/Action, or manual
  review for the substance) while keeping the draft-PR channel.

### 2026-07 · NB2 render pipeline hardened: terminal async failures, a measured prompt budget, 6000-char ceiling
- **Decision:** three coordinated hardening changes to the Nano Banana 2 render
  pipeline, shipped together:
  1. **Terminal vs retryable async failures.** `HandlerResult` gained an
     additive `retryable?`/`code?` shape (existing `{ok:false,error}` handlers
     are unchanged and still retry with backoff); a handler opts into
     `terminalFailure(code, message)` for a **deterministic** failure — the
     worker marks the row `failed` on the first attempt instead of burning
     retries. The image-prompt worker now classifies invalid frozen
     enrichment, an unresolved personalization token, planner
     validation-exhaustion (vs. a genuinely transient provider/timeout
     failure — `ImagePromptError` now carries a `validation_exhausted` vs
     `provider_failure` cause), a compiler throw, and a budget overflow as
     terminal, each with a typed `error_code` persisted alongside the
     human-readable `error` (new nullable `image_prompt_attempts.error_code`
     column) so the poll payload never requires parsing a "code: message"
     string.
  2. **The moderator prompt budget is *measured*, not estimated.**
     `measureRequiredPromptBudget()` compiles the fixed-shape prompt through
     the **real** Nano Banana 2 compiler across all three subject modes (at
     max-bound identity, max style copy, the longest fixed policy branches,
     the age-transform binding) to derive the compiler's true fixed overhead,
     and a proof test asserts it still fits the reserved budget — so a future
     compiler wording change that grows a required section fails CI instead
     of silently eating the moderator's authoring pool. The engine's prompt
     ceiling was raised from **4000 → 6000 chars**: David questioned the
     original 4000 mid-build — Nano Banana 2's real context window is ~131K
     tokens, so 4000 was editorial discipline against bloated prompts, not an
     engine capacity limit, and it left the moderator pools with zero margin.
     Approved split (all four terms sum to exactly 6000):
     `FIXED_REQUIRED_RESERVE_BUDGET=1750` (measured, unchanged) +
     `CORE_SCENE_RENDERED_MAX=2000` + `MODERATOR_ADDITIONS_RENDERED_MAX=1500` +
     `PROMPT_OUTER_MARGIN=750`. `CORE_SCENE_RAW_MAX` was restored to **1500**
     (matching the frontend editor's `CORE_SCENE_MAX_CHARS` and the candidate
     generator's `CANDIDATE_SCENE_MAX_CHARS`, both already 1500) rather than
     kept at the earlier plan's lowered 1200, so a save is never rejected by
     the budget gate for content the authoring UI itself presented as valid.
     The compiler no longer silently hard-truncates required content that
     overflows the budget (the old truncation could cut the STRICT
     CONSTRAINTS safety guardrails, which sit at the end of the assembled
     prompt) — it now surfaces `diagnostics.requiredBudgetOverflow` and the
     worker fails terminal (`required_budget_overflow`) instead.
  3. **The moderator-additions save check is measured through the compiler
     too, not summed from raw field text** (found by Codex mid-review, fixed
     before merge). The save-time aggregate check originally summed each VSO
     field's raw projected length, which undercounts what the compiler
     actually emits — `"Do not …"` negation prefixes on forbidden details,
     `"label: "` role-binding forms, `"; "`-joins between list entries, and
     per-section labels that only appear once a field is populated. A save
     that check accepted could still overflow at render. Fixed the same way
     as #2 — measure, don't guess: `measureModeratorAdditionsEmission()`
     compiles the fixed shape twice per mode (once with the override's
     worst-case-projected content, once with an empty override) and takes the
     delta, so every fixed cost cancels and what's left is exactly the
     additions' true compiler-emitted contribution.
  4. **Global `look_styles` copy trimmed** to a canonical ≤180-char catalogue
     for all 18 named styles via a per-column guarded migration (an
     admin-customized column is never overwritten); `RENDER_STYLE_COPY_MAX_CHARS`
     restored from a same-arc stopgap of 250 back to its intended 180.
- **Why:** the render pipeline previously retried every failure uniformly
  (wasting attempts on failures no retry could fix) and could silently
  truncate its own safety guardrails under budget pressure; the moderator
  authoring limits were invented numbers nobody could prove were safe. Measure
  real system behavior, fail loud and typed when a failure is deterministic,
  never silently drop a safety constraint.
- **Reference:** PR #224;
  [`visual-pipeline.md`](./visual-pipeline.md#render-time-prompt-budget),
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues),
  `lib/api-zod/src/promptBudget.ts`,
  `artifacts/api-server/src/lib/imagePrompt/promptBudget.ts`,
  `artifacts/api-server/src/lib/asyncJobs.ts`.
- **Revisit if:** the 6000-char split ever feels too tight/loose in practice
  (it's a one-line constant change, re-validated by the live-compiler proof
  test) — see `lib/api-zod/src/promptBudget.ts`.

### 2026-07 · Render identity + style are frozen at attempt-construction time, not re-resolved live by the worker
- **Decision:** the image-prompt async worker used to re-query the user's
  displayName/pronouns and re-resolve the selected look-style **live**, every
  time it ran — even though the fact text had already been frozen at enqueue.
  `prepareImagePromptAttemptInputs()` now resolves + freezes BOTH inputs once,
  at the moment the user clicks generate, and renders the fact text from that
  SAME frozen identity; the worker reads the frozen `PromptIdentitySnapshot` /
  `ResolvedRenderStyleSnapshot` off `render_controls` instead of re-deriving
  them, falling back to live resolution only for pre-existing attempt rows.
  Wired into both user-facing generate routes
  (`/memes/ai/:factId/generate-v2` and the generic branch of `/generate`).
  Separately, the identity fed **into the image prompt** (not the composited
  meme caption, which is untouched) is reduced to a short prompt-safe name —
  first name, else the first token of displayName, else the canonical
  fallback, grapheme-safe-bounded to `RENDERED_IDENTITY_NAME_MAX` (20 chars).
  This is a render-time reducer, NOT a new profile storage bound —
  `validators/personalName.ts` remains the sole source of truth for what a
  user may store.
- **Why:** a profile-name edit or a look-style edit/deactivation landing in
  the window between enqueue and worker execution could previously produce a
  render whose frozen fact text and whose live-resolved identity/style
  disagreed with each other — or an invalid/deactivated style silently
  degraded to "no style" instead of surfacing an error. No reason to feed a
  full (potentially very long) display name into an image model either.
- **Reference:** PR #223;
  [`visual-pipeline.md`](./visual-pipeline.md#frozen-render-inputs-identity--style-reproducibility),
  `artifacts/api-server/src/lib/imagePrompt/prepareAttemptInputs.ts`,
  `promptIdentity.ts`, `styleResolution.ts`.
- **Revisit if:** a fourth render entry point (moderation/eval) needs the same
  freezing — today those paths use fixed sample identities and no live style,
  so they were already reproducible without this change; converting them is a
  clean follow-up if that stops being true.

### 2026-07 · dev-admin-login backdoor hardened fail-closed
- **Decision:** `GET/POST /api/auth/dev-admin-login` — which mints a
  bootstrap-admin session for any caller — is gated fail-closed by
  `isDevAdminLoginEnabled()`: OFF by default, opt-in only via
  `ENABLE_DEV_ADMIN_LOGIN=true` for a **non-production** preview, and NEVER
  enabled in production even if the flag is set. When disabled the handler 404s
  (no session, no cookie), and `app.ts` withholds the permissive CORS +
  origin-exemption; the UI trigger no-ops outside a dev build. The enabled path
  rotates the session (fresh sid, delete old — closes fixation) and sanitizes
  `returnTo`. Supersedes the earlier pre-launch decision to leave it open (that
  deferral is now closed).
- **Why:** it was the single highest-severity finding — unauthenticated
  privilege escalation — and must be inert on any live deployment. The flag
  preserves David's Replit-preview admin shortcut (set it in that env) while
  guaranteeing production can never enable it.
- **Reference:** finding C1, PR #221;
  [`security-model.md`](./security-model.md#dev-admin-login-backdoor-c1),
  `devAdminLogin.ts`.
- **Revisit if:** the preview admin workflow needs a different mechanism, or the
  flag's env-var contract changes.

### 2026-07 · Membership is granted only for Stripe products tagged `overhype_membership=true`
- **Decision:** "Does paying for this grant Legendary?" is decided by a
  positive allowlist keyed on the Stripe **product** metadata tag
  `overhype_membership=true`, enforced at the **grant layer** (checkout,
  subscription switch, the synchronous confirm endpoint, AND the webhook —
  grant *and* cancellation), not just at checkout. One-time grants verify the
  actual purchased product from the Checkout Session line items, never the
  mutable `membership=true` PI metadata stamp.
- **Why:** checkout previously accepted any active price and granted Legendary
  for any succeeded payment, never checking *which* product — a price/tier
  tampering hole that goes live the moment a non-membership product exists.
  David confirmed non-membership purchases are coming (render credits), so a
  product-metadata allowlist keeps the "is this membership?" decision next to
  the product in Stripe (no env/config to drift), and the grant layer is the
  authoritative gate because the webhook — not checkout — is what actually flips
  the tier.
- **Reference:** finding C6, PR #214;
  [`security-model.md`](./security-model.md#payment-trust--membership-grants-c6),
  `artifacts/api-server/src/lib/membershipPricing.ts`.
- **Revisit if:** membership products ever need per-mode (test/live) isolation
  beyond what the product tag gives, or a non-Stripe entitlement source appears.

### 2026-07 · `isPublic=false` on a meme means owner-only/secret
- **Decision:** A meme with `isPublic === false` is visible **only** to its
  creator or an admin — not "unlisted but link-shareable." Every non-owner
  (logged-in or not) gets a **404** (not 403), private responses are
  `no-store` and excluded from the Cloudflare public cache and OG preview, and
  the visibility gate runs *before* the soft-delete 410 so a deleted private
  meme is indistinguishable from a missing one.
- **Why:** David's explicit product call during the review — "private" is
  secret, so slug unguessability is not authorization. 404-over-403 avoids
  confirming a private meme exists.
- **Reference:** finding C3, PR #213;
  [`security-model.md`](./security-model.md#authorization--objects-media-and-memes),
  `artifacts/api-server/src/lib/memeVisibility.ts`.
- **Revisit if:** an "unlisted, link-shareable" tier is ever wanted as a
  *distinct* third state (it would be a new value, not a reinterpretation of
  `isPublic=false`).

### 2026-07 · Split the async-jobs worker into fast/render/bulk lanes
- **Decision:** The single async-jobs worker (`runAsyncJobsWorker`) that
  dispatched all queues through one FIFO claim query, one concurrency pool, and
  one shared re-entrancy guard is now **three independent lanes**, each with
  its own timer, its own closure-local re-entrancy guard, its own queue filter,
  and its own concurrency bound:
  - **`fast`** (`fact_send_back`, `projection_repair`) — pure-DB admin actions,
    2s poll / concurrency 2.
  - **`render`** (`image_prompt_generation`, `image_generation`) — single-item,
    moderator-watched renders, 5s poll / concurrency 3.
  - **`bulk`** (everything else: `enrichment`, `fact_enrichment_backfill`,
    `fact_pexels`, `fact_visual_concepts`, `email`,
    `review_render_scenarios_prepare` — the default for an unannotated queue)
    — 5s poll / concurrency 3 (down from the old shared default of 4).

  `registerJobHandler(queue, handler, { lane })` assigns a queue's lane
  (defaults to `bulk`); `asyncJobsTick` takes an options object
  (`{ queues?, maxConcurrency?, lane? }`) so a lane can filter its own claim and
  set its own concurrency, with `undefined` reproducing the exact legacy
  all-queues query. A queue's lane governs ONLY scheduling — retry/backoff,
  dedupe, and claim ordering (`nextAttemptAt, id`) are unchanged.
- **Why:** the shared worker caused real head-of-line blocking: a
  pure-DB admin action (Taxonomy Health "Send back to review," no model call)
  could sit in "Queued…" for 30s+ behind slow LLM/image-gen jobs claimed in the
  same batch or an unfinished prior tick, and a moderator-watched "test render"
  could wait behind an unrelated bulk backfill batch. David reported both
  symptoms directly. A 2-lane split (fast vs. everything else) was considered
  and rejected in favor of 3, specifically so moderator-watched renders also
  get isolation from bulk background batches, not just from the pure-DB
  actions. See the new "Head-of-line blocking in a shared background worker"
  pattern in
  [`known-failure-patterns.md`](./known-failure-patterns.md#head-of-line-blocking-in-a-shared-background-worker).
- **Reference:** PR #216; see
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues).
- **Revisit if:** pool-acquisition wait time or provider rate-limit errors
  appear under simultaneous fast+render+bulk+HTTP load — the three lanes' combined
  handler concurrency (2+3+3=8) was deliberately kept under the DB pool's
  default `max` of 10, but raising that `max` was explicitly left out of scope
  and may become necessary. *(Superseded 2026-07-30 on the pool-`max` point:
  see [PR #288's entry](#2026-07-30--async-jobs-db-connection-pool-max-raised-to-20-explicit-and-derived--supersedes-pr-216s-deferral) — `max` is now 20, explicit and derived. This
  entry's other clause stands.)* Also revisit if a future queue needs its own
  distinct lane rather than defaulting into `bulk`.
  **Premise qualified 2026-07-30 (PR #291):** the handler-concurrency-vs-pool-`max`
  comparison this bullet rests on is not apples-to-apples — a handler holds a
  connection for the claim and finalize transactions and for whatever DB work
  it does itself, but **not** while awaiting an external provider, which for
  the provider-bound lanes is most of a job's wall-clock — so the headroom
  implied here overstates the real contention, which has never been measured. **Superseded in part the same day:** PR #288 raised
  the ceiling explicitly (`POOL_MAX_DEFAULT = 20`, derived from measured
  production capacity), so the `max` this bullet treats as fixed at 10 no
  longer holds either — that item is resolved and no longer tracked in
  `deferred-work.md`. The reasoning above is left as the record of what was
  decided at the time; see
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues).

---

### 2026-07 · Auto-tokenize admin Visual-Concept authoring on Save
- **Decision:** Moderators author the Visual Strategy Override's rendered
  fields (Visual Concept, required/forbidden details, role visual roles,
  policy guidance) in **plain English** — naming the subject naturally, not
  hand-typed personalization tokens. Clicking **Save** runs every changed
  field through the same tokenizer core fact submission uses and **shows the
  tokenized result in the field** before it persists (shown-and-correctable,
  not a silent swap). A one-click model was chosen over a two-click
  review-then-confirm pause. A role binding's `entity` field is the one
  exception: it is a plain "subject"/role label, never tokenized — typing the
  subject's own name there auto-normalizes to `"subject"`, and a typed token
  is rejected as an error (client-side and via a hard schema backstop).
- **Why:** hand-typing tokens (possessive/reflexive/conjugation pairs) was
  error-prone and was the direct cause of the double-naming bug the compiler
  redesign (below) had to clean up; reusing the existing fact-submission
  tokenizer avoids a second, divergent tokenization implementation; showing
  (not hiding) the result keeps the moderator in control, mirroring the
  product's existing write→preview→confirm pattern for fact submission. The
  one-click model was David's explicit call over a review-pause UX.
- **Reference:** PR #206; see
  [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md#shared-core-fact-submission-and-admin-visual-concept-authoring-pr-206)
  and
  [`visual-pipeline.md`](./visual-pipeline.md#visual-strategy-override-authoring-auto-tokenize-on-save).
- **Revisit if:** a second *named* character in authored prose becomes a
  frequent real-world problem — today it's mitigated only by an authoring rule
  + tooltips (name only the subject, use roles for everyone else), not a hard
  server-side block; a scene-aware tokenizer prompt is the deferred fix if
  that mitigation proves insufficient.

### 2026-07 · Visual Concept leads the compiled prompt; REFERENCE INTERPRETATION retired
- **Decision:** The compiled image prompt now leads with the moderator-authored
  **CORE SCENE** (Visual Concept), immediately followed by an identity/reference
  clause (i2i) or a short task line (t2i); every other section is either
  operational (identity, style, policy) or **strictly additive** — it earns its
  place only by contributing a concrete detail the Concept didn't already
  state, de-duped by content-word contiguity against the emitted text (not a
  bare substring check). The old `REFERENCE INTERPRETATION` section — which
  could structurally double a subject's name ("Alex is Alex leans against the
  bar…") when a role binding already named the subject — is retired entirely,
  replaced by the additive `ROLE DETAILS` section
  (`composeAdditiveRoleDetails`), which never doubles a name.
- **Why:** image engines weight earlier prompt text more heavily, so burying
  the authoritative scene behind reference/identity boilerplate worked against
  the very thing meant to drive the render; the retired compose function's
  `"${subject} is ${role}"` template had no guard against the role already
  naming the subject, which is exactly the shape a moderator's role binding
  produces once role labels get token-canonicalized.
- **Reference:** PR #192, #198; see
  [`visual-pipeline.md`](./visual-pipeline.md#prompt-compiler).
- **Revisit if:** render quality regresses because `ROLE DETAILS` drops
  something genuinely needed — dropped candidates are recorded in
  `diagnostics.droppedCandidates` with a reason, so this is debuggable rather
  than a guess.

### 2026-07 · Processing signatures + engine revision; bulk send-back is initiation, never completion
- **Decision:**
  - Staleness gets a second, orthogonal dimension alongside the existing
    `classificationPromptVersion` check: a `ProcessingSignature` (engine
    revision + 4 code-version constants) stamped on `facts.lastProcessedSignature`
    at classify time. Engine/model IDs are deliberately **excluded** — a config
    toggle would otherwise flip corpus-wide staleness — so an LLM/engine swap
    registers only via a manual, admin-audited **`engineRevision` bump**
    ("Mark major update"), not automatically.
  - **First-time approvals stamp fresh; direct live re-enrich never stamps.**
    A newly-approved fact is never stale-for-reprocess on day one, but an
    already-live fact only becomes fresh by going through the versioned
    refresh (send-back → promote) — a direct re-enrich writes `facts.*`
    straight and can't clear the flag.
  - **Bulk "reprocess" (PR4) is bulk *initiation*, never bulk *completion*.**
    It fans the existing single-fact send-back primitive out across many stale
    facts via the async-jobs queue — every fact still has to clear **both**
    human moderation gates (Visual Concept, then Test Renders) before it can
    promote. Nothing auto-promotes.
- **Why:** David's initial instinct was that "bulk reprocessing" shouldn't
  exist at all, since the (concurrently rebuilt) three-step moderation process
  requires a human in the loop — and that instinct is correct for bulk
  *completion*. The resolving reframe: a refresh's Visual Concept is *carried
  forward* from the live fact (not rebuilt from scratch) via the send-back
  primitive's seeded override layers, so initiating many refreshes at once
  doesn't bypass or weaken the human gates — it just fills the moderation queue
  faster than clicking the single-fact button hundreds of times. Excluding
  engine/model IDs from the signature (vs. stamping them automatically) avoids
  every config toggle silently invalidating the whole corpus; the manual bump
  keeps that invalidation an explicit, audited admin act.
- **Reference:** PR #168 (ProcessingSignature + Taxonomy Health lens), PR #205
  (bulk send-back); see
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md) and
  [`async-ui-status.md`](./async-ui-status.md).
- **Revisit if:** the product ever wants auto-promotion of a subset of
  refreshes (e.g. when only non-render-affecting inputs moved) — that would be
  a deliberate, separate decision, not an incremental extension of PR4.

### 2026-07 · Tokenizer grammar correctness batch: possessive form, "They's" retirement, coordination reach
- **Decision:**
  - `{NAME_POSSESSIVE}` always appends `'s` — including names already ending in
    `s` ("James" → "James's") — matching the server canonical renderer's
    existing `possessive()` convention, rather than a "James'" bare-apostrophe
    style.
  - The never-valid "They's" render is retired with BOTH a deterministic
    ingress fix (new templates can never store the bare `{Subj}'s` contraction
    — it's expanded to `{Subj} {is|are}` before storage) AND a one-time backfill
    of existing stored rows, rather than renderer-safety alone.
  - Coordinated `{Subj}`-subject verb wrapping (auto-wrapping a *later* verb in
    "`{Subj} runs and hides`") is explicitly NOT added to the deterministic
    net — only the immediately-adjacent verb is ever auto-wrapped. See the
    matching
    [known-failure-patterns.md](./known-failure-patterns.md#regex-grammar-rewrite-reaches-past-a-safe-anchor)
    entry for why.
- **Why:** the possessive form needed to be unambiguous and viewer-independent
  regardless of the name's spelling; "They's" is never valid English and the
  fix has to hold for both new writes and the existing corpus; coordinated
  verb-wrapping by regex can't reliably distinguish a shared subject from a new
  one once a coordinating conjunction is crossed, so "prefer no rewrite over
  the wrong rewrite" wins over broader coverage.
- **Reference:** PR #188; see
  [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md).
- **Revisit if:** the product wants a "James'" possessive style instead, or a
  real parser (not regex) is ever introduced for tokenization, at which point
  coordinated-verb wrapping could be revisited.

### 2026-07 · Visual Concept is a mandatory human gate before any render spend (three-step moderation)
- **Decision:** Moderation gains a third gate. Enrichment success lands a review
  at a new **`concept_review`** stage (Step 2), where the human accepts/edits/
  writes the **Visual Concept** and **"approves the visual gag"** — and **no test
  renders run until then** *(since 2026-11-15, each saved gag version draws one
  male render here; see D2's note below)*. Approval advances `concept_review → production_review`
  (Step 3, "Test Renders"), which is the only stage renders fire in. Sub-decisions:
  - **D1** — gag approval requires a **saved, enabled, non-empty**
    `coreSceneOverride` on the cycle's effective enrichment (not just an AI
    candidate card, not a browser-only draft; the server checks the persisted
    value). *(Partially superseded 2026-07-22: `enabled` retired — activation is
    presence-based — and the non-empty concept is now also required at **save**
    time, not only at approval. See the presence-based VSO entry at the top.)*
  - **D2** — **no hard-cancel** of in-flight renders on a Step-3→Step-2 bounce;
    they finish but are superseded, and re-approval **force-creates a fresh batch**.
  - **D3** — **no back-migration**: pre-deploy `production_review` rows stay at
    Step 3 under the existing render/enrichment gates; the new concept gate only
    bites if an admin voluntarily bounces one back to Step 2.
  - *(Superseded in part 2026-11-15: saving a gag, or approving the Gags step,
    now draws one male render per new or changed gag, so a Step-2 save spends
    one render; re-approval keeps earlier renders for
    reuse instead of forcing a fresh batch; see the 2026-11-15 entry on a
    gag's male, female and pet examples.)*
  - **Force batch is dedupe-safe** — the force render-prepare enqueue carries
    **no dedupe key**, and the stage transition is an **atomic compare-and-set**
    (`UPDATE … WHERE workflow_stage='concept_review' RETURNING id`); the CAS, not
    the queue, is the double-click/concurrency guard, so two concurrent approvals
    produce exactly one batch.
  - **Stale-but-saved is allowed** — the *saved* concept, not the AI candidate
    cards, is the approved artifact; a concept saved before a later Advanced-
    Options edit still approves (only failed/pending/never-generated ideas block).
- **Why:** With the frontier planner, the Visual Concept is now the core
  description of how a gag works visually, not a break-glass override — so it
  deserves a human eval on **every** fact, and renders (which cost money) should
  not fire until that eval passes. Splitting the old bundled "visual review" step
  makes the concept gate explicit and keeps render spend behind it.
- **Reference:** PR #179; see [`moderation-workflow.md`](./moderation-workflow.md).
- **Revisit if:** the Visual Concept is later split per-scenario (the gate is
  keyed on "a saved concept exists + ideas terminal-OK", not on one concept, so a
  split changes *what* is validated, not the stage machine), or a hard-cancel of
  superseded renders becomes worth the complexity.

### 2026-07 · End-of-feature `/document` ceremony + human-facing Overhype.me Manual
- **Decision:** Adopt an explicit, David-triggered `/document` ceremony that
  harvests a finished feature's durable learnings and routes each to its one
  canonical home. Its cross-agent contract lives in
  [`documentation-workflow.md`](./documentation-workflow.md) (Claude adds a thin
  enactment skill; Codex reads the contract directly). Introduce
  [`docs/manual/`](../manual/README.md) — a human-facing *narrative* manual (how
  the system works and *why*) that grows one chapter at a time via that ceremony
  and lives **alongside** `docs/ai-context/` (the agent-facing operational
  spec), never absorbing it. Two layers, one truth: a fact is canonical in one
  place and linked from the other; generated docs stay generated.
- **Why:** Learnings otherwise evaporate with the chat transcript, and the
  "memory lives in files" habit had no explicit end-of-feature trigger. There
  was also no human-readable account of *why* the system is built the way it is;
  the generated Admin Field Reference was a first step. The ceremony is kept
  **distinct from "remember this"** (immediate single-item persistence) so a
  small memory request doesn't trigger a heavyweight harvest.
- **Reference:** PR #180.
- **Revisit if:** the manual and `docs/ai-context/` start duplicating rather
  than linking, or a lighter trigger than a full ceremony is wanted for most
  features.

### 2026-07 · One source of truth for agent context; CLAUDE.md deduped
- **Decision:** Shared product/architecture/principle truth lives once in
  `AGENTS.md` + `docs/ai-context/` + `docs/engineering/`; `CLAUDE.md` (Claude) and
  `AGENTS.md` (Codex) are thin entry doors that route into it. No principle is
  restated as full prose in more than one place.
- **Why:** Two drifting copies is worse than one — agents were relying on private
  memory for product direction. Checked-in, split-by-concern context is shared,
  reviewable, and updated alongside code.
- **Reference:** PR #171.
- **Revisit if:** a third agent with a different convention joins and can't read
  this layout.

### 2026-07 · Retire modifier→prompt-prose injection; one owner per prompt concern
- **Decision:** Enrichment `modifiers` are **not** re-injected as fixed English
  prose into the compiled image prompt. Each prompt concern has exactly one owner:
  fact meaning → planner context; the picture → moderator Visual Concept realized
  by the planner; identity/render-mode/overlay-text → the deterministic compiler;
  suppression → moderator render policy.
- **Why:** The second injection contradicted the moderator's scene (e.g. a "keep
  surfaces free of readable text" line fighting an explicit "render this in-scene
  text" line). It was scaffolding from when the planner was weaker.
- **Reference:** PR #172.
- **Revisit if:** the planner stops reliably carrying modifier intent on its own.

### 2026-07 · Readable in-scene text is allowed when required (no blanket ban)
- **Decision:** No global "no readable text" rule. The compiler emits only a narrow
  overlay-text exclusion (no baked captions/hashtags/watermarks/real logos);
  in-world text is governed by the `supportingText` policy (`allow/forbid/require`)
  and the moderator override.
- **Why:** Many jokes need legible in-scene text (formal-logic equations, tech UI,
  the pi-PIN "four crisp digits"). A blanket ban killed those.
- **Reference:** encoded in `nanoBanana2.ts`; see
  [`visual-pipeline.md`](./visual-pipeline.md).
- **Revisit if:** in-scene text quality from the model regresses badly.

### 2026-07 · Versioned enrichment; `facts.*` is the sole active truth
- **Decision:** Stale-fact refresh runs on a **candidate** enrichment version while
  the live fact stays published; `facts.*` remains the only active truth and
  `fact_enrichment_versions` is an append-only archive. AI baseline and human
  overrides stay separate columns; **human overrides survive re-enrichment**.
- **Why:** Refreshing classification under newer prompts must never drop a
  moderator's decision or take a fact offline mid-refresh.
- **Reference:** PRs #160, #164; see
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).
- **Revisit if:** the archive model needs to become active lineage (multi-active).

### 2026-06/07 · Frontier visual planner + moderator-authored Visual Concept
- **Decision:** The moderator-authored/-picked **Visual Concept** is the
  authoritative scene; a frontier-model planner (`gpt-5.5`) realizes it and a
  deterministic Nano Banana 2 compiler produces the engine prompt. `gpt-4o-mini` /
  `gpt-image-1` / FLUX are retired from the render path.
- **Why:** Human intent for the picture + a strong planner + a deterministic
  compiler beats letting a weaker model improvise the whole scene.
- **Reference:** PR #157; see [`visual-pipeline.md`](./visual-pipeline.md).
- **Revisit if:** a materially better/cheaper render model appears (config, not a
  rewrite — engines are code-first).

### pre-launch · Staged, cost-gated moderation
- **Decision:** No paid enrichment/render work runs at submission. Cheap human
  triage comes first; paid prep runs against an inactive **staging fact**;
  production approval flips it live.
- **Why:** Don't spend model/image money on spam/duplicate/low-quality
  submissions.
- **Reference:** [`moderation-workflow.md`](./moderation-workflow.md).
- **Revisit if:** triage volume makes the human first-pass the bottleneck.

### pre-launch · No rollout-flag gating; ship on-by-default
- **Decision:** New user-visible behavior ships on by default — no `enable_*`
  flags or admin toggles to flip during UAT. Only true kill-switches for
  externally-destructive actions are exempt.
- **Why:** Pre-launch the bar is "confidently correct," and hidden flags trip up
  acceptance testing. Post-launch we'll reintroduce staged rollouts deliberately.
- **Reference:** [`agent-working-rules.md`](./agent-working-rules.md).
- **Revisit if:** we launch (then this flips).

### standing · The deterministic net is the grammar guarantee, not the LLM
- **Decision:** The tokenizer's correctness comes from deterministic
  post-processing (`autoConjugatePersonSubjectVerbs`, branch-collapse), not the
  model prompt. Grammar fixes go in the net + tests, not the prompt.
- **Why:** A prompt can't be trusted to always conjugate correctly; the net can be
  proven with invariant tests.
- **Reference:** [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md).
- **Revisit if:** never, unless the token model changes fundamentally.

### 2026-08 · Codex boots without a database; CI owns the integration suite
- **Decision:** Codex's container provisions no Postgres. `scripts/codex-setup.sh`
  installs, generates the API client, and builds `lib/**` — nothing else — and
  the database is opt-in behind `CODEX_SETUP_DB=1` for the exceptional task.
- **Why:** Boot cost is paid on *every* Codex task, and provisioning a database
  is the expensive part of it; the api-server suite is the minority need. Codex
  reviews by reading, and GitHub's required `Test` check already runs that suite
  against a real database before anything merges — so the capability lost in
  Codex is still covered at the gate that decides.
- **Reference:** PR #332; see [`codex-environment.md`](./codex-environment.md)
  for the verified capability matrix (codegen, typecheck, production build, and
  the frontend suite all pass DB-less).
- **Revisit if:** Codex starts driving backend implementation rather than review,
  or the api-server suite becomes something a reviewer must execute to trust.
