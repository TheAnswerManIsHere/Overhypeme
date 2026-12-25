# What each browser test here was seen to catch

Evidence about this repository's own browser suites, on Issue #1971. Each test
is run with the behaviour it protects broken on purpose, beside the unit tests
that might already notice. The rule for judging the answer is the fleet's and
lives in KITT, not here.

The order is dearest first: the page sweeps; the screens, surfaces and account
suites; captures; then the locked acceptance suites, where a change still needs
both assessors' agreement (`planning-contract.md`, section 9).

## Results

### The page sweeps (2026-12-23): 184 tests became 80

`a11yGuard`, `a11yKeyboard` and `buttonLabels` each opened every page again.
They are one visit per page now, in `a11yGuard.spec.ts`. On one machine, the
three took 1,124 seconds of test time and the one takes 492. (The three were
timed with a fault in place, whose failures take a little longer.)

The fault was put on a control of each page itself, inside its window where one is open.

| Check | Fault | Before | After |
|---|---|---|---|
| axe scan | the control's name removed; on admin pages, a positive `tabindex` | noticed on 74 of 74 | 69 of 69 |
| keyboard walk | the control taken out of the Tab order | 72 of 72 | 69 of 69 |
| button labels | a button made too narrow for its label | silent on 10 pages with no button of their own | noticed on all 37 with a visible label |

What was wrong, and what was done:

- **The counter-notice entry opened the page that says the link names no
  removal**, so none of the three saw the form. It opens the form now, and found
  the Send button's words too faint (2.93:1): fixed.
- **The picture builder and Search were exempt from the keyboard walk**, waiting
  on work that has since moved. They are walked now. The builder's Me / Someone
  Else choice did not answer the arrow keys: fixed.
