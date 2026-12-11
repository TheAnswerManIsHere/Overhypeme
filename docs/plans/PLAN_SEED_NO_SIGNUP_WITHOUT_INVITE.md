# Seed: no sign-up form without a followed invite (#1816)

## Summary for David

- **What changes:** on the Create account side, a browser that hasn't followed an invite no longer sees the email form or the Continue with Google / Continue with Apple buttons. A panel stands in their place. Its main line, larger and bold, says joining Overhype.me is by invite for now and to open the link in your invite email *on this device* to create your account. Under it are a Sign in switch for existing members and the support link.
- **Google or Apple through Sign in:** a new Google or Apple account that arrives at "Already have an account?" without an invite gets the same panel where "Create a new account" was. "Sign in and connect it" stays exactly as it is, and the step's words stop offering to create an account.
- **While the page checks for an invite** (a moment), it shows "Checking for your invite…" and no form. **If the check fails**, it says the invite couldn't be checked and offers Try again. Signing in is never held up by either.
- **Unchanged:** the Sign in side, Google and Apple included; an invited visitor's Create account side; the server, which still refuses every sign-up without an invite; public pages.
- **Help page:** "Signing in" says that creating an account needs an invite.
- **How you'll check it:** at UAT, in a private window, the Create account side shows only the panel, and following a real invite link brings the form back. Tests prove the rest: no form or provider buttons before, without, or after a failed invite check; the connect path intact for both providers; an invited sign-up still working end to end.
- **Questions for you:** none.

## Problem

The sign-up page offers a complete form, and Google and Apple buttons, to a visitor the server will refuse (PR #1804, UAT T2). David: "If we're not allowing someone to create an account without an invite, there should be no ability to fill out a form."

## Direction

Launch Phase 18 — Seed (#1705), invite-only seed. Oracle: `.agents/reviews/seed-no-signup-without-invite/oracle-seed-no-signup-without-invite.md`, the scope David approved on 2026-12-10.

## Product Intent

- Account-creation controls (the registration fields and submit, and the Google/Apple buttons on the Create account side; the Create a new account choice on the "Already have an account?" step) appear only after the existing server check (`GET /api/invite/held`) confirms this browser holds a working invite.
- A confirmed absence shows the invite panel: main line larger and bold; open the invite link on this device; Sign in switch; support link.
- While checking: a brief checking line, no creation controls. A failed check: says so, offers Try again, no creation controls.
- None of these states holds up signing in to an existing account, including the connect path on the "Already have an account?" step.

## Must Not Change

- The server's admission refusals and their tests (PR #1804).
- The Sign in side, including Google and Apple.
- An invited visitor's Create account journey.
- The connect-to-an-existing-account flow (`connect=1` provider sign-ins, the signed-in confirmation).
- Public pages stay public.

## Settled Decisions

- The server decides admission; the page only presents it (PLAN_PHASE18_SEED.md).
- The panel replaces the T1 note and carries T1's bigger-and-bold ask.
- A positive check is a snapshot; no polling. An invite that lapses afterwards is refused by the server as today, with its words and the support link.

## Proposed Design

- One shared invite-check hook (loading / held / not held / failed, with retry) and one shared `InviteOnlyPanel`, both under `src/components/account/`, used by `Login.tsx` and `SignInConnect.tsx`.
- `Login.tsx`, register side: the form body and the provider buttons render only when held; otherwise the panel or the checking/failed line. The `InviteOnlyNote` is removed.
- `SignInConnect.tsx`: the Create a new account button renders only when held; the explainer and the `not_recognised` message drop the create wording when it is not offered; the panel's Sign in action enters the step's own Sign in and connect it flow. The invite check never blocks the connect path or the signed-in confirmation.
- Docs: `docs/manual/help/signing-in.md` (create-account and "Already have an account?" answers); the subsystem doc `accounts-and-auth.md` line on sign-up surfaces.

## Testing Plan

- Component tests (`Login.test.tsx`, a new `SignInConnect` test or the existing one): no registration field or provider button while checking, when not held, or after a failed check; Try again restores the form when held; the Sign in side always renders its form and providers; a held invite followed by a server refusal still shows the refusal words and support link.
- E2E: `inviteOnly.spec.ts` gains the panel on `/signup` without an invite and the form after `followSeededInvite`; `oauthJourney`'s `createAtStep` establishes the invite before the step loads; both providers show the panel without an invite and keep Sign in and connect it.
- Existing tests that use the registration fields (`loopJourney`, `identityFlow`'s name prefill, the a11y inventory and keyboard journey, `Login.routing.test.tsx`) establish a held invite before the page checks, or reload after installing it, and wait for the form; their invited-visitor assertions are kept, not removed. Explicit uninvited fixtures cover the new behaviour.
- Accessibility coverage includes both the uninvited panel and the invited form, each readiness check waiting for its own surface; any new finding is fixed, not baselined.

## Implementation Steps

1. Shared hook and panel; Login register side; remove the note.
2. SignInConnect create choice and copy.
3. Tests and fixtures; help and subsystem docs.

One increment, one PR.

## Risks and Mitigations

- **An invited visitor stuck on a failed check:** Try again, and the support link.
- **Someone opened the invite on another device:** the panel says to open the link on this device.

## Questions for David

None.

## Definition of Done

Green CI including the E2E shards; Codex review returned on the head; the UAT section's T-steps for David (panel wording and prominence; the invite link bringing the form back).
