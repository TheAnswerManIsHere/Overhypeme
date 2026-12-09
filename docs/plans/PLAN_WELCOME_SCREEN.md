# Welcome screen: a first-time visitor's landing — prototype, version 1

Issue #1731. Prototype phase, `main` regime (David, 2026-12-08: "Scope agreed.
Q29: 1"; registry PR #1732). A short plan: these four items are the whole plan
(`.agents/PLANS.md`). Questions file:
`artifacts/overhype-me/src/components/welcome-prototype/questions.json`;
shortcuts ledger beside it, `LEDGER.md`.

## 1. The design question

A person has never heard of Overhype.me; a friend said to check it out; they
type the address on their phone. Does the first screen make clear what the site
is and what to do, and does it feel like one experience on a phone and on a
desktop?

The questions file asks David, after using it on his phone and his desktop:

1. Within a few seconds, is it clear what Overhype.me is? (scale 1–5)
2. Does watching the three facts rewrite as you type sell the idea? (choice:
   yes, that's the moment / it's fine / distracting / I didn't notice it)
3. One picture fact and two text facts: the right amount? (choice: right /
   show fewer / show more)
4. Did the pronouns pick themselves correctly for the names you tried, and was
   changing them easy? (choice: yes / picked wrong but easy to fix / hard to
   fix)
5. Does it feel like the same experience on your phone and your desktop?
   (choice: yes / phone is worse / desktop is worse)
6. After "Just look around", does the site reading "Your Name" feel right?
   (choice: yes / confusing / annoying)
7. Arriving on a shared fact, meme or Overhype: is the small "make it about
   you" prompt the right weight? (choice: right / too quiet / too pushy)
8. Anything else? (free text)

The version is answered when David has answered all eight, in chat.

## 2. The hypothesis it tries

Everything here was settled with David on 2026-12-08 (Q23 to Q28, on Issue
#1566); the plan adds only what makes it fit the product's existing identity
flow.

**The screen** (one centred column, the same on phone and desktop, nothing of
the site behind it):

- one line of welcome, chosen at random per visit from David's two: "Absurd
  facts, starring you. Type your name and watch." and "A database of
  impossible facts. All of them are about you. Go on, type your name.";
- the live #1 G.O.A.T fact, large, with its hero picture; no card, no
  reactions, no comments, no "Overhype me", no "Make a meme". A #1 fact with no
  picture shows its headline on the brand background; a lower fact is never
  substituted for it;
- the name field; beneath it the pronoun choices, visible and optional;
- "Hype me";
- the #2 and #3 G.O.A.T facts as plain text lines, and a line counting the
  rest from the live total;
- "Just look around", and "Sign in";
- the analytics notice as a thin strip at the bottom, never over the form.

**How it behaves:**

- **All three facts rewrite as the visitor types.** While the field is empty
  they read "Your Name".
- **Pronouns pick themselves from the typed name** (the existing in-browser
  guess the name sheet uses); when the name gives no clue the pick is he/him
  (David). **Once the visitor picks pronouns themselves, further typing never
  changes them.** The he/him fallback applies to this screen only; Profile and
  onboarding keep their behaviour.
- **Typing is a draft held on the screen.** Nothing is stored until "Hype me",
  which saves the name and pronouns through the same path the name sheet uses
  today. "Just look around" discards the draft.
- **After either button the visitor is on the page they were heading for**
  (the address they typed, tab and filter included). The three facts are always
  the unfiltered G.O.A.T top three, whatever that address was.
- **Who sees it:** a signed-out visitor with no name, on the front door or a
  Facts list (`/`, `/hot`, `/goat`, `/fresh`, `/discover`). It waits until the
  site knows whether the visitor is signed in, so a member never sees it flash.
  It replaces the Facts page for that visitor; the name sheet never opens over
  it. A signed-in member, and anyone who has a name, never sees it.
- **After a skip it does not come back** for as long as the name sheet's own
  close lasts today (Issue #1557's settled rule: the tab, reloads and restored
  tabs). No new "welcome completed" record is invented.

**"Your Name" is what the site shows, never who the visitor is.**

- A nameless visitor sees "Your Name" wherever "David Franklin" or a blank
  shows today, and the placeholder fact "The universe doesn't expand. You push
  it." is removed.
- "Your Name" is never stored as a name and never starts a meme or an
  Overhype. A visitor who really is called David Franklin, and typed it, is
  treated like anyone else.

**A shared link shows the shared thing first** (Q24: 1).

- A fact's page now renders for a nameless visitor, reading "Your Name" or the
  name the link carries, instead of asking on arrival. **This reverses the
  settled rule of 2026-11-04** ("a fact page asks on arrival like every other
  page", `lib/identity.ts`); David's Q24: 1 is the newer decision, and
  `decisions.md` records it when this merges. A meme's page and an Overhype's
  page already show first.
- Each of the three pages carries a small "make it about you" prompt that
  opens the name sheet. **On a fact's page the prompt also shows when the link
  itself supplied a name and pronouns**, so the visitor can replace the
  friend's name with their own. A name the visitor already set always wins
  over a link's, as today.

**Every "make" button asks a nameless visitor for the name the same way**
(finding F2).

- Today there are two paths: a fact's "Make a meme" and "Overhype me" go to a
  builder address where the name sheet asks; "Make your own" on a shared meme
  or Overhype sends a signed-out visitor straight to Create account. Both now
  ask for the name first, including after "Just look around" and when a
  builder address is opened directly. After the name, each continues exactly
  where it goes today (the builder; Create account).

**Proof this version works, before David is asked** (prototype depth):

- `ci`: the eligibility rule as a pure function (who sees the welcome, by sign-in
  state, name, address and skip); the draft never reaching storage before
  "Hype me"; an explicit pronoun pick surviving further typing; the he/him
  fallback; the existing identity and loop-journey suites updated for the fact
  page and the second "make" path.
- `scripted`, in a browser against a local stack at phone and desktop width:
  the three facts rewrite together; "Hype me" and "Just look around" each land
  on the address typed; a signed-in member and a named visitor never see the
  screen; on a fresh nameless shared fact, "Your Name" renders without a sheet
  being dismissed; on a fact link carrying both a name and pronouns, "make it
  about you" opens, a replacement is saved and the fact changes; a shared meme
  and Overhype render first with the prompt; after "Just look around", both
  "make" paths go through the name to their existing destinations.
- `live`, read-only, after the merge's sync: the dev site's front door serves
  the welcome to a cold visitor, and the hero-picture and top-three requests
  answer.

## 3. The surface

- The front door and the four Facts lists, for the eligible visitor.
- The placeholder name everywhere the site renders a fact for a nameless
  visitor.
- A fact's page, a meme's page and an Overhype's page: the prompt; the fact's
  page rendering before a name.
- The nameless path through every "make" button.
- Read only, through their existing public interfaces: the G.O.A.T list, the
  hero-picture answer, the name provider, the pronoun guess and editor.

## 4. What it leaves out

- **Must not change:** what a signed-in member or a named visitor sees
  anywhere; sign-up, sign-in and the invite flow; what a name and pronouns do
  once set; Profile's and onboarding's pronoun behaviour; the Facts hero card's
  own files (Issue #1673, in production hardening on another lane); the
  reaction row (PR #1706); the pages that never ask for a name today (legal,
  support, report, help, sign-in).
- **No new stored record, table, endpoint or setting.**
- **Next, not now:** the sign-in and sign-up wording (finding F3); the rest of
  the Phase 17 walk-through; a rotating library beyond the two welcome lines.
- **Never here:** changing how accounts are created.
- **Prototype shortcuts** (each goes in the ledger as taken): no hardening for
  slow or failed loads beyond showing the headlines; the welcome line's
  rotation is a random pick with no memory; desktop is the phone column
  centred, not a second design.
