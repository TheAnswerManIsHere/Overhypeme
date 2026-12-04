# Profile page redesign: always editable, no Edit Profile mode

Workstream: Issue #1549.

## Summary for David

1. **Problem.** To change your name, pronouns or photo you first have to find and press "Edit Profile", which opens a separate form. The things that drive every fact and meme are the ones hidden behind a mode. A free member also sees no billing action at all.
2. **What you get.**
   - "Edit Profile" is gone. Profile is one settings page in five groups: **You** (photo, display name, your public handle, pronouns, first and last name), **Account** (email, sign-in methods, password, sign out), **Membership and credits**, **Email and notifications**, **Delete account**.
   - Text fields are editable where they sit. Names and pronouns share a Save; your handle, email and password each have their own. Each Save stays disabled until something in its section changes. Saving one section preserves unfinished changes elsewhere.
   - Switches (email choices, notifications) save the moment you flip them and say "Saved". A new photo saves when you confirm the crop.
   - Membership always offers one billing action: **Manage billing** if you have a billing account, **Go Legendary** if not.
   - Moving around the page never loses what you typed. Leaving the page from inside the site, signing out, or going to Stripe or a sign-in provider with unsaved changes asks first (see Q9 for closing the tab).
   - Email links such as "Choose which emails you get" open Profile at that section, including after signing in.
3. **What it leaves out.** No new settings, no change to the Library or sign-up, and no change to what any setting does.
4. **Questions for David.** None open. **Q9: 1** (David, 2026-12-03): warn wherever the site or the browser can; on iPhone, closing or reloading the tab loses unsaved typing.
5. **How you'll check it.** On your phone and desktop: change your name and save; flip an email switch; type a new email without saving and try to leave; open Manage billing; tap an email's preferences link. You judge whether the grouping and the saving feel simple.
6. **Costs and risks that are yours.** Q9's accepted shortfall: on iPhone, closing or reloading the tab mid-edit loses unsaved typing. One wording refinement for you to see: your intent said "leaving a *section* with unsaved changes warns". Because everything stays on one page, nothing is lost by scrolling to another section, so the warning is on leaving the *page* (or signing out, or going to Stripe).

## Problem