- **The walk did not see words that act on a click but show no hand cursor**
  (Invite's Create my account, made so on purpose). It does now.
- **Five entries repeated another's page**: `home` (as `top-facts`),
  `hall-of-fame`, `admin-comments`, `admin-reviews`, `admin-config`. Removed; one test
  proves the four old addresses still arrive.

Kept: WCAG 2.2 AA for customers and keyboard use for admin are standards David
set for this product, and no cheaper test caught the sampled faults in either.

### The name ask, `identityFlow` (2026-12-23): 33 tests became 12

37 faults, each a different way to break asking for, keeping or using a
visitor's name. A fault in *which page asks, or who is asked* is a decision in
`lib/identity.ts`, and its unit tests caught every one. What only a browser
caught is what the 12 hold:

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The ask saves the name and pronouns, and sends the name nowhere | saved name dropped; name sent for a suggestion |
| A dead end shows with no ask over it | the page never says it is a dead end |
| A share link fills in and leaves the address bar; a nameless account never keeps it | link not removed; link kept before sign-in is known |
| A second tab's name is taken up | storage changes ignored |
| Focus goes into the ask and stays there | focus not moved; both holds on focus removed |
| The ask scrolls by hand on a short phone | its scroll removed |
| Signing out clears the browser's copy | copy kept |
| An in-page action asks first, runs, and the page takes the name | never asks; saved name not shown |
| A signed-out reaction goes to sign-up without asking | asks first |
| A fact is not shown before sign-in is known | the page does not wait |
| Closing the ask saves nothing, lasts a reload, leaves sign-up's name empty | the × does nothing; the stand-in name reaches sign-up |

Two of the 33 could not fail:

- **The short-phone test scrolled from code**, which moves a panel a hand cannot.
  It turns the wheel now.
- **"Never shows its fact before sign-in is known" looked for lower-case words**
  in text the page shows in capitals. It ignores case now.

Removed: tests of which page asks (unit tests); the ones the locked
`acceptance/welcomeScreen.spec.ts` also holds (the second tab's whole answer,
the make buttons, Pricing and shared pages); a second screen size for a check
that does not depend on it. Not held any more: a visitor who lands on a shared
meme, leaves and comes *back* to it is asked there. If that broke, every
ordinary page would still ask.

### Making an Overhype, `aiPictureFlow` (2026-12-24): 16 tests became 11

37 faults. 16 tests took 205 seconds of test time on one machine; the 11 take
113.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Fact page to Overhype to its own page to a meme that keeps its shape and the pet's name | either page's onward link; the shape sent; the hand-off's shape, name or whole |
| A stored photo of a friend, then a meme on it drawn from the unmarked picture | the marked picture used |
| A fresh meme starts on Horizontal; the Overhypes tab opens | another shape first; the tab does nothing |
| Signed out, Overhype me and Fact of the Day's "Overhype It" are Create account, and come back | no gate; the way back lost |
| "Overhype It" opens a member's page on Someone Else | the link's choice ignored |
| An AI Image already made, picked on the drawing page, opens the caption step on it (added 2026-12-25, #2327) | its address read under a name the list does not use, which every faked unit read had passed over |
| The hero picture opens large | the tap does nothing |
| Example pictures show whole | cropped |
| An older picture's label stays on its corner, and the picture fills its space | label moved, or tied to the row; picture sized past the window |
| "Send this to a friend" opens the share window once, about the recipient, linking to the fact | never opens; opens again; tags lost; sender's or no fact; wrong link |
| On a phone, a long fact's share window scrolls to *Next* by hand | its scroll removed |

One of the 16 could not fail: **the phone share window was scrolled from code**,
which moves a window a hand cannot. It turns the wheel now.

Removed or merged: a visitor's view of an Overhype and the private page
(`OverhypePage.test.tsx` notices both faults); a new photo of a friend (five
faults, every one also noticed by a unit test); Fact of the Day's buttons tried
separately signed in and signed out, with the same faults noticed by each. The
member tests share one sign-in where each made its own.

### Keyboard journeys, `a11yJourneys` (2026-12-24): 33 tests became 14

28 faults. A button acts on Enter and Space because the browser turns both into
a click, and the page guard already proves Tab reaches every control, so most of
the 33 proved the browser. What only a browser caught is where *our code* puts
focus after a key is pressed:

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Support, forgot password, report, counter-notice, set-up and unsubscribe: focus goes to the result when the form that had it is gone | each page's own hand-over removed |
| Saving a name: focus comes back to a button that was off while it saved | the site-wide keeper not started |
| Submitting a fact: backing out returns to the wording | the return removed |
| The name sheet, the help panel and a Report window give focus back, and a page a link opens keeps it | each return removed; focus taken back from the new page |
| Escape in the meme builder and on a feed card with a window open in it | Escape not answered |
| Signing in with Enter from the password | Enter not answered |

What the other 19 stood for, cheaper:

- **An action put on a press instead of a click, or a tab group with no arrow
  keys**, on every screen: `src/__tests__/keyboardHandlers.guard.test.ts` reads
  the source. It found one group no journey reached, the admin Stripe-account
  tabs, and that is fixed.
- **The image-comparison wizard's step** taking focus: the journey could not
  tell; `evalDashboard.test.tsx` asserts it.
- The same form on a second screen, the same save slowed two ways, and the help
  panel at a second width caught nothing more.

Not held any more: that Enter in a field submits the reset-password, admin trace
and refund-search forms. Each still has a button the keyboard reaches.


### Member help, `memberHelp` (2026-12-24): 17 tests became 9

30 faults. 17 tests took 222 seconds of test time on one machine; the 9 take 50.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| A tip loads its own words and not the help bundle | the bundle loaded with the page, two ways |
| A help address reads signed out; an unknown one is not found; an old one opens its new answer, and Back does not bounce | no not-found page; the old address left in the history |
| A failed help download leaves the page and its draft | the page reloaded |
| Beside the page help does not block it; on a phone nothing behind it can be reached | always blocking; never blocking; closing when the page is used |
| In the panel only the help scrolls, by hand, upright and sideways | its scroll removed; the whole frame scrolling; the topic shown twice; the sideways header at full height |
| On /help an answer lands clear of the pinned bars, at both widths, and adds the right history | landing under them; bars not pinned, or pinned behind the navigation; history missing or repeated |

Three could not fail for part of what they said:

- **The panel was scrolled from code**, which moves a panel a hand cannot. It
  turns the wheel now.
- **An unknown help address passed before the page had loaded**, by finding no
  help page yet. It waits for the not-found page now.
- **"On a phone help fills the screen" read a label the panel writes about
  itself.** It asks whether the page behind can be reached now.

Removed: opening help from 26 pages in turn, over a minute (`memberHelpMap.test.ts`
holds which help each page opens); a suspended account reading help
(`setup-redirect.test.ts` asserts it now, for every account state); the contact
category (`MemberHelpView.test.tsx`, `Support.test.tsx`); the panel at two more
sizes, with the same faults noticed by each; and help in read-only mode, which
no code of ours treats differently.

Noticed by nothing, before or after: the help page not following Back to a
section. The browser puts the reader back by itself.

### Framing the profile photo, `profilePhotoCrop` (2026-12-24): 20 tests became 6

23 faults. 20 tests took 144 seconds of test time on one machine; the 6 take 41.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Pinch, wheel, slider, drag and arrow keys each move the photo, and the file saved is what the frame shows | each of the five doing nothing; the frame or the file showing another square |
| A transparent photo is framed on black; a very wide one saves no smaller than the minimum | white behind it; saved from the reduced working copy |
| Set-up refuses a photo too small, and a photo swapped mid-save is not sent | the size not checked; the late one published |
| A pause that begins while framing refuses the upload | the pause ignored |
| The confirmation's code failing to load leaves a way out by pointer and keyboard | its window not modal, or deaf to the pointer |
| Set-up offers a different photo after a refusal | the same one offered again |

**Wheel, arrow keys and the very wide photo were noticed by nothing before.** And
the main test dragged the photo into its corner, the one place where a file
saved from the wrong square looks right.

Removed: an iPhone's HEIC, a GIF and Cancel (the locked
`acceptance/heicFraming.spec.ts`, against the real server, and unit tests); a
file that is not a photo and one over 5 MB (now `ProfilePhotoCard.refusal.test.tsx`);
a failed save and a refusal on Profile (the same file); the untouched square and
the exact minimum size (`photo-crop.test.ts`). Also a phone photo stored
sideways: the browser turns it upright by itself, and did even when asked not
to, so the test proved the browser.

### Public screens, `publicScreens` (2026-12-24): 19 tests became 6

29 faults. 19 tests took 210 seconds of test time on one machine; the 6 take 55.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The Facts tabs stay pinned and uncovered down a long list, desktop and phone | not pinned; pinned under the top bar, at each width |
| A fact whose only meme is yours says so | the page always saying it has none |
| Signed out, a fact's page has its memes, no Mine tab, and more facts | the Mine tab shown; more facts missing |
| A meme's picture is whole and as large as the space allows, its details beside it | cropped; taller than the window; in one column |
| A maxed meme says so, and opens the larger file | no label; the page's own file opened |
| The four legal links are on a page, the welcome screen and the not-found page, on a phone | the shared footer's gone; the welcome screen's gone |

**The Facts tabs test could not notice them scrolling away**: Playwright
scrolled each tab back into view before it was checked. It reads where they are
now.

Held elsewhere, and removed: each tab's order and address, a picked hashtag
(`Home.*.test.tsx`); the name's colour (`HighlightedFactText.test.tsx`); the
meme picture's description (`MemePage.test.tsx`); Max it's offer
(`MemeMaxIt.test.tsx`); the Private button (`VisibilityToggle.test.tsx`); the
visit-counting notice (`AnalyticsNotice.test.tsx`); the old Top Facts address,
and each legal page opening (`a11yGuard`); a builder's address signed out being
Create account (`aiPictureFlow`, which notices both its faults). That
`/hashtags` is not a page is held by nothing, and needs nothing.

### Profile, `profileRedesign` (2026-12-24): 38 tests became 5

27 faults. Every test ran twice, at a desktop and a phone width. 38 tests took
305 seconds of test time on one machine; the 5 take 53.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The credit history is a box of one height, and a long line wraps in it and on Activity | the height a limit, or wrong; either line kept from wrapping |
| Five groups in order with every control; the password form is locked while it saves and keeps the typing | a group renamed; a field left open; the typing cleared |
| Names are saved alone, as the server stored them; a refusal keeps the typing; leaving and Sign Out ask first | every field sent; the stored name not taken up; a silent refusal; the typing lost; a Save always on; no question |
| Back and reload ask, and staying keeps the typing | either question removed |
| In a browser without the Navigation API, Back asks with the page where it was, and leaves once | the page let go; the address, the place or the history wrong |

- **The phone width noticed everything the desktop did**, and the wrapping, which
  only it can.
- **A field put back while its save runs is unsaved** was noticed only here. It is
  in `putBackWhileSaving.test.tsx` now, for the handle too.
- **The history box was scrolled after focusing it from code**, which works even
  when Tab cannot reach it. `Scroller`'s unit test holds that, so it is dropped.

Removed, because unit tests noticed the same faults: typing after Save, leaving
with nothing unsaved, and Forward (`fieldDrafts.test.ts`, `unsavedChanges.test.tsx`).

Noticed by nothing, before or after: Save turning on when only spaces around a
name change. Pressing it then stores the same name.

### Google and Apple sign-in, `oauthJourney` (2026-12-24): 11 tests became 1

45 faults. 11 tests took 69 seconds of test time on one machine; the 1 takes
11. It runs in two jobs, on the ordinary site and under the enforced policy.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Apple's answer, posted from another site, is let in | refused as coming from elsewhere; Apple asked for the other kind of answer |
| The sign-in window moves the page on and closes | page not moved; window left open |
| The page takes up the server's "Last used" mark | mark never read |

The same journey also notices 21 faults a cheaper test notices too, because it
goes from Profile's Connect Apple, through signing in with Apple, to a new
Google account connected from the Library.

Moved to unit tests, each seen to notice its fault: where each button of "Already
have an account?" leads; the refusal of an unconfirmed address; the page a
sign-in came from; "Last used" marking only the last method; when a password is
asked for; the step's own sign-in returning to it
(`SignInConnect.test.tsx`, `Login.test.tsx`, `linkedSignIn.test.ts`,
`routes.oauth.link.test.ts`). So is **a session cookie Apple's return cannot
carry**, which the new journey misses: it signs in with a password first, and
that cookie is set elsewhere.

Held by the locked `acceptance/verifyLinkSignsIn.spec.ts`: a new account made
with Google and with Apple, which failed on both faults tried on it (Create does
nothing; the new account not signed in).

Not held any more: finishing set-up in a browser on an account whose address
Google or Apple confirmed. The server's tests hold that it goes to set-up, which
is the same screen `authJourney.spec.ts` finishes.

### Locked: making pages, fact list, page changes, Submit preview (2026-12-24)

Every plan item keeps its tests, so nothing here is dropped for being cheap to
prove elsewhere, and unit tests were not run beside the faults. A fault is put
in the product and the feature's whole locked spec is run, unless said
otherwise.

#### Submit preview, `submitPreviewWords`: 27 tests, unchanged

29 faults, all noticed, and every test noticed at least one. 116 seconds of test
time. The welcome-screen test was run alone against its one fault.

#### Making pages, `makingPages`: 23 tests, two checks repaired

77 faults. The old tests missed eight. Those of MNC-10 are noticed now, those of
PI-12 are not, and one was harmless (another guard still held Escape; with every guard out, it is noticed).
Most faults were put in together, each aimed at a different test, and told apart
by the check that failed. 411 seconds of test time before, 347 after: no set-up
was removed, so read that as the machine, not a saving.

| Item | Could not fail on | Repair |
|---|---|---|
| MNC-10, reading order | the make button or Public/Private before the rest: Tab went round the page and found it anyway | going round the page again is a failure |
| MNC-10, less motion | the arrow over the button bouncing: the page was only looked at from its foot, where the arrow is gone | looked at from the top as well, with the arrow there, and with no screenshot first, which would end a movement that ends by itself |

**PI-12 is not repaired.** Its test cannot fail on an example picture that is
squashed, cropped or masked, on an EXAMPLE band nobody can see, on the words
under the pictures, or on a larger view that is no larger. Four versions of a
repair were refused, the fourth tried on David's word. What was left in it: it
could make a hidden band visible again before looking for it. That version is
commit 5058a4a8, in PR #2291.

PI-3's one-scroll test could fail at random: it could still hear the fact page it
had just left asking for its comments and memes. It leaves for an empty page first.

`makingPagesReal` is section L3's.

#### Page changes, `walkPageChanges`: 22 tests became 23

Two hashtag tests missed breaks, and never saw a phone held sideways used by touch:

- **PI-2, no list of hashtags.** It looks only for buttons that name a hashtag: a
  list made of links, plain words or a drop-down is missed. Four versions of a
  repair were refused, the fourth tried on David's word. What was left in it:
  choices written "#fire (2 facts)". That version is commit 5058a4a8, in PR #2291.
- **PI-3, a chosen hashtag. Repaired by a test beside it** (David, 2026-12-24,
  Q4: 1). The old test misses a card's hashtag that is no longer a link while another
  on the page is, a finger's tap ignored, and the chosen hashtag away from the
  filter box or not to be read. Three versions that changed it were refused. It
  stays as it was, and a second test notices what it misses, by touch on a phone
  and on that phone held sideways, and with a mouse on a computer.

The other 20 tests: 40 faults, all noticed, and every test noticed at least one.
Most were put in two or three at a time.

#### Fact list, `factListOneAtATime`: 52 tests, one check repaired

44 faults, and every test noticed at least one. 40 were noticed at once. Three
were harmless: another guard, or the page's own foot, does the same job, and with
that gone too the break is noticed. One was missed:

| Item | Could not fail on | Repair |
|---|---|---|
| PI-3, out of the last fact by touch, on all four lists | the list holding on to a swipe that begins on the last fact: on a phone the finger landed below that card, on the page itself | the finger begins on the last card |

Not shown by touch at the top: a page pulled back to the first fact after a swipe
out of it. There the swipe reaches the top of the page, where nothing is pulled
back anyway. The wheel and arrow-key tests notice it.

**Looks like a repeat, and kept.** Four lists on four kinds of screen repeat much
of their set-up. Joined into 36 tests they noticed the same faults, but took only
9% less time (470 seconds of test time against 516; 123 seconds against 135 on
the clock), and in 10 of 16 comparisons a joined part began with different facts
already recorded as seen in the browser. So they stay apart.

### Email sign-up, the list email and analytics (2026-12-24): 6 tests became 3

`authJourney`, `authJourneyEmailList` and `analyticsOutbound`. 41 faults. 6 tests
took 143 seconds of test time on one machine; the 3 take 68. Each runs in two
jobs, on the ordinary site and under the enforced policy.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| An account's whole life: made, confirmed by the emailed link, used, signed out, its password recovered, its deletion asked for and taken back | the page's forgery token never sent; the emailed confirmation link unreadable; the reset never asked for, sent wrongly, or not moving on; Sign Out ending nothing; the session cookie not carried across sites |
| What Google Analytics and PostHog are really sent | analytics never started; a page not counted; the member not named, named by email, or still named once their session lapsed; what PostHog adds by itself not cleaned; a friend's link or a sign-up not counted |
| Fact of the Day's own unsubscribe link stops the next day's email | see below |

**The list-email journey is kept although cheaper tests notice both its faults**
(the emailed link unreadable; everyone mailed whatever they chose). It is the
only place the real send, link, page and next send meet, and ending those emails
is the law. It uses a seeded member now, where it signed one up: 9 seconds, was 17.

- **"No session replay request is made to Sentry" could not fail**: no job gives
  the app a Sentry address, so nothing is ever sent. `sentry.test.ts` notices
  replay turned on. The checks here for recordings and automatic clicks stayed
  green with automatic clicks turned on; `analytics.test.ts` notices.
- **A submitted fact, a made meme and an upgrade** were counted only in a
  32-second browser test. Each is a unit test beside its own page now, as is an
  upgrade confirmed by our own checkout page, which that test did not reach; and
  signing out forgetting the member (`SubmitFact.counted`, `MemeBuilderWizard`,
  `Profile.upgradeCount`, `Checkout`, `use-sign-out`).
- **Returning to the page a sign-up came from**: only the removed browser test
  noticed the confirmation page forgetting it. `VerifyEmail.test.tsx` does now.
  The rest of that journey is `Login.test.tsx`'s, the server's, and the locked
  `acceptance/verifyLinkSignsIn.spec.ts`'s.

Not held in a browser any more: ticking Fact of the Day at sign-up
(`Onboard.test.tsx` and the server's onboarding tests).

### Coming back from an upgrade, L3 (2026-12-24): 56 locked tests became 54

`acceptance/upgradeReturnRoute`, `upgradeReturnMaking`, `upgradeReturnForms` and
`makingPagesReal`. 104 faults. On one machine with four workers, one run
of the 56 took 1,369 seconds of test time; two of the 54 took 1,239 and 1,345. The
same tests vary by about a tenth from run to run there, so no saving is
shown for certain. Every plan item keeps at least one test. `purchaseKit.ts` is unchanged.

**Removed, because every step is another test's too.** Every fault
either noticed, a kept test notices:

| Removed | Its faults are noticed by |
|---|---|
| A membership bought from an offer on the Overhype page (PI-1) | "a checkout that timed out" (PI-1), the same offer, purchase and page; "on return the locked feature works" (PI-2), which also reads what the page says |
| A friend's Overhype after going Legendary (PI-6) | "the permission tick" (PI-7), the same Overhype and purchase, which checks the whole restored Overhype now; before, losing its gag, pronouns or shape on an ordinary purchase was noticed only by the test removed |

**Repaired, because a fault got past them:**

| Test | Fault it missed | Now |
|---|---|---|
| Hypium that had already arrived (PI-3) | the page says "on its way" for a moment | listens for the words from the start; before, it waited for them to go |
| Pricing opened on its own (MNC-1) | a way back left over from an earlier journey | looks once Pricing's prices are there; before, it looked at an empty page |
| Nothing is made by itself (MNC-3) | a restored Overhype making itself | leaves a choice on the Overhype page; before, there was nothing unfinished to restore |
| An answer that was lost (MNC-3) | it comes back as a new request | presses Try again and needs it accepted; before, it pressed only if there was something to press |
| A tick never carries, and its two "not carried back" twins (MNC-4) | the Overhype not coming back at all | needs the Overhype and its box back first; before, with no box it checked nothing |
| A comment on a card far down (PI-10) | its fact not put first when the list no longer has it | comes back twice, to a list without the fact and to one with it last; before, the shuffle chose, and the fault was noticed in 1 run of 4 |
| Two tabs' refused photos (making pages MNC-8) | a photo following to another fact | waits after opening the upload, where the photo would appear; before, it waited first |

Each repaired test passed unbroken and failed with its fault in.

**Tried and taken back:** moving the page's clock on in "Hypium that takes more
than a minute" (PI-3), which cut 107 seconds to between 12 and 26. The page then
asked twice before the delivery, where a real minute makes it ask about 20 times,
so a page that gave up after ten tries passed. The test waits its real minute, as
it did.

**Each test closes the browsers it opens.** None did, so every earlier test's pages
stayed open in the worker. When one failed, its report held nine pictures, all of
other tests' pages and none of its own. Closing them is not shown to be faster (two
runs each way: 1,239 and 1,345 seconds closed, 1,423 and 1,380 open). One of the
two open runs failed: a sign-out took over 15 seconds. Why is not known.

**What each of the others alone notices**, among the faults tried:

| Test | Fault |
|---|---|
| Help answer and Profile's section; a bank's other tab; an expired checkout | the section dropped; the page not remembered; a fresh start losing it |
| The locked feature on return | something chosen for them; the account not read again |
| Hypium arriving late | asked for too rarely |
| New account; forgotten password; Google's Not now; the two ways back | each one's own hand-over removed |
| Prices and one payment | anyone may buy; a reload, or a second ask, opening a second checkout |
| Own Overhype; pet; two tabs | look, privacy, watermark; the pet's name and pronouns; the newest work opened instead of the tab's own |
| The two meme tests | a friend not yet named; the watermark |
| Another account; a link's gag or person | work not kept apart, or left after signing out; the link ignored |
| Counter-notice; fact; storage refused; report signed out | another notice inheriting it; the old preview; not asked; the two messages, and private words kept past the tab |
| Refused photos: Library, profile, set-up | not offered; framing lost; the step or the destination lost |
| Mine; secrets; a stranger | the tab forgotten; a token kept or put in an address, a typed password lost unasked; writing or photos shown to, or left for, someone else |
| One press; the saved meme | a second request, a form offered while one is followed, a repeated meme made twice; the mark, crop, name or shape differing |

**Noticed by nothing, before or after:**

- The saved prices and locks from before the purchase not being cleared. The page
  reads them again anyway, so at most a lock shows for a moment.
- "Make another" keeping the tick. It is offered only after a failed drawing;
  `AiPictureFlow.test.tsx` holds it, and fails with it in.
- One of the two guards against a double press. The other still sends one request;
  with both removed it is noticed.

**Looks like a repeat, and kept.** "On both making pages the control is on
screen" (PI-9) and "after Pricing, both pages are as they were left" (making
pages MNC-1) notice the same faults. They prove items of two features, and each
is its item's only test.

