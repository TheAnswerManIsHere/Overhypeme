# Sharing that is plain on every device

Acceptance lock: required

Workstream: #1566 (Launch Phase 17), item W21, taking in W18 and W20.

## Summary for David

**Problem.** Share opens the same long list everywhere. On a phone, the button that reaches everything is lost among network buttons, one of which (Facebook) fails on your iPhone, and there is no way to send the picture itself.

**What you get.**
- **Phone or tablet, a meme or an Overhype:** **Send the link** and **Share the picture**, each opening the phone's own sheet. Copy link and email stay. No network buttons.
- **Phone or tablet, a fact:** say who it's for, then **Send the link**, Copy link and email.
- **Computer:** Copy link first, then the five networks, email, Download for a picture, and **More options** last where the computer has its own sheet.
- **A browser with no sheet:** the computer's list, without Facebook on an iPhone.
- **Private pictures lose the Share button on their Library tiles**, at once when you make one private. Today the tile offers it although the link opens for nobody else. Download and Make public stay.
- **Links work as now:** same previews, same count of friends who open them, a fact still in the friend's name.

**What it leaves out.** Posting straight to Instagram, new networks, preview cards.

**Questions for David.**
- **Q2: Should anyone looking at someone else's public meme or Overhype be able to download it from Share, even signed out?** 1. Yes. 2. No: only its maker can, and others get the link alone where the browser can't share a picture. *Recommendation: 1.* It changes your earlier answer that downloading needs an account. But on a phone **Share the picture** hands them the page's picture anyway, and the full-screen view already shows them the large one. Under 1, Download gives them the larger version of a maxed picture too.

**Answered on my recommendation.**
- Which size goes out with Share the picture? The one on the page. A maxed one can be huge on a phone's connection; Download still gives it.
- Does the picture go with words or a link? No. iPhones have been reported to drop one or the other when both are sent.
- How is a shared picture counted? As a share through the phone's sheet, so the database doesn't change.

**How you'll check it.** First, on your iPhone, share a meme and an Overhype to Instagram and see each arrive in its composer; post nothing. The rest is built after that. Then a look at the finished list on your iPhone and a computer.

**Costs and risks that are yours.** A shared picture carries no link back to us, only our watermark, which Legendary members can turn off. If Instagram refuses it, the button stays for the apps that take it, with a line under it saying so. No paid runs.

## Problem

`ShareOptions` draws one list for every device: Share (where the browser has a sheet), Copy link, five networks and email. On David's iPhone the phone's sheet works but is not recognisable as the way to reach Facebook or Instagram, and the Facebook button opens an empty post. No option sends the picture.

## Direction

Launch Phase 17, David's ten-journey walk, last in his approved build order. It makes true that a member on any device can see at once how to send what they are looking at.

## Product Intent

- PI-1 [increment 1]: On a phone or tablet whose browser has a share sheet, Share on a public meme or Overhype offers Send the link and Share the picture, then Copy link and email, and no network buttons.
- PI-2 [increment 1]: Share the picture hands the phone's sheet the picture itself, as its page shows it, marks included, with no link or words; Send the link hands it the item's link.
- PI-3 [increment 1]: While the picture is being fetched its button says so and everything else works; a picture that could not be fetched says so and can be tried again; where the browser can share a link but not a picture file, Download stands in its place for whoever may download it (Q2). A hand-off the phone refuses says the picture couldn't be shared and leaves the other choices working.
- PI-4 [increment 1]: A private meme or Overhype offers no Share on any tile of its owner's, on its button or in its menu, and nowhere else, from the moment it is made private: a screen drawn before the change never hands its picture over.
- PI-5 [increment 2]: On a phone or tablet whose browser has a share sheet, sharing a fact asks who it is for, then offers Send the link, Copy link and email, and no network buttons.
- PI-6 [increment 2]: On a computer the list is Copy link, the five networks, email, Download for a meme or an Overhype, and, last and only where the browser has a sheet, More options.
- PI-7 [increment 2]: A phone or tablet whose browser has no share sheet gets the computer's list, without Facebook on an iPhone.
- PI-8 [increment 2]: Download in Share is there for anyone who may share the item, signed out included. (Q2)

## Must Not Change

