# Launch Phase 17, Plan 3 — members-only looks and "Max it"

Workstream: Issue #1566. Plan 3 of three (Q56: 1). Plan 1 is
`PLAN_PHASE17_UX_POLISH.md`; Plan 2 is `PLAN_PHASE17_HYPIUM_PRICES.md`.
Approved by David 2026-12-13 ("Approved except for q81", with Q81 amended
as recorded below), against `main` at `7f6693a`. Amendment 1 (2026-12-14)
records increment 1's outcome and David's change to the enlargement factor;
Amendment 2 (2026-12-14) records the head-to-head and the Bria fallback.

## Summary for David

1. **Problem.** Legendary was promised members-only looks and bigger
   pictures (Q46). Neither exists: every member can pick every look, and
   every picture is screen size.
2. **What you get.**
   - **Looks.** Anime, 3D cartoon, caricature, retro photo and painting
     become Legendary looks; photoreal stays open. Everyone still sees all
     five with samples. A member's free first Overhype can use any look, and
     the picker says so: "Your free Overhype can use any look. After that,
     looks come with Legendary." After that the five show a lock, and a tap
     opens an offer naming the look.
   - **The sharpness check, first.** Before any "Max it" code, I run four
     upscalers and a plain doubling on about eight of your own dev-site
     Overhypes and send you the pairs, faces included, names hidden. You say
     which look sharper and more high-resolution than the plain doubling. I
     take the cheapest one you pass.
   - **"Max it".** A Legendary member presses it once on their own finished
     Overhype. The page shows it working; then a version twice as wide and
     tall is what opens in the full-screen view and what downloads. Every
     other place, the Overhype's own page included, keeps showing the
     screen-size picture, so pages stay fast. A "Maxed" label shows wherever
     the Overhype appears; nothing new is drawn into the picture. Others see
     "Max it" locked, with an offer.
   - **The limit.** One max per picture. At a cent or less a run: 20 a day.
     Above that: an allowance each membership month costing about a tenth of
     the monthly price (at 8 cents, 6 a month). The offer says when it
     renews.
   - **If membership ends,** pictures already made in a look or already
     maxed stay as they are.
   - Pricing, offers and help name each perk only once it works.
3. **What it leaves out.** New looks; maxing memes; an undo for a maxed
   picture; an admin screen for looks; anything in Plans 1 and 2.
4. **Questions for David.** None open. Answered 2026-12-13: Q80: 3; **Q81, amended at
   approval:** the maxed version shows only in the full-screen view and in
   downloads; Q82: 1; **Q83** the test is sharpness, not likeness: "does the maxed
   image look sharper and more hi-res than the original, not just a blurred
   doubling of pixels?"; **Q84: 1** "Max it" on a picture of someone else is
   unavailable wherever making one is; **Q85: 1** no way back from a maxed
   picture in this plan, and the member is told before maxing.
5. **How you'll check it.** As a new member, make your free Overhype in
   anime; then see the five looks locked and the offer. As Legendary, pick
   any look. Press "Max it", watch it finish, see the label, open it full
   screen, download it, and open its link as a visitor. As a free member, see "Max it" locked.
6. **Costs and risks that are yours.**
   - The sharpness check is a paid AI run of about $2. It sends finished
     Overhypes of you and your pets, never a friend's, to upscaling models
     at fal.
   - **If no upscaler looks sharper than a plain doubling, "Max it" is not
     built and bigger pictures are
     not advertised;** this plan then delivers looks only.
   - "Max it" spends money no Hy pays for. The allowance limits successful
     enlargements. Failed calls and retries can cost extra; they count
     towards the existing spending checks and the unpaid-spending alert and
     pause, which reduce runaway spending without guaranteeing a maximum
     bill.
   - The Privacy page gains one line: a finished Overhype may be sent to
     fal to enlarge it; an editorial version before the Seed.

## Amendment 1 — the sharpness evaluation's outcome (2026-12-14)

