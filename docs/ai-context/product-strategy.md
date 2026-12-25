# Product strategy — approved 2026-11-11

> **Status:** approved by David on 2026-11-11 after a long strategy discussion
> recorded on #887 (comments of 2026-11-11). This is the current direction for
> what Overhype.me sells, to whom, and how. Where an older document disagrees,
> this one wins until that document is updated; the entry in
> [`decisions.md`](./decisions.md) of the same date lists what it supersedes.
> The launch prices were adopted on 2026-12-12 (Q48: 1) and the currency
> renamed Hypium (Q44); both are recorded in [`decisions.md`](./decisions.md)
> and replace this document's original placeholders.

## Direction

Overhype.me is something you make **about a friend** and send to them. Telling
a friend how awesome they are is the social act; the paid picture, and later
the video and the printed card, star the friend. Making one about yourself stays
possible but is not what the money is designed around.

David, 2026-11-11: *"It's socially awkward to promote yourself so strongly but
it's a strong social signal to tell a friend how awesome they are."*

Before launch, the one thing to prove is the loop: someone makes a fact or Overhype
about a friend, sends it, and the friend arrives and makes one.

## What is free

- Browsing and personalising any fact with any name, yours or a friend's.
- Your own uploaded photo behind a fact.
- One AI picture per verified account, from the best engine.
- Example pictures for every approved gag on every fact, showing its visual
  gag: a male one, with female and pet ones optional and not shown to members
  (2026-11-28, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).

## What is paid

- **Hypium** (Hy) makes AI pictures. 1 Hy is one picture. Hy never
  expire, and there is one balance.
