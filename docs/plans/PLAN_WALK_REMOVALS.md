# Two removals from David's walk: no CAPTCHA for anyone signed in, and the old AI pictures go (W32, W24)

Acceptance lock: required

## Amendment 1: the old pictures are archived, not deleted (David, 2026-12-23)

Asked for the go-ahead to delete them, David said: *"I'd actually like to keep these for posterity. Please move them into an archive folder that we can easily offload from production to some other storage once we're ready."* This wins over the text below wherever it says the old pictures are deleted for good.

- **First, the archive.** Every `reference` and `generic` picture, those a meme needs included, is copied byte for byte into the private folder `_archive/old-ai-pictures/`, with a manifest that says what each was. No route serves it.
- **Then increment 2 as designed.** The same pictures leave their old places, by the same rule and the same migration. PI-5 stands for the site: the owner can no longer list or open one, and its file is gone from where it was. The only copy kept is the archive's.
- **The migration does not run on a shared database** until the archive there is complete and checked: as many pictures archived as that database holds, none failed. This replaces the second go-ahead to delete, since nothing is lost.
- **Production** holds none of these pictures today. Its count is still read before its next publish; if it holds one, it is archived first.
- **Account deletion** does not reach the archive. The manifest names each picture's owner, so theirs can be removed by hand.

## Summary for David

**Problem.** Members still meet a CAPTCHA when they comment, and skipping it is sold as a Legendary perk. Your Library still has an "AI Reference Backgrounds" section left over from a retired feature, with the old pictures behind it.

**What you get.**
- Nobody who has finished signing up meets a CAPTCHA: not on comments, Contact support or legal reports. The "Captcha skipped (Legendary)" label and the Pricing perk line go.
- My Photos shows only your photos. The AI Reference Backgrounds section is gone.
- The old AI pictures are deleted for good. Counted today, the dev site has 111: 63 reference and 48 generic. Overhype.me has none, so nothing is deleted there.
- Any old picture a meme needs is kept, behind that meme only: it leaves your Library too. On the dev site six memes name one: five live memes, which use four pictures between them, and one retired video meme.

**What it leaves out.** Anything in the admin console, and the unused old gallery lists on 35 dev facts: no page reads them.

**Questions for David.** None.

**Answered on my recommendation.**
- Contact support and legal reports too? Yes: you said "everyone signed in", and both challenge members today.
- Does "signed in" include someone halfway through sign-up? No: they haven't passed the CAPTCHA yet, so they still can.
- Keep a picture that only a retired, hidden meme names? Yes: one extra picture kept is safer than one missing.

**How you'll check it.** Nothing to walk: tests cover it. I'll show you the counts before and after the deletion.

**Costs and risks that are yours.**
- Deleting the pictures can't be undone, apart from the 7-day media backup. I'll check that the backup is on, count again, and ask you once more just before it runs on the dev site. The files then go within about an hour.
- When you next publish overhype.me, the same step runs there. Today it would find no pictures and remove one unused settings label. I'll count there again before that publish.
- This comes to you for approval because it deletes stored pictures and changes a protection against abuse.

## Problem

- Three routes ask signed-in members for a CAPTCHA token: posting a comment (skipped by the `comment_captcha_bypass` entitlement), Contact support and legal reports. A finished account already passed one at sign-up.
- `Library.tsx` lists `user_ai_images` of type `reference` under My Photos. The styling that made them was retired in launch Phase 4. `generic` ones are listed nowhere.

## Direction

Launch Phase 17, the UX polish pass ([`PLAN_GET_TO_LAUNCH.md`](PLAN_GET_TO_LAUNCH.md) section 3): every user journey feels finished. This plan makes the last two approved items of David's ten-journey walk in this chain true.

## Product Intent

- PI-1 [increment 1]: A member who has finished signing up, free or Legendary, posts a comment with no CAPTCHA and no word about one.
- PI-2 [increment 1]: A member who has finished signing up sends Contact support a message, and files a legal report, with no CAPTCHA.
- PI-3 [increment 1]: Pricing does not offer skipping a CAPTCHA as a Legendary perk.
- PI-4 [increment 2]: My Photos in the Library shows the member's photos and no AI Reference Backgrounds section, even for a member who had old pictures.
- PI-5 [increment 2]: An old AI picture (`reference` or `generic`) that no meme names is gone for good: its owner can no longer list it or open it, and its file is gone from storage.
- PI-6 [increment 2]: An old AI picture that a meme names is kept, and that meme still shows and can still be drawn again from its picture.

