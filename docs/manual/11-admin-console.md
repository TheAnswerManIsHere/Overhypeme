# Chapter 11 · Admin Console

> Where the team runs Overhype.me day to day — reviewing content,
> managing accounts, tuning how the product behaves, and watching its
> machinery run.
>
> Deep spec: [`admin-console.md`](../ai-context/admin-console.md).
> Field-level reference for the [enrichment](../ai-context/glossary.md#enrichment) editor specifically:
> [Admin Field Reference](../ADMIN_FIELD_REFERENCE.md) (generated, never
> hand-edited).

## What it does

Everything an admin does to operate the product — reviewing submitted
facts and comments, managing users and inviting the first members,
adjusting what each [membership tier](../ai-context/glossary.md#membership-tier)
can do, watching background jobs and render quality, handling billing
questions — happens behind one gated console, reachable only to
signed-in admin accounts. Its front page is a dashboard that answers the
first question of any working session: *what needs me right now?*

## How it works

This chapter is a map, not a walkthrough — several of these areas
already have their own full chapter, which this one links to rather than
repeats.

### Getting in and finding your way around

Admins sign in the same way anyone does (see
[`9-accounts-and-auth.md`](./9-accounts-and-auth.md)); the console itself
checks that [role](../ai-context/glossary.md#role) and turns visitors away otherwise. A sidebar groups
every admin surface under headings — **Review** (moderation, safety,
reports, facts), **People** (users, invites), **Money** (billing, costs,
refunds and disputes), **System** (operations, queue health, the email
queue, image tracing) and **Reference** (eval, AI settings, features,
this manual) — with the Dashboard above them all.

The items where work waits carry a count: [Moderation](../ai-context/glossary.md#moderation) (facts under review
plus held comments), Safety, Reports, Refunds & Disputes and the Email
Queue. Invites carries the number of invites nobody has opened yet, which
is information rather than work, so it is left out of the single total the
collapsed menu shows. The counts come from the same reads as the
dashboard's rows, so the menu and the dashboard cannot disagree. A menu
count that could not be read is simply not shown, so an empty badge is not
proof that nothing waits — the dashboard, which names a source it could not
check, is the place to be sure.

The console also knows a "view as user" mode, in which an admin sees the
product the way an ordinary member does while keeping console access
underneath. The profile page's Exit Admin button that entered it was
removed in December 2026, so nothing in the interface enters it any more;
a session already in it is switched back by the console's own Resume admin
control, which the profile page's Admin Panel button still reaches. Access
to the console never depends on this toggle either way: it's a preview of
what a regular account sees, not a separate permission level.

### The dashboard: what needs you now

The console opens on a dashboard (launch Phase 13, increment 1; plan
[`PLAN_PHASE13_ADMIN_CONSOLE.md`](../plans/PLAN_PHASE13_ADMIN_CONSOLE.md)).
It is built so that a morning's work can be run from it alone. Top to
bottom:

- **A status strip** — whether the site is healthy (and any incident
  open), whether read-only mode is on, whether paid AI work is running or
  paused, whether background work has anything stuck or any email failed,
  and which Stripe mode is live and whether its webhooks are keeping up. A
  state that could not be confirmed says so in amber rather than guessing
  green.
- **"Needs you"**, most urgent first, in David's order: child-safety cases
  waiting to be filed; urgent reports (one involving a minor, or an intimate
  picture of the reporter); payment disputes needing a response, with
  Stripe's deadline; differences the automatic check against Stripe
  could not fix (payment mismatches, and Stripe's offers differing from the
  approved prices); facts needing a first pass at [triage](../ai-context/glossary.md#triage); facts with renders ready to approve;
  facts ready to publish; facts stuck in preparation; other reports; held
  comments; and emails that failed to send. Each row says how long its
  oldest item has waited (or when a deadline falls) and has one button to
  the screen that clears it. A row appears only when it has something in
  it, and "Nothing needs you right now." appears only when every source
  answered — a source that could not be read is named as unchecked instead.
- **The moderation pipeline** — how many facts sit at each stage and how
  long the oldest has waited, the stuck count, and the facts that went live
  this week. Each stage opens the moderation queue narrowed to it.
- **The numbers** — the past week's figures, in whole days, against the
  week before: new members, facts submitted, Overhypes made, shares with
  a friend, friend links opened, [AI Images](../ai-context/glossary.md#ai-image) made, paying members, and money
  in against AI cost. The days are UTC days, because that is how costs are
  recorded, and the heading says so.
- **A Seed invites tile** — invites sent, joined, not yet opened, and joined
  and submitted a fact (see *Seed invites* below).
- **Email counts and spending today** — today's AI spend, today's
  *uncovered* spend (AI cost no purchase paid for) against the figure that
  pauses AI, and the month so far. The Costs page has both figures: past $25
  in a day David's phone rings and AI keeps running; past the pause figure
  ($100 unless changed there) AI stops for everyone and the public site goes
  read-only, with the maintenance banner, until AI is resumed on that page.

The page re-reads itself while it is open and says when it last did. It
shows counts, ages and links only — never the content of a child-safety
case, a report or any evidence.

### Reviewing content

New facts and comments both go through a review step before they're
public — covered in full in [`3-moderation.md`](./3-moderation.md) and
[`8-community-and-engagement.md`](./8-community-and-engagement.md). Beyond
that [review queue](../ai-context/glossary.md#review-queue), there's a separate, broader facts screen for directly
searching, editing, or removing any fact already in the system. Opening one
fills the screen, with the same gags screen a review has. The dev site alone
also offers a fact's video gags there, a prototype. The facts screen also has
a tool for re-running classification on facts that predate it. The review queue can be
worked from the keyboard: keys step between facts, accept, reject (a reject
key must be pressed twice), save and draw the gag on screen, approve the
picture on screen and publish; each key is shown beside its button, and `?` lists them. Keys do
nothing while you type in a field.

### Managing people

The users screen is the support desk. It opens to a search box and lists
nobody until something is typed — a name, an email address, an @handle, a
member id or a Stripe customer id — so a support question starts from the
person asking it. A result opens that member in one large window, tabbed by
the kind of question: Overview (who they are, and every problem worth a
look, each a link to the tab that deals with it), Billing, Hypium, Account,
Sign-in, Email and support, Content and safety, and History. Everything from changing a member's role
to [suspending](../ai-context/glossary.md#suspend) or [removing](../ai-context/glossary.md#remove) them lives in that window, as do the
things only an admin can do: granting or revoking a lifetime membership
independent of any payment, and marking an email verified. A switch saves
the moment it moves; a typed change has a Save button that only lights up
when there is something to save, and leaving with one unsaved asks first.

Beside the search sit two more tabs: the deletion panel — every account
deletion in progress, with "Purge now" and keep-on-the-owner's-behalf (see
[`9-accounts-and-auth.md`](./9-accounts-and-auth.md#when-an-account-is-deleted)) — and the administrators, with
their notification switches. Admins no longer create accounts or set a
member's password: members sign up, and reset a forgotten password
themselves. Each change an admin makes to a member is recorded with who made
it, and that record forgets the member when the account is purged.

### Seed invites

The Invites screen, under People, is how the first members are asked in
(launch Phase 13, increment 4). Every invite names its person: an admin
gives a first name, a last name and an email address, in three fields for
one person or as a pasted list, one person per line as `First, Last, email`
(rows copied from a spreadsheet work too). The names do two jobs (#1600):
the invite email greets the person by first name, and the sign-up form the
link leads to starts filled in with that name and address, every field still
the person's to change. Each person gets their own emailed, single-use invite
and their own outcome in words — sent, already a member (nothing sent),
already invited (use Resend), not a valid address, a name the shared name
rule refuses, or an address that asked not to receive invites. A line that
can't be read is shown before sending, and anyone not sent for a reason that
can be fixed stays in the box to correct. How many people one send takes, and
how often an admin may send, are set in the code (`artifacts/api-server/src/lib/seedInvites.ts`
and `artifacts/api-server/src/routes/seedInvites.ts`).

The list shows every invite's name and state in words — sent, opened,
joined, revoked, expired — with its dates. **Resend** issues a fresh link and
restarts its time, and the old link stops working (an invite sent before
invites had names asks for the person's name first, since the email greets
them by it); **Revoke** ends an
invite at once. An invite is used by whoever holds the link, once, so the
list shows the address the account joined as beside the address that was
invited: a forwarded invite is visible rather than refused.

The invitee's side: the email's link opens a page that checks the invite
and keeps it for sign-up; following the link only marks it opened, so a
mail scanner can't use it up. Creating an account — by password, Google or
Apple — uses the invite in the same step that creates the account (the
mechanics are in
[`accounts-and-auth.md`](../ai-context/accounts-and-auth.md#seed-invites-consumed-at-account-creation)),
and a sign-up without a working invite is refused, with nothing of it kept.
A used, withdrawn or expired link explains itself and offers ordinary
sign-in, which helps only someone who already has an account, and the page
never says who an invite was sent to.

An account registered before invites were required can look around but
can't contribute. The Invites screen's Admit box lets it in: an admin enters the
account's email address, and it is recorded as joined, with no email sent.

The dashboard's Seed invites tile is deliberately temporary: it is one
self-contained piece, so removing it after launch is a deletion.

### Money

Separate screens cover the product's Stripe-facing side: billing
configuration and plan pricing, the daily check against Stripe (what it
repaired, what waits on an admin, **Check now** and **Repair from Stripe**),
what AI work costs (and the pause that stops all paid AI at once, which puts
the public site in read-only mode until AI is resumed; it also lists every
account whose AI work cost $5 or more today with no purchase paying for it), and a log
of refunds and disputes as they happen — covered in
[`10-payments-and-membership.md`](./10-payments-and-membership.md#for-the-admin).
The dashboard's disputes row reads open disputes from Stripe itself, with
their evidence deadlines; when Stripe can't be reached it falls back to the
product's own records and says so, never showing zero.

### Tuning how the product behaves

Two screens answer two different questions. None of them tunes the
AI: which engine draws a picture or writes a gag, its model, its reasoning
effort and its prompts all live in the code, so the version of the code
says how every AI step behaves, and changing one is a reviewed change
rather than an edit here. The one exception is the picture prompt's global
wording, which the Eval page tunes (below) (David, November 2026; the decision log's
2026-11-14 entry, *The stored AI settings and the engines table are
deleted*). AI Settings shows those values without letting anyone change
them: each AI step's model, the parameters its requests actually carry, and
every system prompt, all read from the code. There is no general settings
page any more: the Configuration page was removed in December 2026, its two
remaining levers (the payment check's brake and Stripe live mode) moved to
Billing, and the upload caps moved into the code
(the decision log's 2026-12-07 entry; the AI spend per Hy that moved with them
is gone). Features is specifically about what each membership tier — including the
Admin column — is allowed to do: a grid of features against tiers, so
"can a free user do X" is one clear answer in one place, and the grid
is part of the site's code, so it changes only with a release and nothing
on the screen can be switched. Product feature gates read this grid rather
than picking a tier or role apart on their own. A separate, smaller set of
console-access and moderation privileges (who can reach this console at
all, who can act on other people's content) is deliberately **not** on
this grid — keeping those two kinds of permission apart is what makes it
impossible to configure your way into locking every admin out of the
console.

The **Eval page** is where the picture prompts are tuned. It has two tabs:
*Evaluate Models* compares engines, and *Evaluate Prompts* compares wording
versions of one engine's prompt. Each draws the same facts and photos, then
you judge the pictures blind. An admin edits the prompt's global wording,
saves it as a version, compares it with the live one, and promotes the
winner from the results. Saving changes nothing; promoting makes that
version the live wording for its engine, without a code release. The
engines themselves are settled ([decisions.md](../ai-context/decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).

### Watching the machinery

A handful of screens exist purely to keep an eye on things running in
the background: the health of the [job queues](../ai-context/glossary.md#async-job-queue) that do async work, the
outbound email queue, and Operations — whether each alert source is
healthy, the incidents still open, read-only mode (its switch, and whether an
AI pause is keeping the site read-only by itself), and a test alert to
David's phone. Operations also shows the **Stripe delivery checks**: every
hour each environment sends one harmless test event through Stripe and
checks that Stripe's own signed delivery reached the site, and production
knocks on the development site's payment address from outside. Each check
says whether it is passing, failing (and why), waiting, or has stopped
running; a failure or a stopped check rings David's phone once, so a quiet
change by a platform, like the hosting provider closing the development
site to Stripe, is noticed within the hour rather than at the next test. The error-reporting test buttons that used to sit on the
console's front page live on Operations now. See
[`12-background-work.md`](./12-background-work.md). (A count of which pages
get the most visits was removed in launch Phase 4;
[`docs/retired/README.md`](../retired/README.md).)

### Reading this manual without leaving the console

This manual is readable inside the console itself. Every chapter has its
own address, so a section can be bookmarked or pasted to a colleague and
it opens on that section rather than at the top of the page. A search box
covers every chapter and every result names both the chapter and
the section it came from, so it's clear where an answer lives before
clicking it.

Most usefully, each admin screen carries a **`?`** that opens the part of
the manual describing *that* screen — the queue-health screen opens the
section on watching background work, the taxonomy screen opens the
taxonomy chapter, and so on. It's a way into the explanation from the
place where the question actually occurs, rather than a documentation
site to be navigated separately.

The chapters shown are built from the same files the team edits, so what
you read in the console is the same text as on GitHub, never a stale
copy. Search covers the chapters themselves; the front page you land on
is the manual's own charter — readable, but deliberately not indexed, so
that every search result is guaranteed to point at a real chapter
section.

## Why it works this way

- **Centralizing admin work in one gated place, rather than scattering
  it, keeps oversight legible.** Anyone on the team can go to one place
  and find every lever, instead of hunting for a one-off internal tool
  built for a single task.
- **One place says what needs you, and it reads the same functions as the
  screens that clear it.** Before the dashboard, the front page showed two
  totals and some test buttons, and what was waiting was spread across
  separate screens. Each "Needs you" row is computed by the function its own
  screen uses, so the dashboard and the screen can't disagree — and a
  source that fails is shown as unchecked rather than as empty, because
  "nothing needs you" is a claim that must be earned.
- **Invites are single-use and tracked, not a shared code.** One invite per
  person shows who was asked, who opened it and who joined; letting
  whoever holds the link use it once (rather than only the invited address)
  keeps real invitees from being turned away when Apple hides their
  address or they sign in with a different Google account (plan Q11).
- **The enrichment field reference is generated instead of hand-written**
  because those fields are technical, numerous, and change as the
  [taxonomy](../ai-context/glossary.md#taxonomy) evolves — a hand-maintained version would drift the moment
  someone added a field and forgot to update a doc; a generated one
  can't drift, and a build check catches it if it ever tries to.
- **The in-console manual is built from the source files rather than
  copied into the app**, for the same reason: a copy would drift, and a
  drifted manual is worse than no manual because it's confidently wrong.
  The build refuses to produce a version that disagrees with the source,
  and it refuses outright rather than quietly rendering something
  approximate — a chapter that would look different in the console than
  it does on GitHub stops the build instead of shipping.
- **Being able to read the manual in the console is not a claim that
  it's private.** These pages are already public in the repository, so
  putting them behind the console's gate makes them convenient to reach,
  not confidential. Nothing that isn't already public goes into them.

## Boundaries & known limitations

- **The dashboard reads only what is already recorded, with named
  exceptions** — friend-link opens (counted for it) and dispute deadlines
  (read from Stripe). So a child-safety row shows how
  long a case has waited, not a legal deadline: none is stored, and
  inventing one would be a legal claim the product can't back.
- **Some rows count only the oldest reviews.** Renders to approve, facts
  ready to publish and stuck facts are checked over the oldest reviews at
  their stages (the limit is `PER_FACT_CAP` in
  `artifacts/api-server/src/lib/adminDashboard.ts`); past it a count reads
  "at least", a zero reads "partly checked", and "Nothing needs you" is
  withheld.
- **"Friend links opened" counts opens, not people**, and only from the
  day the counter began — a week before then reads "not yet collected"
  rather than zero (see
  [`7-public-site-and-sharing.md`](./7-public-site-and-sharing.md#counting-the-friends-who-open-a-share)).
- **There's no dedicated screen for browsing or managing every Overhype the
  way there is for facts.** The only Overhype-facing admin surfaces today
  are the ones tied to moderation and to a [legal/safety](../ai-context/glossary.md#legalsafety-moderation) review path that
  doesn't yet have a purpose-built interface of its own.
- **One screen's `?` points at a neighbouring chapter rather than its
  own.** The Eval page (the prompt tuner) has no chapter of its own yet,
  so its `?` opens the [visual pipeline](./5-visual-pipeline.md)
  chapter — the nearest relevant explanation, but not a description of
  that screen. A real gap in this manual, recorded rather than papered
  over.

## Going deeper

- Spec: [`admin-console.md`](../ai-context/admin-console.md) — the full
  page inventory, exact routes, and the specific dead/misleading
  surfaces found while writing this chapter.
- Field reference: [Admin Field Reference](../ADMIN_FIELD_REFERENCE.md)
  (enrichment fields only — generated, not a general admin index).
- Related: [`3-moderation.md`](./3-moderation.md),
  [`8-community-and-engagement.md`](./8-community-and-engagement.md),
  [`9-accounts-and-auth.md`](./9-accounts-and-auth.md),
  [`10-payments-and-membership.md`](./10-payments-and-membership.md),
  [`4-taxonomy-and-enrichment.md`](./4-taxonomy-and-enrichment.md).

**Next:** chapter 12 — [`12-background-work.md`](./12-background-work.md),
async jobs, the scheduling lanes, and how status is surfaced.

*Verified against `4fd4c66` (2026-08-09) · claim inventory in PR #379. The
view-as-user/Resume-Admin control and the permission-grid coverage claims
re-verified against `91fa048` (2026-08-14, PR #425). The dashboard, menu and
Seed invites sections verified against `4ca179d` (2026-12-04).*
