# Fact of the Day email: the fact's hero picture, with the face cut-out

Issue #1817. Production phase, feature mode, tier `product`. Oracle:
`.agents/reviews/fotd-picture/oracle-fotd-picture.md` (scope agreed by David,
2026-12-10).

## Summary for David

1. **Problem.** The Fact of the Day email is text only. You want each email to
   show the picture the fact's card shows that member on the site.
2. **What you get.** Every Fact of the Day email shows one picture above the
   fact, and tapping it opens the fact's page:
   - the member's own Overhype of themselves for that fact, if it is public;
   - otherwise the fact's example picture, with the "YOUR FACE HERE" cut-out
     drawn exactly where the moderator placed it, the same as on the site;
   - otherwise a placeholder, the card's orange-to-dark gradient with the
     Overhype.me logo, so you can see a picture was meant to be there. This
     covers an example with no oval placed and a fact with no example.

   Your own picture is chosen when the email is queued. Whenever a mail app
   asks the site for the picture, the site checks that the chosen picture is
   still public and available, and otherwise sends the current cut-out or the
   placeholder. The same check covers an example that was withdrawn or lost
   its oval.
3. **What it leaves out.** Pictures in link previews and in any other email,
   and a way to send yourself a test email on demand.
4. **Questions for you.**
   - **Q3: 1 (David, 2026-12-10).** This proposes a change to the rule as agreed. As agreed, the
     email takes the member's newest picture of themselves for the fact and
     shows it only if it's public, which is the same picture the phone card
     shows them. When that newest one is private but an older one is public:
     1. Show the older public one (a change to the agreed rule).
     2. Keep the rule as agreed and show the cut-out.

     Recommendation: 1. It's still their own face, which is the point of your
     "unless". Astra recommends 2, so the email matches the phone card.
     Neither exposes a private picture. (Q2 was withdrawn: it rested on my
     mistake about privacy defaults. New Overhypes are public by default,
     your Q21: 2.)
5. **How you'll check it.** You'll open the next 08:00 Fact of the Day email
   from the dev app in the mail apps you have among Gmail, Apple Mail and
   Outlook, with pictures allowed, and judge how it looks. You'll also open
   picture links I give you for a fact with an oval, a fact without one, and
   one of your own public Overhypes. Whichever of the three mail apps you
   don't have is recorded as unchecked. The picture is checked again on the
   real site when you publish.
6. **Costs and risks that are yours.** Once a mail app has downloaded a
   picture, that copy can't be taken back. Apple Mail downloads pictures
   before the email is even read, and Gmail keeps its own copy. Making a
   picture private stops the site sending it, but our caches can keep
   serving it for up to five minutes. That's the same five minutes you
   accepted for shared pictures in the edge-cache plan. There's no paid AI
   run and nothing irreversible.

## Problem

The Fact of the Day email (`docs/ai-context/email.md`, *Fact of the Day*)
carries the fact as text. The site's phone hero card already shows the fact as
a picture that waits for the visitor's face. The email does not.

## Direction

The daily email is the product's pull back to the site. Showing the fact as a
picture with a hole for the member's face, or their own face where they have
made it, puts the "made about you" loop in the inbox (`product-strategy.md`).

## Product Intent

David: "The fact of the day email should contain the hero image with the
carnival cut out unless the user already has an overhype of that fact." And:
"Q1: 1. Also, if there's no oval or overhype include a placeholder object just
so I know that it was intended to be included rather than skipping it."

1. Every Fact of the Day email carries one picture for the day's fact, chosen
   per recipient, in this order:
   a. the recipient's newest live Overhype of that fact that shows **them**,
      if it is public — amended by Q3: 1 (David, 2026-12-10): the newest
      **public** one, so a newer private picture never hides an older public
      one;
   b. otherwise the fact's first offered gag's approved example, with the
      carnival cut-out drawn over it where the moderator placed it, the same
      drawing the site shows;
   c. otherwise a visible placeholder, for an example with no valid placement
      or a fact with no example.
2. Q1: 1. A private Overhype is never shown in email.
3. The picture links to the fact's page.
4. The picture loads in a mail client that is not signed in to the site.

## Must Not Change

