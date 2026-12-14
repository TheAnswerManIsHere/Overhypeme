# Plan — Launch Phase 17, plan 1 of 3: the UX polish pass

Workstream: Issue #1566. Draft 5, approved by David 2026-12-12 with Q59: 1 and Q60: 1, against `main`
at `4202d01`.
Amendment 1 (Q61), approved by David 2026-12-14 (Q92; Q93: 1), adds increment 5b.
Plans 2 (Hypium and the launch prices) and 3 (members-only looks, "Max it")
follow, each with its own scope gate (Q56: 1).

## Summary for David

1. **Problem.** Your walk of the ten journeys found dead ends, raw error
   text, developer wording, locks with no way forward, and pictures that
   behave differently on every screen.
2. **What you get**, in seven steps, each its own pull request or two:
   - **No raw errors.** Every failure a member can meet shows our own words
     and a next step that can actually work. A check in the build stops raw
     errors returning.
   - **Voice and dead ends.** Your chosen lines rotate on empty states, dead
     ends, sign-in walls and small pop-ups. A real not-found page. Missing
     fact, meme and Overhype pages say plainly what happened. One sign-in
     wall, with no name ask in front of it. The old spy wording goes.
   - **Reactions.** Nobody can react to their own fact, meme, Overhype or
     comment; they see the counts. Reactions you already gave your own
     things are removed.
   - **Pictures.** Library tiles and My Photos as you settled them; one
     delete confirmation; pictures never cropped; nothing opens in a new
     tab. Issue #875 closes.
   - **Upsells.** Every Legendary lock and limit has a matching offer with
     a button. A visible Legendary mark. No ads and 200 memes a day are
     advertised.
   - **Activity.** Your Q55 rule: outcomes and what happened while you were
     away go in; your own just-done actions come out.
   - **Small fixes.** Fact link previews and a homepage preview, the
     history box, the feedback button over "Make it".
3. **What it leaves out.** Prices, the Hypium rename, the redo, members-only
   looks and "Max it" (plans 2 and 3); commenting on memes and Overhypes;
   the welcome screen's design; the admin console.