Increment 1 ran on four of David's dev-site Overhypes (the public served
copies; settings and measurements on Issue #1566, comment 7683185822).
David, Q88: "they all pass in that they all look better than pixel
doubling", with a rank per picture: picture 1 Bria, SeedVR2, Topaz, Recraft;
picture 3 Topaz, Recraft; picture 7 SeedVR2, Bria, Recraft ("so bad as to be
unusable"); picture 8 Bria, Topaz, Recraft.

- **The upscaler is SeedVR2** (`fal-ai/seedvr/upscale/image`, factor mode,
  PNG output). Recraft is last on every picture and unusable on one. Bria
  beat Topaz on both pictures they shared and SeedVR2 beat it on the one
  they shared. Bria and SeedVR2 met twice and took one each; SeedVR2 costs
  $0.001 a megapixel (about $0.004 for a doubled picture) against Bria's
  $0.08, so by the plan's rule, the cheapest that passes, it is SeedVR2.
  Increment 3 goes ahead.
- **The limit:** at that price, the safety cap of 20 a day (Summary, "The
  limit").
- **The enlargement factor is no longer fixed at twice each side.** David:
  "Double was an arbitrary amount of upscaling. Once we pick an engine we
  can tune the amount of upscaling we want to do based on cost and visual
  impact." Increment 3 opens by showing him SeedVR2 at two or three factors
  on stored originals; he picks, and wherever this plan says "twice each
  side", "twice as wide and tall" or "2×" it means the factor he picks.
  SeedVR2's price grows with the output's megapixels, and the limit rule is
  re-applied to the chosen factor's cost.
- Still owed at build, from the plan: the recipe is confirmed on stored
  unmarked originals, and SeedVR2's fal page is re-checked for the
  excluded-model mark before the Privacy line is written.

## Amendment 2 — the head-to-head, and what a refusal does (2026-12-14)

- **SeedVR2 is confirmed on quality.** At David's request Bria and SeedVR2
  were run on four more pictures, names hidden. Q89: "They both look good.
  If I had to say one was better than the other", SeedVR2 on all four. With
  Amendment 1's rankings he preferred SeedVR2 on five of the six pictures
  both enlarged.
- **SeedVR2's own safety checker refuses some pictures the site made.** It
  returned `content_policy_violation` for one of the seven pictures it was
  given (a man throwing a grenade on a battlefield), which the site's own
  checks had passed and Bria enlarged. David chose to turn the checker off
  (Q90: 1); tested, the request's `enable_safety_checker: false` is not
  honoured for this fal account and the picture was refused again (Issue
  #1566, comment 7687033782). Only fal could lift it.
- **Q91: 1 (David): a picture SeedVR2 refuses goes to Bria**
  (`bria/upscale/image/exact`, with the factor set explicitly), so the
  member always gets a maxed picture. This replaces Q90: 1 for the build.
  - One "Max it" run may therefore make two paid submissions. Both belong
    to the one run record (M2, M3); a refusal by SeedVR2 is not a failed
    run and does not release or consume a second place.
  - If Bria fails too, the run fails as M4 says and the place is released.
  - Everything the plan requires of "the upscaler" binds both endpoints: the
    intended size and ratio (M4), the output check, provenance, the cost
    kind and price verification (M8), vendor cleanup (M9), the Acceptance
    recordings, and the excluded-model check before the Privacy line.
  - **The limit:** increment 3 measures how often the fallback fires on
    stored originals and sizes the daily cap from the blended cost by the
    Summary's rule; a share above roughly one picture in ten is reported to
    David before the cap is set.
- If fal lifts the check for the account, the fallback stays and simply
  stops firing.

## Problem

Q46 added members-only looks and bigger pictures to Legendary. Today
`GET /look-styles` offers all six looks to every member and
`POST /facts/:factId/member-pictures` accepts any of them; every final
picture is about one megapixel and no upscale path exists.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md` §3, Phase 17: every journey feels finished
before the Seed. This plan makes two of Legendary's promised benefits real, or
honestly absent: looks behind the membership, and a larger picture on demand
if, and only if, an upscaler makes it visibly sharper.

## Product Intent

1. The five styled looks can be chosen by a Legendary member, or by any
   member for the picture their free Hy pays for. Anyone else sees them
   locked with a matching offer. The server enforces it.
2. Before "Max it" is built or advertised, David judges on real pictures
   whether a candidate upscaler's result is sharper and more
   high-resolution than a plain doubling of pixels (Q83).
3. If one passes: a Legendary member can max each of their own delivered
   Overhypes once; the maxed picture is what the full-screen view shows and
   what downloads, and the Overhype is labelled "Maxed" wherever it appears; a non-member sees the control
   locked with a matching offer.
4. Pricing, offers and help name each perk only once it works.

## Must Not Change

- A picture's stored original and its screen-size marked copy stay stored
  and untouched; a picture that was never maxed is served exactly as today.
- The six looks' wording, their engine routing and the frozen style snapshot.
- One Hy makes one picture; the free first picture; the ledger; Plan 2's
  prices, redo and catalogue.
- The permission chokepoint: only `featureAccess.ts` reads the grid; every
  gate is server-side and fails closed.
- Paid and unpaid are the only two funding answers; the AI pause refuses an
  upscale like any other AI call.
- A picture already made in a look, and a picture already maxed, stay with
  their owner when a membership ends.
- Admin evaluation, comparison and review paths keep every look.

## Settled Decisions

- Q46, Q51: 1, Q56: 1 (Issue #1566, 2026-12-11 and 2026-12-12). Q80: 3, Q81,
  Q82: 1 (David, 2026-12-13, comment 7682538311), as the scope file records
  them, including what Claude told him about small versions and the limit.
- Standing rules from the walk: every Legendary lock carries a matching
  offer; nothing opens in a new tab; no raw error reaches a member. Async
  work shows status and is done at its terminal state (`async-ui-status.md`).
- **"Free first picture" has one definition:** the picture whose admission
  draws the member's `free_grant` lot (`lib/credits/ledger.ts`,
  `nextPictureIsFree`). An undelivered free picture's Hy comes back as today,
  so the member's next picture is free again and may again use any look.
  A Hy returned by Plan 2's redo is not a free one.
- **Inventory oracle, looks** (run on `7f6693a`):
  `git grep -l -E "lookStyleId|look_styles|lookStylesTable" -- artifacts/api-server/src ':!*.test.*' ':!*__tests__*'`
  printed 25 files. The class is "a request a non-admin member can make that
  names a look". By reading the routes among the hits: `routes/memberPictures.ts`
  is the only one; `routes/memes.ts` imports the table to read a finished
  picture's look label; `adminComparison.ts`, `adminImagePrompt.ts` and
  `reviews.ts` sit behind `requireRole`. The enforcement does not rest on
  this list: see L1's construct.
- **Inventory oracle, a picture's stored files** (run on `7f6693a`):
  `git grep -n -l -E "markedPath|marked_path" -- artifacts/api-server/src lib/db/src ':!*.test.*' ':!*__tests__*'`
  printed `jobs/contentPurger.ts`, `lib/accountDeletion.ts`,
  `lib/imagePromptJobs.ts`, `lib/memberPictures/settlement.ts`,
  `lib/objectAccess.ts`, `lib/overhypes.ts`, `lib/reports/childSafetyDisposal.ts`,
  `lib/reports/targets.ts`, `testing/legacyFixture/allowlist.ts`,
  `lib/db/src/schema/userAiImages.ts`. These are the places M5 binds. Both
  lists are re-run when the build starts.
- **Q83 (David, 2026-12-13), replacing Q51's sharpness check as the test:**
  "The whole idea behind 'Max It' is simply to increase the resolution of
  the downloadable image. We don't need to worry about likeness, humor,
  gags, etc. It's purely a question of 'does the maxed image look sharper
  and more hi-res than the original, not just a blurred doubling of
  pixels?'" and "I disagree that a bigger file is a weak perk. Resolution
  is one of the key things that people think about when looking at images.
  This will also play into our ability to print higher quality on merch in
  the future." So the pass test is sharpness against the plain doubling;
  if no candidate passes it, "Max it" is not built. The pairs still include
  faces, because that is where an upscaler's changes show; they inform his
  verdict and are not a separate test.
- **Q81, amended at approval (David, 2026-12-13):** "I want to be sure that
  the system is optimized for display so the maxed version of an image
  should only be shown either in a 'full screen modal' or be available via
  download. There's no point in using the high-resolution image in a
  thumbnail, for example." This replaces his earlier "available
  everywhere": every inline display, the Overhype's own page included,
  keeps the screen-size picture.
- **Q84: 1** (David: "there's really no concept of maxing a picture that
  can't be generated in the first place"): the rule only ever bites on a
  picture of someone else made while that was allowed. **Q85: 1.**
- Someone Else ships behind a switch, United States only (`decisions.md`,
  2026-12-03, Q43: 2, Q50: 1, Q52: 1). It covers the upload, the photo check
  and the drawing; Q84: 1 extends it to starting a "Max it".
- Every stored picture file has its own provenance record (`decisions.md`,
  2026-11-30, Q42); M4 follows it.
- Q81's "Maxed" label is an interface and preview indication; the marks
  drawn into the picture are the two it already has.
- Now: everything in *Product Intent*. Next: new looks for Legendary; maxing
  a meme or a meme made from a maxed Overhype; a larger render from the
  engine; admin editing of looks; a "Max it" entry in Activity; an undo for
  a maxed picture (Q85: 1); printing on merch from the larger file. Never here:
  Plans 1 and 2.
- Ceremony: sensitive (entitlements, the visual pipeline, an unpaid AI call,
  two schema changes). Full feature ceremony, production phase, migration
  review on increments 2 and 3.

## Source-of-Truth Analysis

- **Which looks are members-only:** the `look_styles` row
  (`members_only`), like the rest of a look; `config/imageStyles.ts` carries
  the code copy a migration writes, and `lookCatalogue.test.ts` already
  asserts the two agree. No second list anywhere, the client included.
- **Who may use them:** the grid, through `can()`. The free-picture
  exception is the ledger's answer, not a second entitlement store.
- **What an Overhype's picture is:** `servedPathOf` and `aiImageObjectPaths`
  in `lib/objectAccess.ts` already answer "which file is served" and "which
  files belong to this picture". Maxing extends those two functions; no
  caller chooses a file itself.
- **Whether a picture is maxed:** its one upscale record (M2). The label,
  the button's state and the served file all read it.

## Proposed Design

### Increment 1 — the sharpness evaluation (no product code)

- **Inputs.** About eight delivered Overhypes from David's dev-site account,
  showing David or his pets only: photoreal and styled, face close and face
  small, and all three shapes (square, portrait, landscape). The stored
  unmarked originals at full size, not passed through the member-photo
  upload path, which resizes to a 1,024-pixel edge.
- **Candidates.** Recraft Crisp, SeedVR2, Topaz Precision, Bria Exact (fal
  catalogue, read 2026-12-13 by Astra: $0.004, $0.004, $0.08, $0.08 for a
  4 MP result), plus a plain Lanczos enlargement with `sharp` as the
  baseline. Before a candidate runs, its fal page is read for the training
  exclusion mark the Privacy page relies on; a marked model is dropped.
- **The product is what is judged.** Every candidate and the baseline are
  compared at the same intended output: twice each original side, within a
  stated tolerance or after a documented final resize. Each candidate's
  settings are pinned (factor or target size; face enhancement on or off;
  input format), because their defaults differ: per Astra's reading of the
  fal schemas, Bria defaults to about 16.8 MP on small inputs, Recraft
  exposes no factor, Topaz defaults to face enhancement. A candidate that
  cannot produce the intended size is rejected before any is chosen.
- **Run.** Through the fal connector, from a session, after the month's
  paid-run ledger is checked and the batch ceiling set (about $2).
  Recorded per candidate: output dimensions, billed price, seconds.
- **Judgement.** David sees each pair at the output size with face crops,
  the baseline beside it, candidate names hidden. Pass (Q83): David says it
  looks sharper and more high-resolution than the baseline.
- **Outcome.** The cheapest passing candidate is named in an amendment line
  to this plan with its endpoint, settings, input preparation, output
  treatment, measured cost and the limit that follows; increment 3 reuses
  exactly that recipe. If the recipe needs a final resize, the upscaler's
  returned bytes are kept privately as the larger original and the resize
  happens when the served copy is prepared (Q42, 2026-11-30; Privacy's
  promise about unchanged engine originals). No pass: increment 3 is struck, Issue #1566 says so,
  and no surface mentions bigger pictures.
- May run as soon as this plan is approved: it touches no code and waits on
  neither Plan 1 nor Plan 2.

### Increment 2 — members-only looks

- **L1. The rule, enforced where the Hy is spent.** A member picture naming
  a members-only look is admitted only if the member holds the new grid
  feature `styled_looks` (Legendary and admin) or the spend draws their
  `free_grant` lot. **Construct:** the decision is made in the account-locked
  transaction that spends the Hy (`imagePromptAttempts.ts`, at
  `spendPictureCredit`), against the kind of the lot that spend actually
  drew. Funding is not the test: an admin grant is unpaid, and Plan 2's redo
  Hy is paid or unpaid according to its qualifying source (Plan 2, C4);
  neither is a `free_grant` lot. Two simultaneous requests therefore
  cannot both ride one free Hy, and a member holding one free and one bought
  Hy who sends two styled requests starts one drawing and keeps the bought
  Hy. Refusal is a coded 403 that says the look comes with Legendary.
- **L2. Refuse early, replay first.** A request that the early check can
  already see failing L1 is refused in `memberPictures/command.ts` before
  the photo check, so it spends no AI call. Both existing replay checks
  still answer first: a retry of the free styled picture, after its Hy is
  spent, returns that picture. The command's concurrent-request recovery
  recognises the new refusal. A race lost at the spend, after the photo was
  prepared, may already have paid for that photo check; that is accepted.
- **L3. Entitlement is read once, at admission.** A picture in flight
  finishes if the membership ends meanwhile; the frozen style snapshot is
  untouched.
- **L4. One answer for the picker.** The flow's options answer tells the
  client, per look, whether this member may pick it now, computed by the
  same predicate as L2's early check. The client never derives a lock from
  the tier.
- **L5. The picker.** All looks show. A locked look's sample can be browsed
  without becoming the selection; tapping it opens Plan 1's offer with the
  look named. While the next picture is free, nothing is locked and the
  line in the Summary shows. A Legendary member sees no locks and no line.
- **L6. Copy.** Pricing, the upgrade offers and help list the looks as a
  Legendary perk, in Plan 2's vocabulary (Hypium).
- **L7. The five samples exist on the Seed site.** Migration 0188 keeps an
  existing sample path and inserts none, and the Seed starts on a fresh
  production database, so a working picker on the dev site proves nothing
  about the Seed's samples. This increment adds a bounded publication step
  through the existing evaluation and sample-promotion machinery
  (`lookSamples.ts`), keeping existing selections and provenance, and a
  check that all five public sample pictures load on the target database,
  whether that database is fresh or already holds samples (as Phase 18's
  census does). No new admin screen.
- **L8. Gate, offer and surface ship together.** No release refuses an
  ordinary picker selection without the lock and offer being on screen: if
  the increment is two pull requests, the server's refusal goes live only
  with the client that explains it.

### Increment 3 — "Max it" (only if increment 1 passes)

- **M1. Who and what.** The owner, holding the new grid feature `max_it`, on
  their own delivered Overhype that is not deleted, removed or restricted;
  a picture of someone else also needs (Q84: 1) Someone Else to be
  available on that account and in that location at the moment of starting.
  All checked on the server.
- **M2. Once per picture, and the allowance.** A run reserves a place under
  the account's lock when it starts. The allowance counts active
  reservations and successful enlargements in the period (a day, or the
  member's membership month by Plan 2's calculation, as increment 1
  decided). A failed run releases its place; a retry reserves one in the
  period it starts in. Permanently deleting a maxed picture does not give
  the place back. At most one queued, running or successful run exists per
  picture (a uniqueness rule in the schema): a second request, even with a
  different request id, returns the active or successful run without
  reserving another place or submitting another enlargement. Failed runs
  remain traceable. A successful run is final (Q85: 1). Every paid submission, failures and
  retries included, stays under the spending checks and the AI pause. The
  limit is a code setting; over it, a plain message says when it renews.
- **M3. The run is recorded before it is sent,** with its own recovery
  identity: a generation request of a new producer kind linked to the run,
  not found through the finished drawing attempt, reusing the existing
  receipt-and-collection protocol, so a restart collects an existing
  submission and never pays twice for one it knows about. Earlier failed
  submissions stay traceable when a member retries. A queue job that fails
  or is exhausted settles the run as failed even if its completion hook
  never runs, as `memberPictures/settlement.ts` does for drawings: nothing
  stays at "Maxing…" forever, and no Hy moves in either direction.
- **M4. The result.** Made by increment 1's pinned recipe from the stored
  unmarked original at full size. It must have the same aspect ratio and
  the intended size (twice each side, within the recipe's tolerance), and
  pass the same output check a new picture passes; otherwise the run fails
  and nothing is published. The larger original gets its own immutable
  provenance record linked to the source picture, and the larger marked copy
  its own linked to the larger original, with the frozen watermark choice,
  the AI mark, the AI metadata and the invisible watermark preserved, marks
  scaled with the picture. The friend's or member's photo is never read
  again.
- **M5. Publication is one step, and the files always have an owner.** Both
  paths are published together with the state `done`, only while the worker
  still owns the job and the picture is still eligible, coordinated with
  deletion, account departure and report preservation. A file uploaded but
  never published (a worker stopped between uploads, a takedown mid-run)
  stays discoverable for cleanup through the existing durable deletion
  machinery (`storedFileDeletions.ts`).
- **M6. The larger files follow the picture everywhere its files are
  handled.** The stored-files inventory lists the places; several read
  their own columns or SQL (`objectAccess.ts`, `reports/targets.ts`,
  `accountDeletion.ts`, `reports/childSafetyDisposal.ts`), so each must
  actually obtain the larger files from the run's record, not only through
  the two helpers. Report matching recognises either larger file, and
  preservation covers the files that existed when the report arrived.
  Restriction, restoration, takedown, the purger and account purge treat
  them with the picture. **A report records which marked picture was being
  served at intake**, alongside the files belonging to the Overhype, and
  its handling copies keep that distinction: an enlargement can change a
  face, so the two versions can be different evidence. Assessment and
  handoff use the recorded representation; a report taken before the
  picture was maxed keeps referring to the version it saw; existing claims
  keep their existing interpretation. A temporary failure copying a
  required file leaves preservation pending and the claim in force (today
  `reports/handlingCopies.ts` marks a claim satisfied once any one file is
  copied, read at `7f6693a`). No new moderation policy and no new admin
  screen. A returned Overhype (Plan 2, Q69) keeps them; one
  whose fact was pulled follows the owner-access rule of Q61 (paid
  Overhypes), which is not on `main` yet and is re-read at build.
- **M7. Full and small are two representations of one state.** The full
  address, the small address and the Maxed flag all derive from the same
  completed run. Today one image address and an ETag made from the slug
  alone serve the page, link previews, search, creator pages, Facts cards
  and Fact of the Day (`routes/overhypes.ts`, `og.ts`, `globalSearch.ts`,
  `creators.ts`, `heroPictures.ts`, `factOfTheDayPicture.ts`), and the owner
  route caches for an hour. So: the full representation has its own cache
  identity and validator, which change when the picture is maxed; both keep
  today's audience, restriction and search-exclusion rules; the page and
  affected lists refresh on completion so the label and the full-screen
  view are current. Full goes only to full-screen views and downloads (an
  owner's tile-menu download included), for whoever may open or download
  the picture today (Q81 as amended). Small stays everywhere else: the
  Overhype's own page, cards, thumbnails, link preview cards and email
  pictures, with the Maxed indication wherever the Overhype is presented. The meme
  builder's source and saved output are unchanged. Sharing still sends a
  link; no file-sharing feature is added.
- **M8. Money and records.** The enlargement and its output check are both
  attributed to a new unpaid kind in the cost ledger's closed list,
  including records the upkeep repairs, so cost per delivered picture is
  unchanged. The price is computed from the chosen endpoint's real billing
  unit and dimensions (today's helper assumes a default size when
  `image_size` is absent) and verified, in the account backstop and the
  platform record, against the measured bill. The Acceptance workflow gets
  recordings for the new calls.
- **M9. Vendor resources and retention.** The uploaded input and the
  request's payloads and outputs at fal are both cleaned up on the run's
  lifetime, on failure, takedown and purge alike, and the obligation stays
  until cleanup succeeds; the existing distinction between a confirmed
  vendor deletion and a request whose receipt could never be recovered is
  kept, the latter stays observable, and a late receipt reopens cleanup. The new table is classified in the retention
  schedule, and the generated retention table on the Privacy page is
  reviewed with it.
- **M10. The screen.** "Max it" on the owner's Overhype page beside
  Download. Pressed: a per-item status ("Maxing…") that survives leaving and
  returning, after a confirmation that says the full-screen view and the
  download change for everyone who can see the picture, with no way back,
  and that the current one can be downloaded first (Q85: 1); done: the
  label shows and the full-screen view and download are the maxed picture; failed: Plan 1's
  failure copy with a way to try again; over the limit or paused: a plain
  message. For a non-member, "Max it" is locked with Plan 1's offer naming
  it and saying when the allowance renews.
- **M11. Copy and Privacy.** Pricing, offers and help name "Max it" in the
  same release that makes it work. `docs/legal/privacy.md`'s fal row and
  its model-specific paragraph gain the finished Overhype sent for
  enlarging, checked against fal's API terms on onward transfer and
  excluded models, as an editorial version.
- **M12. Release and rollback.** Gate, offer and working surface ship
  together. Once larger files exist, a release that ignores their table
  cannot purge them, so rollback past this increment is not "ignore the
  table": the builder names a compatible rollback or a forward repair that
  keeps their lifecycle handling, before the first run is allowed.

### Sequencing

- Increment 1 on approval. Increments 2 and 3 build after Plan 2's last
  increment merges (Q56: in order), each one pull request or two (server,
  then client).
- This plan writes on surfaces Plans 1 and 2 are still changing: Plan 1's
  increment 4 (tiles, the enlarged view) and 5 (the offer, the Legendary
  mark), Plan 2's increments 1 and 2 (the rename, Pricing). When the build
  starts, both inventory oracles are re-run and L5, L6, M6, M7, M10 and M11 are
  re-read against `main`; a difference that changes behaviour David approved
  comes back to him, anything else is the builder's.
- Migrations take the next free numbers at build time and are never
  written in parallel with Plan 2's.

## Data Model and Migration Impact

- **Increment 2:** `look_styles.members_only boolean not null default
  true`; the same migration sets it false for `none` and true for the five
  styled ids. Locked is the default because `/look-styles` returns every
  active row and style resolution accepts any active row with valid copy:
  a row added later is members-only until someone opens it. Row states:
  `none` → false; each of the five → true; any other row (none exist after
  0188) → true by default; re-run → no change. The grid gains
  `styled_looks`; the grid revision changes, which is how clients refresh
  entitlements today.
- **Increment 3:** a new table of enlargement runs (picture, member, state,
  period reservation, recipe, the two stored paths, output dimensions, a
  coded failure, timestamps), with the uniqueness rule of M2; the
  generation-request producer constraint gains the new kind; cleanup
  linkage and the retention schedule gain the table. No backfill; no
  existing row changes. The grid gains `max_it`. Rollback: M12.

## Admin/User UX Impact

- Picker: open, locked (with browsable sample and offer), and the
  free-picture line; a refused look (L1) shows Plan 1's failure copy with
  the offer.
- "Max it": idle, locked, queued/running with status, done with label,
  failed with retry, over the limit, AI paused (the existing member
  message).
- No admin screen changes. The Costs page shows the new kind beside the
  others.

## Security, Permissions, and Validation

- Both new features are grid rows read only through `can()`; the routes
  that use them are the member-picture command and the new upscale route,
  both requiring a verified member and ownership.
- No client-supplied value decides a lock, a file or a limit.
- The maxed files are private objects under the same access function as the
  picture's others (M5).

## Testing Plan

- **Looks:** every (member kind × look kind × lot the spend draws)
  combination admits or refuses per L1, an admin-granted Hy and a redo Hy of
  each funding included; two simultaneous styled requests on one free and one bought Hy
  start one drawing and leave the bought Hy; a replayed admitted request is
  answered, not refused; a refusal the early check can see makes no AI
  call; the options answer and the command agree for every combination; the
  catalogue test covers the new field; the five samples load on a database
  built from migrations alone plus L7's step.
- **Max it:** only an entitled owner of an eligible picture starts a run; a
  second press returns the same run; the allowance holds under concurrent
  presses and survives permanent deletion of a maxed picture; a bad result
  (wrong ratio, wrong size, failed output check) publishes nothing and
  leaves the picture as it was; interruption after either upload,
  restriction during processing, restoration, permanent deletion and
  account purge each leave no unowned file; collection after a restart
  makes no second known paid submission; pause during processing; a job
  that exhausts settles as failed; every place in the stored-files
  inventory handles a maxed picture (one test enumerates the inventory so a
  new place cannot be missed silently); the original and screen-size files
  are byte-identical afterwards; served bytes have the intended dimensions
  and marks; a picture cached before it was maxed is served maxed after; a
  member whose membership ended still sees and downloads the maxed picture
  and cannot start a new run; a report on a maxed picture preserves and
  shows the version served at intake, with distinguishable screen-size and
  enlarged files, through a temporary copy failure, a deletion during that
  failure and recovery, and a report taken before maxing keeps its version;
  two different requests for one picture start one run. The
  failed-evaluation branch (looks only) is
  exercised too: no surface mentions bigger pictures.
- Browser steps for the picker states and the "Max it" states at phone and
  desktop width; the Acceptance recordings; `pnpm test`, the frontend suite
  and the E2E smoke, as `docs/tests/TESTING.md` names them.
- **UAT (judgement only):** sharpness against the plain doubling (increment
  1), the clarity of the offers, and the presentation of the label; the
  Summary's item 5.

## Implementation Steps

1. Increment 1: pick the pictures, check each candidate's terms, run, send
   David the pairs, record the outcome as an amendment.
2. Increment 2: migration and grid row; L1–L3 in the command; L4 in the
   options answer; the picker; copy.
3. Increment 3: table and grid row; the route, job and recovery; M5's two
   functions and the inventory test; serving (M6); the screen; copy and
   Privacy.

## Risks and Mitigations

- **Locking looks weakens the pack.** David chose it with the free-picture
  taste; the flag makes opening a look a one-line migration. Seed lock taps
  and upgrades are the evidence.
- **An upscaler quietly changes a face.** Increment 1 shows faces; M4's
  checks catch gross failures per run; the confirmation before maxing says
  what changes; Q85 decides whether there is a way back.
- **Unpaid spend.** Once per picture, the limit, the per-account check and
  the tripwire.
- **Plans 1 and 2 move the surfaces.** The re-check at build start.

## Questions for David

None open. Q83, Q84 and Q85 were answered on 2026-12-13 and are recorded in
*Settled Decisions*.

## Definition of Done

- Increment 1's outcome is recorded on Issue #1566 with measured cost, and
  David's verdict per candidate.
- A non-Legendary member can make exactly their free picture in a styled
  look and is otherwise offered Legendary; a Legendary member can pick any.
- If increment 1 passed: a Legendary member can max an Overhype once and
  sees it in the full-screen view and in a download, the page itself
  unchanged, with the
  "Maxed" indication in the interface and on previews and the downloaded
  picture carrying only the marks it already had; a non-member sees the lock
  and the offer; ending membership changes nothing already made.
- The Testing Plan passes; the intended behaviour can be exercised on the
  dev site; Pricing, help and Privacy say only what works.