**Not tried:** a Hypium pack bought signed out, a support message and a report
have no fault that they alone notice. A pack is its own choice at the checkout,
and each form keeps its own words. A wrong price shown was not tried, nor any
server fault but three: anyone may buy, a new checkout at every ask, and no guard
on a repeated meme.

Given up: nothing.

To run these again and again on one server: the counter-notice page allows 12 looks
an hour from one address, so the two tests that open it fail after about three full
runs. CI starts a server for each run.
### The locked welcome screen, `acceptance/welcomeScreen` (2026-12-24): 36 tests stay 36, and three that could not fail now can

89 faults, 82 noticed by these tests and 4 more by unit tests beside the code.
Each fault ran against the tests of the plan items it could break, not the whole
file. The 36 took 136 seconds of test time on one machine before; the
repair adds one line to three of them, and has not been timed apart.

**On the tests' phone the welcome screen fits exactly, so scrolling it did
nothing.** "Opens at its top", for *Hype me* and for *Just look around*, and
finding the turn-upright message in view, passed whatever the page did. The
three tests use a phone it does not fit on now, and check it has scrolled. A page
left part-way down fails all three; it failed none before.

**Two promises were held only in part, and one not at all by this feature's
tests.** *Just look around* could lose the address's fragment, a turn-upright
choice could be kept for every tab, and a share link's name and pronouns could
stay in the address bar. Each is checked now. 23 faults, at least one for every
clause of MNC-3 and MNC-7: all noticed, where the tests before this missed six.

| Item | What its tests alone notice |
|---|---|
| Nothing typed or picked is lost (PI-1) | the form made again by the facts, the picture or a failed picture; a retried sign-in check taking the screen away; another tab overwriting the typing, moving the cursor or losing its own pronoun set; an account's pronouns ignored |
| Facts that do not load (PI-2) | not said, or said for only one of the two causes, or after a failed refresh; Try again, Hype me, Just look around or Sign in doing nothing |
| A broken picture (PI-3) | the broken picture left up; another fact in its place |
| A slow connection (PI-4) | no loading screen, one without the logo, or below the first view; a member shown the welcome screen; the screen waiting for the Facts page's file |
| Screen readers (PI-5) | the choice not told, two told, a box with no name |
| Nothing behind it (PI-6) | the Facts page running behind the screen or the wait; the filter or the fragment lost |
| The accepted look (MNC-1) | any part missing, out of order or outside the column; the picture cropped or on the wrong side; the strip raised or tall |
| Facts follow the name (MNC-2) | the other two facts standing still; the wrong pronouns, or a pick overridden |
| What is kept (MNC-3) | typing stored early; skipping that stores a name, is forgotten, or lasts for good; the wrong address; a page not at its top |
| Who sees it (MNC-4) | each address and page asked, or not asked, wrongly |
| The ask elsewhere (MNC-5) | not a dialog, no cursor; an account's answer kept in the browser, asked wrongly, or offered Sign in |
| Make buttons (MNC-6) | no reason given |
| Sideways (MNC-7) | no message; the choice ignored or forgotten; the typing lost |

Overlapping, and kept because the plan's item names both: each way out when the
facts failed and when there are none; the pronoun picker here and in the header;
the look at phone and at desktop width. Together they are about 15 seconds.

Noticed by unit tests only: another tab's pronouns replacing a pick
(`identityDraft.test.ts`); an account's own name not taken up
(`IdentityAsk.account.test.tsx`); the ask on a builder's address, at once or
after its delay (`identity.test.ts`).

Noticed by nothing, before or after: our own code that keeps the name box in
view, and that puts the page at its top after leaving the screen or turning the
phone. Chromium does all three by itself.

### The unsubscribe page, `emailUnsubscribe` (2026-12-24): 9 tests became none

34 faults, each noticed by the 9, which took 9 seconds of test time on one
machine. The page is one file whose script runs as it stands in
`src/__tests__/unsubscribePage.arrival.test.ts`. That had 5 tests, which noticed
5 of the faults. It has 15 now, and notices all 34 in a third of a second.

Only a browser shows the page drawn, and `a11yGuard` still opens it, with a scan
and a keyboard walk. `authJourneyEmailList` still follows a real email's link to
it and unsubscribes on the real server.

### The Allow and Stop pages, `supportAccessPage` (2026-12-24): 3 tests became none

14 faults. The 3, which took 2 seconds, noticed 11. A new unit test,
`src/__tests__/supportAccessPage.test.ts`, runs the page's own script and
notices all 14. The three nobody noticed before: the reader's cookies sent
along; a press that failed saying nothing; focus not going to what the button
did. `a11yGuard` still opens both pages.

### Queue Health, `adminQueueHealth` (2026-12-24): 9 tests became 1

38 faults in the page and 3 in the server.

**Why it failed on nine branches in a month: it held a hand-typed list of the
job queues, checked by two tests**, so every branch that added a queue failed
until someone added the name in a file the branch had no other reason to open.
On the two failed runs whose logs still name the test, that is the failure: 18
rows expected and 19 found, 17 expected and 18 found. The list is gone. What it
stood for is that a queue the code defines is registered when the server starts;
`jobQueuesResume.test.ts` reads that from the source, so a new
queue needs no line in any test.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The real server's lanes are all being scheduled, and each of its queues has a row that opens | one lane's worker never started; a field renamed on the server alone |

Moved to `queueHealth.page.test.tsx`, which noticed every one of the 38 page
faults: each lane's verdict in words and colour, the counts, the job states, a
failed first load that must not read as healthy, the 5-second poll, and stale
numbers said to be stale. No unit test noticed any before.

- **Noticed by nothing before, noticed now**: a stalled lane never named, and a
  queue's done count showing another number.
- **Removed as repeats**: the console around the page and its Help link
  (`adminHelp.spec.ts`, `helpMap.test.ts`); the menu's order (`adminHelp.spec.ts`,
  `adminScreens.spec.ts`), which this file held as a third copy.

It timed the page's real poll, so it ran alone. It times nothing now, and runs
beside the others.

Test time went from 21 seconds to 2. The console around the page was then tried
with five more faults (an admin refused, no menu entry, no heading, the menu's
order, the wrong chapter behind the ?): `AdminLayout.shell.test.tsx` and
`adminHelpLink.test.tsx` notice all five.

### Child-safety filing, `adminSafetyFiling` (2026-12-24): 11 tests became none

39 faults. Every test ran against a stubbed API, and none looked at layout.
`safety.test.tsx` (6 tests) notices every fault they did but one.

- **Noticed by nothing before, noticed now**: a reason typed but not sent to the
  server; a case marked not reportable without asking, or after the answer was
  no; real filing switched on without asking; a case in manual handling worded
  as an ordinary one.
- **Given up**: that no credential or evidence path is written on the page. The
  stubbed answer held neither, so the test could only notice one typed into the
  page's own source. The server's half, where a leak would start, is
  `phase14.childSafety.test.ts`.

### The edges of the other fact lists, `factListEdges` (2026-12-24): 6 browser tests became 0

Seven faults in the movement. The browser tests noticed three every time, one in
one run of two, and three never. `cardGestures.test.tsx` notices all seven: it
drives the real movement on a page whose clock and layout the test owns. The 6
took 33 seconds of test time; the 6 unit tests in their place take about one.

| What it protects | Fault | Browser test | Unit test |
|---|---|---|---|
| A swipe begun a hair above the first fact moves on to the second | it counts as begun above | silent, twice | noticed |
| A swipe begun further above is the page's own | the list takes it; "a hair" made 200px | noticed, noticed | noticed, noticed |
| A swipe back from the foot is the page's own, and settles on a fact | the list takes it | silent | noticed |
| Nothing settles under a finger resting on the glass | it does | silent (no test held it) | noticed |
| Once the reader has gone back above the facts, a late picture moves nothing | the list still thinks a fact is at rest | noticed | noticed |
| The page drawing itself again does not stop a glide | every drawing starts the movement afresh | noticed in one run of two | noticed |

- **Two of the six could not notice the fault they were for**: the swipe begun a
  hair above, and the flick back from the foot of the page. The page still came to
  rest on the fact the test expected.
- **A real flick's momentum above the facts** stays with the locked
  `acceptance/factListOneAtATime.spec.ts` (PI-2). One from the foot of the page is no
  longer tried with real momentum.
- **Removed with nothing in its place: a try-out link (`?oneFact=1`) opens the
  ordinary page.** Nothing in the product reads `oneFact` any more. The same locked
  file holds that mixed search results settle on nothing.

### Page loads and the support desk, `routeLoadSmoke` (2026-12-24): 19 tests became 3