- MNC-1 [increment 1]: A private item's page still offers its maker "Make it public to share", and its owner can still download it and change who can see it.
- MNC-2 [increment 1]: Every link handed out still carries the share marker, opens the item it names, shows the same rich preview as today (a fact's in the friend's name), and has its opening counted once per browser session.
- MNC-3 [increment 1]: A signed-out visitor can share a public item; a share is recorded only once handed off, and a sheet that was dismissed records nothing.
- MNC-4 [increment 1]: A fact's link still opens the fact in the friend's name and pronouns for someone new to the site, and Fact of the Day's "Send this to a friend" still opens the dialog.
- MNC-5 [increment 1]: Email still goes by our invite route, with the challenge for a signed-out sender, and waits while the site is read-only.

## Settled Decisions

- **Scope** agreed by David in words, 2026-12-24 (Issue #1566, comment 8025788224); the two phone choices are his Q2: 1 of 2026-12-22 on the walk record (comment 7966531187, W21), and the picture hand-off his Q1: 1 there (W18).
- **The trial comes first.** Increment 1 is the trial: it is the real dialog on real pictures, on David's iPhone, and increment 2 starts only after his result. The result chooses between two outcomes he has already agreed; it asks him nothing new.
- **A picture that can leave the site is public.** A private link opens for nobody else, so today's Share on a private tile misleads; a file has no such protection. The page already refuses it (`itemActions`), the tiles do not (`OwnerItemTile`). The server's answers for an owner's own private link (`phase6.privacyRule.test.ts`) are left as they are: this is about what the product offers.
- **Affected surface.** Oracle, run at `114cded` over `artifacts/overhype-me/src`, tests removed: `git grep -nE "ShareModal|MemeShareModal|ShareOptions|navigator\.share"`. Dialogs: `ShareModal` (from `FactActionCluster` and `FactDetail`) and `MemeShareModal` (from `MemePage`, `OverhypePage`, `OwnerItemTile`). Both draw `ShareOptions`, the only caller of `navigator.share`. `OwnerItemTile` is used by `Library` (twice) and `FactDetail`.
- **Device, link sheet and file sheet are three separate answers.** Device: `isMobileDevice()` (`lib/utils.ts`), which knows an iPad posing as a Mac. Link sheet: the browser has `navigator.share`. File sheet: `navigator.canShare` accepts this very file. None is inferred from another.
- **Downloading** has been the maker's alone (`PLAN_ITEM_PAGES.md`) and needed an account (`PLAN_PHASE6_THE_LOOP.md`, Q13). Q2 asks whether Share changes that; PI-8 is written for the recommended answer.
- **No migration.** `share_intents.platform` is held to eight values by a database check. A picture is recorded as `web_share`. A download is not a share and is not recorded as one.
- **Now:** the numbered items. **Next:** none. **Never here:** an Instagram integration, new networks, preview cards.
- **Ceremony:** feature mode, production phase, full loop, product tier.
- **Start test, read off this plan:** the scope stands, save that Q2's recommended answer changes an earlier decision; the blast radius is small; Q2 is David's. So it goes to him.

## Source-of-Truth Analysis

- **What Share offers** is decided in one place, from device, sheet, file support and kind of item. The two dialogs supply the item and draw nothing of their own beside it.
- **Whether an item may be shared** is its state on the server now: public, and its fact still on the site. What a page or a tile holds may be out of date and is never the last word.

## Proposed Design

- **The tap opens the sheet at once.** A browser allows its sheet only during the tap (#854), so the picture is fetched while the dialog is open, on devices that will offer it, and the tap only hands it over. Closing the dialog ends the fetch.
- **The file is the picture the page serves**, with its real type, and a file name whose ending follows that type. Download's name follows it too: today an Overhype is always saved as `.png`, whatever is served. Not the maxed copy, a thumbnail, the original upload or an engine's unmarked original. An older Overhype without a drawn mark goes out as it is served, as Download does today.
- **The file goes alone.** Reports, none recent, say iPhones refuse or drop a picture sent with text.
- **A sheet's answer may never come.** An iPhone has been reported to close the sheet without answering after Save Image. So no button waits on it: another tap always works, and one refused because a sheet is still open says nothing alarming. Only a hand-off the browser confirms is recorded, so such a share may go uncounted.
- **Capability is asked of the file in hand**, once fetched, since a browser may accept links and refuse files. Until then the button is in its fetching state, never offered and withdrawn.
- **Whether it may still be shared is checked, not assumed.** The Library keeps its lists for thirty seconds and a page refreshes its own item alone, so an Overhype made private on its page can still show Share on its tile. Its owner may fetch the picture, so a successful fetch proves nothing. Two rules:
  - A successful change of who can see an item reaches every view of it: its page, both Library lists and a fact's Mine, whichever made the change.
  - Opening the dialog reads the item afresh, by the read its page already uses. Nothing is handed over until that says it may be shared. If it may not, the dialog closes, says it is private, and drops any file it holds; a fetch that ends later cannot bring it back. The tap itself never waits: the check runs while the dialog is open.
  A change made in another tab after the dialog has checked is not seen; that window is accepted, and no polling is added.
- **A hand-off the phone refuses** is told apart from one the member dismissed: it says "The picture couldn't be shared.", leaves the links working, offers Download to whoever may have it, and records nothing.
- **After the trial.** If either picture fails to reach Instagram's composer, increment 2 adds one line at Share the picture: "Instagram won't take it from here. Download it, then add it in the app.", with Download beside it on phones. Someone who may not download (Q2, answer 2) sees the first sentence alone. The trial also tries that route on his phone, so the line is known to be true. If both arrive, nothing is added.

## Admin/User UX Impact

- **Words.** "Send the link", "Share the picture", "Copy link", "Download", "More options"; fetching: "Getting the picture…"; failed: "The picture didn't load. Try again."
- **Order** is the reading order and the keyboard's. The phone's two choices are the largest.
- **Private tiles** lose Share from the corner and the menu. Make public in the menu, and the item's page, remain the way to share it.
- **Help and docs:** `facts.md`, `making-memes.md`, `overhypes.md`, Manual chapter 7, and `public-site-and-sharing.md`, whose account of two separate dialogs, `mailto:` and uncounted opens is already out of date.
- Admin screens: none.

## Security, Permissions, and Validation

No route, permission or validation changes. The picture comes from the address the page already reads, under the viewer's own rights. Download in Share serves nothing that address does not serve today.

## Testing Plan

- **Locked acceptance tests**, one or more per item, in a real browser with its sheet replaced by a recorder at the browser's own boundary: what reaches it is the evidence. The file is opened and compared with the picture served, and carries no link or words. Devices: iPhone, iPad posing as a Mac, Android, computer; each with and without a sheet, and with a sheet that refuses files. PI-3 holds the picture back, then fails it, then lets it through. PI-4 covers both kinds, on Library and on a fact's Mine. PI-4 also makes an item private on its page and goes back to a Library still holding the old list, and takes the right to share away while the file is being fetched. MNC-2 and MNC-4 take the link that was handed over, open it in a browser new to the site, and ask for it as a preview reader does, through the routing and page shell that serve one today. The existing preview suites run unchanged. A refused hand-off is exercised beside a dismissed one. MNC-3 dismisses the sheet, and leaves one unanswered and taps again. Buttons are found by what they do, not by words the trial may change.
- **Unit:** the one decision over device, sheet, file support, kind and viewer; the picture's fetching states.
- **Existing tests** that press a network button or Share on a phone move to the new list with the same reach; the private-tile assertions change to the new rule.
- **UAT, David:** the trial (increment 1), then how the finished list reads on his iPhone and a computer. Whether Instagram takes the file is the one thing no machine lane can show.
- Runners as in `docs/tests/TESTING.md`.

## Implementation Steps

0. **Acceptance PR:** this plan, its manifest and the locked tests.
1. **Increment 1:** the phone's list for memes and Overhypes, the picture hand-off, private tiles. Then David's trial.
2. **Increment 2:** the fact's phone list, the computer's list, browsers with no sheet, Download for whoever may share, the trial's outcome.

## Risks and Mitigations

- **Instagram may refuse the file.** The trial comes before the rest, and both outcomes are agreed.
- **Between the increments** a phone shows the new list for memes and the old one for facts. Pre-launch, and on the dev site only.
- **A large picture on a slow connection.** The button says it is fetching and every other choice works meanwhile.

## Questions for David

- **Q2:** as in the Summary. Astra and Claude both recommend 1. Under answer 2, PI-8 becomes "Download in Share is the maker's alone"; PI-3's fallback and the trial's line follow it, so a visitor whose browser cannot share a picture file is offered the link only.

## Definition of Done

- Every item is `required` and passes; none is `pending`.
- David's trial is recorded with what Instagram did for a meme and for an Overhype, and the outcome it chose is built.
- Help, the Manual and `public-site-and-sharing.md` describe the list as it is.
