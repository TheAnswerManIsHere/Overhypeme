# Chapter 9 · Accounts and Authentication

> How you get an account on Overhype.me, the order a new account goes
> through before it can act, what "signed in" means day to day, and what
> happens when an account is [suspended](../ai-context/glossary.md#suspend) or
> [deleted](../ai-context/glossary.md#account-deletion).
>
> Deep spec: [`accounts-and-auth.md`](../ai-context/accounts-and-auth.md).
> Security posture (trust boundaries, session security): [`security-model.md`](../ai-context/security-model.md).

## What it does

Overhype.me needs to know who you are any time an action is tied to a
person rather than just a page — submitting a fact, saving an Overhype, rating
or commenting, and paying for a membership all require being signed in.
Nothing else does: browsing, personalizing what you see, and sharing an
Overhype all work without an account.

Since launch Phase 5, an account is a **verified, consenting, age-known
identity that can leave cleanly**: it has confirmed its email, told us its
date of birth and pronouns, recorded its marketing choice, and can be
deleted — by its owner or by an admin — without leaving a mess behind.

## How it works

### Signing in

You can create an account with Google, with Apple, or with an email and
password — all three end up in the same place: a signed-in session that
looks identical to the rest of the product no matter which door you came
through. There's no "sign in via a link we email you" option. The emails
that touch sign-in are a one-time verification message, sent after you
register with email and password or change your email address, and a reset
link if you've forgotten your password. The link in the first one signs you
in when you click it, on any device, the one time it confirms your address
(David, 2026-12-22). Neither is a standing way to log in.

For now Overhype.me is invite-only: creating an account, by any of the
three doors, uses the invite an admin emailed (chapter 11,
[*Seed invites*](./11-admin-console.md#seed-invites)). A sign-up without a
working invite is refused, and nothing of it is kept. Signing in to an
account that already exists needs no invite. An account that exists but
never came in by an invite can look around, keep or delete its account,
ask for help and stop paying, but can't contribute until an admin admits
it.

Google and Apple tell us whether they have confirmed your email. If they
have, your account counts as verified. If they haven't, and the email
already belongs to an account here, the sign-in is refused and you're
pointed at password sign-in or a password reset instead. Matching on an
unconfirmed email would hand that account to whoever controls the
unconfirmed address.

If you signed up with Google or Apple and later want to also be able to log
in with a password, you can set one from your account settings without being
asked to prove you know a password you never had — or follow a reset link,
which works for an account that has no password yet.

Every link to the login page carries the page you were on, so signing in
takes you back there (David, 2026-11-21): the Sign In button in the top bar,
the prompts to comment, rate or heart, the pricing page, the activity feed,
the shared-Overhype page and "sign in to keep" an account scheduled for
deletion. A new Google or Apple account carries it through set-up too, and
so does a new account made with an email and password: the page is saved
with the account when you sign up, so the confirmation link brings you back
to it after set-up even if you open it on your phone, and a resent link does
the same. Only
the home page and the sign-in pages themselves (forgot password, check your
email and the like) carry nothing, and those land on the home page. That
destination is only ever a page on our own site. Anything else — another
site's address, or a disguised one — is ignored without a message, and you
land on the home page. Otherwise a link to our login page could sign you in
for real and then hand you to a look-alike site.

Tapping Continue with Google or Apple starts one sign-in: both buttons lock
and the one you tapped says it is opening, because overlapping attempts get
in each other's way. If you're still on the page a little later, or
come back to it without having signed in, it says you're not signed in yet
and you can try again. A Google or Apple sign-in that never comes back is
recorded for us, with no name or address.

### Verify, then onboard, then act

Every new account goes through the same order, whichever way it signed up,
and the server enforces it on every write. The browser only steers you to
the right screen.

1. **[Verify your email](../ai-context/glossary.md#email-verification).** Until
   you do, you can sign in and look around, but nothing you try to do —
   submit, comment, rate, upload — goes through. (A Google or Apple sign-up
   whose provider confirmed the email skips this step.) Click the link in the
   email and you're signed in and on to the next step, with nothing to type.
   The password you chose, or the Google or Apple account you used, still
   works. The window you signed up in can be closed; left open, it changes to
   "You're verified" by itself.
2. **[Onboard](../ai-context/glossary.md#onboarding).** One screen for every
   sign-in method asks for your date of birth, confirms your pronouns and
   name, and records your marketing choice. The box is pre-ticked for
   visitors in the US and unticked everywhere else. You tick that you agree
   to the Terms and have read the Privacy Policy, and the versions you saw
   are recorded. It also asks you to pass one Cloudflare Turnstile
   challenge (proving you're a person). If you leave half-way, your answers
   are kept for next time. Accounts that existed before Phase 5 are asked
   once too. **Overhype.me is for adults**, but the question doesn't say so
   before you answer it. If you submit a date under 18, the account is told
   the site is for adults and can only sign out or ask to be deleted, the
   form can't be sent again with another date, and the browser remembers,
   so a fresh sign-up there gets the same answer. Nothing is deleted
   because of it; a set-up that's never finished is cleaned up in the usual
   way. A mistyped date is fixed through support.
3. **Act.** From then on the account can do everything its membership
   allows, including uploading a profile photo. Age is worked out from the
   date of birth each time it's needed, never stored as a flag, so an
   account that already existed with a date under 18 gets the same
   adults-only screen. An account from before the Terms existed is asked
   once to accept them, and asked again whenever they change; until it
   does, it can look around but not act, except to cancel a membership,
   which never waits on agreeing to a new version.

**Your picture is your photo.** The photo you upload or choose as your
profile photo is your picture everywhere the site shows one (the header,
Profile, your comments, the admin user list), whether you are free or
Legendary; with no photo, your initial shows instead. There are no generated
avatars. After you sign in with Google, if you are an adult with no photo yet,
the site asks once whether to use your Google picture as your photo, with the
same photo confirmation every upload carries; it is brought in only if you
confirm, and you can replace it like any other. A profile photo, uploaded,
picked from your photos or brought in from Google, is at least 512 pixels on
its shorter side; a smaller Google picture is refused with that reason, and
you start without a photo. Apple sends no picture. (Decided 2026-11-21 and 2026-11-23, Issue #849; the rule is [*A member's picture*](../ai-context/accounts-and-auth.md#a-members-picture).)

There's no separate "guest" or "anonymous" tier of account — every account
you can sign in as is a full account, not a lighter stand-in. Members sign
up themselves; an [admin](../ai-context/glossary.md#admin) can't create an
account.

A sign-up that never finishes onboarding is cleaned up: after a month or
so it is scheduled for deletion and its owner is emailed, with the usual
cooling-off to keep it (below). That never happens to an account an
admin made, or to one that has already kept itself once.

### Resetting or changing your password

Forgetting your password works the way you'd expect: request a reset, get an
email, follow the link, set a new password. Overhype.me always shows the
same confirmation after you request a reset, whether or not that email
actually belongs to an account — so a reset request can't be used to check
who has an account here. A reset link works once: if two tabs use it at the
same moment, one changes the password and the other is told the link was
used.

**Every password change signs your other sessions out.** A reset signs out
every device; setting or changing your password from your account settings
signs out every device but the one you're using. A password change is often a
response to an account being compromised somewhere, so whoever else is
signed in as you shouldn't stay signed in.

Either one also cancels a change of email address that is still waiting: its link
stops working, so nobody who knew the old password can use one to take the
account. If the change was yours, ask for it again.

### When an account is suspended

An admin can **suspend** an account, giving a reason only admins ever see.
Suspension signs the account out everywhere and stops it signing back in by
any door — password, Google, Apple, or a reset link. A device that was
signed in can still look around, but everything it tries to do is refused
and it's shown one screen: *"This account is suspended."* It never says
why.

The member is **emailed** when it happens. The email says what suspension
means, that their content stays and their membership isn't cancelled (so
charges carry on unless they cancel), and that they can reach support
without signing in. The admin can add an optional **note to the member**,
written separately from the reason, and the email carries it; the reason
itself never leaves the admin console. Lifting the suspension sends a second
email saying they can sign in again. Doing either again when nothing changes
sends nothing, and the admin is told whether the email was queued.

While an account is suspended, the site **stops sending it ordinary email**:
review results, Fact of the Day, share invitations to its address and the
like, including anything queued before the suspension or tried again later.
That mail is dropped for good, not saved for when the suspension is lifted.
A suspended member still gets what they need: the two suspension emails,
the support form's reply, anything about their billing (since charges carry
on), and notices about deleting their account. An email whose sending was
already under way in the instant the suspension lands can still go out; every
later one is checked again. In the admin Email Queue, a held-back email reads
*"Skipped — recipient suspended"*.

Suspension blocks the **person**, not the catalogue: the account's facts,
Overhypes and comments stay live, and its membership billing is left alone. An
admin can lift it at any time, and the account carries on as before; a
reset link requested before the suspension still works afterwards, if it
hasn't expired. An admin
can't suspend their own account, or the last administrator who can reach
the console.

### When an account is deleted

**You can delete your own account** from your profile ("Delete my
account…"). Because it should be hard to do by accident, it asks for your
password first — or, for an account that only signs in with Google or
Apple, a sign-in made just now. Then:

- **You're signed out everywhere at once, and your Overhypes, photos and
  AI Images are hidden at once** — though someone who already loaded
  one may still see it for a short while. Your facts and comments stay
  readable meanwhile (what happens to them at the end is below). Cancelling
  any paid subscription starts at the same moment, and if Stripe doesn't
  confirm it, it is retried until it does. You're emailed.
- **You have a cooling-off period to change your mind** (its length is in
  the [spec](../ai-context/accounts-and-auth.md#account-deletion)). Signing back in takes you to
  one screen with a **"Keep my account"** button; pressing it brings your
  account and content back. Anything you deleted by hand before then stays
  deleted.
- **When the cooling-off ends, the account is deleted.** Your photos, Overhypes
  and AI Images are removed from Overhype.me (kept for a short while
  in a backup, as every deleted photo is). Your account goes too. What you gave
  the community stays, without your name: **facts persist forever**,
  credited to a [former member](../ai-context/glossary.md#former-member). So do
  your comments, your submissions waiting for review, the links you added,
  and your votes and hearts in the totals.

**An admin can [remove](../ai-context/glossary.md#remove) an account at
once**, from the user editor. That is the abuse case, so it goes further: the
account's comments, submissions waiting for review, links, votes and hearts
are deleted, and the totals they fed are recounted. Facts still persist,
credited to a former member. If the member had already asked to delete their
own account, the admin's removal takes it over.

Admins see every deletion in progress on one panel, with when it will
happen and anything that went wrong. "Purge now" brings a member's own
deletion forward, keeping what it keeps; on a deletion that failed
part-way, it is also the retry. Admins can also keep an account on its
owner's behalf, and the owner is emailed. A billing dispute pauses the
deletion until it's settled. Anything tied to a legal or safety report
keeps its record — the report row and its evidence survive the deletion —
though not who it was tied to.

### Deleting things from your Library

Separately from deleting your whole account: anything you delete from your **Library**
— an upload, an AI Image, an Overhype — moves to **Recently
deleted** for a month or so and comes back with one click. After that it is
removed. While it waits there, only you can see it on the site, though
someone who already loaded it may still see their copy for a short while.

### Staying signed in

Once you're signed in, Overhype.me keeps you that way across visits without
asking you to log in again every time — there's no separate "remember me"
choice to make, that's just how a normal session behaves. You can be signed
in on more than one device at once — a phone and a laptop, say — and signing
in on a new one doesn't sign the others out. Some events sign out every
device at once: a password change (all but the device making it, when you
change it yourself), a suspension, and a request to delete the account.

### Who counts as what

Overhype.me distinguishes a handful of standing [roles](../ai-context/glossary.md#role) — signed-out visitor
(the [Unregistered](../ai-context/glossary.md#unregistered) role),
[registered](../ai-context/glossary.md#registered) user, [Legendary](../ai-context/glossary.md#legendary) member, admin — and which one applies to you is
always figured out fresh from your actual account state, never something
stored on your session that could go stale or be tampered with. The same is
true of whether you're verified, onboarded, suspended or leaving. For the
standard admin gate the product relies on almost everywhere, an admin who
temporarily views the site "[as a regular user](../ai-context/glossary.md#view-as-regular-user)" (to check what a member
actually sees) never actually loses their admin permissions on the backend
while doing it — that toggle changes what they see, not what they may do
as an admin. Operational actions such as running a scheduled job by hand
check the real admin standing too, so they still work while the toggle is
on. A few
member-facing behaviours do follow the toggle — what the Features grid
allows, and the admin exemption from the comment limit — so the admin meets
them as a member would, which is what the preview is for.

### Rate limits

Two layers of limits keep one address or one account from flooding the
service. The narrow ones can briefly refuse legitimate use, for example
several people registering from one shared address; a refusal there is the
limit working, not the service failing.

- **A ceiling on everything under `/api`.** Each server counts requests per
  address and refuses the excess with a "Too many requests. Please slow
  down." reply (HTTP 429), never cached. It exists to cap a runaway script
  rather than to shape ordinary use. Two things are never counted: the
  health check and Stripe's payment notifications, which carry their own
  signature check. Because each server keeps its own count, the ceiling
  applies per server, not across the whole service.
- **Narrow limits where a request costs something.** Signing in with a
  password is limited by address and, separately, by email address. The
  address limit counts only failed sign-ins, so a whole office or household
  on one connection can sign in, while wrong guesses from one address are
  still capped (David, 2026-11-21);
  registering is limited by address alone. Fact submission is counted per
  address and signed-in session together, since a submission lands in the
  moderation queue and accepting it spends money on AI work; past the limit
  the submitter reads "You're submitting facts too quickly. Please slow
  down." An account entitled to skip the submission limit in the Features
  grid isn't limited. These counts live in the database, so they hold
  across every server.

How each limit is set is in
[`security-model.md`](../ai-context/security-model.md).

## Why it works this way

- **One order, enforced in one place.** Verify, then onboard, then act is
  checked by a single gate on every write, with one table saying what each
  kind of not-yet-ready account may still do. A rule spread across every
  screen would have a screen that forgot it.
- **Suspension and deletion are different things.** Suspension stops a
  person and is undone by an admin; deletion is a person leaving, on a clock
  they control. They used to share one "inactive" switch, which meant the
  product couldn't tell a banned account from a departing one. That switch
  is retired (the admin "deactivate" and "reinstate" actions went with it),
  and each state has its own record.
- **Leaving cleanly respects the community and the person.** What someone
  gave others — a fact, a comment, a vote — stays when they leave, without
  their name, as on Reddit and Stack Overflow. Their own things — photos,
  Overhypes, AI Images — go. An admin removing an abusive account is the
  exception, so it takes the contributions too (David, 2026-11-02).
- **A deletion is hard to do by accident and easy to undo for a while.**
  Asking for the password (or a fresh sign-in) stops a borrowed device or a
  slip of the finger; the cooling-off stops a moment of anger.
- **Signing out every device is reserved for real signals.** A password
  change, a suspension and a deletion request each mean whoever else is
  signed in as you shouldn't be. Ordinary actions affect only the session
  they happen on.
- **Roles and account states are computed, never trusted from the
  session.** Storing "this session belongs to an admin" or "this account is
  allowed to act" on the session would let a stale or tampered session keep
  a permission after it was taken away.

## Boundaries & known limitations

- **Adult content isn't on.** The data model can mark facts, Overhypes and
  images as adult, and record an adult verification, but nothing uses
  either yet. The old opt-in for NSFW images is withdrawn, so a photo the
  classifier flags is refused for everyone.
- **Deleting your own comment is for good.** A member can delete one of
  their own comments, for everyone; it can't be brought back. Nobody can
  delete someone else's comment this way.
- **A suspended member who had asked to delete their account can't keep
  it**, since keeping is an action a suspended account can't take.
- **A change that lands in the very instant a suspension does** — a reset's
  new password, a confirmed change of email address — can still be stored. It leaves no session
  and no new capability, so it ends where a moment-earlier action would
  have.
- **Concurrent sign-ins are unlimited.** Overhype.me doesn't cap how many
  devices or sessions one account can be signed into at once, and doesn't
  show you a list of them to review or revoke individually.

## Going deeper

- Spec: [`accounts-and-auth.md`](../ai-context/accounts-and-auth.md) — the
  exact routes, the account states and the gate, session mechanics, token
  handling, suspension, and the deletion engine's stages.
- Security posture: [`security-model.md`](../ai-context/security-model.md) —
  trust boundaries, session security properties, rate limits.
- Related: [`10-payments-and-membership.md`](./10-payments-and-membership.md) (how
  a role and [membership tier](../ai-context/glossary.md#membership-tier) translate into what you can do and pay for).
- Rationale: the auth and account entries in [`decisions.md`](../ai-context/decisions.md).

**Next:** chapter 10 — [`10-payments-and-membership.md`](./10-payments-and-membership.md),
free vs. Legendary, plan shapes, and what a membership unlocks.

*Verified against `54f5b2f` (2026-11-02) · rewritten for launch Phase 5 (#795).*