64 faults. 19 tests took 103 seconds of test time on one machine; the 3 take 45,
measured while other work ran on it.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Signed out, the front door, the feed and the library load with no failed call and no error; so do nine admin pages | a call to an address that does not answer; an error thrown once the page is up; an error logged by the app |
| A page draws its own words | its code failing to load, once and for ever; the page throwing; another page in its place; the payment check's limit gone from Billing; the Email Queue asking the wrong address |
| Users, against the real server: Legendary for Life granted and revoked, a suspension and its end, and History naming each | the server renaming the grant's reason: its own eleven tests still passed, and the sheet's use stand-in answers |
| The delete confirmation covers the whole screen | drawn inside the scrolling tab, whose fade cuts it off |

It runs a second time on the production build under the site's real security
policy, where it is the only test that opens these admin pages. That is why it
still opens pages the page guard (`a11yGuard`) also opens.

What the other tests stood for, cheaper:

- **Eight tests each watched one page for four seconds**, for a page that keeps
  reloading. The new test does not see that. The page guard noticed that fault too, and every page whose code
  could not load. How often a failed load may reload the page is
  `lazyWithRetry.test.ts`.
- **The fact sheet** (ten faults, two tests): `FactSheet.test.tsx` and
  `FactTaxonomyPanel.test.tsx` noticed eight already and notice all ten now.
- **The membership sweep's strip** (ten faults): noticed by nothing else before;
  all ten are in `refundsDisputes.test.tsx` now.
- **The payment check's limit**: `StripeCheckBrake.test.tsx`, the page guard's
  old addresses, and the server's `routes.adminConfig.levers.test.ts`.
- **The Email Queue's and trace page's own words**: `emailQueue.test.tsx`, `trace.test.tsx`.
- **How the Users sheet behaves** (24 faults): unit tests noticed 11 before and
  notice 23 now, in `users.test.tsx` and `memberSheet/BillingTab.test.tsx`; the
  last is the delete confirmation above. Suspending a member had no unit test.
- **The gag fold is on the Utilities tab**: `facts.utilities.test.tsx`.

The old signed-out test could not tell the library from the sign-in page in its
place. The new one reads each page's own words.

Given up: that three removed things stay removed (Taxonomy Health, bulk import,
the fact sheet's Send Back). Each can only return if someone builds it again. A
returned Taxonomy Health page still fails the page guard, which wants an entry
for every address, and the import addresses' absence is `routes.admin.test.ts`'s.
Also given up: opening the fact sheet and saving the payment check's limit under
the production security policy.

### The dev site's first load, `devColdLoad` (2026-12-24): 1 test, kept as it is

It takes 5 seconds. Six faults, each leaving one library out of the dev server's
bundling: it noticed `lucide-react`, `framer-motion`, `@sentry/react` and
`date-fns`, and nothing else would. Leaving out `zod`, or `recharts`, which the
home page does not load, stays inside its budget of 500 files.

### Admin screens (2026-12-24): 48 browser tests became 9

`adminScreens` 18 to 3, `adminHelp` 7 to 2, `adminPermissions` 8 to 1,
`dashboardLinks` 6 to 1, `adminEntryGesture` 3 to 1, `testAccounts` 3 to 1,
`evalPage` 3 to none. 122 faults in the web app. The 48 took 147 seconds of
test time on one machine; the 9 take 42. The old tests noticed 115 of the
faults, and every one of those is still noticed.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| On a phone the fact sheet fills the screen, and the longest fact leaves its tabs, panel and Deactivate on it | gutters round it; tabs on one line; the wording not capped; the panel not the part that gives way |
| On a tablet the sheet stays put when a tab is short | centred instead of pinned |
| Moderation's gags step: the phase, the gag ideas, then the gags; the server's refusal of a long one keeps the edit | the order reversed; the phase's words gone |
| The Manual reads as a document beside its chapter list | cells with no border; no bullets; bold not bold; the list above the text |
| A bookmark, a link in another chapter and a search result land on their section | the landing not waiting for the chapter to load |
| A dashboard tile, an incident link and a missed-payments link land on their section | landing mid-screen; either section's name lost |
| Viewing as a user withdraws the admin's features on the server and on the page, and Resume admin restores both | Resume admin not reloading |
| Three taps on the wordmark open the console on the stored token alone | the taps ignored; the token not stored, or not sent; no move to the console |

The ninth is kept as the one check of the sign-in form against the real server
that names itself: a wrong password is refused in place, then the right one
signs in as the account's own tier. Its one web fault is also noticed by
`Login.test.tsx`.

Four things were wrong:

- **The Moderation screen's test failed whenever any submission was waiting**,
  with nothing broken: it looked for a menu entry named exactly "Moderation",
  and a waiting submission adds its count to that name. Run alone on the
  unbroken site it failed with two waiting and passed with none.
- **Every box in the Features grid could read as ticked** and nothing noticed.
- **An admin alert switch could spring back after saving** and nothing noticed:
  the test reloaded the page before looking.
- **The free account's Profile could lose Go Legendary from its header**: the
  test took the first of any button with those words.

What the other 39 stood for, cheaper, beside the code:

| Unit test | Holds |
|---|---|
| `AdminLayout.shell.test.tsx` (new) | **the admin menu's entries and their order**, the lit one, counts, the collapsed menu, the phone drawer, View Site, Sign Out, and who is refused |
| `facts.test.tsx` (new) | a row's reasons and unpublished changes, the needs-attention filter, stepping through it, a bulk run |
| `dashboard.test.tsx` (new) | the dashboard's sections and their order; a whole row being one link |
| `help.test.tsx` (new) | the chapter list, moving in place, search results, an unknown chapter |
| `Profile.header.test.tsx`, `AdminNotificationsCard.test.tsx`, `AccountMenu.test.tsx` (new) | badge, Go Legendary and Admin Panel for each kind of account; the alert switches; the photo |
| `features.test.tsx`, `moderation.section.test.tsx` (new) | the Features grid; Moderation's two lists and four filters |
| `emailQueue`, `evalDashboard`, `comparisonJudging.v2`, `users`, `invites`, `aiSettings`, `Navbar.phone` (added to) | what each old test read there |

Two faults are held outside this section, and both tests were run and noticed
them: the old comments address (`a11yGuard`) and "You're Done!" after a
submission (the locked `acceptance/submitPreviewWords`).

`adminHelp` and `adminPermissions` write nothing shared any more, so both moved
from the one-at-a-time lane to the parallel one.

Noticed by nothing, before or after, because neither breaks anything: the
phone sheet's own full height (its container already stretches it) and Help's
retry for a heading that is not there yet.

Given up:

- The Moderation count on screen being compared with the live server's own
  count. The unit test shows the number the server sends.
- That the editor retired in the Facts rebuild is still gone.

**The server too: 33 faults** in what those screens read from it. The old
browser tests noticed 27, and every one is still noticed: by the 9, by the
server's own suites, or by a case added for it. `evalPage` read only made-up
answers, so it had nothing to lose.

| Added to | Because nothing else noticed |
|---|---|
| `adminEmailQueue.delete.test.ts` | the queue's total or its purge period gone; and, noticed by nothing before either, a status showing every email |
| `aiSettingsView.test.ts` | the AI Settings answer in another shape |
| `routes.adminOperations.test.ts` | the read-only state gone from Operations (noticed by nothing before either) |
| `routes.reviews.test.ts` | the count of pending reviews counting every review: its test took any number from one up |

Two are held only by the browser tests kept here: the Features grid's answer
renamed (viewing as a user), and the dashboard's status strip renamed (the
dashboard tile, viewing as a user and the wordmark).

How it was run:

Not tried:

- **No fault was put in the server.** The server's part of the removed tests is
  held on reading by its own suites: a write to the Features grid refused
  (`routes.adminConfig.levers`), the cookie given back beside a token
  (`devAdminCookie.security`), a wrong password (`routes.localAuth`), the alert
  setting stored (`routes.users`).
- The faults ran on built copies of the site, one per fault, because the dev
  server was too slow to judge fairly with several tests at once. The 9 also
  pass on the dev server, and the three `adminScreens` tests under the published
  site's security policy.

### Submitting, submissions and photo uploads (2026-12-24): 12 tests became 2

`submitDuplicate`, `submitHouseStyle`, `librarySubmissions`, `uploadConversion`
and `photoUpload`. 50 faults. The 12 took 75 seconds of test time on one
machine; the 2 take 16, with that machine busier.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| `uploadConversion`: a PNG and a WebP become a JPEG with their colours, black where they were transparent, and a photo over 6,000 px is scaled down | sent as a PNG; sent as a WebP; white behind it; drawn blank; not scaled |
| `photoUpload`: a member's photo is readable by nobody else, is their picture in the header and on Profile once chosen, and is still theirs to choose again after they remove it | stored readable by anyone; the header or Profile without it, or with a picture that does not load; still shown after removal |

- **A photo stored readable by anyone was noticed by this browser test alone.**
  The ten server suites that read uploads and storage stayed green. They do
  notice the serving route letting anyone in, or any signed-in member, which
  this test notices too.
- **Not scaling a photo over 6,000 px was noticed by nothing.** It is now.
- `photoUpload` ran its first and third parts on one account, and the second
  passed only on a database no run had used. It is one journey now, and makes
  its own starting point.

Moved to unit tests, which notice every fault tried:

- **A fact like one already here, and the preview's house style** (17 faults):
  `SubmitFact.duplicate.test.tsx`. In a browser, the locked
  `acceptance/submitPreviewWords.spec.ts` also holds the warning, the refusal
  and the Advanced edit.
- **The Library's Submissions tab** (18 faults): `Library.submissions.test.tsx`.
  The address, a reload and Back are the page's own history, which jsdom keeps.

Noticed by nothing, before or after: a JPEG saved at a very low quality.

### The capture set (2026-12-24): 57 tests became 2

76 faults. The 57 took 335 seconds of test time on one machine; the 2 take
7.

A capture takes the picture one UAT step is read from. Each of the 57 was
written for a UAT that is now accepted or retired, and none that is still owed
cites one of these shots, so what was left to judge is what each asserts on the
way to its picture.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| `tiles.capture`: on a phone, a tile's "Made with AI" is whole inside it and readable, and "Private" is clear of the menu button | the label off the tile's edge; at 7 px; under the button |
| `overhypeGuidance.capture`: a look's sample spans the column on a phone and is a readable width on an iPad | drawn as a thumbnail |

These two also keep the capture command working, for the next UAT that needs
a picture.

**44 of the faults were noticed by no unit test**: most of what the Library, a
fact's gallery and the two builders pass to the parts that are tested. The
browser keeps the four above. The other 40 are held now by
`Library.tiles.test.tsx`, `FactDetail.gallery.test.tsx`, `SplitSlider.test.tsx`,
and additions to `MemePage`, `CreatorPage`, `MemeBuilderWizard`,
`AiPictureFlow`, `captionSliders` and `saveMemePayload`. **And a saved file
drawn in the wrong shape** was noticed by none of nine server suites tried;
`createMemeRecord.test.ts` holds it now.

Held elsewhere already: the face cut-out in each place it is drawn
(`MaskedExample.test.tsx`, and `exampleMask.spec.ts` in a browser); a fact off
the site (`OverhypePage.test.tsx`); the Overhype page's guidance
(`AiPictureFlow.test.tsx`); the Activity feed's entries, reaction counts and
who owns what (`phase17.activity`, `activity` and `phase17.imageTiles` on the
server). The locked `acceptance/makingPagesReal.spec.ts` also saves a meme on
the real server and compares it with its preview; that was read, not tried.