## Must Not Change

- MNC-1 [increment 1]: Sign-up still asks for the CAPTCHA.
- MNC-2 [increment 1]: A signed-out visitor still meets the CAPTCHA on Contact support, on legal reports and on sending a share by email.
- MNC-3 [increment 1]: Comments still need a finished, verified account, and keep the limits of 5 in 10 minutes and 30 a day and the review of a new member's first comments.
- MNC-4 [increment 1]: Members' Overhypes and photos stay listed, open, and can be deleted and restored.

## Settled Decisions

- **Scope and order** are David's, 2026-12-22: Issue #1566, comment 7966531187; W32's Q4: 1 and W24's Q3: 1.
- **W32 is built** (PR #2144); both assessors read it as meeting its scope. It is reused as increment 1, with `main` merged in and its body on this plan.
- **The live counts, read-only, 2026-12-23 (UTC).** Dev: `reference` 63 (4 members), `generic` 48 (2 members), none already deleted, no file shared with another picture, no profile picture among them; 20 are also upload records, all the retired styling's (`transform = 'pulid'`); 36 are named by an old fact gallery. Five live, baked memes name four of them by `uploadKey`; one retired video meme names one as its still. Production: no `reference` or `generic` row, and no meme, upload, profile picture or fact gallery naming the old folder (`ai-backgrounds`).
- **The two sites share one storage bucket**, so a file is deleted only when neither needs it. Production names none today. That count is read again on both databases immediately before the deletion runs, and it does not run if production names one.
- **"A meme names it" is read widely**: any `memes` row, whatever its state, whose stored recipe or image address contains the picture's path, or whose recipe holds its id. One that matches is kept with its row, its upload record and its file.
- **The old fact galleries do not keep a picture.** `facts.ai_meme_images` is read only to decide whether a generated image is its owner's own (`git grep -n "ai_meme_images\|aiMemeImages" -- artifacts/*/src`); no page serves it.
- **The deletion uses the product's own file queue** (`stored_file_deletions`), which already goes through legal holds and the media backup and retries until done. No new mechanism.
- **Deprecated means removed** (`decisions.md`, 2026-11-17): the section, its listing type, its delete wording and any code only it uses go. What Overhypes share with it stays.
- **Now:** the above. **Next:** dropping the unread `ai_meme_images` column. **Never:** a permanent cross-site clean-up service.
- **Ceremony:** full, sensitive tier; migration review; David's own go-ahead again at the moment the migration first runs on a shared database.

## Proposed Design

**W32** is PR #2144 as reviewed: one shared server rule for who has already passed the check (a finished account), used by support and legal reports; comments ask nobody, because their gate already refuses an unfinished account; a form left open while its session ends shows the CAPTCHA when the server asks for it.

**W24, the screen and code.** The Library stops asking for and drawing the old pictures. `GET /users/me/ai-images` serves Overhypes only and refuses any other type; it has no default type. The owner's image route, and every member action on a generated image (delete, restore, Recently deleted, delete now), work on Overhypes only, so a kept old picture cannot be deleted by its old id from a tab left open. The uploads listing loses its `transform=all` option, which no screen asks for and which would show kept pictures' upload records. The "background" delete wording goes. Ordinary uploads and Overhypes behave as they do now, account deletion included.

**W24, the pictures.** One forward-only migration, in one transaction, in this order: work out the kept set from the memes in that database; queue the file of every other `reference` and `generic` picture in `stored_file_deletions`; delete the retired styling's upload records of those same files; delete their `user_ai_images` rows; delete the `comment_captcha_bypass` row and its tier permissions. The hourly sweep then removes the files. Until that sweep a file still opens at its old storage address, for about an hour at most. A preservation claim would hold a file there longer with no row to restrict it, so the run does not start while a claim names one.

**What stays reachable.** A kept picture's meme renders on the server from its file, so it does not depend on the owner's image route.

## Data Model and Migration Impact

No schema change. A data deletion, destructive on purpose.

| Row | Outcome |
|---|---|
| Old picture, no meme names it | row deleted, upload record deleted if it is the retired styling's, file queued |
| Old picture named by any meme | untouched |
| An upload record of the same file that is not the retired styling's, or is a profile photo | the picture and record are kept |
| A file also named by a kept or `member_picture` row | not queued |
| Overhypes (`member_picture`) and ordinary uploads | never selected |
| Fresh database, or production today | nothing selected; only the settings label goes |
| Run again | selects nothing; the queue holds one open row per path |

- **Observability:** the migration reports counts of pictures found, kept, deleted and files queued. Queue Health shows files outstanding.
- **Previous release:** it lists fewer old pictures and nothing else changes; safe on both paths.
- **Rollback:** none for the rows; files are in the 7-day media backup. A database snapshot of the dev site is taken before the run (`scripts/snapshot-database.ts`).
- **Before it runs on the dev site**, all read-only: the media backup is on for the process that deletes (`MEDIA_BACKUP_BUCKET` set; without it development deletes unpreserved); both databases are counted again; and neither database has an outstanding preservation claim on a candidate file (the dev sweep asks only its own database). Any of these failing stops the run. On 2026-12-23 (UTC) the backup setting is present on both sites and neither has any outstanding claim.
- **Running it:** increment 2's close-out syncs the Repl straight after the merge, and that boot runs the migration. So David's go-ahead, with that moment's counts, comes before the merge.
- **Production** runs it at its next publish, which is David's. The merge report and the publish notes carry the same counts, owed again before that publish; if production then holds an old picture, the shared files are looked at first.
- **Which files went** is read from the migration's own paths (removed, waiting, failed), not from an empty queue. The first sweep starts five minutes after boot, so the check after the merge says "migrated" first and "files gone" once the sweep has run.

## Security, Permissions, and Validation

- The CAPTCHA goes only where the server itself has established a finished account. The browser's view never decides it. Every existing limit stays, in its present order.
- The image routes stay owner-only. Narrowing the type removes reach and adds none.

## Testing Plan

**Acceptance (locked, browser).** At least one test per item. PI-1, PI-2, MNC-1 and MNC-2 run where Cloudflare's check is switched on. For PI-5 and PI-6 one member has old pictures of both types, an ordinary photo, an Overhype and a live meme using one of the old pictures. The test first shows that the pictures open and the meme draws; then it runs this plan's migration when there is one, and the product's own file sweep, against its own database and storage double. PI-5: the unneeded pictures no longer list or open at any address, and their stored files are absent; until increment 2 it fails on the picture still being there, never on a missing migration or a broken set-up. PI-6: the kept file exists and the meme draws from it with its finished file removed. That already holds today, so PI-6 is `required` from the start, as the MNC items are. The other PI items start `pending`.

**Server, against the real test database.** The migration: every row state in the table, both recipe forms, a deleted and a private meme, a second run. The committed legacy fixture (63 and 48 pictures, five memes) ends with exactly the four pictures those memes name, rows and files. Each of those memes renders with its finished file missing, so a cached copy cannot hide a lost source. An attempt to delete a kept picture by its old id is refused, and its upload record is not listed. A retired or hidden meme stays hidden while its picture and row are kept. The fixture loader applies the same rule to rows, files and the obsolete permission, so a loaded fixture never brings them back. The tests that expect reference pictures to be available are moved to Overhypes. Contact support and legal reports are also tested for an account that has not finished signing up, which still meets the CAPTCHA. W32's own suites pass as reviewed.

**After the merge, on the dev site, read-only:** counts of each type, every removed picture's file absent, every kept file present, and the five memes answering 200.

**UAT.** None: every step is a machine's.

## Implementation Steps

1. **Acceptance PR:** this plan, the manifest and the specs.
2. **Increment 1:** PR #2144.
3. **Increment 2:** the Library section and its code, the migration, the fixture loader, docs and `decisions.md`. David's go-ahead before its merge.

## Risks and Mitigations

- **A picture something still needs is deleted.** The kept set is read widely, both databases are counted immediately before, and the media backup, confirmed on beforehand, holds the files for 7 days.
- **The other site needs a shared file.** Checked on production immediately before; the run stops if it does.
- **Spam rises without the CAPTCHA.** Comments keep verified accounts, limits and first-comment review; support and reports keep their hourly limits.

## Questions for David

None.

## Definition of Done

- A finished member comments, contacts support and files a legal report with no CAPTCHA; a visitor still meets one.
- My Photos has no old section. Each site keeps the pictures and records its memes need, and every kept file is present; the five live dev memes still draw. Every other old picture is gone from the product and its file is confirmed absent from storage. The CAPTCHA settings label and its permissions are gone.
- Every acceptance item is `required` and passing.