4. **Questions for David.**
   - **Q59 — reactions in Activity. Answered Q59: 1.** 1: grouped, one entry per item per
     day, counting the people who reacted that day ("4 people reacted to
     your meme"), unread again when it grows. 2: one entry per reaction.
     Recommendation: 1, so a popular item does not bury everything else.
   - **Q60 — how long a maker's own delete explains itself. Answered Q60:
     1.** 1: its page
     says "deleted by its maker" while it can still be restored (30 days,
     or until they press Delete now); after that it says the link leads to
     something that no longer exists. 2: it says so forever.
     Recommendation: 1; it keeps no permanent trace of what a member chose
     to delete. Astra leans to 2, for one consistent answer per link.
5. **How you'll check it.** After each step, a short check of that step on
   the dev site. At the end, you walk the ten journeys once more and accept
   each; that is Phase 17's exit for this plan.
6. **Costs and risks that are yours.** No paid runs. To honour your Q20
   wording ("removed in response to a copyright complaint", "removed for
   breaking the Community Guidelines"), we keep a small permanent record
   for each item we remove: its link, the reason category and whether it
   was public. Never the picture, its text or who made it, and it outlives
   the maker's account. Where you have not yet
   chosen lines for a message, it ships with one plain line and I bring you
   candidates at that step's check; your picks then go in as small display
   fixes. Nothing irreversible.

## Amendment 1 — a pulled fact's paid Overhypes (Q61), 2026-12-14

Approved by David 2026-12-14 (Q92: approved; Q93: 1). It adds one increment,
**5b**, built after increment 5 and before increment 6. Increment 6 then
reports 5b's outcomes. Everything else in this plan stands as approved.

### Summary for David (Amendment 1)

1. **Problem.** When a fact comes off the site, its Overhypes still show in
   their owner's Library, but they can't be opened or downloaded, and
   nobody else can see them. A picture removed for copyright, safety or a
   report keeps its credit. Your Q61: 1 changes both.
2. **What you get** (increment 5b):
   - **The owner keeps it.** When the fact comes off the site (pulled, or
     held while a report is looked at), the owner can still open their
     Overhype's page, download it and delete it. The page and the Library
     tile say, plainly, that the fact was taken off the site, the Overhype
     is still theirs, and only they can see it now.
   - **The fact's words.** If the fact was simply pulled, the owner's page
     still shows its words. If the fact was restricted because of a
     report, its words are withheld there too, as they are everywhere,
     and the page says why. The picture stays.
   - **Everyone else sees what they see today:** "removed", or "isn't
     available right now" while the fact is under review. Those words only
     appear if the Overhype was ever public; a never-public one still looks
     like it never existed. It is in no list, search, share card or email.
     As today, a copy someone's browser or the network already cached can
     linger for the cache's lifetime.
   - **What the owner can't do while the fact is off:** share it, make it
     public, or make a meme from it, because each of those would put it in
     front of someone else. When the fact comes back, the Overhype returns
     to the visibility it had.
   - **A removed picture returns its credit, once.** When a decision removes
     the picture itself, the credit it cost goes back to the owner's
     balance in the same moment. That covers a takedown, an upheld report
     (with every copy it removes), copyright, and child safety at
     confirmation. A free first Overhype returns a free credit. Profile's
     history gains a new line, dated that day: "Credit returned: Overhype
     removed". A picture only being looked at is not removed, and returns
     nothing until the decision. A member whose account deletion is pending
     still gets it, in case they cancel.
   - **Activity** (increment 6) tells the owner when their Overhype loses
     its public audience because the fact came off ("only you can see this
     now"), when it regains it, and when a removal returns a credit.
3. **What it leaves out.**
   - No refund for an Overhype the owner deletes themselves, or for one
     whose fact is pulled.
   - Nothing for removals before 5b ships.
   - Memes already made keep their own life, as today.
   - No change to what moderation decides, to prices or to admin screens.
4. **Questions for David.**
   - **Q92 — approve this amendment. Approved 2026-12-14.**
   - **Q93 — a removal that is later reversed.** A removed picture can come
     back: a successful copyright counter-notice, or a report decision
     undone. **Answered Q93: 1.**
     - 1: the owner keeps both the returned credit and the picture. Nothing
       is taken back, and a later second removal of the same picture
       returns nothing more.
     - 2: the credit is taken back when the picture returns. That can leave
       a balance below zero, and it needs a different ledger design so a
       second removal pays again.

     Recommendation: 1. Astra agrees.
5. **How you'll check it.** On the dev site: take a fact with your Overhype
   off the site. In your Library and on the Overhype's page, check that the
   wording and the actions make sense to you; a signed-out window should
   see "removed". The refund and every removal path are proved by tests,
   because a real removal on the dev site needs a report decision.
6. **Costs and risks that are yours.**
   - Each removal returns one credit whose picture was already paid for: a
     small cost, at the rate pictures are removed.
   - A returned credit can be spent, so under Q93: 1 it is not taken back.

### What changes

**A. The owner keeps an Overhype whose fact is off, and only the owner.**
- **The rule today.** The access rule (`itemAccess`) answers "not found"
  to everyone when an Overhype's fact is not publicly available
  (`factPublic()`: deactivated, or held or restricted by a report).
- **The new answer.** 5b adds one explicit outcome to the same rule,
  *owner-retained*. It goes to the Overhype's actual owner when the
  Overhype is live and not itself restricted, and its fact is the only
  thing hiding it.
  - It is not "private": private access admits an admin, and this outcome
    does not.
  - Every other viewer, admins included, gets exactly today's answer,
    worded by the item status record (increment 2, unchanged).
- **One rule, read everywhere.**
  - The page, its marked image, the download and the credit statement's
    link (`overhypeOpenableByOwner`, which follows `itemAccess` as its
    comment requires) all read this outcome. None gets a second
    definition.
  - The owner image route used by Library thumbnails
    (`ownedAiImageServedPath`) is held to the same boundary. An admin
    takedown ends the owner's access in the takedown's own transaction,
    not at the hourly purge. A genuinely restorable picture keeps its
    Recently Deleted preview.
- **Public means actually public.**
  - Public listings, search, creator pages, rich previews (the share card),
    the fact-of-the-day email and shared-cache eligibility require actual
    public availability, never the stored visibility flag.
  - The owner-retained outcome never authorises share copy, share
    invitations, share intents or reuse.
  - Ordinary live private items keep their existing rules, including the
    owner's and an admin's right to send a private item's link
    (`routes/share.ts`).
  - An owner-retained answer's bytes get no-store and no public
    conditional response.
- **Its own restriction still hides it.** An Overhype whose own picture is
  restricted stays hidden from its owner, as today ("Hidden while we
  review a report").

**B. What the owner sees and can do while its fact is off.**
- **Allowed:** open, download, delete, and restore from Recently Deleted.
- **Not offered, and refused by the server with a coded answer:** share,
  the visibility switch, making a meme from it, and reactions.
  - Each server write is coordinated with both ways a fact comes off, in
    the same transaction as its write: deactivation, and a report
    restriction (a separate `content_restrictions` row). A fact coming off
    between the check and the write cannot slip through. That covers the
    meme save's final transaction and the visibility update.
  - The stored visibility is untouched. When the fact comes back, the
    Overhype returns to the visibility the owner last chose.
- **Library.** Its listing carries each Overhype's fact availability (off,
  or under review). `OwnerItemTile` then drops both Share controls, the
  visibility action and the fact link. It shows the existing lock and
  describes the real audience: only you.
- **The fact's words.**
  - *Plainly deactivated:* the owner's page keeps its caption, rendered
    from the fact's current text as today. It shows no link to the fact's
    page.
  - *Restricted by a report:* the fact's words stay withheld, under the
    Phase 9 rule that a restricted item's content is withheld. That means
    the page's text, its reading, its alt text, and Library's text match
    (`withheldWhenRestricted`). The page says the fact is unavailable and
    why, at the plain level.
- **One plain line** on the page and the tile (at stake, so not rotating;
  failure-copy rules): the fact was taken off the site, the Overhype is
  still theirs, and only they can see it. While the fact is held rather
  than decided, the line says the fact is being looked at.

**C. A removed picture returns its credit, once.**
- **The event.** The credit is returned in the transaction that first
  subjects the Overhype to a qualifying removal of the picture itself:
  - **An upheld report.** It settles every distinct Overhype under that
    decision: the reported one (including when it was already held at
    intake), its known copies, and the extra same-photo pictures of an
    upheld someone-else report, private ones included.
  - **An admin takedown.**
  - **A picture admitted already restricted** as a copy of an
    already-decided removal (`restrictOnArrival`).
  - **Child safety, at confirmation.** Disposal later, when preservation
    ends, returns nothing more.
- **What never refunds.**
  - A hold, or "under review".
  - A fact's removal.
  - The owner's own delete.
  - Re-running the item status classification for an unrelated change,
    such as `settleFactStatus` revisiting a picture removed long ago.
- **Separate from the public record.** Whether a public status record
  exists stays a separate condition. A private Overhype's owner is
  refunded too.
- **Once per spend, ever.** The return copies the original spend's owner,
  lot and amount, so a free first credit comes back as a free credit.
  - It is keyed so migration 0172's uniqueness holds.
  - Removing, reversing and removing again writes one return.
  - A rolled-back decision writes none, and its retry writes one.
  - An Overhype with no spend row writes none.
- **A new ledger kind.** The existing `picture_return` is refused by
  design for a delivered picture (migration 0173). That trigger stays, and
  so does the distinction for the settlement and recovery readers.
  - The writer lives beside the spend and return writers in
    `lib/credits/pictures.ts`, inside the ledger writer check's allowed
    module.
  - The shared ledger kinds, the statement wording, its filter and the
    admin label mapping are updated together.
- **An account with deletion pending** still gets the return: the member
  may cancel within the 14-day cooling-off. A completed deletion removes
  the ledger under its existing rule.
- **Its own history line.** The return is not grouped with the spend.
  - The spend line keeps its date and running balance.
  - The return is a positive line dated at removal: "Credit returned:
    Overhype removed", noun from `creditWord.ts`.
  - Failed pictures stay grouped as agreed (Q3: 1 of the credit-history
    plan).
- **Reversal (Q93).** Under Q93: 1, a restore takes nothing back.

**D. Activity (increment 6's families, extended).**
- **Fact off, fact back.** These entries are written with the fact's
  transition, which is not a payment or rendering transaction. They compare
  the Overhype's effective audience before and after that transition. The
  restoring paths capture the state before they change it, as the removing
  paths already do.
  - When a publicly available Overhype becomes available only to its
    owner, the owner is told once.
  - When it becomes publicly available again, the owner is told once.
  - An already-private picture gets no entry claiming it just became
    private or public.
  - A deleted or independently restricted picture gets no entry
    announcing it can be opened.
  - One entry per occurrence, per picture and owner.
- **Removal with credit returned.** The entry is derived after commit
  from durable records: the return's own ledger line, through the
  statement's visibility rules. That line carries its own identity, time
  and amount, so a picture bought before increment 6 and removed after it
  is still reported.
  - A return written inside the rendering transaction (a picture
    restricted on arrival) gains no Activity write there.
  - The entry keeps enough to identify the picture after the purge.
  - Nothing ever says a restricted arrival became public. Only an actual
    return earns the words "credit returned".
- **The delivery outcome is kept at settlement.** Settlement today records
  delivery and the *requested* visibility, and `restrictOnArrival` can hide
  the picture in that same transaction. So the settlement record keeps, in
  a small addition, what actually happened at delivery:
  - whether the picture became publicly available;
  - whether it arrived removed, with the link to its removal reason
    needed after the purge.

  Increment 6 reads that evidence after commit. Only a genuinely public
  delivery qualifies for "Made from your fact". Nothing about it adds an
  Activity insert to rendering.
- **Moderation and credit stay separate occurrences.** Under Q93: 1, a
  removal, a restoration and a second removal produce three content
  entries, and a credit return only on the first removal.

### Data model and migration

One forward-only migration adds the new ledger kind, plus the settlement
record's delivery-outcome fields (D), which are null for settlements before
5b. It also widens the
ledger's kind, shape and provenance checks to admit it: positive credits,
with a lot, and a picture reference. It is unique per spend. Existing rows
are untouched, and there is no backfill. Row states:
- no qualifying removal: nothing written;
- a removal: one row;
- a repeated, or reversed-and-repeated, removal: still one row;
- an interrupted decision: nothing written; its retry writes one.

`overhype-migration-review` applies.

**Recovery.** Once the new kind is written, an unmodified earlier release
rejects any statement containing it. `routes/memberCredits.ts` parses the
statement against the closed kind list in `lib/api-zod`. So the way back is
forward repair, or a selective revert that keeps the new reader and every
credit already returned. Before the Seed, that note is enough.

**The noun has one source.** The statement formatter and its filter live in
the shared `api-zod` package, and `creditWord.ts` in the frontend. 5b moves
the noun to one source that both can read.

### Tests (added to the Testing Plan)

**Access.**
- **Fact off.** Checked for a deactivated fact and for a report-held fact.
  - The owner gets the page, the marked image (no-store), the download and
    the statement link.
  - A stranger and an admin get exactly the answer they got before 5b,
    from the page, the bytes, the share card, the share copy, search, the
    creator page and the fact-of-the-day email.
  - A never-public Overhype still answers as nonexistent.
- **Words.** A report-restricted fact's words, reading and alt text are
  absent from the owner's page and from Library's text match.
- **Refusals.** While the fact is off, the visibility switch, share and the
  meme save are refused for the owner, and the stored visibility is
  unchanged.
  - A fact withdrawn while a meme save is in flight is refused at the
    final write.
  - Both kinds of withdrawal, deactivation and a report restriction, are
    tried in the middle of a meme save and of a visibility change.
  - When the fact is reactivated, the Overhype returns to its stored
    visibility.
  - Ordinary private items keep their share answers for the owner and an
    admin, beside the new owner-retained refusals.
- **Own restriction or takedown.**
  - An Overhype whose own picture is restricted stays hidden from its
    owner, whatever its fact's state.
  - A takedown ends owner access, on the page and the owner image route,
    before the purger runs.
  - A restorable maker-deleted picture keeps its Recently Deleted preview.

**Refund.**
- **The combined case.** A report held at intake is then upheld,
  affecting several pictures including a private one and a same-photo
  one; then a copy arrives restricted. Exactly one return is written per
  qualifying spend, none at the hold. An interrupted decision rolls back,
  and its retry writes one.
- **Each other path writes exactly one return:** a takedown, and child
  safety at confirmation (none at disposal).
- **None is written for:** a fact's removal, the owner's delete, or a
  `settleFactStatus` pass over a picture removed before 5b.
- **Lot and amount.** The return goes to the spend's lot, and a free
  credit returns as free.
- **Account deletion.** With deletion pending, the return is written and
  survives a cancellation. A completed deletion removes it with the
  ledger.

**Statement and Activity.**
- **Statement.** The spend line is unchanged. The return is its own
  positive line dated at removal. Failed pictures still group.
- **Activity.**
  - An ordinary withdrawal and restoration, with the owner's page open
    throughout: one entry each, for a public Overhype; none for a private
    one. Successive cycles, and overlapping restrictions, produce the right
    entries.
  - A public request that arrived removed, and a fact withdrawn while
    drawing: neither ever produces "became public" or "Made from your
    fact".
  - A removal, a restoration and a second removal produce three content
    entries and one credit return.
  - The removal-return entry for a spend from before increment 6.
  - Repeated processing writes nothing new.
  - Purging the picture before the projection runs loses nothing.
  - Overlapping restrictions produce no false "restored".

**Existing expectations revised:** `phase6.privacyRule.test.ts`,
`phase7.overhypes.links.test.ts`, `memberCreditStatement.test.ts`.

**Captures:** the owner's page and Library tile, for a pulled fact and for
a report-restricted fact, at phone and desktop width.

### Must Not Change, as it applies here

"Balances" in Must Not Change means no change to prices, grants or
entitlements. 5b adds one way a balance grows: a returned credit for a
removed picture, which Q61: 1 decided. Moderation decides exactly what it
decides today. Admin screens and admins' answers are unchanged. Private
stays private: no stranger learns anything new, and a report-restricted
fact's words stay withheld from everyone.

## Problem

David walked all ten member journeys (2026-12-08 to 2026-12-12; Issue #1566).
The combined findings: about 70 places can print a server's, network's or
exception's own text to a member; the not-found page is the framework's
developer page; missing-item screens cannot tell "never existed" from
"removed" from "failed to load"; two voices; sign-in walls differ and a
members-only page asks a signed-out visitor's name first; a picture tap does
three different things by surface, with six delete confirmations and four
cropping rules; two Legendary locks have no upsell and two limits have none;
a member can react to their own content; the Activity feed records a
member's own clicks and misses what happened to them.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md` §3, Phase 17: every user journey feels
finished. This plan makes true that no journey holds a raw error, a dead
end, a lock with no way forward or an inconsistent picture surface. Exit
evidence: David's acceptance per journey. Phase 18 (Seed) depends on Phase
17's three plans.

## Product Intent

A member or visitor on any of the ten journeys never meets a dead end, a raw
error, a developer's wording, a lock with no way forward, or a picture that
behaves differently from the last one. Seven increments, numbered here in
build order (the scope file lists reactions fifth; it is built third because
the picture tiles depend on its counts-only display):

1. **No raw error reaches a member, anywhere** (F29, F27, F38, F26, F31,
   F32, F54).
2. **Voice and dead ends** (Q11: 3, Q12, Q13: 2, Q18–Q20, Q41; F33, F7,
   F42, F34, F40, F36, F43, F58, F41, F45, F46, F10, F23, F24, F35, the
   spinner lines, the creator page's Facts label).
3. **Reactions**: nobody reacts to their own fact, meme, Overhype or comment
   (F53, Q57: 1); everyone sees the counts; the builder's polish pass over
   the surfaces PR #1706 shipped.
4. **The image surfaces** — Issue #875, one increment (Q10: 1; Q37: 1, Q38:
   1, Q39; F12, F15–F21, F25, F26, F44, F51; the in-app rule).
5. **Upsells and Legendary locks** (F47, F11, F13, F30; the mark and the
   advertised perks of Q46).
6. **The Activity feed's rule** (Q55: 1; F57, F59).
7. **Small fixes** (F50, F56, F49).

## Must Not Change

- Prices, entitlements, balances, the Stripe catalogue, the word "credit"
  (plan 2 renames it; this plan writes the noun through one constant so the
  rename is one edit).
- The welcome screen's design (prototype phase, Issue #1731), beyond F58's
  rule for when its name ask appears.
- The reaction model PR #1706 shipped, beyond the own-content rule.
- Moderation decisions, the visual pipeline, the tokenizer and rendering.
  Moderation's *status presentation* to a member changes (Q20); what
  moderation decides does not.
- What an admin sees (F52's details stay admin-only); every admin screen.
- F6, F8, F9, F22, F52, as David left them.
- The plain voice wherever something is at stake: errors, money, deletion,
  reports, account screens.
- Private stays private: no new answer, entry or preview reveals that a
  private or never-public item exists to someone who could not see it today.
- Existing email notifications; this plan adds no email.

## Settled Decisions

David's, from the walk (each on Issue #1566): Q8–Q15, Q23–Q31, Q32–Q41, Q43,
Q44, Q46, Q48, Q51, Q52, Q53–Q58; the in-app rule (`decisions.md`,
2026-12-10); the upsell-matches rule; the no-raw-error rule; the
no-self-reaction rule; he/him as the pronoun fallback.

Consequences of those decisions, applied here without a new question:

- Q18–Q20 fix the missing-item wording: neutral while under review ("isn't
  available right now"); at most two public reasons after a decision
  (copyright complaint; Community Guidelines, linked); a maker's own delete
  reads differently from a takedown; the maker gets the specific reason
  privately.
- The 30-day confirmation is for reversible deletion. Recently Deleted's
  "Delete now" is permanent and never gains a restore promise.
- "Only you can see these" on My Photos carries the profile-photo exception:
  the photo chosen as the profile picture is public.
- The in-app rule's own exception stands: a step that must leave the product
  (payment, another site, a sign-in provider, a share target) may, and says
  so.
- Q55 applied to today's kinds: "vote cast", "review submitted" and "comment
  posted" come out; a report's receipt is the one requested exception.
- Q13's scope: a message with no line chosen by David ships one plain line;
  a plain line is always within the rule.

Preflight results (inventories run against `4202d01`, 2026-12-12, by four
read-only search agents; their reports are in the session record):

- **Raw-error class.** The 2026-12-11 sweep counted 38 places; today's
  search finds about 70 member-facing sinks and ten pass-through helpers,
  and about 102 admin lines (out of scope). The count is approximate by its
  own account: it came from pattern searches, and the class (any text
  derived from a response body or an exception reaching the screen) has no
  complete textual signature. So the scope is the **class**, enforced by the
  construct and the check in increment 1, not the list.
- **New-tab class.** `git grep` for `target="_blank"` and `window.open(` in
  member code: ten sites. Two open raw pictures (`ui/ImageCard.tsx:429`,
  `pages/Library.tsx:853`) and one opens a help link; the rest are payment,
  sign-in provider or share-target exits the decision permits.
- **Sign-in walls.** One shared component (`AccessGate`) used by Library,
  Profile and Submit; Activity has its own markup. The name ask precedes the
  wall because the identity policy (`lib/identity.ts`) does not treat
  members-only routes as exempt.
- **Reaction ownership.** One write route (`PUT
  /reactions/:targetType/:targetId`); four target types; each has an owner
  column, the fact's nullable.
- **Activity.** Eleven kinds, six ever written; the writer swallows
  failures; no other in-app notification record exists. The first free
  credit is granted by a database trigger, not application code.
- **Previews.** Fact, meme, Overhype and creator links are routed to preview
  pages for crawlers in code; "/" is not, and `index.html` has no preview
  tags. What production serves is unverified (owed after David's publish).
- **Old spy voice.** Not mechanisable: found by reading ("Classified Record
  Not Found", "Return to Base", "redacted", "personnel records", "Memory
  wiped", "Better start running", "Restricted Area"). Scoped by judgement
  across member surfaces, re-read at the increment's end.

Now: the seven increments. Next: plans 2 and 3; the welcome prototype's
eight design questions and its move to production; the production checks
owed after David's publish. Never: the ruled-out pricing options; a new tab
or separate full-screen page for pictures; commenting on memes and Overhypes
in this pass; the admin console.
Tier: feature mode, production phase, product tier, full ceremony; increment
6 adds the migration review.

## Source-of-Truth Analysis

- **Member-facing failure copy** gains one source: a client copy table keyed
  by a recognised condition. Server `error`/`message` strings stop being a
  source of member copy. Where the server holds a fact the copy needs (a
  limit's number, a day count), it sends the fact as data, not a sentence.
- **Rotating lines**: one library module in the client is the source; Issue
  #1566's voice-library comment is where David's picks are recorded and the
  module is transcribed from it.
- **Activity** does not become a source of truth for anything. Reports,
  reactions, comments, memes, picture attempts, the credit ledger, content
  restrictions and membership history stay authoritative; an Activity entry
  is a projection of a record in one of them.
- **Why a missing item is missing** gains one source: the item status
  record, written by the same code that hides the item. It decides nothing:
  availability is still decided by the existing access rule and its
  records; the status record only words the page for an address that rule
  has already refused.

## Proposed Design

### Increment 1 — no raw error reaches a member

- **Invariant.** In member-facing client code, text shown for a failure
  comes only from the client's failure-copy table. Nothing derived from a
  response body's `error`/`message`, an exception's message, or a thrown
  string is rendered, toasted or alerted. A condition the table does not
  recognise gets that surface's plain fallback line and its next step.
- **Recognised conditions** are machine-readable: the HTTP status class, "no
  connection", and a `code`. The error envelope in the API specification
  gains an optional `code`; the global handler answers a fixed code for an
  unhandled failure. Only the codes a member surface needs to tell apart are
  added; the rest fall to the fallback. Codes keep whatever casing they have
  today; no rename sweep.
- **Server-authored text that is product copy by design** (a photo refusal's
  reason, a comment held for review) is carried in a field the specification
  declares member-facing, populated only by handlers that mean it. That is
  the one path by which server text reaches a member.
- **Every failure surface names a next step that can work for the viewer**
  (F54). `/verify-email` with no token: signed out offers sign in; signed in
  offers resend. The same question is asked of every error view touched.
- **Browser-navigation routes that answer bare text** (`routes/auth.ts`:
  "Account deactivated", "Unknown provider", "Not authenticated", "not yet
  configured") redirect into the app with a code instead.
- **Silent failures** in the same class are closed: a failed download, a
  failed delete on a hidden-for-review card, a clipboard failure.
- **No native alert or confirm boxes** in member code (the resend alert, the
  comment-delete confirm): they are raw in presentation and break the in-app
  rule.
- **Enforcement.** A repository check, in the pattern of
  `check-permission-chokepoint-frontend`, fails the build when member code
  reads `.error`/`.message` off a response or exception outside the
  failure-copy module, or calls `alert(`/`confirm(`. It is a check, not a
  proof: it detects the known shapes. Admin paths and the three components
  shared only with admin are excluded by path and named in the check.
- **Excluded by design:** Activity entries' stored text (product copy
  written by our own code, replaced in increment 6); the advanced template
  editor's grammar messages are rewritten as product copy but remain
  validation feedback, not errors.

### Increment 2 — voice and dead ends

- **The library.** Each message has a key and is declared either *rotating*
  (a list of David's lines) or *plain* (exactly one). At-stake categories
  are plain by type, so a rotating error cannot be written. A rotating
  message picks a line per appearance and does not show the same line twice
  running in a session. The statement of what happened and the next step are
  not part of the rotation (voice rules 5, 6 and 9).
- **Not-found page**: inside the site's frame, David's six lines, a way back
  to the facts. Unknown routes, old `/hashtags/…` links and unknown help
  pages all reach it.
- **Missing items.** Each of the fact, meme and Overhype pages tells apart:
  failed to load (try again); a malformed address; no such item; deleted by
  its maker; under review; removed after a decision, with one of the two
  public reasons where a report's outcome establishes it, else the plain
  "removed" line. The server answers these distinctly where it does not
  today.
  **What each answer rests on: one status record per address.** Existing
  records cannot carry these answers: a report's snapshot holds the intended
  audience, not whether the item was actually available (legal intake skips
  the reporter-can-see check; a decision also restricts known copies; some
  Overhypes arrive already restricted); a direct takedown purges the item
  within the hour; and account deletion scrubs the takedown audit's detail.
  So the moment an item stops being available for a reason, the code making
  that change writes a status record for that item: its address and kind,
  the classification (deleted by its maker; under review; removed, with the
  report's category where there is one), whether it was publicly available
  immediately before, and the time. "Publicly available" is evaluated for
  that item itself by the existing access rule, never inferred from a
  report's target or from later state.
  - The record holds no member identity, no picture, no text and no free-text
    reason, so it survives the media purge and the maker's account deletion
    unchanged.
  - A reason change while the item stays unavailable (under review, then
    removed) updates the classification and keeps the publicly-available
    evidence captured before it was first hidden. The record is cleared
    only when the complete access rule permits the item again; lifting one
    restriction or undoing a maker's delete is not enough while another
    condition still hides it.
  - A maker-delete record is dropped at the purge under Q60: 1 and kept
    under Q60: 2. Removal records are kept.
  - A fact rests on its own approval history, which is kept.
  - Anything deleted or removed before this ships has no record and gets the
    neutral line (David's Q18 "otherwise" wording). Nothing is back-filled.
  **Privacy boundary.** "Deleted", "under review" and "removed" are answered
  only when the item's status record says it was publicly available. Current audience is not that
  evidence: an item restricted in its own creation
  (admission checks), one never approved, or one private to someone else
  answers exactly as a non-existent one does to a stranger, and private
  keeps its existing answer. A removed picture of a real person gets the
  plain line only (Q19: 1). The status answer changes no permission: the
  picture, its preview and its files stay as unavailable as today.
- **One sign-in wall** for every members-only page, Activity included, with
  that page's rotating lines. A members-only route never shows the name ask
  to a signed-out visitor (F58); the identity policy gains that exemption
  and nothing else about the welcome prototype changes.
- **Sign in / Create account** rotate the four agreed lines each; the
  make-button variants stay. Above the invite-only panel no line promises an
  account the visitor cannot create.
- **F41**: the joke stays, with David's serious line beneath in smaller
  type.
- **Old spy voice** is removed from member surfaces (list in Settled
  Decisions).
- **Plain rewrites:** the in-progress lines say what is happening and why
  the member waits ("Running moderation checks." and "Checking your photo…"
  first, then the inventory); LOW-RES says the photo may look soft in the
  meme; My Photos and empty-Overhypes wording (F23, F24); the footer's
  support and report links read as two links; the creator page's Facts
  label says it counts live facts the member submitted; the new messages of
  F45.

### Increment 3 — reactions

- **Server rule.** The reaction write refuses when the viewer owns the
  target: the fact's submitter, the meme's maker, the Overhype's owner, the
  comment's author. A fact with no submitter has no owner. The refusal
  carries a code; the client never needs it in normal use because:
- **Client rule.** Wherever a member views their own content the reaction
  display is counts only, not pressable; counts show for everyone.
- **Stored self-reactions are removed** by an idempotent pass that deletes
  rows where reactor equals owner and refreshes the cached counts. Heat is
  recomputed from its own event records (`lib/heat.ts`), independently of
  reaction rows, so the pass also removes the heat events a member's
  reaction to their own content created (including one later toggled off)
  and then recomputes the affected items. Other people's reactions and
  share and make events are untouched.
- **Polish pass.** The builder captures every reaction surface at phone and
  desktop width; display-level defects are fixed here, anything behavioural
  is reported as next.

### Increment 4 — the image surfaces (Issue #875)

The **look** is shared by every content thumbnail; the **action** belongs to
the surface; **ownership** decides reaction and management controls.

| Surface | Tap | Reactions | Management |
|---|---|---|---|
| Library: My Memes, My Overhypes | item page; a drawing or failed Overhype opens its progress page | counts only, when above zero | Share on the tile; menu |
| Library: My Photos | large-view modal | none | menu: Delete; "Add a photo" tile |
| Library: Recently Deleted | large-view modal | none | Restore, Delete now (as today) |
| Fact page: community gallery | item page | the full row, as PR #1706 shipped | none |
| Fact page: Mine | item page | counts only | Share; menu |
| Creator page; Search results | item page | as today | none |
| Builder pickers (photos, Overhypes); profile-photo picker | **selects the picture, as today**; a drawing or failed Overhype opens its progress page | none | none |
| Search suggestions | as today | none | none |

Avatars and the welcome screen are not content thumbnails and are out.

- **Never cropped.** Every content thumbnail in the table shows the whole
  picture, whatever its shape.
- **On an owner's tile:** a visible Share on memes and Overhypes; a lock
  when private (memes and Overhypes alike). Nothing else: dates and details
  sit behind the menu.
- **Menu** (also by long-press on a phone): Share, Download, make private or
  public (the lock's upsell for a free member), details, Delete. "Open Full
  Resolution" goes. A photo has no Share and no Copy Link; a raw storage
  address is never handed to a member.
- **The large-view modal** is the existing lightbox, generalised, with the
  large X and Close.
- **One delete confirmation** for every reversible delete, on every surface:
  it names the thing, says it can be restored for the server's window (30
  days), always shows Cancel, and adds only what is true of that kind (an
  Overhype's credit is not returned; the cached-copy notice). "Delete now"
  keeps its own permanent confirmation.
- **My Photos:** the modal, delete, an "Add a photo" tile using the existing
  upload and its checks, the profile-photo badge, "Only you can see these"
  with its exception.
- **"Made with AI"**: every surface showing an AI picture visibly
  identifies it as "Made with AI" at the size it is shown. The mark in the
  picture is kept; one consistent interface label is used wherever that
  mark is not readable, thumbnails included.
- **Nothing opens a new tab or window** in member code except the permitted
  exits, each of which says it is leaving. A repository check with an
  allow-list of those exits keeps it so.

### Increment 5 — upsells and Legendary locks

- **Invariant.** Every place a free member meets a Legendary-only control or
  a limit Legendary raises shows an offer with a button, and the offer's
  headline and perk lines name the thing being done and unlocked at that
  moment. Contexts: private meme, private Overhype, watermark on a meme,
  watermark on an Overhype, the daily meme limit, the daily photo-upload
  limit, and the fact page's private-meme hint (shown to free members only,
  with a button).
- **Out of credits** is its own offer: buy credits, or Legendary (which
  includes them), named for the Overhype in hand.
- The limit answers carry a code and the limit as data; the client's copy
  speaks.
- **Perk lines** speak of memes and Overhypes, and gain no ads and the
  200-a-day limit, on Pricing and in the offer.
- **The Legendary mark** shows wherever a member's avatar or byline is
  public: comments, the creator page, search results, item bylines. It
  follows membership, not the admin role. The public payloads gain one
  boolean and nothing else about a member's billing.
- Captchas are neither a lock nor a limit and get no offer.

### Increment 6 — the Activity feed

- **Rule (Q55).** An entry is the outcome of something the member submitted
  for a decision, or something that happened to them or their content.
  Kinds retired from the feed: vote cast, review submitted, comment posted.
- **Boundary.** Activity reports outcomes that the existing systems decide.
  No Activity code decides, gates or changes moderation, payment, credit,
  membership or rendering state. Delivery is downstream of the business
  action and can never fail or undo it.
- **Capture.** No queue and no new event framework; two paths:
  - *Written with the event.* For reports, reactions, comments, memes and
    Overhypes made from a fact, and moderation's hide, restore and remove,
    the transition's own database transaction also writes the structured
    Activity entry. The entry is durable exactly when the transition is.
    The trade-off is stated: a failing entry write fails that transaction.
    It is one local insert that tolerates a duplicate, and these are not
    payment or rendering transactions.
  - *Read from the permanent record.* Money and pictures never gain that
    dependency. Credits are read from the credit ledger through the member
    statement's grouping and visibility rules; a renewal from the
    paid-invoice history; membership start and end from membership history;
    an Overhype's finish or failure, and "an Overhype made from your fact",
    from the settlement record, since delivery happens inside the rendering
    transaction. A recurring,
    idempotent pass writes the entries. "Set to end" and "ending undone"
    leave no history today, so the membership refresh records them as
    events in the existing membership history, and the pass reads them
    there.
  - The fact and comment approval and rejection entries written today come
    under the same contract: structured, with an occurrence identity.
  - What can fail after the business action commits is formatting, which
    happens when the feed is read and cannot undo anything.
- **Event identity is per occurrence.** An entry's identity is its family
  plus the specific event record that caused it (this restriction, this
  lift, this invoice, this history row, this statement line), unique per
  member. Delivering one occurrence twice writes once; a second genuine
  occurrence (hidden, restored, hidden again; a second renewal) writes
  again. A reaction group's identity is the item and the day.

| Family | Recipient | Transition captured | Occurred at | Opens |
|---|---|---|---|---|
| Report received; report outcome | reporter | report filed; report closed (action taken, or not) | the report's times | the reported item if still visible, else nothing |
| Reactions on your fact, meme, Overhype (Q59) | owner | a counted emotion added by someone else (👎 is uncounted and never notified) | the addition | the item |
| Comment on your fact | fact's submitter | the comment becoming visible (posted or approved), author not the submitter | approval | the comment |
| Made from your fact | fact's submitter | a public meme going live (written with it); a public Overhype delivered (from settlement); maker not the submitter | going live | the item |
| Your Overhype finished; failed | owner | the settlement record: delivery; failure with the credit returned | settlement | the Overhype; the fact |
| Credits arrived; taken back | member | ledger, via the statement | ledger time | Profile's history |
| Content hidden; restored; removed | owner | the item ceasing to be visible for a moderation reason; becoming visible again; a takedown decision | the change | the item, or Library |
| Membership started; renewed; set to end; ending undone; ended | member | membership history; the paid invoice for a renewal | the event | Profile |

- **"Restored" is a business outcome**: written only when the item is
  actually visible again under the same rule its page uses, not when one
  restriction lifts while another, or the owner's own delete, still hides
  it. "Hidden" likewise is written once when the item stops being visible,
  not once per restriction.
- **Reaction grouping (Q59: 1).** One entry per item per day, counting the
  distinct people who added a counted emotion that day; a later removal does
  not reduce it; the entry is marked unread again when the number grows.
- **Privacy.** No entry reveals a private item, or who reacted. A reporter's
  outcome entry says whether action was taken, never what was done to whom.
  The owner's hidden and removed entries carry the specific reason.
- **Rendering, filter and counts.** Entries render from kind and data
  through one shared formatter. The feed's text filter matches the same
  member-facing wording that is displayed. Retired kinds are excluded before
  pagination and from the total and unread counts; their rows stay stored.
- No backfill of history before the increment ships.

### Increment 7 — small fixes

- **Previews.** Fact links are found to work or repaired through the
  existing preview system, keeping link personalisation and visibility
  rules; "/" gains a preview. Confirmed in Messages on production after
  David's publish.
- **History box**: a fixed height showing about five entries, scrolling
  inside.
- **Feedback button**: never covers a primary action at phone width in the
  full-screen flows.

### Sequencing

Increments merge in order 1 to 7, with 5b (Amendment 1) between 5 and 6; each is one pull request, except 1 and 4,
which may be two (server then client; tiles then delete and My Photos).
Increment 4 depends on 3's counts-only display; 5 depends on 1's coded limit
answers; 6 depends on 3 (no self-reaction entries can exist). Plan 2 starts
after this plan's approval and may be planned while this one builds; its
rename touches copy this plan writes, which is why the noun is one constant.

## Data Model and Migration Impact

- **Increment 3:** a data-only, idempotent removal of self-reactions and of
  the heat events they created, with a count refresh and a heat recompute
  for the affected items. States: no self-reactions (no-op); some (removed, counts
  refreshed); interrupted (safe to re-run). Reports rows removed per target
  type.
- **Increment 6:** new values on the Activity kind enumeration
  (forward-only; unused values are harmless on rollback of code); an event
  identity column with a uniqueness rule scoped to member and identity;
  structured data on the entry; existing rows have no identity and are
  unaffected. Two new event names in the existing membership history. No
  new table and no queue use.
- **Increment 2:** one new table of item status records (address, kind,
  classification, publicly-available flag, time; no member reference, so no
  cascade from account deletion). Written by the delete, restriction and
  takedown paths; removed on restore; maker-delete rows dropped by the
  purger under Q60: 1. States: no record (neutral answer); record present
  (its answer); item restored (record gone); reason changed (one current
  record per address). No backfill.
- The production database is reset before the Seed (launch plan, Phase 18),
  so these run on development data and on the fresh production schema.

## Admin/User UX Impact

Every increment changes what a member sees; the states are in Proposed
Design. Admin screens do not change. Moderation implication: a maker now
sees the specific reason their content was hidden or removed in Activity,
which the report emails already tell them; the public sees at most the two
reasons of Q20. Async status: the picture tile for a drawing Overhype is the
per-item status in Library; the progress page remains the detailed surface.

## Security, Permissions, and Validation

- The own-content rule is enforced on the server write, not only hidden in
  the client.
- Distinct "missing" answers are bounded by the privacy rule in increment 2;
  a test asserts that a never-public and a private item answer exactly as a
  never-existed one does to a stranger.
- The Legendary mark exposes one boolean on already-public member payloads.
- Redirects introduced for the bare-text auth routes carry a fixed code,
  never caller-supplied text, and only to in-app paths.
- Activity entries are readable only by their member, as today.
- The homepage preview is static; fact previews keep their existing
  visibility checks.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`. Invariants the tests prove:

- For a representative failure of each condition (unhandled server failure,
  dropped connection, a coded refusal, an uncoded 4xx), no member surface
  renders text from the response or exception; the repository check fails on
  a seeded violation and passes on the tree.
- An error view never renders an action its viewer cannot complete (signed
  in and out).
- A rotating message never repeats its last line in a session; an at-stake
  message cannot be declared rotating.
- Each missing-item case renders its own screen; the same item is followed
  through delete, the restore window and the purge and answers correctly at
  each stage, including "Delete now", a direct takedown followed by the
  media purge, and the maker's account being deleted afterwards; an item
  going from public to under review to removed keeps its public evidence
  and gets the removed answer; a copy
  restricted by a decision on another item, and an Overhype that arrived
  restricted, are classified on their own availability; an item never
  publicly visible (restricted at creation, never
  approved, private) answers as non-existent to a stranger throughout; no
  status answer changes whether the picture or its preview is served.
- No members-only route shows the name ask to a signed-out visitor; every
  one shows the one wall.
- A member cannot write a reaction to anything they own, across the four
  target types; an ownerless fact accepts reactions; after the removal pass
  no self-reaction and no heat from one is stored, and other members'
  reactions, shares and makes are unchanged.
- Every surface in the image matrix: whole picture visible at three aspect
  ratios; the tap action of its row; the one confirmation's wording by kind;
  no new tab from any member control outside the allow-list. A member can
  still pick an existing photo or Overhype in the builder and finish a meme;
  another member can still use the full reaction row on a community tile.
  "Made with AI" is legible in a capture at the real phone thumbnail size.
- Every lock and limit context renders an offer with a button whose words
  match the context; none renders for a Legendary member.
- Each Activity family: one entry for a repeated delivery of one
  occurrence; a repeated cycle (hidden, restored, hidden again; two
  renewals) yields an entry per occurrence with its own time; two outcomes
  on one record (receipt then outcome; ending scheduled then undone) yield
  both; the recurring pass run twice writes nothing new, and after an
  interrupted run completes the missing entries; no payment or rendering
  transaction contains an Activity write; nothing for a private item or a member's own
  action; "restored" is absent while anything still hides the item.
- A new-style entry is found by its visible words through the filter;
  retired kinds are absent from results, totals and the unread count.
- Captures at phone and desktop width for each increment's surfaces.

UAT (judgement only): per increment, David's read of voice, tile look and
offer wording; at the end, his walk of the ten journeys, accepting each.

## Implementation Steps

1. Increment 1: codes and the member-facing field in the specification;
   the failure-copy module; convert every sink; the auth redirects; the
   check.
2. Increment 2: the line library; not-found; missing-item answers and
   screens; the wall and the identity exemption; sign-in lines; the plain
   rewrites; the spy-voice read-through.
3. Increment 3: the server rule; counts-only display; the removal pass; the
   capture pass.
4. Increment 4: the tile; the modal; the confirmation; My Photos; the
   new-tab check; close Issue #875.
5. Increment 5: the offer contexts; coded limits; perk lines; the mark.
5b. Increment 5b (Amendment 1): the owner's access, the refusals, the
   ledger kind and the refund, the page and tile line.
6. Increment 6: migration; the projector and its pass; the feed's
   rendering.
7. Increment 7: previews; history box; feedback button.
8. The ten-journey acceptance walk.

## Risks and Mitigations

- **The raw-error check is a detector.** A new shape can pass it. Mitigated
  by the single module being the easy path and by the tests on real failure
  conditions.
- **Distinct "missing" answers could leak existence.** Mitigated by the
  privacy rule and its test.
- **Removing self-reactions changes visible counts** on development data.
  Accepted under the settled rule; production is reset before the Seed.
- **Activity volume** on popular content; mitigated by Q59's grouping if
  David chooses it.
- **A maker's delete stops explaining itself** at the purge under Q60: 1.
  Removals keep explaining; the maker's private reason in Activity stays.
- **A permanent record of removed items' addresses** is new retention. It
  carries no identity or content, and is in the Summary's costs.
- **Parallel sessions merge to `main` daily.** Each increment re-runs its
  inventory search before building and scopes from the result.
- **Lines not yet chosen** ship plain; later picks are display fixes.

## Questions for David

- **Q59 — how reactions appear in Activity.** 1: grouped, one entry per item
  per day, counting the distinct people who reacted that day, marked unread
  again when it grows. 2: one entry per reaction. Recommendation: 1. Under 2
  a meme with forty reactions writes forty entries and buries a report
  outcome or a failed Overhype. Astra also recommends grouping.
- **Q60 — how long a maker's own delete explains itself.** Removals keep
  their status record either way (the Summary's costs name it). 1: a
  maker-delete record is dropped at the purge (the restore window, or
  "Delete now"), after which the address gets the neutral Q18 line. 2: it
  is kept, so the page says "deleted by its maker" forever. Recommendation:
  1; no permanent trace of what a member chose to delete. Astra leans to 2
  for consistent permalink behaviour and holds 1 reasonable if David accepts
  its limit.

## Definition of Done

- All seven increments merged, each with its tests and captures green.
- Both repository checks (raw error, new tab) run in the build.
- Issue #875 closed by increment 4.
- The intended behaviour can be exercised on the dev site, journey by
  journey.
- David has accepted each of the ten journeys.
- Type 1 learnings recorded; harvest notes posted per increment.
