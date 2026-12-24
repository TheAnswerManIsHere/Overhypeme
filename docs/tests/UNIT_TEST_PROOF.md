# What each unit test here was seen to notice

Evidence for Issue #1971, beside [`BROWSER_TEST_PROOF.md`](BROWSER_TEST_PROOF.md).
Every test is run with the code it protects broken on purpose. A unit test is
cheap, so the bar is lower than a browser test's: it stays if it notices any
break that matters in the code it runs. The rule is KITT's
([`test-worth.md`](../engineering/test-worth.md)).

## Web components: what each unit test was seen to notice (2026-12-24)

Section W1 of the test proof (Issue #1971): `artifacts/overhype-me/src/components/**`,
162 test files. The bar for a unit test is that it notices a break that matters
in the code it runs.

**1,477 tests, before and after**: 3 removed, 3 added. Test time on one machine went
from 116 seconds to 110. All pass.

### How

An automatic screen made 2,911 small changes to the source, one at a time (a
condition turned round, a call or attribute taken out, an early return, a word
or number changed), ran the test file that reaches each, and stopped trying for
a test once it had noticed one. The scripts are in the comment "The automatic
screen for the web app's unit tests" on Issue #1971.

| | Tests |
|---|---|
| Noticed at least one change, by a check of its own failing | 1,375 |
| Not noticed by the screen, or only by the code crashing; broken by hand | 102 |

Two stricter passes followed:

- **Tests that only check something is absent** can pass because the page is
  broken. 37 had been counted because something *else* went missing. They were
  tried again until the absence check itself failed, or broken by hand.
- **Tests that wait a fixed time and then check nothing happened** were broken by
  hand where the screen had not made that check fail.

The tests `main` changed or gained in this section the same afternoon (PRs #2278
and #2279: `SignInMethods`, `MemeShareModal`, `shareChoices`) went through the
screen too, apart from these counts.

Every test still here noticed a break. One needs two breaks at once:
`useAutoSelectDefault` with no key, because the code is guarded twice.

### What could not fail, and what was done

| Test | Why it could not fail | Now |
|---|---|---|
| Help navigation guard, the four "detects a bypass" tests | They ran a second copy of the analysis kept in the test: 4 holes made in the real guard, none noticed | One analysis for the page and the broken copies; 7 holes tried, all noticed. Three tests added |
| Help popover inside the review window | It pressed Escape, which nothing there turns into closing the window | It taps the backdrop, and fails when that reaches the window |
| Face cut-out, an old placement draws as before | It compared the code with itself: an arrow tip moved on every old placement passed all of the file | Held to numbers |
| Drawing screen, the bar never falls behind | No frame was ever older than the screen's render, the one case the clamp is for | A frame arrives late |
| Upgrade offer promises no AI memes; gag panel shows no "of 3" | The words were matched with word boundaries, and a page's lines run together in its text ("AI memes200 memes a day") | Matched without them |

### Removed

| Test | Why | Held by |
|---|---|---|
| The identity mirror, signed out | Noticed nothing, with the signed-in check removed too: no account means no name | The nameless account's test |
| Leaving the drawing screen during the reveal | It waited 3 seconds; since the 10-second countdown, nothing could happen that soon | `continueCountdown.test.tsx`, which notices the same fault |
| A fresh signed-out meme builder sends nothing | It has no photo, so it sends nothing even with the sign-in check removed | The two tests beside it, which notice that fault |

No change the screen made was noticed by a removed test alone.

**Kept, though it sees only one form of its fault**: the moderation hashtag
editor offers no AI suggestions. It looks for the old feature's exact words, and
a list worded otherwise would pass. It is a bug's regression test (David,
2026-11-24) and no other test notices that bug coming back.

### What this does not show

- One noticed change proves a test works. It does not prove every check inside
  it does.
- **Not tried**: absence checks inside tests that also check something present.
  About a dozen look for a name nothing writes any more (for example
  `reaction-open`, `ai-picture-elapsed`). Their tests are sound without them.
- Two tests that notice the same break were both left where they are cheap.
- Rules the browser alone applies, such as layout and real scrolling, are not in
  these tests.

## The web app's unit tests outside components, W2 (2026-12-24): 1,615 tests, 14 repaired, none removed

Every vitest test in `artifacts/overhype-me/src/` outside `src/components/`:
pages, hooks, `lib`, `__tests__` and `test-support`. 149 files when the work
began, 153 (1,631 tests) with what landed on `main` during it, which was tried
too. All pass. They take about 70 test-seconds, before and after.

**How.** The automatic screen (Issue #1971, comment of 2026-12-24 20:45 UTC)
changed the source under each test, one small change at a time.

| Pass | Changes tried | What it asked |
|---|---|---|
| First | 1,470 | Does the test's own check fail on any change? 1,549 of 1,615 did |
| Second | 3,135 | For the tests that mostly say something is *absent* or did *not* happen: did that check fail, and not just the set-up before it? |
| Again, on repaired files and on new tests | 160 | The same as the first |

The second pass was needed because the first cannot tell the two apart: a test
that a button is missing also fails when the page does not load. Nine of the 14
faulty tests passed the first: six came out of the second, two out of reading, and
one out of W1's later advice to look at fixed waits and whole-word searches.

What the screen left was broken by hand, with about 200 faults: every test it
named, the guards that read source files, the two email pages in `public/`, the
legal-page script, and each page's absence checks that the second pass did not
reach.

### The 14 that could not notice the break they name

| Test | Why it could not fail | Now |
|---|---|---|
| `Pricing`: starts no checkout while the site is read-only | looked for a server call that Pricing stopped making when checkout got its own page | checks the buyer stays on Pricing |
| `Checkout`: a paid attempt is never offered a second form | looked after the page had moved on | checks no form was drawn on the way |
| `Search`: choosing a suggestion, and arrows with Enter, record nothing (2 tests) | looked before a recording could be sent | wait for one |
| `CreatorPage`: the route matches a handle | tested a copy of the route's pattern | reads the route from `App.tsx` |
| `Report.prefill`: a members-only category is not chosen | looked for it among choices a visitor is not shown | checks Send stays off |
| `Onboard`: states no age before the date of birth is given | looked for "18" as a whole word in text whose lines run together ("birth18") | looks in each piece of text by itself |
| `useNoIndex`: the page asks search engines to stay away | compared the words with the constant that sets them | states the words |
| `use-form-draft`: `clear()` cancels a pending save | emptied the form too, which hid the save | leaves the words on the form |
| `focusKeeper`: nothing for a removed control | jsdom sends no event for one | sends the browser's |
| `fetchMembership-race`: only the latest fetch ends loading | looked before the first had finished | waits for it |
| `evalDashboard`: a changed gag choice is kept | waited for a second read that never came | goes on and comes back, which reads again |
| `trace`: no takedown for a picture that is not a member's | only the other half of its name was tried | tries both |
| `MemePage`: old controls are gone | listed controls deleted long ago | keeps its one live check, the free sign-up line |

Each was run against its break before and after, or its break was seen to go
unnoticed first: silent before, failing now.

The Pricing one mattered most. With both safeguards taken out, buying went
ahead while the site was read-only and nothing in the web app's tests noticed.

### Guards

Each was given back what it forbids, and failed: a password field with no eye,
a tab list with no arrow keys, an action on a press, the flat `renderFact`, a
name highlighted by splitting text, a DiceBear address (web and server), a
sign-in link that loses the page, a route nobody classified, a Facts tab the
router does not know.

### Given up

`MemePage` no longer checks that six deleted controls, "What's next" and "Back
to fact" are absent. It could fail only if one came back under its old name.

### Not shown

- **A test was shown to notice a break, not each line in it.** Of 636 tests the
  second pass took, 303 failed on an absence check. The rest failed on another
  check of their own. The ones about a page were then broken by hand; the ones
  about a plain function were not taken further.
- **Two behaviours no test here holds.** A second make-button press taking the
  place of the first (`use-make.ts`; the page's address check covers the usual
  case). And that the legal-page script *calls* its rule that changed text needs
  a new version: the rule is tested, its use is not.

### Found on the way

Issue #2292: on Admin → Invites, Resend, Revoke and Send say nothing changed
when the connection drops, which they cannot know.

## Server tests, first third, A1 (2026-12-24)

The first 160 files of `artifacts/api-server/src/__tests__`, by name:
`acceptanceCapture` to `localAuth.devAdminLogin.security`.

**2,111 tests became 2,100** (20 removed, 9 added; 4 more came from other
sections), in 158 files. In four shards on one machine they took 172 seconds
of test time before and 154 after, much of that within the noise. The gain here
is proof, not speed.

### How

A screen makes one small change at a time in the server's source (a condition
turned round, a call taken out, a filter dropped, a number or a word changed),
runs the test file that reaches it, and records which tests fail. 2,003 of the
2,111 were seen to fail on at least one such change. The other 108 were tried
by hand, each with a fault aimed at what it says it protects: a change to the
source, to a document or script it reads, or, for a rule the database holds,
the rule dropped. A second screen let everyone through one route's guard at a
time, for the tests that say someone is refused. The screen and how to run it
are in the comment of 2026-12-24 on Issue #1971.

### Repaired

Each old version was run with the thing it protects broken, and passed; each
new one fails:

| Test | Why it passed | Now |
|---|---|---|
| `activity`: a failed write after a decision is swallowed | the "failing" write no longer failed: for an unknown member it writes nothing, without an error | uses a write the database refuses, and first shows it is refused |
| `costLedger.otherCosts`: a member is refused every write | the member had no invite, so the invite-only gate gave the same 403 with the admin check removed | the member is invited; opening any of the five routes fails it |
| `adminInputBounds`: a non-administrator is refused before the bounds are read | the same, for the write routes | the same |
| `imageProvenance`: the trace is admin-only | "not 200" was also the answer for a picture that does not exist | expects the refusal itself |
| `auth`: signing out an unknown session | asserted nothing; a sign-out that ended everybody's session passed | another person's session must survive |
| `excludedClassesInventory`: the inventory runs read-only | opened its own read-only transaction, so it tested Postgres | attempts a write inside the inventory's own transaction |
| `legacyFixture`: a change after the rows are read does not reach the export | made the change after the second reader had already begun | makes it before |
| `childProcessPort`: the port is outside the range the system hands out | asked the helper on trial what that range is | reads the range from the system |
| `autoConjugatePersonSubjectVerbs`: running twice equals running once | passed when the function did nothing | the first run must change something |
| `imagePromptPreview`: a preview does not change the fact | passed if the preview failed | the preview must succeed |

**One often did not run.** `adminLockout`, "two admins removed at once", skipped
itself whenever another file in its shard had left an admin behind. It needs no
empty database now, and fails with the lock removed.

**Three files hung instead of failing.** A test that fails while it holds
something open kept its whole shard from ending. `childSafety.bothVersions`,
`asyncJobs.leases` and `adminMemberSupport.increment3` let go on a failure now,
and end with the broken test named. One extreme fault still hangs
`asyncJobs.leases`: ownership checked against every job instead of one.

### Removed

| Test | Why | Given up |
|---|---|---|
| Tests that only replay a merged migration: `legacyKeyRetirement` (5; 0060), three in `factLifecycleClosure` (0092), `houseStyleParity` (7; 0165), one in `comments.phase9` (0197), two in `gagWriter` (0137) | the integrator's ruling: a merged migration never changes and never runs again | that those one-time steps did the right thing to old rows |
| `factEnrichment`: two facts store their own enrichment | wrote two rows and read them back, with none of our code between; noticed none of eleven changes | nothing |
| `heicToJpeg`: sharp alone cannot read a phone's photo | states what a library cannot do; both other tests notice a wrong fixture | being told if the library learns to |

What those tests also held of the live product was kept:

- **House style.** `houseStyleParity` alone noticed 11 of 176 changes to the
  rule (four opening marks, and how an apostrophe is told from a quote). Seven
  rows in the rule's table notice them all.
- **The sign-up answers repair** (`issue1535.signupLists`) runs the
  application's own repair in place of migration 0216's copy, and now with a
  ticked box that has no history.
- **A setting with no row reads as its default**: moved to `adminConfig.cache`.
- **The gag writer's engine and effort**: one test, without the old migration.
- `handles` still compares the reserved words with migration 0203's copy: it
  makes whoever adds a word decide about an account that already holds it.

### Kept, and worth knowing

- **Tests that hold a decision** (the prompts' wording, the 41 refused places,
  the enricher's model, the plan version) notice any change to it, meant or not.
- **`issue2166`, "unadapted, a failed account write is remembered"** shows a
  fault in the Stripe library, not in our code. Kept because it is payments,
  and it says when our work-around is no longer needed.
- **`cacheHeaders`, "can only be declared for a public policy"** is proved by
  the typecheck, not by running it.
- **Handles are protected twice**, by a lock and by a unique index. The race
  test notices the lock removed, not the index alone.

### Not shown

- 285 of the 2,003 were seen to fail only by an error, or only when most of
  their file failed too. Each noticed a break; none was looked at further.
- A repeat of another test's proof is not something the screen can see, and
  none was looked for.

## Server tests, second third, A2 (2026-12-24): 1,752 tests in 160 files become 1,488 in 115

Evidence for Issue #1971. The section is lines 161 to 320 of the server's test
files on 2026-12-24. Each test was run with the code it protects broken on
purpose. A unit test is cheap, so it stays if it notices any break that matters.

Test time falls from 533 seconds to 365, each file alone on its own database, four
at a time on one quiet machine, one run each. Most of the tests gone are the
migration replays; most of the time saved is the watermark.

### How each test was tried

A1's screen changed the code each test runs, one small change at a time, until
the test failed or 20 to 30 changes had been tried. Two faults in how it counted
were corrected on the way: a change that only runs while a file loads used up a
test's tries. What it cannot reach (database rules, prompts, source scans, a
missing `catch`) was broken by hand.

### What was wrong, and what was done

| What was wrong | What was done |
|---|---|
| **The child-safety quarantine tests ran nowhere**, CI included: they skipped themselves unless a real bucket was configured. Nothing tested directly that a picture we must report is kept, or that its report is made | They run against the storage double. 12 faults, all noticed: evidence lost or stored elsewhere, no report owed, the uploader's details or request lost, a storage failure ignored |
| **Nothing tested that a known child-abuse match reaches the upload route as a match**: the test there only checked that a function exists | It checks a match and a clean picture. With a match called clean, it alone fails in its file |
| **The audit ledger's status was read after other tests had put its guard back**, so a guard weak from the start went unseen | It is read first. A guard that can be bypassed, and one that runs as its owner, are both noticed now |
| **Tests replayed old migrations.** A merged migration never changes and never runs again (integrator's ruling on the issue). Those up to 0112 sit behind the schema baseline: with all 113 files blanked, a new database comes out the same | 38 files, 36 of the 57 tests in `migrations.0097`, and the replays inside other files are gone. The 21 kept there, with `databaseRules.test.ts`, notice all 16 ways the audit ledger was weakened; the old file missed seven. So are the helpers that rebuilt old schemas |
| **Those tests hardly noticed the rules they added**, because running the migration again put a missing rule back first. With 33 rules dropped from the database one at a time, they noticed 4 | `databaseRules.test.ts` tests the rules where they stand, and notices all 33 |
| **56 tests that a removed route "answers 404" could mostly not fail**: a restored route answers 404 too, for a record it cannot find. Two of the routes brought back that way went unnoticed | One table in `retiredRoutes.test.ts` asks whether any handler answers. Six routes brought back, all noticed |
| **Two tests that Profile and the admin page ignore the adult-content setting** checked a column that no longer exists | Removed. With either page taking the setting, the source scan beside them fails |
| The picture-log purge's second test asserted nothing about what was deleted | It checks a row a day short of the limit |
| **`migration0142` passed only beside `migration0151`**, which left behind the columns it needed | Found before the ruling above; the file is gone |
| **Eight files changed settings for every test in the same process**: stand-ins, the site address, the storage folder. A shard is one process, so adding or removing any file could break another | Scoped to their own suites. Two more, in A1's and A3's sections, were reported to them. The rest were wrapped when the sections were combined |
| **Six suites spent most of their time drawing the invisible watermark**, a neural network at about a second a picture, and never looked at it | They leave it out (`helpers/unmarkedPictures.ts`, and one test-only switch in `watermark.ts`). Three watermark faults are noticed by the same tests as before. On one busy machine the six took 250 seconds, and take 72 |
| **Four admin tests could not see an admin page left open to every member**: the Stripe check, its repair, the price list's apply, and a child-safety hold. Their ordinary member had no invite, so the invite check gave the same refusal first | The member is invited. With the admin check taken off each route, its test fails |
| **Five "two at once" tests passed with the protection removed**, since the two requests rarely met: a password reset, a Google picture answer, an account let in, a safety case recovered, the health record | The row is held until both wait for it. Each fails with its protection removed. Six more were tried the same way and already noticed |
| **"The Safety summary reads the last successful run"** never had a failed run to tell it from | A later failed run is added. Showing the last run instead fails it |
| **"Adopts as a non-superuser owner"** skipped itself when an earlier run had left its login behind | Each run has its own login, and only a missing permission skips it |
| **"Signed-out visitors are not refused"** asked to sign out, which the gate lets everyone do | It asks to make a meme. With every signed-out write refused, it fails |
| **Four tests in `phase3.lineage.integration`** read the schema, or their own rows back, with none of our code between | Removed. With either column dropped the tests beside them fail; the index they named serves the retired PuLID picture |
| **Five tests rehearsed the retirement of the old database login**, done on production on 2026-11-27 (Issue #1306) | One test stays, in `ownerLogin.test.ts`: the server starts and works as the database's owner, not a superuser. Three faults are noticed there and nowhere else |

### Seen to notice only by hand

| Test | Fault |
|---|---|
| Stored pictures are deleted only through the preserving path | a direct delete in a route; the storage service deleting directly; an overwrite allowed |
| No child-safety file gets a signed link | the client importing the signer |
| A filing's time limit and its queue | a limit past the queue's reclaim; the queue set to fast reclaim |
| Whether a case may be filed | filed while switched off; filed from the test environment; a case mid-attempt refused; everything refused |
| The upload's picture check leaves nothing at fal | a plain upload instead of the expiring one |
| The four moderation steps | a stage added; a label changed; a reason in one list only |
| The letters a name may hold | one left out; one let in |
| The meme's name colour and mark | another colour; another font |
| A picture's subject is a person or a pet | a vehicle offered in each of four prompts and lists |
| An alert that fails changes nothing else | the failure let through |
| A photo confirmation's words belong to one version | the words changed under the same version |
| Read-only mode lets the right writes through | a write nobody classified; an admin write without its check; the gate placed ahead of Stripe's webhook; "off" lost on a failed refresh |
| The database refuses a filed case with no retention date | the rule dropped |
| Every file that handles a meme's or a photo's file is listed | a file that handles one, unlisted |
| Members-only looks | the check at the spend, before the photo check, for Legendary and for a missing entitlement; the picker locking nothing |
| Untagged and archived products are left alone in Stripe | an archived product counted as on sale; an untagged one counted as ours |
| The health record's 30 days match the retention schedule | the schedule changed |
| An invited account may contribute, and an admin needs no invite | invites not read; the admin not exempt |
| Every sign-up path admits by invite; every reader uses the one rule for deleted content; no code reads the adult-content opt-in | a path without it; a reader with its own; the opt-in read |
| The unsubscribe page and its links | cookies sent; an address changed since still accepted |
| The welcome email waits while an account is suspended | put on the list that is sent anyway |
| The two lists of tables agree | a table left off; child safety, jobs and credits called something else; a setting withheld |
| Start-up changes no structure | a column widened; a column added |
| The retired settings' archive | an updater who is gone kept; a row that exists again overwritten; a deleted account not forgotten; everyone forgotten |
| The checks of production's structure and reset clean up after themselves | the scratch database left behind, in each |
| Production's adoption tool, 19 tests | ten faults: each refusal removed, the rollback, the trigger modes, the sequences, a step only a superuser may do |

### Removed files, and why

51 files, one line each for its reason. What still stood moved to
`databaseRules.test.ts` unless another place is named.

**They only replayed a migration behind the schema baseline**, which no new
database runs:

- `migration.stripRetiredViolenceModifiers` (0073), `migration.stripRetiredTextModifiers` (0082)
- `membershipConfigSeeds`: compared 0095's starting settings with the code's

**They checked that a removed route answers 404, and replayed its migration.**
The routes are in `retiredRoutes.test.ts`:

- `phase4.merchRemoval`, `phase4.orphansRemoval`, `phase4.pulidRemoval`,
  `phase4.routeStatsRemoval`, `phase4.videoRemoval`. The table keeps the last
  one's looks list and the second's links on a fact
- `phase4.stockRemoval`, `phase4.templateRemoval`: that a meme cannot be made from
  either picture is in `retiredImageSources.test.ts`, and the first one's staged
  job in `firstTimeStagingPrep.test.ts`
- `phase4.debugModeRemoval`: how a setting is read is in `adminConfig.getters.test.ts`
- `phase4.legacyStudioRemoval`

**They tested a merged migration's one-time step**, which never runs again:

- AI settings, gags and engines: 0138, 0139, 0140, 0142, 0143, 0145, 0146, 0151,
  0152, 0157, 0164, 0170, 0171, 0248
- Facts, moderation and taxonomy: 0155, 0159, 0160, 0167to0169, 0212_0213
- Accounts, members and settings: 0163, 0166, 0211, 0214, 0219, 0224
- Reactions and shares: 0196, 0199, 0223, 0225, 0230
- Child safety, reports and copyright: 0185, 0189, 0191, 0202, 0207, 0218, 0220, 0249

`migration0222` became `retiredSettingsArchive.test.ts`: the archive's restore
and what deleting an account does to it.

**It rehearsed a step that has run**: `phase15.appRoleRetire`, above.

### Given up

- That an old migration's one-time step did the right thing to old rows, and that
  the two reverse scripts in `lib/db/reverse/` work. Neither can run on today's
  schema.
- That the starting settings, look flags and feature labels old migrations wrote
  are the right ones. A new test database holds none of those rows.
- Nothing in CI stops someone editing a merged migration, before or after this.

### Not tried

- Nothing was left untried. A test that failed under a fault only by an error,
  not by its own check, is counted as noticing: it fails either way.
- "Two at once" was tried by removing one protection each. Where a second
  protection stands behind it, that one was not removed too.

## The small suites, and the server's last third, A3 (2026-12-24)

Evidence for Issue #1971. Each test was run with the code it protects broken on
purpose. A unit test is cheap, so it stays if it notices any break that matters.

### The small suites: `scripts/__tests__`, `lib/**`, `cloudflare/**`

320 tests in 36 files became 319. Files with the `SYNCED FROM KITT` banner are
KITT's and were not looked at. Run one file after another they take about 35 seconds, before and after.

Every source file was changed in small ways, one at a time: a condition turned
round, a call taken out, a value or a branch of a pattern changed. A test that
noticed none was then given a fault by hand, where such changes cannot reach
(SQL, lists, workflow and script text).

| What was wrong | What was done |
|---|---|
| **Whether the child-safety audit ledger is really protected** (`ncmecAuditBoundaryStatus`): the answer is false on every test database, so no test in the file noticed when the owner of the table, of the guard function or of either schema was left out of it, nor a trigger or guard that no longer protects anything | One new test builds a protected ledger in a schema of its own, sees *true*, then undoes each part and sees *false*. It notices 10 faults nothing in the file did |
| "An unguarded pool hands out a client with no error listener" ran none of our code: it checked the `pg-pool` library | Removed. With our guard taken out, the tests beside it fail |
| "DISCLOSED names each provider once" noticed only a repeated entry, which changes nothing the check does | Removed. With the entry repeated, the other 13 tests pass, and the first entry still answers |
| "A subagent's Stop is never checked" (`turn-end-check`) passed with that rule removed, because the alert's own rule stopped the check later | It also asserts that nothing is recorded, and fails |

Seen to notice only by hand:

| Test | Fault |
|---|---|
| Every table is classified | a table left off the list; a table that does not exist |
| Only an explicit "not needed" skips the heavy CI jobs | the condition asking for "yes"; a failed classifier skipping |
| Every job narrows its package sources first | the step removed, in each of the four workflows |
| No browser test asserts a box exists | such a read added |
| The browser suite's own lanes are sound | a spec left off the list; evidence kept from an earlier attempt |
| Database settings are read from the catalog | the two read the wrong way round |
| The migration runner's entry points | the module running by itself; the command line passing with no database, or unable to apply |

### The server's last third

2,463 tests in 156 files became 2,383 in 156: one file went and one came. Every
one was seen to fail with the code it protects broken, by the screen or by hand;
none is left *not tried*. Run one after another they take about 240 seconds.

Each test was first screened automatically: small changes to the code it
reaches, one at a time, each run on a database of its own, until the test
failed. A test the screen named was then broken by hand. The screen cannot
change SQL, lists or text a test reads, so it names many sound tests.

#### Tests that could not notice what they were for, repaired

| Test | What went unnoticed | Now |
|---|---|---|
| Two debits of the whole balance at once; two pictures on one credit; two approvals of one review | the lock removed: the two requests did not overlap | the row is held until both wait for it, so they overlap every time |
| Nothing imports the test harness | `import "./testing/…"` for its effect, the form that would run it in production | every form of import is seen |
| The boot check is imported for its effect alone | it did notice, but printed the whole syntax tree, took 11 GB and was killed before saying so | it compares the text, and fails with its message |
| A review rejected while it is being accepted | waited a tenth of a second and hoped | waits until the acceptance is at the lock |
| What the server logs for a request | it tested a copy of the log code, so the real server could have written tokens in an address unfiltered | it reads the lines `createApp()` writes. A request's body turned out never to be logged at all, and that is held too |
| A share with nothing said about what was shared | refused earlier, for another reason | each refusal is told apart by what it says is missing |
| The Stripe sync panel's stored states and counts, and the clean-up of another account's catalogue (six tests) | stopped early and passed wherever the sync library's tables were not installed, as in a new test database | the file installs them; each clean-up and count fault is noticed |
| A reaction made while its comment is deleted | the two did not overlap, and a deadlock's text sits where the check did not look | both are held at the comment, and each must finish |
| Two decisions on one report at once | overlapped only by luck | the row is held until both wait for it |
| The same picture asked for twice at once (two tests); removing and choosing a profile photo at once; a report arriving while its picture is destroyed; an upload racing a report's decision | overlapped by luck or after a short sleep | each waits until the other is at the lock |
| A review cannot go live from triage | it was refused for having no staging fact | it must be refused for its step |
| Another report's open claim keeps an item from disposal | the disposal tried, and failed at a later guard | it must not try |
| An urgent report is alerted again at 24 and 40 hours, once each | being alerted on every run | a second run alerts nothing |
| A Google popup's destination carrying markup | the sign-in was a new account's, so the destination never reached the page | an existing account's, and the destination must be on the page |
| A sign-up whose account a reset clears midway | the server failing with an error passed as "not signed in" | an error fails it |
| Callers that arrive while the Stripe account is being checked | failed now and then under load, "5 of 6 callers read the stored mode": a client's finished read served the sync boundary too | no read finishes until all six have begun |
| A name of only spaces is stored as none | the account had no name to begin with, and the answer was not read | it has one, and the save must succeed |
| The classifier's prompt carries the grenade example | the example could go: another line of the prompt mentions the grenade | the example's own line is read, with the class it points at |

#### One file's hooks reached another's tests

A shard runs its files in one process, so a hook written at file level ran for
every test in it. `phase7.aiPictureFlow` with `phase17.maxIt` failed five
tests. 21 files here now wrap their tests in one `describe`, as do the rest of
the server's, and `hooksInsideDescribe.test.ts` fails on any that does not.

#### Removed

| Removed | Why, and what holds the rule |
|---|---|
| The one-time data steps of migrations 0188, 0204 (two) and 0215, and four comparisons with 0222's lists | a merged migration never changes. Kept: each look's copy equals the code's; every production setting is classified, and holds production's value (`settingsRegistry.test.ts`); the plan features (`featureAccess.integration.test.ts`). Each was seen to fail |
| `visualPromptStrategies.test.ts` (17), and the strategy cases of `redundantMechanism.test.ts` | nothing but tests reads that map (Issue #2294) |
| Of `taxonomyRegressionFixtures.test.ts`: words checked against themselves, a count of the fixtures, and a subtype check | the first two cannot fail; the validator, still run on all twelve, notices the third |
| Of `redundantMechanism.test.ts`: three classifications built and read back | the same |
| Two runs of the rate-limit cleanup whose totals add up | silent with either lock fault; the test that holds rows locked notices |
| The unguarded Stripe library falling back to a stored secret, and three more of what it does without our changes | ran none of our code; with ours taken out, the tests beside them fail |
| "Task rows do not change any lane's verdict" | compared a fixed list of names; the pruning test notices the filter removed |
| Eleven checks that old admin and review routes answer 404 | moved to `retiredRoutes.test.ts` (19 addresses), which tells a missing route from a route's own 404 |
| Checks that something removed on purpose is still gone: the triage suggestion (four), the Withdraw route, a classifier sentence and retired modifiers | only a decision to bring it back could fail them |
| Three "the email is not empty", two restated constants, one hash compared with itself, one budget sum | a neighbour notices every fault they did |

#### Seen to notice only by hand

- **Child safety, legal, privacy:** every table and outside store has a Privacy
  row, and no row names one that does not exist; the retention schedule; the
  published page's table; the photo confirmation on every way a photo comes in;
  a deleted or leaving member's Overhype on every surface.
- **Money and sign-in:** the free credit (four faults in the database's
  triggers), the append-only ledger, the oldest credit first, the webhook secret
  and its endpoint's six answers, two clicks on one sign-up link. With the admin
  check letting everyone in, all 68 routes in `routes.admin.auth.test.ts` fail.
- **Reports and child safety** (`reports.phase9`, 27 faults): the one view to
  assess, a copy landing after the report closed or after child safety took the
  item, a held item's text and picture, the three-year clearing.
- **A member's picture and its credit** (`phase7.memberPictures`, 26 faults): one
  spend per request, every way a failed picture's credit comes back, who may use
  it, and when a friend's photo is deleted.
- **Classification and gags** (`routes.adminFactsEnrichment`, 32 faults): every
  outcome of a run and its history row, and every refusal of a gag.
- **Guards that read the source:** timers, `req.ip`, unawaited streams, control
  characters, the shared pool, the boot order, the fake Stripe driver's imports.