### The loop journey, `loopJourney` (2026-12-24): 5 tests became none

18 faults, every one noticed by a unit test. The 5 took 101 seconds of test
time on one machine.

| What it walked | Held by |
|---|---|
| A meme captioned for a friend carries their name and pronouns, and the sender's account keeps its own | `MemeBuilderWizard.test.tsx`, `createMemeRecord.test.ts` |
| The links Share hands out for a meme and for a fact in a friend's name | `MemePage.test.tsx`, `ShareModal.factShare.test.tsx`; in a browser, the locked `acceptance/sharing.spec.ts` |
| Make your own on a shared meme, Overhype or fact is Create account, for the right page, with nothing asked first | `MemePage`, `OverhypePage`, `loop-journey` and `identity` tests; in a browser, the locked `acceptance/makingPages.spec.ts` |
| Create account says why, and a reaction on something shared opens it too | `Login.test.tsx`, `safe-return-to.test.ts` |
| Signing up, confirming and setting up ends on that page | `Login`, `VerifyEmail` and `Onboard` tests, `routes.localAuth.test.ts`; in a browser, the locked `acceptance/verifyLinkSignsIn.spec.ts` |

Four faults were noticed by no unit test until this section added them: the
meme's link, the line saying why, and the page lost at confirmation or at the
end of set-up.

The locked specs named here were read, not tried.

Given up: one walk through all of it in a row. Each joint between the parts is
an address, and each side of every joint is asserted.

### Ways into Pricing, `pricingEntryPoints` (2026-12-24): 12 tests became 2

21 faults. 12 tests took 242 seconds of test time on one machine; the 2 take 69.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The credits chip lands on the Hypium pack, in view and uncovered: with a slow page, scrolled away, and on a full load at four sizes | no landing; the pack under the top bar; pushed off the smallest phone; a second press doing nothing |
| The header holds the chip beside its neighbours at 320, 768 and 1024 wide, with a below-zero and a six-figure balance | the wordmark or the chip too wide; the row wrapped; the search box too wide; the chip over it |
| The footer's Pricing link | gone |

- **"A route with no credits fragment opens at the top" could not fail.** With the
  scroll reset taken out, and the focus hand-over with it, the next page still
  opened at the top: it is empty while it loads. Removed.
- Every size signed in again; both tests sign in once and change the window.

Held elsewhere: who sees the chip (`Navbar.phone.test.tsx`), where it leads
(`CreditsChip.test.tsx`), the Hypium card's button (`CreditsCard.test.tsx`), and
Go Legendary on a free member's Profile (`profileRedesign`). That a Legendary
member is not offered it is on the next test's visit.

### Pricing's first screen, `pricingFirstScreen` (2026-12-24): 6 tests became 2

9 faults. 6 tests took 75 seconds; the 2 take 44. Each audience opens Pricing
once and changes the window, where every size used to be a sign-in of its own.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Everything on the first screen of a phone, an iPad and a desktop, uncovered, signed out and as a Legendary member | a taller heading; taller cards, on a phone or on a desktop; the three offers in one column |
| No Go Legendary on a Legendary member's Profile | offered |

The other five faults (a mark, the terms, the note, the account strip, or a
member still being sold to) are noticed by `Pricing.test.tsx` and
`Pricing.creditsNote.test.tsx` too. The member's page is the tighter one: a
taller heading pushed its last line under the bar when the visitor's still fitted.

### A second membership, `pricingAlreadyMember` (2026-12-24): 2 tests became none

Three faults. `Checkout.test.tsx` noticed the message missing; Manage billing
asking the wrong address, or not opening what it was given, were noticed only
here. `AlreadyMember.test.tsx` holds both now.

Given up: that Manage billing is on that page's first screen, and that the
checkout page and that button work together in a real browser. No fault tried
either alone.

### Several packs in one payment, `checkoutPackQuantity` (2026-12-24): 2 tests became 1

9 faults. 2 tests took 37 seconds; the 1 takes 17. The desktop noticed
nothing the phone did not.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Our own link to Stripe's form carries the quantity, the total and the payment | any of the three not passed on; the wrong line asked for |
| The quantity control is on a phone's first screen | pushed below it |

`Checkout.test.tsx` puts a stand-in where that link is, and noticed the other four.

### Landing at a Profile section, `profileLanding` (2026-12-24): 16 tests became 1

13 faults. 16 tests took 176 seconds; the 1 takes 57. It signs in once and makes the desktop's visits after the phone's.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Every section lands in view and clear of the bars, on a phone and a desktop | no landing; no space left for the bars, at either width or both |
| `/profile#you` | its section renamed |
| The billing portal's return lands at Membership, its parameter stripped | the fragment lost; the return not recognised |
| The fragment survives sign-in; plain /profile opens at the top | (unit tests notice these too) |

- **"Holds its place while the page fills in above it" is not what this shows.**
  With the holding taken out, both the old tests and the new one still passed:
  this browser keeps the reader's place by itself. `profileLanding.test.ts` holds it.
- Noticed by nothing, before or after: the scroll reset running on a section's
  address. The landing comes after it and wins.

### The face cut-out, `exampleMask` (2026-12-24): 4 tests became 1

11 faults. 4 tests took 33 seconds; the 1 takes 17.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The cut-out over an example's face is really there | **hidden, or drawn at no size, once painted**; its lettering's font never loading |
| The large view keeps the cut-out, opens on a tap, and closes by Close | the bare picture; the tap or Close doing nothing |

**All four old tests passed with the cut-out invisible.** They counted the
painted pixels, which are there whether or not anyone can see them. The new one
asks whether it is shown.

`MaskedExample.test.tsx` noticed the other five, among them the member's own
picture being covered and each layout's drawing.

### The production build under the site's security policy (2026-12-24): 5 tests, all kept

`enforcedWebCsp` (1), `drawingShowPolicy` (3) and `purchaseCelebrationPolicy` (1)
take 64 seconds. 12 faults, each on a production build served as the published
site serves it.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Each drawing animation moves, is heard, and has small music files | its code using what the policy forbids; its music folded into the code, which the policy then blocks; one recording too large |
| A first page load carries none of the animations | one loaded with the front page |
| The sound meter the locked drawing tests use hears a tap on a stalled machine | its long memory cut to one piece |
| A purchase is celebrated, in its own lettering | its code using what the policy forbids; the lettering's font not shipped |
| A script the policy does not admit is blocked and reported | the test server recording no reports |

- **Folding the music into the code, or the policy blocking the code, breaks only
  the published site.** The locked tests run on the dev server, which sends no policy.
- **The font check could not fail**: any weight of the font passed, and the site's
  headings load two others. It asks for the bold one now.
- **`enforcedWebCsp`'s other four faults** (any script admitted, reports sent to
  the wrong address, a policy that only reports, inline scripts not named) were
  all noticed by `server/serve.headers.test.mjs` or `serve.test.mjs`. It stays
  because every other check in that lane rests on reports arriving: with none
  recorded, the lane's own check still passed.

### Locked: child safety and old pictures (2026-12-24): 15 and 4 tests, all kept

51 faults, one at a time, each against the tests that could notice it. Every
plan item keeps its tests. In CI the two files take 201 and 34 seconds of test
time.

**One promise could not fail, in two ways.** MNC-4 says the one view to assess is spent
once. With the server allowing a second view, the test passed: it looked only
at the button. It now asks the server again too, as a page opened earlier
would, and must be refused. Nor did anything read the audit of that one view. It
must now hold exactly one entry, by an admin.

| Test | Faults it notices |
|---|---|
| A maxed Overhype; a meme with a larger version | either version dropped. Each alone notices its own kind losing the larger one |
| The Safety screen names versions in words | the names swapped; the larger one missing; a storage address sent |
| Each file handed over on its own | sent without naming a file; one address for two files; always the first file; a refusal recorded as delivered |
| Deleted only when every file is | marked deleted too soon; a hold ignored; never deleted |
| A missing report row recovered | no recovery; recovered for automatic filing; the failure stopping the hand-off |
| A version unreadable just now | treated as gone; a file left behind |
| A version gone for good | stopping the hand-off; not named |
| A later report joins the case | a second case; nothing added; "after filing" unsaid |
| A later report, on a case from before | nothing added; a second copy kept |
| Never maxed, plain meme, photo | a file kept twice; the unmarked original kept; a file number demanded |
| A case from before the change | its file unreadable; a hold ignored; never deleted |
| Two reports at once | the item's lock removed |
| Evidence cannot be opened; viewed once | a storage address serving it; one version shown; a second view (new) |
| Filed by hand only | not put in manual handling; allowed back to automatic; a known match not filed |
| Old pictures: My Photos | the old section shown again |
| Old pictures: gone for good | either kind left; the files left; kept because the member has some meme |
| Old pictures: kept for a meme | taken anyway; taken because the meme is deleted |
| Old pictures: photos and Overhypes stay | either taken with them |

**Cheaper set-up.** Every report about a minor signed in a new member first,
about 18 times a run. One reporter signs in once now. These reports are counted
by address, and each still comes from an address of its own.

Noticed by nothing, and not visible to a member: the retired styling's upload
record left behind when its picture goes. Taking away the check that keeps the
filing worker off a member's case is not noticed alone either, because manual
handling stops the same case.

### Locked: the drawing show, `acceptance/drawingShow` (2026-12-24): 58 tests, all kept

78 faults, one at a time, each against the tests that could notice it. In CI
the file took 1,723 and 2,191 seconds of test time in two runs.

**Three promises could not fail, or not everywhere, and can now:**

| Item | What passed | Now |
|---|---|---|
| PI-3, PI-6: the tilt to the side | sideways tilt switched off: three of the five animations' tests, and both that start tilt by the button. The pretend phone tipped back a little as it rolled, and the shows answered that | the phone rolls and nothing else |
| PI-4 and every test that listens for music | the recording never played: the forge's own low roar passed for it | the limit is above any roar and well below the music |
| PI-7: the member's own picture | a picture zoomed in two and a half times; a square one in a wide frame. Four colours look the same from any distance | the picture has an edge, needed along every side once it is ready; before that, the picture may not be there even without its edge |

**One test failed by chance.** The lightning was compared with the music of the
moment before it, and that music brightens by itself. Fourteen healthy runs read
1.58 to 3.43 times it, against a limit of 1.5, and one full run failed at 1.42.
The star is now opened twice on the same picture, once untouched and once with a
finger on it, and heard at the same musical moments. The finger must make it 1.9
times as bright as the untouched run, and 1.5 times as bright as the moments
before and after it in its own run, as before. Once let go, it may be at most 1.2
times the untouched run.