- Who receives the email, when it sends, the once-a-day guarantee, the fact
  picker and the all-or-nothing batch transaction (Issue #1092).
- The fact text and its personalization, both buttons and their links, the
  footer, the preferences and unsubscribe links, the List-Unsubscribe headers.
- The plain-text part's content.
- The site's own cut-out drawing (pixels and behaviour) and the hero card.
- The privacy of private Overhypes and of every picture not currently public.

## Settled Decisions

- The label always reads "YOUR FACE HERE", in the moderator's one colour
  (#1782).
- "Shows them" is the hero card's rule: a member request whose subject is
  `me`, or a legacy row with no subject drawn as `human_identity_i2i`; never a
  friend or a pet (`heroPictures.ts`, Q17: 1 of PLAN_FACTS_HERO_HARDENING).
- Q1: 1 (David, 2026-12-10).
- New Overhypes are public by default (Q21: 2, `decisions.md`, 2026-11-28;
  the creation flow starts with Public selected,
  `artifacts/overhype-me/src/components/ai-picture/AiPictureFlow.tsx:159`).
  Pictures made before that stay private until their owner publishes them
  (Q23). The column's database default `false` only applies when no choice is
  sent.
- A withdrawn public picture may go on being served from shared caches for at
  most five minutes, with no instant purge (David, 2026-11-30, Q1: 2 of
  `PLAN_EDGE_CACHE_PHASE_TWO.md`). This route's public cache lifetime is held
  within that bound.
- **Affected-surface inventory.** The class is "the rule that picks a
  member's own picture of a fact". Oracle: `git grep -n "memberSubject}->>'kind' = 'me'" -- artifacts/api-server/src`,
  run on `a8fc252`, printed one hit:
  `artifacts/api-server/src/lib/heroPictures.ts:35` (`ownHeroPictures`). So the
  rule has one home today, and the email reuses `ownHeroPictures`' predicate by extracting
  it, not by copying it. The site's cut-out drawing has one home,
  `components/facts/example-mask/drawCutout.ts` and `geometry.ts`, and it
  moves to shared code rather than gaining a second copy.
- Now: the HTML email's picture, by intent 1, and the placeholder. Next:
  link-preview pictures, other emails, an on-demand test send, and a
  picture embedded in the email itself. Never: a private Overhype in email, or a
  bearer link to a private picture.
- Ceremony: production phase, full loop (plan, Astra, Codex, UAT section).

## Proposed Design

**The email carries an address, not a picture.** Each recipient's email gets
one picture address on the site:
`<site>/api/facts/<factId>/email-picture`, plus `?overhype=<slug>` when rule
(a) chose the recipient's own Overhype. The address names a candidate. It
grants nothing. The server decides what to serve each time the address is
fetched, which is how intent 2 and the withdrawal case hold after the message
is frozen in the queue.

**At queue time** (inside the existing batch transaction): one batched query
reads, for the day's fact and every recipient, each recipient's eligible own
pictures of that fact. Eligibility is `ownHeroPictures`' predicate, extracted
and shared, so the two can't drift: live, not restricted, shows them. From
those it takes the newest public one (Q3: 1, David, 2026-12-10).
A private picture is never chosen, whatever its age. The batch downloads no image and draws nothing, so its
duration and failure modes are unchanged apart from that one query.

**At serving time** (`GET /api/facts/:factId/email-picture`, anonymous,
under the global rate limiter), in order:
1. With `overhype=<slug>`: the Overhype is served, as its marked copy,
   exactly when an anonymous visitor could open it now (the shared
   `itemAccess` rule, evaluated without a session), it belongs to this fact,
   and it shows its owner. Otherwise the request falls through to the next
   step, which gives the same response as an unknown slug, so the address
   can't be used to learn whether an Overhype exists or is private.
2. The fact's first offered gag's approved example, resolved by
   `offeredExamplePictures` at the moment of the request, with a valid stored
   placement: the cut-out composite.
3. Otherwise, including a fact id that is not a public fact: the placeholder
   image.

The route always answers with an image for a well-formed id, never 404, so a
mail client never shows a broken picture. The permission and offering checks
run on every request that reaches the origin, before any cached composite is
reused. Every image branch is embeddable from another origin: once eligibility
is established, the response uses the existing public-image policy
(`setPublicCors`, which relaxes the API's same-origin
`Cross-Origin-Resource-Policy`), because webmail embeds the image cross-origin.
Responses go through the shared public-cache helper with a lifetime
of at most 300 seconds (the edge-cache decision above), so a withdrawal
reaches fresh requests within five minutes. A mail app's own copy may last
longer, which is the shortfall named in the Summary. The route is `noindex`.

**The cut-out composite** is drawn on the server with the existing
`@napi-rs/canvas` dependency, by the **same drawing code the site runs**.
`drawCutout` and the geometry it needs move to a shared library module, the
same pattern as `lib/api-zod/src/memeCanvas.ts`. The site imports them from
there, and its output is unchanged. The drawing keeps the site's model: the
cut-out is drawn in the picture's natural pixel coordinates, under one canvas
transform that scales to the output. Reduced dimensions are never passed to
the drawing routine, because its stroke-width clamps and text fitting would
then differ from the site's. The picture is drawn whole, at its natural
proportions, capped to an email-sized width. The label's font, Oswald 700, is bundled with the server
(SIL OFL) and registered like the meme fonts. The composite is cached in
process, keyed by the example's id and its placement's last change, so a
moderator's edit is seen on the next fetch past the cache lifetime and a
re-placed oval is never served stale from that cache. **Any failure to draw**
(the source can't be loaded, the font isn't registered, a canvas error) serves
the placeholder and is reported to Sentry. The site falls back to the plain
picture instead, but intent 1c is David's rule for email.

**The placeholder** is one fixed image in the hero card's placeholder look:
the brand-orange-to-dark gradient with the logo. It is generated once and
served as a static asset response.

**In the HTML email**, the picture sits between the subtitle and the fact
quote, full width of the content column, linked to `/facts/<id>`, with alt
text naming the fact. The plain-text part is unchanged.

## Security, Permissions, and Validation

- The route is anonymous by design (intent 4). It only ever serves pictures
  an anonymous visitor could already open: a public live Overhype, through the
  same access rule as `/api/overhypes/:slug/image`; an offered example,
  through the same offering check as `/api/member-pictures/examples/:id/image`;
  or the placeholder. That set is enforced by the route's three branches, and
  a test checks it for each refused case (private, removed, restricted, a
  friend's or a pet's picture, another fact's Overhype, an unknown slug).
- A private Overhype's slug only appears in email if the queue-time pick were
  wrong, and the serving rule refuses it anyway. Either layer alone keeps a
  private picture out of a mail client.
- The input is a numeric fact id and an optional slug in the existing slug
  alphabet and length, both validated. Drawing cost is bounded by the
  per-example cache. An unknown id costs one indexed read and the static
  placeholder.

## Testing Plan

Invariants, each with a test:
- The queue-time pick: own public picture → its slug in the address; a newer
  private one with an older public one → the older public one (Q3: 1); a friend's, a pet's, a removed or a restricted one
  never; no picture → no slug. The extracted predicate gives the hero card the
  same answers as before (existing hero tests stay green).
- The route serves each of the three branches, falls through on each refused
  case above with identical responses, and answers anonymously.
- The withdrawal transitions: an example un-offered, or its placement cleared,
  after queueing → the next fetch serves the placeholder; an Overhype made
  private → the next fetch serves the cut-out or the placeholder.
- The composite matches the site. For the existing placement fixtures, the
  server's output, with the bundled Oswald, and the site's output in the
  browser, captured at the same scale, agree within a small per-pixel
  tolerance across the whole overlay: hole, rim, lettering and arrow. The
  label's text baseline gets particular attention, since `memeCanvas.ts`
  records a browser/server baseline disagreement. The site's own output is
  unchanged by the move (its existing tests, plus a before/after capture).
- The drawing failure path serves the placeholder.
- The email: the picture block and its link are present in the HTML. The
  text part, buttons, footer, links and headers are byte-identical to before
  for the same inputs. The batch's once-a-day and rollback tests stay green.
- A browser run on a local stack (the `scripted` lane): the queued email's
  HTML rendered from a separate origin, with no site session, and the image
  loading for all three branches.
  Screenshots kept.
- After the merge's sync (the `live` lane): the dev site's picture address
  answers an anonymous request with each branch's image.
- In real mail (UAT, David): the next dev Fact of the Day email opened, with
  remote pictures allowed, in whichever of Gmail, Apple Mail and Outlook he
  has. The run records which clients were tested and which remain
  unverified; the requirement to support all three stands.
- At publication (normal release verification, not this PR's): the same
  anonymous fetch repeated through the production address, which goes
  through Cloudflare.

## Implementation Steps

One increment, one PR:
1. Move `drawCutout` and `geometry` to the shared module, with the site
   importing it there, and its tests unchanged and green.
2. Extract the own-picture predicate, and add the batched queue-time read.
3. Add the route, the placeholder, the server font and the composite cache.
4. Add the picture block to `buildFactOfTheDayEmail` and the address per
   recipient in `queueFactOfTheDay`.
5. Tests as above. The `## UAT` and Post-merge verification sections in the
   PR body. Update `docs/ai-context/email.md`'s *The email* line in the same
   PR, because the subsystem doc states the email's contents.

## Risks and Mitigations

- **Mail clients and an image served by an API route.** Gmail's proxy fetches
  once and caches, and Outlook may block remote images until the reader
  allows them. Mitigation: alt text, and a picture that's a link anyway. The
  UAT reads the real email in at least Gmail.
- **The dev app sleeps.** A picture fetched while the dev app is stopped
  fails. That's a dev-only condition, and the UAT checks the app is running
  first (`replit-environment.md`).
- **Email weight.** The composite is capped in width and served as JPEG.

## Questions for David

- **Q2.** Withdrawn. It rested on a wrong premise about privacy defaults;
  new Overhypes are public by default (Q21: 2).
- **Q3: 1 (David, 2026-12-10).** A proposed change to the agreed rule. Newest picture private, an
  older one public. 1: show the older public one (amends the oracle). 2: keep
  the agreed rule and show the cut-out. Recommendation: 1 (mine); Astra's
  is 2.

## Definition of Done

Every intent line holds at the merged head, checked by the tests above and by
the UAT: David reads a real Fact of the Day email from the dev app with the
picture in it, and opens the picture address for each of the three branches.