Profile (`artifacts/overhype-me/src/pages/Profile.tsx`) hides display name, first and last name, photo and thumbnail, pronouns and email change behind an "Edit Profile" button that opens a form; the rest of the page is always live. David (2026-12-03): "It doesn't make sense to click an "Edit Profile" button to get into edit mode." A free account with no payment history sees no billing action (found in the UAT of PR #1537). Email footer links to `/profile#email` open at the top (Issue #1531).

## Direction

Profile is the one settings page (David, Q7: 1). No edit mode: everything is editable where it sits. This work stands alone; it serves no larger plan.

## Product Intent

1. "Edit Profile" is gone. Photo, name and pronouns are editable in place, with a Save that enables only when something in that section changed.
2. The page is grouped by what the person came to do: You (photo, name, pronouns), Account (email, sign-in methods, password), Membership and credits, Email and notifications, Delete account.
3. A billing action is always present in Membership: Manage billing when the account has a Stripe customer, Go Legendary otherwise.
4. Leaving a section with unsaved changes warns before discarding them.
5. Works at phone and desktop width.

## Must Not Change

- What each setting does on the server.
- Email change still needs verification; password change still needs the current password.
- Account deletion's flow.
- The photo crop and thumbnail picker's behaviour.
- Links from emails that open Profile at a section.
- (Added in planning) Every control on today's page still exists after the redesign: the pending-address notice, the unverified-address notice and Resend; the handle editor with its availability check, change limit and public-page link; Sign Out; the admin-only Admin Panel, Exit/Resume Admin and Forget Me; credit history and Get more credits; subscription cancel, reactivate and plan switch; remove picture.
- (Added in planning) The return states Profile handles today keep working: checkout success and its confirmation, email verification, provider link success and error, return from the billing portal, account deletion.
- (Added in planning) While the site is read-only, each operation keeps its own rule: of the profile fields only a name and pronouns can be saved, other edits staying in their fields shown as not saved (`READ_ONLY_SAVABLE_FIELDS`, #1109); email-choice switches stay usable (`readOnlyGate.ts`).

## Settled Decisions

- Q7: 1 — settings only. Read on `main` at `989c0bb`: Profile renders no content lists; its one paged query is the photo picker's.
- Q9: 1 — accepted: on iPhone, closing or reloading the tab mid-edit loses unsaved typing; no draft recovery.
- Q8: 1 — switches save when flipped, with a brief "Saved"; text fields get a Save per section; photo saves when the crop is confirmed.
- First and last name stay: account emails greet by first name (`lib/email.ts` `greetingLine`, used by the suspension and reinstatement emails). The "Billing & Store Orders" label is stale since merch was cut (2026-10-22) and is reworded to say what the name is used for.
- **Product Intent item 4, as built:** nothing is discarded by moving between sections, since all sections stay on the page with their drafts. The warning fires on what would actually discard: every departure from the page inside the app (primary navigation, ordinary links, programmatic navigation, Back and Forward), Sign Out, Exit/Resume Admin, Forget Me, going to Stripe (Manage billing, Go Legendary) and going to a sign-in provider (linking a method). Closing or reloading the tab uses the browser's own warning where the browser supports one (Q9). Account deletion keeps its own confirmation as the only one: its success revokes the session before navigating, so no stay-or-leave is offered after it. Named to David in the Summary.
- **Billing action rule needs one new read-only fact.** No response the page reads says whether the account has a Stripe customer; the portal route requires `stripeCustomerId`. The profile read gains one boolean derived from that existing column. No stored field, no migration, no change to any payment or auth behaviour. **Tier stays product**: the fact is about the caller's own account, on a route that already returns that account, so nothing about who may see or do what changes.
- **Issue #1531 is in** (increment 1), generalised: each of the five groups is a landing target.
- **Affected-surface inventory, controls on today's page.** Class: every control or sub-surface the page renders. Oracle, run at `989c0bb`: `git grep -n "Sign Out\|Forget Me\|Admin Panel\|Exit Admin\|Edit Profile\|Go Legendary\|Get more credits\|HandleCard\|SignInMethods\|EmailChoicesSection\|Notification Preferences\|DeleteAccountSection\|CreditsCard\|SubscriptionPanel\|remove-picture\|PronounEditor\|New Email\|Display Name\|First Name\|Last Name\|PhotoCropEditor\|ProfilePhotoThumbnailPicker" -- artifacts/overhype-me/src/pages/Profile.tsx` → 35 lines, covering the controls placed in Proposed Design. The class is not fully mechanisable (a control with none of those words would be missed), so the builder re-reads the rendered page against the placement table before removing the old layout; stated as checked, not as cannot.
- **Affected-surface inventory, entries to Profile.** Class: every link or redirect that targets `/profile` with a query or fragment. Oracle to run at the start of increment 1: `git grep -n "/profile[?#]" -- artifacts lib` and the email producers' preference links; its output is recorded on Issue #1549.
- Now: the layout and editing model. Next: nothing. Never here: new settings, the Library, sign-up.
- Ceremony: feature mode, production phase, product tier, full review loop, `overhype-design` for the layout.

## Proposed Design

**One page, five groups, in this order**, each a labelled section with a stable anchor: You, Account, Membership and credits, Email and notifications, Delete account. The existing sub-components (`HandleCard`, `SignInMethods`, `CreditsCard`, `SubscriptionPanel`, `EmailChoicesSection`, `DeleteAccountSection`, the crop editor and thumbnail picker) are reused; this is a re-housing and a new editing model, not a rewrite of what they do.

**Placement of every control on today's page**

| Group | Holds |
| --- | --- |
| You | photo (upload, crop, pick from uploads, remove), display name, public handle (`HandleCard`), pronouns, first and last name (relabelled) |
| Account | email shown, the pending-address and unverified-address notices with Resend, the change-email field, sign-in methods, password, Sign Out; admin-only: Admin Panel, Exit/Resume Admin, Forget Me |
| Membership and credits | plan and its actions (cancel, reactivate, switch), the one billing action, credits balance and history, Get more credits |
| Email and notifications | email choices, notification preferences |
| Delete account | the existing deletion section |

**Editing model (the invariants)**

- A text field's draft belongs to the field: it starts from the saved value and changes only when the person types or when that field's own save succeeds. A refetch of the profile, for any reason, never overwrites a field that differs from its saved value.
- Save units follow server operations, never a group: display name, pronouns and first/last name share one Save (one profile update); the handle keeps its own; change-email its own; password its own. A Save is enabled exactly when its unit differs from the saved value, and never implies another unit saved.
- A failed save keeps what was typed and says why, beside that unit. A successful save acknowledges only the values that request actually saved: typing done after the request began, and fields withheld while read-only, remain visible and unsaved; other units are untouched. The builder may disable the submitting unit while its request is pending or preserve edits made meanwhile. (`HandleCard` clears its draft unconditionally on response today; it is brought under this rule.)
- Switches and the photo save immediately and report "Saved" or the failure in place; they leave every text draft intact.
- The read-only behaviour above is preserved per unit.
- Unsaved-changes protection is one bounded mechanism for this page, not a site-wide form framework: it knows whether any unit is dirty and is asked before each discarding action listed in Settled Decisions, including departures that do not pass through Profile's own controls (the primary navigation writes to browser history directly, and the router's history notifications are not cancellable, so observing a navigation after the page has unmounted does not satisfy this). Declining leaves the mounted form, the URL and the session as they were. Actions that change the session ask *before* acting.

**Membership and credits.** The billing action reads the new boolean: a billing account → Manage billing (the portal, in this tab, as PR #1537 left it); none → Go Legendary. This replaces the present rule (payment history or Legendary), which hides the action from a customer whose purchase has not completed and shows it to an admin-granted member with no customer.

**Landing at a section.** `/profile#<group>` (and the existing `#email`) lands on that section once the page has loaded, at phone and desktop width, and survives the signed-out gate's round trip through sign-in. The precedent is `lib/creditsLanding.ts`. Existing return parameters keep their handling and may be combined with a fragment.

**Fact about today the design depends on:** photo save, password change, notification update and sign-in-method changes all invalidate the shared profile query (`getGetMyProfileQueryKey`), which is why the draft rule above is stated as an invariant.

## Admin/User UX Impact

- Each Save unit: idle (disabled), changed (enabled), saving, saved (brief confirmation), failed (message, input kept), held back while read-only.
- Each switch: saving, "Saved", failed (reverts and says so).
- The leave warning names that there are unsaved changes and offers stay or leave.
- Loading and error states of the page and of each reused sub-component stay as they are.
- Copy for the relabelled first/last name and the group headings is written with `overhype-design`; David judges it at UAT.

## Security, Permissions, and Validation

- The new boolean is returned only on the caller's own profile read and reveals nothing but its own account's state; the customer id itself is never sent.
- No route's authorisation, validation or rate limit changes. Admin-only controls keep their existing gates (`isRealAdmin`), which are display gates over server-enforced routes.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`. Invariants, each with its negative:

- **Drafts:** for every Save unit, a profile refetch triggered by each immediate save (photo, switch, password, sign-in method) leaves a dirty field as typed, and leaves a clean field showing the newly saved value.
- **Save enablement:** enabled exactly when the unit differs from saved; typing back the saved value disables it.
- **Independence:** saving one unit sends only that unit and leaves the others dirty; a failed save keeps input; a response that arrives after further typing keeps the newer typing as unsaved; a read-only save of names and pronouns leaves first/last name visible and unsaved, and the existing maintenance regression (`readOnlyDisabledActions.spec.ts`) keeps passing.
- **Leave protection:** each discarding action in Settled Decisions (primary navigation, a link, programmatic navigation, Back/Forward, Sign Out, admin toggles, Stripe, a sign-in provider) asks when anything is dirty and does not when nothing is; declining leaves the form, URL and session untouched; deletion shows only its own confirmation. Tab close and reload are checked where the test browser supports the warning; iPhone Safari is David's device step.
- **Billing action:** boolean true → Manage billing, false → Go Legendary, for free, Legendary, lifetime and admin-granted accounts; the server returns true exactly when the column is set.
- **Landing:** each group's fragment lands in view and uncovered at phone and desktop width, after a cold load and after sign-in; existing return states still work.
- **Nothing removed:** every control in the placement table is present for the roles that had it.
- **Browser (`scripted`):** edit-and-save, switch, leave warning and landing journeys at phone and desktop width; the existing `profilePhotoCrop` and `identityFlow` specs keep passing.
- **UAT, judgement only:** whether the grouping, the wording and the saving feel simple and intuitive, on his phone and desktop.

## Implementation Steps

1. **Increment 1 — the two enabling pieces:** the billing-account boolean on the profile read with the billing action rule; landing at a section (Issue #1531). Each is useful on today's page.
2. **Increment 2 — the redesign:** five groups, the editing model, leave protection, relabelled copy; "Edit Profile" removed. If it proves too large for one reviewable PR it is split at the seam between layout (groups, placement) and editing model (drafts, saves, leave protection), in that order, and David is told.

## Risks and Mitigations

- **Lost typing** is the failure this design most risks; the draft invariant and its tests exist for it.
- **A control silently dropped** in a 1,600-line page: the placement table, its inventory, and the "nothing removed" test.
- **Parallel work on Profile** (Issue #1535, Issue #1531's own lane, usernames from PR #1543): each increment branches from fresh `main`.

## Questions for David

- **Q9: 1 (David, 2026-12-03), accepted shortfall.** `beforeunload` is listed as unsupported in iOS Safari (WebKit issue 219102, open), so a guaranteed browser-close warning is unavailable there; the browser's warning is used where supported, and no draft recovery is built. unable to verify first-hand: a reload on David's iPhone at UAT will show it.

## Definition of Done

- The Testing Plan's invariants pass in CI, and the browser journeys pass at phone and desktop width.
- No "Edit Profile" control exists; every control in the placement table can be exercised in the product.
- Issue #1531 closes with increment 1.
- The PR for increment 2 carries the UAT section for David's judgement steps.