**It failed by chance once more** (2026-12-25, Issue #2344), on a healthy build at
1.53 against a limit then of 1.6. The brightness was one short sample at each look,
and a busy runner leaves long gaps between looks. It is now the brightest fifth of a
second since the listening began, looked back for as the loudness already was, so a
stalled page misses nothing. On a machine given two to three times the work it has
processors for, 14 healthy runs read both ways:

| | Finger down, against untouched | Let go, against untouched |
|---|---|---|
| Before: a sample at each look, 6 of 14 past a limit | 1.55 to 5.02 | 0.75 to 1.97 |
| Now: looking back, none of 14 | 2.37 to 3.40 | 0.83 to 1.15 |

| What was tried, on a quiet machine | Finger down, against untouched | Let go, against untouched | Result |
|---|---|---|---|
| Nothing broken | 2.44 to 2.46 times | 0.95 to 1.00 | passes |
| Crackle removed | 1.0 | 1.0 | fails |
| Crackle at half strength | 1.5 | 1.0 | fails |
| Crackle that goes on after letting go | 2.5 | 2.6 | fails |
| Half a crackle left after letting go | 2.4 | 1.3 to 1.4 | fails |
| Crackle all the time | 1.0 | 1.0 | fails |

| Tests | Faults they notice |
|---|---|
| The five animations; any five in a row | always the same one; reshuffled each round; two alike; an old name; one that stops |
| Each answers a drag, a tap, a tilt, muted or not (5) | each dead; dead while muted; one animation alone dead |
| Its own music and tap sounds (5) | no music; no tap sound; one animation's taps silent |
| Lightning; silence once ready; late music; leaving (2) | crackle always, never, at half strength, or left over; music or taps going on; late music starting; playing on in three ways |
| Mute; starting muted | mute ignored, or forgotten; the audio claimed while muted; unmuting starts it again |
| The one button (3); a refusal; nothing held back | no button; sound or tilt alone started; always there; wrong words; asked again after a refusal |
| Opens into the picture (3 shapes); late or never; after a switch | never opens; cropped, by shape; a late picture lost; Continue waiting for it; another picture shown |
| A pet | a person always; a person for a friend's pet |
| Slow phones; no WebGL; reduced motion | never lighter; too soon; straight to the still image; the still image without its picture; the setting ignored |
| Five recordings; no sound system (5); failed or late music | two alike; each kind of animation breaking without sound; a frozen show; music from its start |
| Vibration; surprises (5); never nearer (5) | none; no press or shake; a score; one that stays, or hides the phrase; play counted as progress |
| The server's word; the words around it; Continue; returning; phrases | finished by the clock; the bar filled; each line missing; Continue early, or never moving on; the wait restarted; other phrases |

"A phone that holds nothing back shows no button" noticed nothing that its
neighbours missed. It stays: it is the only one to meet that state.

**Not tried:** a shorter set-up. Every opening draws one second before anything
is read, 42% of the time of the one test measured. Every limit here was set
after that second, so shortening it means proving all 58 again.

### iPhone photos, `acceptance/heicFraming` (2026-12-24): 15 tests became 13

33 faults, each against all 15 tests. One after the other on a quiet
machine, the 15 took 130 seconds of test time and the 13 take 118.

Every fault that broke something was noticed. One did not: a photo kept under a
HEIC's name while its content stayed a JPEG opens as before. Keeping the real
HEIC instead is noticed.

| Kept | What it alone notices, or why it stays |
|---|---|
| An iPhone's HEIC, the first choice, framed and saved | nothing alone. It is what most iPhone owners do, and no other test has that state |
| A HEIC Windows gives no type | the type not read from the name |
| A framed HEIC today's limit refused | its framing lost; the HEIC kept instead of the JPEG made from it |
| One HEIC: its wait and its cost | the wait not leaving on Cancel; a late answer opening the window; the choice declined and sent anyway |
| A HEIC the browser can open, whose square then fails to save | converted when it need not be; the failure silent, sent anyway, or sent to be converted |
| Sign-up: framed and saved | not framed there; set-up not going on; the photo not made theirs |
| Sign-up: skipped during the wait | Skip dead while a photo is there |
| Sign-up: skipped with nothing picked | nothing alone. It is the ordinary state of MNC-4 and takes four seconds |
| It cannot be made ready | no Try again, or one that does nothing |
| The sixth of the day | the limit's own words missing |
| The check refuses a framed photo | the reason or the way on missing; the current picture lost |
| JPEG, PNG, WebP and GIF | a GIF framed on Profile, a PNG sent unframed, a GIF sent unframed in sign-up |
| The meme builder and the Overhype page | a HEIC refused there; a friend's photo listed |

Two repeated another test, step for step. The faults each noticed were put in
again, and the test named here notices them:

| Removed | Where it is proved now | The same state? |
|---|---|---|
| Profile: the wait, cancelled | the start of "one HEIC", with every assertion it had | Yes: the first choice on a fresh Profile, its answer held. One upload is left that day, where the old test had all of them; neither the wait nor Cancel reads the upload count (`heicForFraming` counts on its own limit) |
| A photo the browser can open is framed at once | the start of "a HEIC the browser can open", before the save that fails | Yes: a fresh Profile, nothing sent, nothing asked |

No limit changed.

### The canary, `acceptance/canary` (2026-12-24): unchanged

5 faults. It notices the app not starting, the welcome screen failing, and the
welcome screen not being the page's main part. It does not notice the Facts page
behind the welcome screen failing or losing its main part: a visitor with no
name does not reach it, and `a11yGuard` opens it.
### Moderation, `moderationKeyboard`, `moderationReading`, `moderationHumorNote`, `moderationTestRenders`, `bubbleSpeakers` (2026-12-24): 27 tests became 1

88 faults across the page and its parts. 135 seconds of test time became 3.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| On a phone, a review's header keeps its number, both step buttons and Close in view, with the keys in lowercase | the header wider than the screen; the header scrolling away; the button style's capitals |

The rest is `moderation.test.tsx`, the first test of the page as a whole (19
tests), and the unit tests its parts already had: moving through the queue and
deciding by key or button, a decision that lands after the next fact is open,
the Analysis step at every stage, Regenerate, the first draw's gate, and the
lock on publishing.

- **Noticed by nothing before, noticed now**: the gags vanishing while new ideas
  are written, and "Back to Gags and renders" doing nothing.
- **One break would have been lost, and is not**: a deleted render staying in its
  gag's history. `GagsPanel.test.tsx` checks the list now.
- **Held elsewhere**: the gag ideas shown above the gags, by `adminScreens.spec.ts`,
  even when styling alone moves them.
- **Given up without a fault to try**: that the removed AI suggestion, Advanced
  Options, taxonomy editor and characters editor are still absent from this
  screen. Only writing them again could break it.

### Engine comparison judging, `comparisonJudging` (2026-12-24): 1 test became none

11 faults, 12 seconds of test time. The page's unit tests noticed 8 of them. The
other three, a saved face mark not shown again, the Next button doing nothing
and pictures loaded from a wrong address, are in `comparisonJudging.test.tsx` now.

### Billing, `adminBillingSync` (2026-12-24): 2 tests became 1

39 faults in the page and 3 in the server. 31 seconds of test time became 7.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| Both syncs run on the real server; the finished line, the products and prices, the member counts and the account check are the server's own, after a reload too | Full sync answering "started" and starting nothing |

The other two server faults, the products-only sync starting nothing and a
renamed count, are noticed by this and by the server's tests.

Moved to `billing.page.test.tsx` (11 tests): a failed sync that must still say so
after a reload, which is the defect the browser test was written for; a run
followed to its end; never synced; the mode switch, and a refused one never
showing LIVE; and what is set up. The existing unit tests noticed 2 of the 39.

- **Noticed by nothing before, noticed now**: the products not read again after a
  sync, and a switch the server accepted not showing.
- **Given up**: Full sync's hover text no longer promising payment methods.
- **Noticed by nothing, before or after**: the account check starting empty. It
  asks for itself and fills in.
- The server's test-only route `POST /api/admin/stripe/sync/_test/simulate` has
  no user left. Its removal is a product change, so it is not made here.

### Keyboard use of the admin screens, `a11yAdminJourneys` (2026-12-24): 8 tests became 4

31 faults. The 8 old tests noticed all 31, and so do the 4 with the unit tests.

| Kept: a keyboard walk with the data in | Faults only that walk notices |
|---|---|
| Moderation | a review that Enter cannot open or Escape cannot close; Approve and Confirm Reject out of the Tab order; the reject note without a focus ring |
| Users | a search result that is not a button; a notification switch out of the Tab order |
| Reports | Uphold, its confirmation, and Record the notice, each out of the Tab order |
| Billing | Repair out of the Tab order; focus dropped when Repair switches itself off |

`a11yGuard` walks these pages empty, so it never meets a row's buttons.

Unit tests hold the rest: where focus goes after each key
(`src/pages/admin/adminFocus.test.tsx`, new), the tabs' arrow keys
(`keyboardHandlers.guard.test.ts`), what a window does with focus
(`focusFoundation.test.tsx`), and an administrator's notification switch saving
(`users.test.tsx`, new there).

### The keyboard foundation, `a11yFoundation` (2026-12-24): 8 tests became 3

23 faults. The 8 noticed 22; the 3 with the unit tests notice all 23. The one
nobody noticed before is an animation still running for someone who asked for
reduced motion.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The skip link, then the new page's heading, then a ring on the next control | link gone, always showing, never showing, changing the address, or moving nothing; no ring |
| A making page is a page | its heading not taking focus; focus held inside it |
| Reduced motion and the dark scheme | animations, transitions or smooth scrolling left on; the scheme light; other companies' frames made dark |

Arriving at a Profile section or the credit pack is
`src/lib/routeFocus.test.tsx`'s now (new). What a hand-built window does with
focus was already `focusFoundation.test.tsx`'s.

### Report a Bug and the help button, `feedbackWidgetPlacement` (2026-12-24): 14 tests became 3

19 faults. No unit test notices any of them. The 14 noticed 18 and the 3 notice
all 19: nobody noticed the buttons sitting on the phone's tab bar.

- **The two "form still opens" tests noticed only the whole widget missing**,
  which every other test noticed too.
- **Six tests checked the same two corners** on three pages at two sizes. One
  page at each size notices the same faults. Each now starts as a first visit,
  so it holds the analytics notice's rule as well.

Given up: the Overhype page's own check that Report a Bug is in its top bar. The
meme builder's stands for both, since one component (`MakingShell`) draws the
bar. A fault in the Overhype page alone would not be noticed.

### Read-only mode, `readOnlyDisabledActions` and `readOnlyMode` (2026-12-24): 5 tests became 1

35 faults. All 35 are noticed now. The old 5 noticed 32 of the 33 they finished
on. Two were not finished: with the share button disabled, or with the notice
never read again, the old tests hung past the time limit and were stopped.

The one kept test turns the real switch on in Operations. What it alone notices:
the notice covering the admin screen, on one line or several; the admin's own
wording missing; the server's refusal not heard, or not explained; and the
explanation drawn under a picture's menu.

Which controls gray out is `src/__tests__/readOnlyPlaces.test.tsx`'s now (new).

Given up in a browser, still held by the API suite
(`phase16.readOnlyMode.test.ts`): a name saving on the real server during the
pause, and the operations test alert being sent during it.

### Invite-only, `inviteOnly` (2026-12-24): 3 tests became 1

16 faults, all noticed before and after. Unit tests notice 14 (`Login.test.tsx`,
`Invite.test.tsx`, `InviteOnlyNotice.test.tsx`, `setup-redirect.test.ts`). The
kept test alone notices the other two: the app not listening for the server's
refusal, and the notice not being on the page.

Given up: one unbroken run from a named invite's real link to a real new account.
Each step is held by its own unit or API test, and making an account in a
browser is `authJourney`'s.

### The end of a support viewing, `supportViewingLock` (2026-12-24): 3 tests became 1

13 faults. The 3 noticed 11, and the unit tests that were already there notice
all but three.

- **Kept, on a touch screen**: it alone notices a tap on Exit doing nothing
  because the touch was stopped, and the server's refusal not being heard.
- **Noticed by nothing, before or now**: the lock drawn beneath an open window.
  Exit still works and nothing under it answers, but the reader could not see
  the message. Not fixed here; the record says so.

Given up in a browser: the lock against a mouse and a keyboard, which the unit
tests hold.

#### Not tried, for the six sections from the admin screens' keyboard use on

- Whether `a11yGuard` and `a11yJourneys` also notice the keyboard faults above.
- The hover explanation over a profile photo with a real mouse. The unit test
  checks that the grayed area is the whole photo.
- The whole web and server suites. The unit files each fault could reach were run.

### The meme builder, `builderWideLayout`, `layoutStep`, `builderCaptionSliders` (2026-12-24): 26 tests became 9

57 faults. With four workers on one machine the 26 took 154 seconds of test
time and the 9 take 41.

| Kept in the browser | What it alone notices |
|---|---|
| Side by side, the picture fills its area | an area measured once and never again; a picture out of shape; a preview that stops short of the foot of the screen |
| The wheel moves the controls while Make my meme stays in view | a preview that scrolls away; a bar as wide as the page |
| The picture's size, and a narrow window | an arrangement chosen without the picture's shape; a stacked picture taller than its share |
| Turning a phone | the panel, the controls or the whole step rebuilt, so what was open is lost |
| Escape, and the hold on the document | Escape leaving past an open tip, or doing nothing; the page's holds left behind |
| The Layout row's geometry, and smaller on a short phone | wrong proportions; uneven radios; a clipped or oversized name; full-size pictures on a short phone |
| 320 px, a tapped tile | the chosen tile left under the action bar |
| T-6, the photo moved by drag and by keyboard | the drag off, backwards or at the wrong distance; the arrow buttons; the framing not drawn or not saved |
| One step on a caption slider | the caption measured in another typeface |

Every fault the 26 noticed is still noticed: three about captions by server
and unit tests alone, the rest in the browser. **Ten more are noticed in the
browser now**, among them a chosen tile left under the bar, a photo dragged the
wrong way or too far, and a preview short of the foot of the screen. A slider
that forgets where the other caption was put is new too, in
`captionSliders.test.tsx`.

**Tests that could not fail for what they claimed.**

- The 320 px tests passed with our scroll to the chosen tile removed: Chromium
  holds a tile in place by itself, and scrolls to one an arrow key focuses.
  iPhones have no scroll anchoring, so the new test turns it off and taps.
- "Make my meme stays in view" scrolled to the very bottom, where an unpinned
  button is in view too. It is now read with the controls at their top.
- "390x844: the row and each line fit above the action bar" had 405 px for a
  159 px row. A bar 104 px taller, and a row 88 px taller, both left it green.
  It is gone; the limit on the picture's height, which it leaned on, is held by
  "The picture's size".

The 24-second sweep of every slider position noticed only what the server's
`captionFitsCanvas` and `captionPosition` tests, `captionSliders.test.tsx` or
the layout tests here notice.

Given up: nothing found.

Noticed by nothing, before or after: the chosen tile's name scrolled into view
separately from its radio; the builder's removal of the space kept for an
iPhone's home bar reaching other pages (that space is 0 in Chromium); the row
no longer shrinking on a screen too narrow for it, which 320 px is not. An
action bar 104 px taller on a phone is noticed by nothing now, and was not
tried on the old tests.

**A trap for the next fault run**: an account may sign in 30 times in 15
minutes, and Playwright signs in again after each failure. Past the limit every
test fails in its setup, which reads as "noticed". 26 of
the 50 runs of the new tests had such failures and were run again with the
counter cleared, as were the old tests' five where they were the only failure.
The other B4 runs were checked and had none.

### Facts on a phone, `factsPhone` (2026-12-24): 82 browser tests became 19

113 faults. The 82 took 383 seconds of test time; the 19 take 113. The old tests
noticed 101 of the faults. Everything they noticed is still noticed: 74 by the 19,
26 by unit tests, and one, reduced motion ignored, by the locked
`acceptance/factListOneAtATime.spec.ts` (PI-4), seen to fail on it. Eight they
missed are noticed now.

| Kept, because nothing cheaper notices | Faults |
|---|---|
| The first fact is whole with the next in sight; a swipe held still before lifting goes back | the list pushed down the page; the hold ignored |
| With the returning strip the first fact is still whole | the strip made tall |
| A pull down from the first fact reaches the top of the page and stays | the top snapping back to the fact |
| A landscape or square picture leaves the card whole above the tab bar, on a short phone | no limit on its height; the tab bar left out of the room; the words given too much |
| A fact is seen once its words show, even after a late picture changes its layout | seen when mounted; never seen; only its first layout watched |
| The name changes from the top bar at 320px, its editor wholly on screen | the name not taken up; the editor off the edge |
| One centred column on a desktop | too wide; to the left |
| A control Tab reaches stays on screen; the wheel or a far scroll is not pulled back to it | four, one for each way of losing or holding it |
| On a tablet a swipe beside the list or on the bars moves one card, a tap on a tab still opens it, and below the last fact the page is free | each left to the browser, or taken from it; the tap swallowed |
| Pinch-zoomed, the page is the reader's; a large picture can be dragged; zoomed out, the list settles after the fingers lift | eight |
| In a short window one slim row stands in for the header, and it and the tab bar slide away and return | eight, among them the tab bar staying |
| Report a Bug moves into that row and back | not hidden; not attached; not returned |
| A screen 450px tall is a phone on every page | the layout judged by width alone, two ways; the dialog in the middle |
| "I'm stubborn" gives upright-size cards that scroll freely, and lasts a reload | five |
| Turning sideways keeps the message in view when iPhone Safari moves the page | not held |

Now in `cardGestures.test.tsx`, which replays recorded wheels and touchpads
through the real movement, on a page whose clock and layout the test owns: the
wheel, the touchpad, the keys, a dragged scroll bar, open comments, late
pictures, and the iPhone's lagging bar (#1728). In `FactsSlimRow.test.tsx` and
`FactDetail.rank.test.tsx`: the slim row's buttons and the rank on a fact's page.

**What could not fail, or not for what it said:**

- **Both late-picture tests.** With the code they protect removed, Chromium keeps
  the reader's place by itself. Safari does not. The unit tests notice both faults.
- **"Hides it and the tab bar"** stayed green with the tab bar left in place, and
  the Share window's "phone placement" with the window in the middle of the screen.
- **"A short slow drag snaps back"** was too short to count as a swipe either way.
- **A control left behind the bars where its card is taller than the screen** was
  noticed by none of the three Tab tests. A unit test holds it.
- **"At the last card a burst stays"** failed in two of four full runs with no
  fault in place, on a busy machine. It is a unit test now.

Removed as repeats: a second and third screen size where each noticed the same
faults; the four tab addresses (`Home.facts.test.tsx`); no build label, which
nothing in the product draws; which devices are a phone held sideways
(`use-sideways-phone.test.ts`); a member's seen list (`seenFacts.test.ts`, and the
server's checks in `routes.factViews.test.ts`).

**Given up:**

- Turning the screen in a browser. The code that keeps the place is unit-tested,
  but only for one card growing. Turning from far down the list does lose the
  place: Issue #2287, whose fix should bring its own test.
- A comment being typed while the screen turns. Three separate layers keep it, and
  the old test failed only with all of them broken.
- A comment posted, and a member's list recorded, with a real sign-in.

Noticed by nothing, before or after: the `sm` layouts judged by width alone on a
short screen; and a clicking wheel not recognised by its first event, which
changes nothing a reader meets, since the next check recognises it.

### Locked: AI spend, `acceptance/aiSpendAlert` (2026-12-24): 21 tests became 24

70 faults, one at a time, each against the tests that could notice it. In CI
the file takes 641 seconds of test time before this change.

**Promises that could not fail, and can now:**

| Item | What passed | Now |
|---|---|---|
| MNC-1, stopping AI by hand | a stop that let AI run: maintenance refused the photo | the admin's writing helper, open during maintenance, must be refused by the stop |
| MNC-7, each in its own words | the words were never read | they are, in the answer and on the page |

| Test | Faults it notices |
|---|---|
| $25 warning | a figure far higher; ringing at every check; pausing at $25 |
| $100 pause | never pausing; no ring; pausing at $25; the Costs page's figure ignored |
| Failed picture; delivered picture | returned spending not counted, or twice; every bought picture counted |
| Maintenance while paused | none; none for the $100 pause; none for a stop by hand |
| Stop and resume | trips again at once; never trips again; AI runs on |
| Read-only switch | a resume that turns it off |
| Cost and records | two Hypium; costs not recorded; kept 11 months, or for good |
| $5 ring | not at exactly $5; not with an override; one incident for all; a person named |
| $10 stop | absent; for everyone; for good; no ring; ringing again |
| Costs page list | accounts under $5; "stopped" wrong; the link without its member |
| Member sheet | the figure ignored; 0 as the usual; blank as 0 |
| Spending unreadable | refuses the member |
| Refused picture | no stop; the Hypium not returned |
| Safety check cannot run | lets the upload through |
| Limits; admin; own words; resent commands; no maintenance | each limit; an admin stopped or listed; codes or words swapped; either replay lost; one stop closing the site |

"Old spending refuses nothing" (PI-1) was given no fault of its own: the block
it guards against has been removed from the code. **Not tried.**

**The failure of #2289 was the test's proxy.** The server refuses a suspended
account before reading its photo. Vite's proxy was still sending it, met the
closed connection and answered an empty 500 of its own. Another refusal of that
kind came back so in 132 of 400 tries on a loaded machine. Only that answer is
asked again.

**A remembered sign-in was tried and taken out.** Each member signs in about 40
times a run, some 80 seconds. Remembering the first sign-in would have lost the
proof that members can sign in during maintenance and beside a stopped account.

A resume that turned the read-only switch off in the database alone would show
only after the server's 30-second copy expires, which no test waits for.

**Three tests added for MNC-5**, beside the two it had, which stay as they were.
Those passed with a Max it limit of 200, daily or never enforced (they look for
the digits "20"); a limit of 5 photos a day; the Legendary limit of 200 photos,
never read; and the member sheet's other billing controls broken, one button
being there being enough.

| Test | What it notices |
|---|---|
| 20 Max its a month | the count not said, or wrong; the 20th refused; a 21st taken; places that come back on another day than the membership month's, or never |
| 20 and 200 photos a day | either limit lower or higher; a day that lasts a week; photos still refused once it is over |
| The billing controls, and an admin on no list | a grant, a revoke, or the test-purchase switch that does nothing or is not kept; a re-check that never ends; an admin listed |

"End this record" is not tried, nor a re-check that puts something right: both need a
Stripe account declared on the server, and this stack declares none. The member needs
none of their own.

**PI-6's $10.50** still passes here with a stop that comes only above $10, or
already at $5. Three versions that changed the test were refused. The server's own
test holds the figure instead, in seconds rather than a minute
(`costLedger.accountStop.test.ts`): work is refused at $10 and not at $9.99, and the
phone rings at $10 and not at $9.99, with no refusal before it. Not held anywhere
in a browser: a stopped member asking for a new picture from a photo already
checked.

### The purchase celebration, `acceptance/purchaseCelebration` (2026-12-24): 34 tests became 33

119 faults, each against the tests whose promise it breaks: 109 on the old
tests, and on the new ones every fault the old missed, with those of the tests
that changed. Eleven turned out to change nothing a buyer meets, and were aimed
again. One after the other on a quiet machine the 34 took 734 seconds of test
time and the 33 take 716: about the same, because what was missing was proof, not
speed.

**What could not fail, and can now:**

- **"No celebration" passed with one playing.** The kit's `none` waited, then
  asked for none with thirty seconds of patience, and a pack's celebration ends
  by itself after five and a half. So a celebration that came back on a reload
  or at an old checkout, for a payment not settled, for a membership already
  over, for a purchase this browser did not make, or in front of another account
  was not noticed. It looks once
  now, while one that came is still up.
- **"Nothing is said to the other account"** had the same patience, and that
  message goes by itself after eight seconds. It looks once.
- **Profile's own confirmation of a membership** was looked for as the word
  "Legendary", which Profile shows anyway. It is looked for in its own words. The
  pack's was read without being seen, so a hidden one passed.
- **What the celebration says** was read as text the page holds, so words that
  were hidden passed, and so did two lines asking for the tap that starts the
  sound. They must be seen, and one line must ask.
- **After Pricing opened on its own**, neither celebration's words were read. The
  buyer's name and what they bought are.
- **"Tap for sound" while it is already heard** passed as soon as the line
  changed for the invitation. It is read once.
- **The page beneath not moving** was tried by turning the wheel down at the
  foot of the page, where nothing can move. It is turned both ways.

**One test failed by chance.** "A device that cannot keep up" looked at the size
of the picture now and then, and on a slow machine the lighter sizes had come and
gone before its first look (CI, 2026-12-24: "176, 0"). The page itself keeps
every size now, in turn, and all three are needed before the still: one lighter
step missing had passed.

**What nothing noticed, and one does now:**

- The sound the Buy press starts, which is all an iPhone lets a celebration
  play (`armSound`). The sound test runs in a browser with that rule, where only
  a real press counts: sound prepared by the payment instead is noticed.
- *Sound on* staying silent after *Sound off*.
- The buyer's name, or their surname alone, gone from the still's large lettering.
- One Back too many after Close: the celebration's own step left behind.
- Whatever waits for a celebration, left waiting when its code never came
  (`present.test.tsx`).

**Kept, with what each alone notices:**

| Test | Faults |
|---|---|
| A pack from an Overhype about somebody else | the friend's name; not the whole screen |
| Several packs, and each Legendary | the amount fixed at ten; a month said for a year; 20 for 240; said as arrived |
| Pricing opened on its own | no celebration; ending elsewhere; either page's own confirmation missing |
| Five packs in a row | both kinds sharing a count; a turn lost to one that never showed |
| Five Legendary in a row, two accounts | the count kept for the browser, not the account; the fifth never dealt |
| Untouched | a pack too long |
| Touched early, near the end, and at the invitation | no three seconds more; a tap at the invitation lost while sound is on |
| Heard from the start | a late or silent opening; the Buy press starting nothing; mute, and sound again, doing nothing |
| Held by the phone | no line asking; a tap that starts nothing |
| The mute is the drawing screen's | not read; not kept; muted and still taking the phone's sound |
| Close, Escape, Back | each one dead; Escape or Back heard by the page beneath |
| Reduced motion; no WebGL | each its own way to the still; the still silent at the finale, or missing the name or the amount |
| A slow device | no lighter steps; straight to the still; never the still; timed by frames |
| A screen reader | told twice on leaving early; focus on nothing |
| The five are alive | a touch, and a lean, ignored by each of the five |
| Legendary's finale by a tap | nothing alone; see below |
| Asking about motion | a pack asking; Legendary never asking, or not saying so; the story running on behind the question |
| The return in full | the page beneath moved; played again on the reload |
| Once | played again at an old checkout; one Back too many |
| A late checkout answer | the purchase remembered again |
| Two tabs | both playing |
| Another browser, or one that keeps nothing | played without a memory of the purchase; nothing said |
| Not paid | celebrated before it is confirmed, unsettled or expired |
| A membership already over | celebrated for being Legendary another way |
| No code | nothing said; something left over the page |
| Profile's guard | the question asked behind the celebration |
| Another account | shown, or told, to them |
| The photo crop | opened over the celebration; its framing lost |
| The money | the notice that Hypium is on its way missing |
| A picture being drawn | not silent; its mute not read again; moved on beneath it; the countdown cut short |

**Joined:** the test of Pricing's own confirmations made the same two purchases,
from the same page, in the same order as "Pricing opened on its own". It is
those last lines of that test now.

**Looked at and kept.** Legendary's finale by a tap is proved twice, once by
frames and muted, once by the clock with sound on. Taking the second away let a
tap that is ignored only while sound is on pass, so both stay.

**Noticed by nothing, before or after:**

- A touch of the celebration in the first second after the return, while W17 is
  still holding the control in place, letting go of it early. The control is
  already on screen by then.
- After Pricing opened on its own, the short message shown as well as the
  page's own confirmation.

No limit is longer than it was. Two are shorter: "none is up" and "the line is
gone".

**One test needed more time** (2026-12-25, Issue #2355). "Asking about motion" draws
some 640 frames one by one. In 34 CI runs it took 25 seconds to 2.4 minutes, 90
seconds in the middle, and twice ran out of its 150 seconds on a healthy build. The
whole test now has 300. Nothing it checks changed.

### Email links, `verifyLinkSignsIn`, `cancelEmailChange`, `newestEmailChangeLink` (2026-12-24): 31 tests stay as 29

Three locked files. 68 faults, each run against its file's old tests and its new
ones: the new notice all 68, the old 65. The 31 took 524 seconds of test time
on one machine; the 29 take 433.

**Most of the time was signing people up.** Every email-change test registered a
member, followed a link and finished set-up before it began. Eight of the nine
sign in as a member prepared in the database now, as the other two files' already
did, and one still signs up through the real form. This stack allows ten sign-ups
an hour; the file used nine and uses one.

**Two promises no test here held, and a check that could pass too early:**

- *Five changes an hour* was shown only as five and then a refusal, so any
  period passed. Still refused at 55 minutes and allowed at 60, and the end the
  server gives with its refusal is an hour from the first of the five.
- *Send the link again* was shown only to send a link. A dead one fails now.
- The sign-in test said a signed-out Profile shows no address, and could say so
  before the page had loaded.

| Kept, and what it alone notices | Faults |
|---|---|
| The emailed link signs in anywhere, and the password still works | no session made; the password wiped |
| Google and Apple stay connected | disconnected by the link; wiped by a first Google sign-in |
| Check your email, and the window left open | the old button back; not saying to click, or to close; never changing; moving by itself; Continue here dead, or forgetting the page |
| A spent link signs nobody in | any used link, or the other link sent, signing in; no Sign in offered; not carrying on |
| A link for another account | the old account kept; its address not shown |
| Links that must do nothing | an expired one accepted; a suspended account verified |
| A password reset | the old password, the other browser, or Apple still working |
| An unverified account cannot act | its changes accepted |
| Set-up returns to the page signed up from | the page cleared, not kept for Google, or not used, first time or on reopening |
| Cancel change | proof or "are you sure?" asked; the wrong words; the change left waiting, made, or claimed after it happened; any link left working; mail sent; a request used or given back |
| Asking for a change | no proof asked; any password accepted; either address not told; a link that changes nothing |
| Only the newest request's links work | earlier links live, all or some, for the same address or another; Resend ending the first |
| 24 hours | 23, 48, or for ever |

Joined, from the same start by the same steps, with every check kept: the link
signs in, and the password stays; Google still signs in, and set-up returns to
the page a Google sign-up came from. Three more joins were tried and put back,
because the test left standing began from a slightly different state.

Set-up's human check answers by itself in these files, so they no longer wait on
Cloudflare's frame, which froze a sign-in test once (Issue #2238).
`walkNoCaptcha` proves that set-up asks for it.

Three tests put back unchanged were not all run again with every fault: their old
runs noticed those faults, and only the sending of a second link and signing out
were tried again.

Overlapping, and kept: the sixth request refused, and a cancellation that neither
uses nor restores one, notice the same changes to the number five; signing in
with an email and password is also every other test's first step.

### No CAPTCHA for members, `acceptance/walkNoCaptcha` (2026-12-24): 10 tests stay 10

25 faults, all noticed. The 10 take 38 seconds of test time, and nothing changed.

| Test | What it alone notices |
|---|---|
| A free member comments | the server asking a free member for the check |
| A Legendary member comments | nothing alone; kept, because the item names both |
| Comment limits | an account not set up allowed to comment; 4 or 6 allowed in ten minutes; 29 or 31 in a day |
| Contact support; a legal report | the box shown to a member, on each |
| A visitor on both forms | the box missing, on each |
| An unfinished account on both forms | the server letting any signed-in account past |
| A visitor sharing by email | the box missing; the server not asking |
| Finishing sign-up | the box missing; the server not asking |
| Pricing | skipping it sold as a perk |

### Sharing, `acceptance/sharing` (2026-12-24): 13 tests stay 13, and one check that could not fail now can

56 faults, tried once both halves of the feature were on `main`. The tests
notice 54. The other two change nothing a person could see: the shared link's
marker is added both by the page and by the server, and taking it out of one
leaves the other's. Taken out of both, three tests notice. The 13 take 253
seconds of test time on one machine.

**"Nothing goes before it is ready" was said of a picture button nobody had
tapped**, so it passed whatever the button did. The test taps it now, while it
still reads *Getting the picture…*. A button that sent the link at that moment
passed before and fails now.

| Item | What its tests notice |
|---|---|
| A meme or an Overhype on a phone (PI-1) | networks shown; the wrong order; no picture; the computer's list |
| What is handed over (PI-2) | words or a link with the picture; the larger picture; a name that is no picture's; a sheet not opened by the tap; no marker on the link |
| While the picture is fetched (PI-3) | not said; something sent early; Copy link held back; a failure or a refusal not said; Try again dead; no Download where files are refused |
| Private items (PI-4) | Share on a private tile; a Library not read again; anything sent before the server's answer, or whatever it answers; the window staying open |
| A fact on a phone (PI-5) | networks, or a picture, offered; an iPad taken for a computer |
| A computer (PI-6) | More options first, missing, or shown with no sheet; a network missing; Download for a fact |
| No share sheet (PI-7) | Facebook on an iPhone, or missing on the others |
| Download (PI-8) | missing; doing nothing; counted as a share |
| A private item's page (MNC-1) | no Download, or no Make public, in its menu |
| Links (MNC-2) | the preview without its picture, its words or the friend's name; the marker left in the address; an opening counted twice |
| What is recorded (MNC-3) | a dismissed share recorded; a sent one not; a silent phone blocking the next tap |
| A fact's link (MNC-4) | the friend's name or pronouns lost; Send to a friend opening nothing |
| Email (MNC-5) | no human check signed out; no pause while read-only |

### Found along the way, not yet settled

Nothing is left here.