- **A Hypium pack**, bought once by anyone.
- **Membership**, monthly or annual: the perks (no watermark, private Overhypes)
  plus Hypium added every month. (The photo avatar left the perks on
  2026-11-23: a member's own photo is their picture, for everyone; Issue #849, [the rule](accounts-and-auth.md#a-members-picture).)
- AI pictures are no longer members-only: anyone holding Hypium can make one.

Launch prices (Q48: 1, 2026-12-12): a pack is $2.99 for 10 Hy, several packs
in one checkout; Legendary is $4.99 a month with 20 Hy each paid month, or
$39.99 a year with 240 Hy up front. Every Legendary member gets one redo each
membership month (Phase 17 plan 2; it ships with that plan's increment 3).

## Pictures and engines

- Every AI picture is of a real person or pet from the user's life:
  themselves, a friend, a pet. A picture's subject is a person or a pet, never
  a car or other object (David, 2026-11-15, Q9;
  [decisions.md](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects)). No pictures of generic people are sold or
  offered as Overhype backgrounds. David: *"The whole purpose of the site is that it
  is personalized TO YOU!"*
- **GPT Image 2.6** draws photoreal pictures; **Nano Banana 2.1** draws styled
  ones; the site picks by the look chosen. Settled: there are no more engine
  rounds (David, 2026-11-11;
  [decisions.md](./decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).
- Pictures are made near screen size. Larger sizes can return later as a
  feature. David: *"I'd rather produce higher quality, lower resolution images
  than lower quality, higher resolution images."*
- Prompts are tuned to these two engines on the admin Eval page: a wording
  version is drawn against the live one on the same facts and photo, judged
  blind on the five categories below, and the winner is promoted.
- FLUX 3 and Seedream 5.0 Pro are out; Muse Image is held in reserve as the
  low-cost option. No text-only winner is chosen.

## Quality

Quality means four things (David, 2026-11-11); the blind judging categories
below are how pictures are scored against them:

1. **Scene fidelity.** Does the engine draw the scene as described: the
   details, the nuance, camera position, framing and where each character is
   placed?
2. **Likeness.** Does the star look like the person in the uploaded photo?
3. **Style.** For photoreal, does it look real, with consistent objects and
   physically plausible action? For styled pictures, does it capture the essence
   of the style?
4. **Video, when it comes.** All of the above, plus camera motion, framing,
   storytelling, timing and sound.

Whether a gag is funny is settled when the gag is approved at moderation; the
engine's job is to draw that gag faithfully.

A blind judging panel scores each picture 1–5 on five categories: visual
quality, gag fidelity (against the gag, not the prompt), realism, style
interpretation (skipped on unstyled pictures) and likeness (on any picture
drawn from a photo); picks the
one picture it would send; and flags any picture that is broken (David,
2026-11-11).

## Gags and examples

- **A fact can have up to three approved gags.** One is required; the second
  and third are optional, added at a moderator's discretion. Where a fact has
  more than one, the user picks. Built before launch at David's direction (Claude
  recommended after launch).
- **Examples are stored per gag and per look.** Each approved gag requires
  its unstyled **male** example; female and pet examples are optional
  (2026-11-28, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), superseding the three required on 2026-11-15); styled examples are optional.
- **One site-wide sample per style** shows what each style looks like.
- Examples are not re-rendered across the catalogue and are not Overhype
  backgrounds.

## A friend's photo

The Overhype Me page asks **"Who are we Overhyping?"** — Me, or **Someone
Else**, with their name and pronouns and a photo of them: a new upload, or
one already in the member's photos other than their profile photo (David,
2026-11-28 and 2026-11-30; plans `PLAN_OVERHYPE_WHO.md`,
`PLAN_OVERHYPE_WHO_2.md`). It is built and works before launch, and it is
**on at launch**, in the United States only, on David's judgement with no
counsel review, carrying every protection that can reasonably be built
([2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch): *"A friend's photo is the heart of the product … We must have it but
make sure we're putting in whatever protections we can reasonably have to
protect users."*). There is no switch today: the US limit and the protections
are built before launch, in their own workstream. The rules it keeps:

- The uploader confirms permission each time — for a person, that they agreed
  and are 18 or older; for a pet, that its owner agreed — and warrants it in
  the Terms.
- No face recognition or stored face templates; a new friend's photo is used
  for that Overhype only, drawn by AI or made on the photo itself (David,
  2026-12-25), and deleted soon after (once the AI Image is ready, or 24 hours
  after upload), and the engine's copy with it. A stored photo the member
  chooses stays in their photos (Q37); only the engine's copy of it is deleted,
  once the Overhype settles.
- "Made with AI" drawn small into the lower left of every Overhype and of every
  Overhype made from one, never removable (Q39, Q40); "overhype.me" beside it,
  which a member with `remove_watermark` may leave off (Q41). The labels beside
  the picture stay, and so does a fast takedown route.
- United States only at first: built with launch's geography work before the
  feature is switched on (Q35: 1).
- Never a friend's picture in Overhype.me's own marketing.

Removed by David on 2026-11-28 (Q28): the friend seeing it privately first
(*"That's impractical"*), fixed gags only, styled looks by default, and
adults-only as a rule beyond the checkbox (*"That's not real protection of any
kind"*). See `decisions.md`.

A friend's **name** on a fact needs no such gate.

Questions deferred to counsel after revenue ([2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch); the list is
[`launch-definition.md`](./launch-definition.md#deferred-to-counsel-after-revenue)):
whether sending a friend's photo to an image engine is biometric collection
under Illinois, Texas or Washington law; whether the uploader's warranty is
sufficient without a friend-approves-first flow; what changes for printed
cards and merch; insurance. None of them holds the feature back at launch.

## After launch, in order of intent

1. **Video:** "bring it to life" from a still, priced in Hypium.
2. **Several people in one picture:** each uploaded photo tagged to a character
   in the fact (David's example: a photo of David and one of his dad).
3. **Printed cards and merch**, the main revenue goal.
4. More gags on the facts that prove popular.
5. Advertising, only if scale makes it worthwhile.

## What must not change

Blind moderation and the legal-safety rules; faces only from photos a user
supplies; the existing membership payment system and its safeguards; no
spending by anyone without an account. A signed-out visitor browses, personalises text and sees examples, but makes no picture (David, 2026-11-11; [launch definition](./launch-definition.md)).

## Still to be decided with data

- Whether the launch prices hold, from real bills at screen size.
- Which engine draws the per-fact examples.

Counsel's view on a friend's photo waits for revenue, with the rest of the
deferred list ([2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)).

## How it gets built

Each piece gets its own plan, reviewed and brought to David before building:

- **Phase 8, finishing the engine work:** the prompt tuner on the Eval page;
  the unused engines retired in code; the old Eval harness removed.
- **Phase 7, the paid layer and the friend flow:** credits, the pack,
  membership with credits, the free picture, the "who is this for?" flow,
  examples in place of hero backgrounds.
- **Up to three gags per fact**, with per-look examples.

## Evidence behind it

Engine evaluation rounds 1 and 2, pricing research and the legal survey are on
#887 (comments of 2026-11-10 and 2026-11-11).
