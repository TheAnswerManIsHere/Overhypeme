# One builder: every making path ends in a finished Overhype

Acceptance lock: required

Workstream: #2295

## Summary for David

*Increments 1 to 6 are built. Increment 7 (Issue #2377) was added on 2026-12-25; its summary comes first, and the earlier summaries follow it unchanged. Where they differ, the newest is what stands.*

### Increment 7

1. **Problem.** The caption opens over the member's face and over the speech bubble that tells the joke.
2. **What you get.**
   - When an AI Image finishes drawing, an AI looks at it once and notes where the heads and speech bubbles are: positions only, never who anyone is.
   - The caption opens in the clearest space, at its usual size where that fits, and smaller only to come clear (never under 60% of its usual size). Your face comes first, then the bubble, then anyone else's face.
   - The sliders work as they do now. Once you change the size or a position, your settings stay; only the rules that keep words inside the picture and apart still apply.
3. **How well it works.** Tried on 8 real pictures with 3 captions each and judged by eye: your face and every bubble came clear all 24 times. An ordinary fact kept its usual size, or close to it, on 7 of the 8. Very long facts shrank to between 60% and 80%. It can still miss a head or pick the wrong person as you; the sliders are the way to fix that. It does not look for signs, sashes or other parts of a joke.
4. **What it leaves out.** Your own photos are not looked at. AI Images already drawn open as they do today.
5. **Costs.** The looks tried cost $0.0002 to $0.0009 each. It adds at most 10 seconds to a drawing, mostly while the picture is being saved anyway. If the look fails, the picture still arrives and its caption opens where it does today.
6. **Answered by David (2026-12-25).** Q8: 1. When a long caption would cover a face or a bubble, it may start as small as 60% of its usual size, so more pictures come clear; very long captions can be noticeably smaller on a phone, and the size slider is in view.
7. **Why this one needs your approval.** It adds two columns to the database, finished AI Images go to one more company (OpenAI). *(Approved by David, 2026-12-25: "Approved".)*
8. **How you'll check it.** Draw an AI Image with a speech bubble, open the caption on your phone, and judge whether the words are readable and the joke is easier to see.
9. **Answered on my recommendation.**
   - Who looks? OpenAI's small model, which the site already uses for small checks. It means a finished AI Image also goes to OpenAI, so the privacy page says so.
   - Can a picture ever be looked at twice? No. If the site is interrupted after asking and before saving, that picture opens its caption where it does today.
   - What if a very long fact cannot avoid everything? It covers other people first, then the bubble, and the member's face last.
### Increment 6

1. **Problem.** The first screen opens with an explanation nobody reads and a choice between a paid AI Image and a free old-style photo, when the AI Image is the product.
2. **What you get.**
   - "How it works" and "Pick your picture" are gone. Under the pinned fact, the form starts with "Who are we Overhyping?".
   - "Fact Visual Interpretations" becomes "Fact Visualizations".
   - "Overhype me" always means an AI Image. The free photo is not mentioned until the end.
   - At "Make it", someone with no Hy sees Buy Hypium first, then a quieter "Make an Overhype on your own photo, free". It opens the photo builder with the photo, person and layout they had already chosen.
3. **What it leaves out.** Any change to what an AI Image costs, or to the photo builder beyond losing the same two sections.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - Does someone who has Hy see the free option? No, by your words: it is for someone who doesn't have any.
   - Where does a fact with only one visual show it, now the example at the top is gone? Under "Fact Visualizations", as a card like any other. *(David, 2026-12-25: "Facts should show all the visualizations that are available. Let the user pick.")* Every visualization the fact has is a card to pick, whether it has one, two or three.
   - What about a fact AI can't draw yet, or an account AI drawing refuses? They still get the own-photo way, with the reason.
   - Where do "usually takes about 45 seconds" and "kept in your Library, private to you" go? One line at "Make it", where the Hy is spent.
   - What if they already have an unfinished Overhype on their own photo for that fact? The end of the form offers "Continue your unfinished photo Overhype", with everything as they left it, whether or not they have Hy now. If they have no Hy and have chosen a different photo or details, they can also use those for a new free one.
   - Does "Make your own" on somebody's photo Overhype change? No. It still opens the photo builder, as you settled before; "Overhype me" is the one that always means AI.
6. **How you'll check it.** Hand the phone to someone who has never seen it, press "Overhype me", and see whether they get to "Make it" without asking anything.
7. **Costs and risks that are yours.**
   - Someone with no Hy can fill in the form before noticing it costs one. The pinned button says "1 Hy" from the start, but few will take it in.
   - A friend's photo uploaded on this form comes along to the free Overhype, with no second upload (David, 2026-12-25: "Newly uploaded photo of a friend DOES NOT need to be uploaded again. That's annoying. Never make the user suffer."). It is still never kept with the member's photos, and still deleted within a day; the finished Overhype keeps its own picture. The Privacy Policy, the Terms and the help say so.

### Increment 5

1. **Problem.** The first screen offers a paid picture, a free photo and then a free list of old pictures, explains itself only further down in words that no longer match, and loses the joke as soon as it scrolls.
2. **What you get.**
   - The fact's text stays pinned at the top while the form scrolls.
   - "How it works" comes first, above "Pick your picture", in new words (below).
   - Two choices only: an AI Image, or your own photo. The list of AI Images you already have is gone from this screen.
   - To use one you already have: Library, tap the AI Image, "Turn this into an Overhype". That works today and stays free.
3. **The new words.**
   - Pick your picture: AI draws this fact for you (1 Hy), or use your own photo (free). When your free AI Image is waiting, it says so instead of the price.
   - Add the words: the fact goes on your picture, and you can adjust how it looks.
   - Share it: save your Overhype, and share it when it's public.
   - Under them, on the AI choice: "An AI Image usually takes about 45 seconds. It's kept in your Library, private to you." The time is the one measured for the look chosen, and is left out where there is none, as today.
4. **What it leaves out.** The Library itself does not change.
5. **Questions for David.** None.
6. **Answered on my recommendation.**
   - Does "My own photo" show "How it works" too? Yes, the same three lines in the same place, so the explanation does not vanish when you switch. Its fact text already stays in view, on the preview.
   - What about a fact AI can't draw yet? The list goes from there too, and "How it works" offers only your own photo. The Library is the one way back to an old AI Image.
   - What if a fact is too long to stay readable above the form? Its beginning stays pinned and ends in an ellipsis (your 2026-12-25 answer). Ordinary facts stay whole.
7. **How you'll check it.** Open "Overhype me" on a fact, scroll, and see whether the screen explains itself.
8. **Costs and risks that are yours.** Someone who drew an AI Image and left can pay for a second one without being reminded of the first. The Library is where they find it.

### Increment 4

1. **Problem.** After an AI Image is drawn, the caption screen asks again for the picture, the person and the layout, which were all just chosen, and hides the text controls it exists for.
2. **What you get.**
   - After an AI Image is drawn, the caption screen is about the words: where they split, their size and where they sit, open from the start. "Advanced options" stays folded.
   - It no longer asks for the picture, who it is about or the layout.
   - Tapping a visual interpretation picks it, with no second screen.
   - On your own photo, the photo picker comes before the layout.
3. **What it leaves out.** The text controls on the own-photo screen stay folded, below the choices only that screen asks.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - Do Public or Private and the watermark stay on the caption screen? Yes: public or private is asked nowhere else.
   - How does someone change the picture from there? Close, then "Overhype me" again, where the AI Images they already have are offered free.
   - What does "My own photo" open for someone with an unfinished AI Image? Their photo, never the AI Image. The unfinished caption is kept, and choosing that AI Image again opens it as they left it.
   - What if a pet's or friend's name holds something a finished Overhype can't carry, such as an emoji? The drawing form doesn't take it as it is typed, before the Hy is spent, as every other name field already does by your 2026-11-02 rule ("simply don't allow the bad behavior"). No picture drawn so far has such a name (0 of 60 on the dev site, 0 of 5 in production).
   - What stands in for the larger view when an interpretation has no example picture? Its one-line description, on the card.
6. **How you'll check it.** Draw an AI Image and look at the caption screen; tap between two interpretations; open the builder on your own photo.
7. **Costs and risks that are yours.** A friend's name mistyped before drawing can no longer be corrected on the caption screen, so putting it right means drawing again for 1 Hy. It follows from not asking who it is about.

### Increments 1 to 3

1. **Problem.** A fact offers two parallel buttons, "Overhype me" and "Make a meme", and members cannot tell the two results apart. A paid AI picture lands on a page whose orange button says Share, although the bare picture carries no joke once it leaves the site.
2. **What you get.**
   - One orange "Overhype me" button on every fact card and on the fact's own page.
   - One builder. Its first step asks where the picture comes from: an AI Image for 1 Hy (the first one free, as today), already selected and showing the fact's example, or your own photo for free.
   - A drawn AI Image plays its reveal, then opens the caption step with the caption, shape and name already set and adjustable.
   - Public or private is asked once, for the finished Overhype, which starts public as today.
   - The orange button saves and opens the Overhype's page with the share window up. A private one opens with "Make it public to share".
   - The orange button stays in view in the builder, on the fact page and on both item pages. On an AI Image's page its maker's orange button is "Turn this into an Overhype".
   - An AI Image that has been made into an Overhype no longer shows on its maker's public page or in search. Its own link still opens.
   - These screens say "Overhype" and "AI Image", never "meme".
3. **What it leaves out.** The Library's reshaping and the word "meme" on every other screen (the other session), pinning on the remaining screens, and tile shapes.
4. **Questions for David.**
   - **Q6: When someone has drawn an AI Image but not yet saved an Overhype, who can see the picture?**
     1. Only its maker. A new AI Image starts private for everyone, free members included. Saving a public Overhype does not publish the picture under it. The maker can publish the picture itself from its page or the Library; making it private again after that still takes Legendary, and so does making the finished Overhype private.
     2. As today: public unless a Legendary member chose private before drawing, and a later "private" on the Overhype does not take the picture back.

     Recommendation: 1. Astra recommends 1 as well. It follows from treating the picture as an ingredient, and nothing is published before the member has finished. It changes part of the 2026-11-28 decision and gives free members a private picture, which until now was a Legendary benefit.
5. **Answered on my recommendation.**
   - Does "off the public page" (Q3: 1) include search? Yes: it means the picture is not discoverable, while its link still opens.
   - Does a used AI Image come back into public view if its Overhype is later deleted or made private? No.
   - What happens to the old meme-builder address? It opens the one builder on the photo choice.
6. **How you'll check it.** From a fact, make an Overhype each way and reach the share window; leave after drawing and finish later from the Library without paying again; look at your public page as a visitor.
7. **Costs and risks that are yours.** Earlier agreed requirements are retired by Q2, Q3 and Q5: that the fact page shows a separate "Make a meme" button, that signed-out visitors are offered both buttons, and that a finished drawing opens the picture's own page; and, only if you answer Q6: 1, that the drawing step asks public or private. Their locked tests are amended as each increment replaces them. No paid run reaches a stop. Q6: 1 is hard to take back for pictures drawn under it only in the sense that members will expect them to stay private.

## Problem

The fact card and the fact page present "Overhype me" and "Make a meme" as two alternatives. They are not alternatives: both end in a picture with the fact's caption on it, and differ only in where the picture comes from. A finished drawing lands on `/o/:slug`, where the maker's primary action is Share and the step to a captioned result is a secondary outline button, so the product's one loud signal points at sharing the less shareable thing. David, 2026-12-24: "the image of someone doing a fact without the text is going to be useless 99% of the time".

## Direction

Serves the product strategy's loop, personalize → render → share ([`product-strategy.md`](../ai-context/product-strategy.md)). This increment makes true that every making path ends in a finished Overhype, and that the primary button on each screen of the path is the next step toward sharing one.

## Product Intent

Vocabulary in these items: an **Overhype** is the finished thing, a picture with the fact's caption (stored in `memes`); an **AI Image** is the bare AI picture (stored as a `user_ai_images` row of `image_type = 'member_picture'`).

- PI-1 [increment 1]: when a member watches an AI Image finish drawing, after its reveal the caption step opens on that picture, with the caption (the fact's wording, the name and pronouns it was drawn with), the picture's own shape, the watermark default and the public default already set. The caption's split, size, position and style, the watermark and the audience are adjustable there under the existing entitlements; the picture, its shape and who it is about are not asked again (amended by increment 4; until then the name and shape were adjustable there too).
- PI-2 [increment 1]: saving a public Overhype lands on its page with the share window open, once; a reload or a later visit does not reopen it. The window opens only after the page's own read of the item confirms it is public.
- PI-3 [increment 1]: the making path asks public or private once, for the finished Overhype, in the caption step. The drawing step asks nothing about audience.
- PI-4 [increment 1]: a member who leaves after the AI Image is drawn finds it in their Library, and finishing an Overhype from it later costs no further Hy.
- PI-5 [increment 2]: the builder's first step is the picture source: an AI Image (showing its price, 1 Hy) or the member's own photo (showing that it is free). It opens with the AI Image selected and the fact's gag example as its preview. Both sources lead to the caption step on the picture chosen; what only a photo still needs (the photo, who it is about, the layout) is asked there for a photo alone (amended by increment 4). *Increment 6 replaces the first step and its preview with PI-25 to PI-27; both sources still lead to the caption step.*
- PI-6 [increment 2]: a fact card and the fact's own page each carry one primary "Overhype me" button into the builder, and no "Make a meme" button.
- PI-7 [increment 2]: the old meme-builder address opens the one builder with the member's own photo selected (since increment 6, on the photo builder, which shows no choice of source).
- PI-8 [increment 3]: the primary button stays in view while the page scrolls on the fact page, the Overhype page and the AI Image page, on a phone and on a wide screen.
- PI-9 [increment 3]: on an AI Image's page its maker's primary button is "Turn this into an Overhype". The quiet step under it is Share when the picture is public and "Make it public to share" when it is private. A retained picture keeps today's restrictions.
- PI-10 [increment 3]: once an Overhype has been saved from an AI Image, that AI Image is absent from its maker's public page, from the counts and reactions shown there, and from search; its maker still finds it in their Library. This stays true after that Overhype is made private or deleted.
- PI-11 [increment 1]: a newly drawn AI Image is visible only to its maker (and to admins, as any private item is) until the maker makes it public from its page or the Library. Saving a public Overhype from it does not make it public. This item is the design under Q6: 1.
- PI-12 [increment 1]: the builder's product-written words, its dialogs and accessible names included, say "Overhype" for the finished thing and "AI Image" for the bare picture, and never "meme"; and the visibility help (`docs/manual/help/overhypes.md` and the page that shows it) states a new AI Image's audience as Q6 settles it.
- PI-13 [increment 2]: the same on the fact card and the whole fact page (its actions, gallery headings, empty states and privacy guidance).
- PI-14 [increment 3]: the same on the Overhype page and the AI Image page, the share window they open, and the visibility help they link to, in the new words.
- PI-15 [increment 4]: in the builder on the member's own photo, the photo picker comes first (until increment 6, directly after the choice of source), above who the Overhype is about and above the layout.
- PI-16 [increment 4]: pressing a visual interpretation selects it at once, and nothing opens over the page. One with no example picture shows its description on its card.
- PI-17 [increment 4]: the caption step on an AI Image asks for no picture, no person and no layout: it shows no source choice, no other AI Images and no offer to draw another. The Overhype takes the shape the picture was drawn in and the name and pronouns it was drawn with. Those stay as drawn whatever the member's profile says later. One with no recorded name takes the member's own, as today.
- PI-18 [increment 4]: on that step the text controls (the split, the size, the top and bottom positions) are in view without pressing anything to open them, and Advanced options starts closed.
- PI-19 [increment 4]: the photo builder opens on the member's photo even when an AI Image of that fact is unfinished in the caption step, a fact with nothing to draw included. The unfinished caption is kept: choosing that AI Image again, from its own page (which the Library opens), opens it as it was left. An AI Image never opens with another picture's work (amended by increment 5; until then the drawing form listed them too).
- PI-20 [increment 4]: on the drawing form, a pet's or friend's name takes no character a finished Overhype could not carry, and says so as it is typed.
- PI-21 [increment 5]: on the drawing form the fact's text, with the name chosen, stays pinned under the top row while the form scrolls. It is shown whole wherever it fits at a readable size (never under 14 px). Where that would leave too little room, its beginning stays pinned and ends in an ellipsis; a screen reader still gets the whole text. The top row, the pinned fact and the button leave at least half of a 320 × 568 screen to the form, and no control scrolled or tabbed to is hidden under them.
- PI-22 [increment 5]: (replaced by PI-25 in increment 6) "How it works" is the first thing after the fact on the builder's first screen, above the choice of picture, with either choice selected.
- PI-23 [increment 5]: (replaced by PI-29 in increment 6) "How it works" says, in order: pick an AI Image at its price for this member or their own photo free, add the words, share the finished Overhype. Both choices give the same price, the free first one included, and nothing is said of a free one until that is known. Where AI cannot draw the fact it offers the member's own photo alone. On the AI choice it also says that an AI Image is kept in the Library, private to its maker, and how long one usually takes where that is measured.
- PI-24 [increment 5]: the builder's first screen lists none of the AI Images the member already has, a fact with nothing to draw included.
- PI-25 [increment 6]: on the drawing form the first step after the fact is "Who are we Overhyping?". The form has no "How it works", no choice of picture source and no example above that step. Rows for the member's drawings under way still show, above it, only while there are any.
- PI-26 [increment 6]: the gag step is called "Fact Visualizations" and its cards "Visualization 1", "Visualization 2". Every gag the fact offers is a card to pick, however many there are; a fact's only one is a card too, already picked. A card with no example picture shows its description.
- PI-27 [increment 6]: the drawing form offers a new Overhype on the member's own photo only at "Make it", only once the server has said the member has no Hy and no free AI Image, below the offer to get Hypium and quieter than it, and says it is free. A member who can pay, whose Hypium is on its way, or whose balance is not yet known is not offered it. A member the server refuses for having no Hy when they press Make it is shown the same offer. Where AI drawing is refused to this account, when the form loads, while a photo is checked or when Make it is pressed, or the form's choices cannot be loaded, it is offered beside that message. A request nobody answered is not a refusal.
- PI-28 [increment 6]: taking that offer opens the photo builder with what was chosen on the form: a photo from the member's own photos, who it is about with their name and pronouns (a pet's included), and the layout, also in a browser that keeps nothing. It costs nothing and draws nothing. A friend's photo uploaded on the form comes along too, with no second upload and no second confirmation: it is shown as the chosen photo and an Overhype is saved on it. It is still never listed among the member's photos, and is deleted when it would have been. Where it can no longer be used, the builder asks for a photo without picking one in its place. The browser's Back returns to the form as it was left, where the browser keeps unfinished work. Where the member already has an unfinished photo Overhype of that fact, "Make it" also offers to continue it, whatever their balance, with every choice as it was left. Where they qualify for the free offer and have chosen a different photo or different details, they can start with those choices without replacing the unfinished one. Where the two would open the same work, one action is enough.
- PI-29 [increment 6]: at "Make it" the form says what this AI Image costs this member, the free first one included, that it is kept in the Library, private to them, and how long one usually takes where that is measured. Nothing is said of a free one until that is known.
- PI-30 [increment 6]: the photo builder shows no "How it works" and no choice of source, and starts with the photo picker. On a fact with nothing to draw it says why there is no AI Image.
- PI-31 [increment 7]: on an AI Image whose heads and bubbles are known, the caption step opens with the caption clear of the star's head and of every speech or thought bubble, as recorded, wherever some placement at 60% of its usual size or above allows it. The usual size is the one today's drawing would use for this caption, style and shape. It is kept where it fits, and otherwise the largest size that comes clear is used. The Overhype saved without touching anything is the one shown, however soon the button is pressed.
- PI-32 [increment 7]: where not everything can be avoided, the star's head is kept clear before a bubble, and a bubble before anybody else's head.
- PI-33 [increment 7]: until the member changes the caption's size or a position, it is placed afresh when its words, split or style change. The first such change keeps all three settings, the member's included, and from then on the automatic placement never replaces them, through a reload and into the saved Overhype. Today's rules still fit the words inside the picture, clear of "Made with AI" and of each other, and the controls show what is drawn and can reach it.
- PI-34 [increment 7]: a newly drawn AI Image is sent for a look at most once, before it is delivered, a recovered drawing included, and only positions are kept: a box and one of three kinds (the star's head, another head, a bubble) for each. Only its maker's own read returns them.

## Must Not Change

- MNC-1 [increment 1]: an AI Image costs 1 Hy, charged and refunded exactly as today, the first free credit included; an Overhype on the member's own photo costs nothing.
- MNC-2 [increment 1]: the drawing step's consent, eligibility and friend-photo protections, and a Someone Else Overhype staying out of search engines.
- MNC-3 [increment 1]: the watermark rules, and who may remove it.
- MNC-4 [increment 1]: a failed, withheld or unavailable AI Image never becomes an editable background, and never opens the caption step.
- MNC-5 [increment 1]: the reveal and Continue's countdown play as today; only where Continue leads changes.
- MNC-6 [increment 1]: existing `/o/:slug` and `/m/:slug` links open for the same people as today, an AI Image hidden by PI-10 included.
- MNC-7 [increment 1]: the Legendary return of an AI Image, and Download and Delete on its page.
- MNC-8 [increment 2]: a fact with nothing to draw yet, a member with no Hy, and a member whom a check specific to AI drawing refuses can each still make an Overhype from their own photo. An account-wide restriction (the verified-account gate on saving and uploading) applies to the photo route as it does today.
- MNC-9 [increment 2]: every way into the making path that exists today still arrives with its context: a named gag, Someone Else, a followed attempt from a Library tile, the return from sign-up, the return from a purchase, an unfinished draft, the fact page's Mine shortcut.
- MNC-10 [increment 3]: what a visitor or a signed-out reader is offered on an item page ("Make your own", then Share), the private and retained cases, and Report.
- MNC-11 [increment 1]: the builder's primary button stays pinned in view through every step, with the line that explains a disabled button beside it.
- MNC-12 [increment 1]: saving a private Overhype lands on its page with "Make it public to share" as the primary action and no share window.
- MNC-13 [increment 4]: leaving the caption step on an AI Image, for Pricing or by a reload, and coming back restores that picture with every change made to its text, its audience and its watermark.
- MNC-14 [increment 4]: the builder on the member's own photo still asks who it is about and for the layout, and saves what was chosen.
- MNC-15 [increment 5]: from the Library, a member opens an AI Image they already have and turns it into an Overhype for no Hy, one whose fact has nothing left to draw included.
- MNC-16 [increment 7]: an AI Image arrives, costs and is refunded exactly as before when the look fails, is slow, is paused or finds nothing, and its caption then opens where it does today. So does the caption on an AI Image drawn before this increment, and on the member's own photo, which is never looked at.
- MNC-17 [increment 7]: an unfinished caption kept before this increment opens with whatever the member had set, a size alone or positions alone included.

## Settled Decisions

- **Q2: 2** (David, 2026-12-24): a finished AI Image lands in the builder with defaults ready and adjustable; not on a ready-made Overhype, and not on its own page.
- **Q3: 1** (David, 2026-12-24): the bare AI Image leaves the public page once an Overhype is made from it. This reverses part of the 2026-11-28 decision (an Overhype, now AI Image, is public like a meme); `decisions.md` records it with the first increment.
- **Q5: 1** (David, 2026-12-24): one orange button per fact card and on the fact's own page (the agreed scope, item 5). It retires the earlier locked requirements that the fact page shows a separate "Make a meme" button and that a signed-out visitor is offered both.
- **Vocabulary** (David, 2026-12-24): members stop seeing "meme"; the finished thing is an Overhype (an Overhype Photo here; Overhype Reels are video, after launch); the bare picture is an "AI Image" (his "AI Images or something like that"). This reverses the 2026-11-28 line that member-facing copy never says "AI picture". The Library and the rest of the site are the other session's workstream; the glossary entry is theirs, and this plan's first increment must not merge before the glossary carries the two senses.
- **A private item is never shared** (David, 2026-12-24, the sharing decision): PI-2's private branch follows it and asks nothing new.
- **The first step opens on the AI Image** (Claude, reported to David 2026-12-24, not objected to): the paid choice is not left to compete unselected with a free one.
- **Stored names and addresses do not change**: `memes`, `user_ai_images`, `/m/`, `/o/` and the API's field names keep their words. The vocabulary is member-facing copy only. A rename of stored names would be a migration with no user-visible gain.
- **"Has been made into an Overhype" is a durable fact on the AI Image's row, not a lookup of surviving memes.** `contentPurger` removes a deleted meme's row, so a rule that reads `memes.image_source` alone would bring the picture back into public view (PI-10's last sentence). The fact is written in the same transaction that saves an Overhype whose source is that AI Image, and backfilled once from existing `memes.image_source` rows, deleted-but-unpurged ones included.
- **Public discovery and open-by-link stay two questions.** PI-10 changes only the listing rule the creator page, its counts and search share; `itemAccess` (who may open `/o/:slug`) is untouched (MNC-6).
- **Affected-surface inventory.** Class: every member-facing entry into either making address. Oracle, run at this revision: `git grep -n -E 'makingHref\(|makingPath\(|use-make|make\("(meme|overhype)"' -- artifacts/overhype-me/src ':!*.test.*'`; its hit list is the set PI-6, PI-7 and MNC-9 are drawn from, and increment 2's PR re-runs it and accounts for each hit. Class: every listing that shows other people an AI Image. Oracle: `git grep -n -E "overhypeListable|publiclyListable" -- artifacts/api-server/src ':!*.test.*'`; at this revision `overhypeListable()` (`lib/creators.ts`) serves the creator page's tiles, counts and reactions and global search, and `publiclyListable()` also serves Fact of the Day's picture and the activity feed. Increment 3's PR accounts for each hit.
- **Now / next / never.** Now: PI-1 to PI-34. Next: pinning on the remaining screens, tile shapes and a "made from" inset. Never: nothing named.
- **Ceremony tier.** Production-phase product feature: full loop, acceptance lock, UAT. Increment 1 and increment 3 touch who can see an item and add a column, so each takes the migration review and is written at the Opus tier.

- **Increment 4 replaces part of PI-1 and PI-5** (David, 2026-12-25, Issue #2353: "Don't ask to pick the picture at this point... Don't ask who were Overhyping... Don't ask for the layout again... This screen should only be for adjusting the text"). It also replaces the larger view of an interpretation that `PLAN_MAKING_PAGES.md` PI-12 agreed: "Just tap to select and that's it." The example's EXAMPLE band and the side-by-side cards of that item stand.
- **Increment 4's affected surface.** Class: every place that puts an AI Image under the caption step. Oracle, run at 8171cfd5b: `git grep -n -E 'captionPath\(|kind: "ai-picture"|setAiPicture\(' -- artifacts/overhype-me/src ':!*.test.*'`. Its product hits are the finished drawing and the drawing page's own list, and the AI Image page's button (all by `captionPath`), a restored draft, and `Step2Image`'s own two: the source toggle, and the list a fact with nothing to draw shows on the photo screen.

- **Increment 5 replaces part of PI-19** (David, 2026-12-25, Issue #2376: "I would not show the use one you already have section with existing AI images because that's confusing... go to your library, find an AI image, and overhype it from there"). It also replaces the "How it works" words and place of `PLAN_OVERHYPE_GUIDANCE.md`; that plan's rule that a time is said only when measured stands.
- **Increment 5's affected surface.** Class: every place that lists the member's AI Images inside the builder. Oracle, run at 25d09c0f9: `git grep -n 'AiPictureSelector' -- artifacts/overhype-me/src ':!*.test.*'`. Two uses: the drawing form (`AiPictureFlow`) and the photo builder of a fact with nothing to draw (`Step2Image`). Both go, and the component, its read and its cache key go with them where nothing else uses them.

- **A fact too long to pin whole shows its beginning and an ellipsis** (David, 2026-12-25: "just show the beginning of the fact with an ellipsis to show there's more. The reason it's pinned is so you don't forget which fact you're Overhyping"). It gets no control to open the rest. The site accepts 2,000 characters, which cannot be both whole and readable above half a phone screen; the longest of the 34 facts read on the dev site is 119.
- **How the pinned fact fits the page.** It is a measured sticky part of `MakingShell`, directly under the top row, and its height joins the document's one scroll padding as the other locked parts' do. It is pinned only while the drawing form is showing: progress, the reveal and Continue keep their layout (MNC-5, MNC-11), and so does the photo builder, whose preview already holds the fact in view.
- **The explanation names nobody who can be drawn** (Astra, second assessment): Someone Else is offered only where the server allows it, and "Who's in it?" below already says who can. It stays short enough that the example is still in view on opening (PI-5's locked check).
- **Increment 6 replaces PI-5's first step, PI-22, PI-23 and the preselected AI choice** (David, 2026-12-25, Issue #2384: "that step shouldn't really exist... Get rid of the "How it works" and "Pick your picture" sections and start with "Who are we Overhyping?"... if the user doesn't have any, we can offer to make an image using their raw photo"). The protection PI-23 held, that the price shown is this member's own, moves to PI-29.
- **Increment 6's affected surface.** Class: every place that offers the member's own photo as a picture source, and every link that opens the photo builder. Oracles, run at a048c950a: `git grep -n -E '<(PictureSource|HowItWorks)' -- artifacts/overhype-me/src ':!*.test.*'` (two files, `AiPictureFlow` and `Step2Image`; both components go), and `git grep -n -E 'makingHref\(|makingPath\(|makeYourOwnKind\(' -- artifacts/overhype-me/src ':!*.test.*'`. The links that remain to the photo builder: a fact with nothing to draw, the new offer, a failed drawing's "Use my own photo", "Make your own" on somebody's photo Overhype (`PLAN_PHASE6_THE_LOOP.md` Q3: 3 and `PLAN_ITEM_PAGES.md` Q4: 1 stand), and the address itself.
- **A friend's new photo may back an Overhype (David, 2026-12-25), and stays a friend's photo.** `userOwnsUpload` still refuses it, so nothing else changes for it: it is not listed, enlarged, made a profile photo or drawn as the member. The one new door is saving an Overhype (`createOverhypeRecord`): the saver's own friend photo, live, unrestricted and still open, is admitted by `admitFriendPhoto`, the conditional stamp an AI Image already uses, which also holds its cleanup while the save reads it. The Overhype is baked into its own file before its row exists, so deleting the photo afterwards changes nothing on it. The permission the member already gave when uploading it is recorded against that photo and reads "for this one Overhype", so it is not asked again. An Overhype made from a friend's photo is kept out of search engines, as one made from an AI Image of someone else is.
- **Drawings under way are not the list.** The status rows of the member's other drawings, with their Show action, stay on the drawing form, after "How it works". Only the picker of finished AI Images goes.

- **Q7: 1, Q8: 1** (David, 2026-12-25, Issue #2377: "By default, the text covers David's face and the speech bubble. Can we have the AI automatically detect where those are and adjust the text to not cover them by default?"): AI Images only, looked at once when the drawing finishes, positions only; his photos are not scanned. The 2026-12-09 decision that ruled out face detection was about the cut-out on example pictures and stands for it.
- **One look by the utility model, not a detection service** (measured 2026-12-25, Issue #2377). On 11 example pictures the small model the site already uses found every large head, four cats included, and all 7 bubbles, inventing none, for $0.0002 to $0.0009. `sam-3` finds them as well but costs $0.005 a question, needs two, and cannot say whose head is the star's. Its boxes are up to about 6% of the picture out, so the placement keeps a margin round each; whether 2% is enough is judged again on the fresh drawings before merge.
- **The star is told by the scene, never by likeness.** Shown the picture alone, a dearer model picked the wrong person in 2 of 8. Given the interpretation's own description with the star called THE STAR, both models were right on the 3 tried. The look is therefore sent the picture and that description, and never a name, a reference photo or a question about who anyone is. The description is the reviewed one of the content the drawing froze when it was admitted, never of whatever the interpretation says by the time it finishes; with none, the frozen scene itself, its name tokens replaced the same way. Where there is neither, or the answer marks no star, the largest head is taken as the star's, which can be the wrong person (on 418 the dad's head is the larger).
- **The rule was tried before it was planned.** On 8 pictures, with captions of 13, 17 and 38 words, the star's head and every bubble came clear in 24 of 24, judged by eye on the drawn results, not on the boxes alone. The 13- and 17-word captions kept 91% or more of their size on 7 pictures and 73% at the least on the eighth; the 38-word one kept 60% to 80%. Searching took 20 to 135 ms in Node.
- **Placement is a starting value, not a new way to draw.** The saved recipe carries plain numbers for the size and both positions, as one a member adjusted does. The drawing routine and every stored Overhype are untouched, and the server needs no positions to draw.

## Source-of-Truth Analysis

- **Whether to offer the free photo (increment 6)** is the same answer that shows the offer to buy: the picture options' `credits` and `nextIsFree` and the purchase still arriving, already one value in the form (`canAfford`, `arriving`). No second balance check is written.
- **What the free way carries (increment 6)** is read from the form's own state when the button is pressed, and given to the photo builder once as its opening choices. It travels with that one navigation (its history entry), marked with the account and fact, and is removed from it as the builder opens, so it needs none of the browser's storage and a reload opens the work as it was left; a direct visit, another account or fact, or a caption opened on an AI Image never receives it.
- **Whether there is unfinished photo work (increment 6)** is `makingDrafts`' own answer for the kind `overhype`, narrowed to photo work the way the photo builder already narrows it (PI-19). A new start from the form is a draft of its own, so finishing one leaves the other.
- **Where the heads and bubbles are (increment 7)**: the AI Image's own row, written once in the delivery transaction and never worked out in the browser. Null means nobody looked or the look failed; an empty list means nothing was found. Both open the caption as today.
- **Where the caption opens (increment 7)**: one function in the shared drawing module, beside `captionLayout` and measured with it. The preview, the sliders and the save all take its answer, so they cannot disagree. The draft keeps only what the member set, so an untouched caption is placed afresh on each visit.

- **The AI price on both choices (increment 5)** is the picture options' own answer (`nextIsFree`, `routes/memberPictures.ts`), read by the explanation and the choice alike, never worked out from a balance or a membership. The photo choice can be opened directly, so it reads the answer itself; a read that is slow or fails never holds up choosing or saving a photo.


- **Who the Overhype is about, on an AI Image**: the name and pronouns the picture was drawn with, read from its record on the server (`drawnAs`) every time the caption step opens, and used for both the preview and the save. Nothing about it is kept in the draft, and the account's current name is never read for it except where the picture recorded none. Its shape is read the same way.
- **Which picture the caption step is on**: its address, `/facts/:id/meme?picture=<slug>`, which now stays there. The plain address is the photo builder.

- **Who may see an AI Image by link**: `itemAccess` in `lib/memeVisibility.ts`, unchanged.
- **Whether an AI Image is publicly listed**: `overhypeListable()`, shared by the creator page (tiles, counts, reactions received) and global search. PI-10 adds one condition to it; no second listing rule is written beside it. The broader `publiclyListable()` is not changed: it also picks the recipient's own picture for the Fact of the Day email (the 2026-12-10 decision), which Q3 does not touch.
- **Whether an AI Image has been used**: the new durable fact on its row. `memes.image_source` stays the record of which picture an Overhype is built on and is not read to answer this question after the backfill.
- **The audience of a new AI Image**: the attempt's `memberIsPublic`, stored when the drawing request is admitted and applied at settlement. Under Q6: 1 admission stores private for every new request, whatever it asks; settlement keeps reading the stored value.
- **The primary action of an item page**: `itemActions`, the one decision both pages render. PI-9 changes its matrix; no page decides for itself.

## Proposed Design

**One address, two sources.** The builder has one address per fact. The picture-source step is the existing meme builder's picture step, which already offers "your photos" and "your Overhypes"; it gains the choice to draw a new AI Image, and the drawing form (gag, who, look, consent) is that choice's body. What exists is kept: `MakingShell` and its pinned button, the picture hand-off the AI Image page already writes for "Turn this into a meme", the one meme renderer and save route. There is no second renderer, no combined draw-and-save request and no new stored kind.

**Drawing completion uses the existing hand-off.** When the reveal ends (Continue, or its countdown), the flow writes the same hand-off the AI Image page writes today and opens the caption step. A picture the page did not watch finish (a Library tile's followed attempt that already arrived) follows the same rule. MNC-4: the hand-off is written only for a delivered picture.

**The drawn picture reaches the editor without depending on browser storage.** A watched drawing passes its confirmed picture directly into the active editor; the existing hand-off supplies the shape of that information. Today's hand-off write silently does nothing when the browser refuses storage, and the builder then opens an unrelated draft or plain defaults. Where a transition between pages needs the hand-off (the AI Image page's "Turn this into an Overhype"), a failed write keeps the member on their picture with a way to retry, with no new drawing and no charge. An unrelated draft is never substituted for the picture the member came with.

**Two requests stay two requests.** Drawing charges and delivers an AI Image; saving writes an Overhype. A member who leaves between them owns a paid AI Image and no Overhype (PI-4), which is today's state after "Overhype me" and needs no new recovery.

**Attempts in flight at deploy.** Because the audience is frozen at admission and settlement reads what was stored, a request admitted before increment 1 with a public choice settles public, and one admitted after settles private, with no deployment timestamp and no new column. The request fingerprint includes the audience field today: a request whose response was lost before the change and is retried after it must still be recognised as the same request, and is not charged again.

**One builder, one active step.** An explicit picture hand-off, a followed attempt or a return to unfinished work opens that work. A named gag or a Someone Else request opens the drawing path. The old photo-builder address opens the photo path and restores its draft. A fresh ordinary visit opens on the offered AI example, or on the photo when drawing is unavailable. Switching sources keeps each unfinished piece separately, as the per-kind drafts do today. Only the drawing the member is currently following may advance the editor: a drawing that finishes while the member is working on a photo does not take the editor over.

**A delivered picture is not necessarily a usable one.** The attempt's status reads `done` for a restricted, deleted or purged picture too. Before the caption step opens on a picture, the server's owner read of that picture decides that it is the member's, belongs to this fact, is available for reuse and is not retained; its shape and the name it was drawn with come from that read. The rule is the same for a watched drawing and one that had already finished. A failed read offers a retry of the read and never starts another drawing (MNC-4; the 2026-12-14 retained-picture decision stands).

**The share window's "once".** Arrival from a save carries a one-use marker the page consumes; the address the member can copy or reload carries none. One place owns the navigation after a save (today both the picture step and the making page navigate), so the marker cannot be lost to a second navigation or leave an extra history entry.

**Sequencing.** Increment 1 changes where a finished drawing leads while both buttons still exist. Increment 2 removes the second button and merges the entrances. Increment 3 changes item pages and the listing rule. Each is usable alone. The other session's Library and naming sweep must not edit the surfaces PI-12 to PI-14 name; shared copy both touch (the share window, the visibility help) is this plan's to change, and where the two meet, this plan's increments merge first.

### Increment 4

**One caption screen, told by its picture.** The builder is on an AI Image or on a photo for as long as it is open. On an AI Image it renders the preview, the open text controls, Advanced options, the audience and the watermark. On a photo it renders what it does today with the picker moved up. The in-place switch between the two inside `Step2Image` goes: choosing AI Image from a photo already opens the drawing page, and the list of AI Images a fact with nothing to draw shows on the photo screen opens the caption step on the one pressed, by the same address every other entry uses. That leaves no path on which a choice disappears from under the member.

**No one is held by a question they cannot see.** The screen never asks who, so every AI Image must arrive with a name that can be saved. The drawing form's two typed names (a pet's, a friend's) become the shared name field every other name input already is, so an unusable character is never taken; a name brought back with a draft is read through the same rule. The server is unchanged: it already refuses such a friend's name at the drawing and any such name at the save. Counted on 2026-12-25, no existing picture holds an unusable name or lacks one (0 of 60 on the dev site, 0 of 5 in production), so there is no recovery screen; were one to appear, the caption keeps the characters it can carry, and the member's own name where there are none.

**Which unfinished work opens is told by the address.** Today the caption step drops the picture from its address once the draft is kept, and every way in then shares one address and one place in the draft store. Instead the address keeps the picture, and unfinished work on an AI Image is kept under that picture, apart from the photo work of the same fact. So:
- choosing a photo, the redirect of a fact with nothing to draw, and "Make your own" on a shared photo Overhype all open the plain address: unfinished photo work, or a fresh photo builder;
- choosing an AI Image, from any list or its own page, opens that picture's own unfinished caption, or a fresh one;
- a reload or a purchase return opens the address left.

The draft store's rules on account, tab ownership, expiry and late uploads hold for each place. An AI Image caption left unfinished before this ships sits in the old shared place. The photo builder never opens it; choosing that AI Image does, for the rest of its day, with its text, audience and watermark, when that picture has no newer work of its own. Its shape and name are the picture's, as on every caption step. Saving or changing it moves it to the picture's own place, so it cannot come back. An AI Image that has been deleted, restricted or lost its fact is answered as any address naming it is today.

**The interpretation's description.** The larger view was the only place that showed the gag's one-line description. It stays available to a screen reader on every card. A gag approved before example sets can have no example picture, and "No example yet" would leave a sighted member nothing to choose by, so that card shows the description instead. One with neither keeps "No example yet".

### Increment 6

**The drawing form** loses the two sections and the example figure, its first step becomes who, and its step numbers follow from what is shown, as now. `GagOptions` is shown for one gag as for several, each a card to pick, one already picked. The reason a member cannot press Make it stays beside the pinned button.

**The offer.** `OutOfCreditsOffer` keeps its two purchase buttons first; under them, separated and in the quiet style, "Make an Overhype on your own photo, free". Its sentence stays: 1 Hy makes an AI Image, an Overhype on your own photo is free (`PLAN_OVERHYPE_RENAME.md` PI-6). Go Legendary shows only to a member who is not Legendary, as today.

**The way over.** `FactDetail` keys the making page by fact and page, so nothing held in it survives the move. The carried choices therefore go with the navigation itself, in its history entry, which the builder reads once as it opens. The address is pushed, not replaced, so Back works; the form's own draft is untouched, so buying Hypium later still resumes the AI Image, and it is what Back restores. A carried photo counts as chosen by the member, never as the builder's own first pick. Where a friend's photo could not be carried, the builder opens in its existing "background gone" state (`sourceGone`), in which nothing is picked for them.

**Refusals after the form has loaded.** A `no_credit` answer to Make it reads the picture options again, and the offer follows from that answer. An account-specific AI stop, on the command or on a photo's check, shows its present message with the own-photo way beside it. Verification and maintenance gates are unchanged.

**The photo builder** loses the two sections, its read of the picture options with them, and `onDraw`. Its way to an AI Image is the fact's own "Overhype me".

**The friend's photo.** The form hands over its address like any other photo's, and the builder opens on its upload tab, which already shows a photo that was sent and is not in the member's list. The form's line under the upload, the help and the two legal pages say what is now true: used for the AI Image or Overhype being made, never kept with the member's photos, deleted soon after. The legal change is editorial, as every one is until Seed.

**The server change is that one door and its search exclusion.** No migration and no new stored value.

### Increment 7

**The look.** In the member-picture branch of the drawing job alone (never inside the shared output check, which Max it also uses), after that check passes and alongside storing the picture, the worker asks the utility model once for the boxes, as structured output, with no retry. First it claims the look: a mark on the drawing's own row, written under the job's fence before anything is sent. A recovered run that finds the mark sends nothing and delivers with null; one interrupted before the mark still looks. An answer lost to an interruption is not asked for again. Failing to claim leaves the picture deliverable; losing the job's ownership still stops the worker.

The whole optional step, from reading the description to the answer, has one limit of 10 seconds, less where the job's execution limit or the picture's own settlement deadline is nearer, and none at all where too little time is left to deliver; a late answer changes nothing. The answer is validated: coordinates inside the picture, a box with some area, at most one star, a bounded number of boxes; anything else is a failed look. Each failure is logged and delivers the picture with null.

A spending stop met by this call is this call's alone. Today a refusal marks every enclosing observer (`notePauseMet`), and the queue then puts the finished job back to wait; the look gets a narrow boundary that consumes its own refusal, with the spending decision, the account and the cost record unchanged. A stop met by the mandatory output check still withholds the picture and refunds it, as today. The cost is recorded by the shared AI seam as part of the member picture, unpaid, against the maker's account, as the output check's is. An answered look, an unusable answer included, is also one row of the member's picture-cost history, as the photo check and the output check each are (`PLAN_PHASE7_IMAGE_OFFERING.md`); a refusal before sending records nothing, and a failed record never fails the picture. The member still pays exactly 1 Hy.

**The placement.** Given the caption, its style, the canvas and the boxes, it considers sizes from the usual one down to the floor (60% of it, rounded up, never under the renderer's own 14 px), and for each size every whole-number position of each movable block, together with today's own placement. All keep today's rules: inside the edges, clear of "Made with AI", apart, the top block above the bottom one. A split that leaves one half empty has one block that moves like any other; only the old centred captions, which the builder never makes, stay as they are. It compares the ink of each line, the rectangles the drawing already works out for the watermark, not the block's full width.

It prefers, in order: less of the star's head covered, less of the bubbles, less of the other heads, the larger size, then nearness to today's positions. Covered means the share of a box, its 2% margin included, under the ink. A head smaller than 0.6% of the picture, such as one in a distant crowd, is ignored unless it is the star's.

**One set of measurements.** The boxes are carried to the canvas by the same cover arithmetic the drawing uses, from the original picture's real width and height and the framing in use, not from its shape alone. The preview, the controls and the save all wait for one resolved layout, which needs the caption face and those dimensions. Pressing the button early waits for it too and never saves plain defaults in its place; a picture that fails to load is told apart from one still loading and offers a retry, so the button never waits for ever. Nothing arriving late replaces a setting the member made.

**Settling.** The first change to the size or either position writes all three as drawn. A kept draft holding any one of the three counts as the member's own.

**The size control.** An automatic size can fall under the slider's 32 px start (the usual size on a landscape picture is 50 px). On an AI Image the control reaches the smallest size automatic placement allows for this caption, or a smaller one the member had kept. That lower end is worked out from the usual size and that 60%, stored nowhere, and does not rise when the words are enlarged, so the opening size can always be returned to. The upper end stays the largest size that fits, and the number and thumb show the size drawn (Issue #1380's Q20). A photo's control is unchanged.

## Data Model and Migration Impact

Increment 6 has none. Increment 7 adds two nullable columns: on `user_ai_images`, the boxes as JSON, fractions of the picture, each with its kind; on `image_prompt_attempts`, when the look was claimed. No backfill.

| Row state | After the migration |
|---|---|
| AI Image drawn before it | null: caption opens as today |
| Drawn after, look succeeded | the boxes, or an empty list |
| Drawn after, look failed, slow or paused, or its answer lost to an interruption | null, never asked again |
| A drawing in progress during the release | looked at if the new worker finishes it; null otherwise |
| Not a `member_picture` | null, never read |
| Migration run twice, or an older writer during the release overlap | no change; null |

Rollback is the reading code reverted; the column can stay. The boxes go when the row goes (deletion, purge, account deletion). Observability: a log line per look with its outcome, count and time, and its cost in the ledger.

Increment 4 changes no stored data on the server. The draft kept in the browser keeps its shape; one on an AI Image is kept under that picture.


One nullable timestamp on `user_ai_images`: when the picture was first used as an Overhype's source. Null means never.

| Row state | After the migration |
|---|---|
| AI Image with one or more memes naming it in `image_source`, any of them deleted or private | set, to the earliest such meme's creation time |
| AI Image with none | null |
| Not a `member_picture` | null, never read |
| Backfill run twice | no change (it sets only nulls) |
| Backfill interrupted, or a save by an older writer during the release overlap | a reconciliation, idempotent and re-runnable, sets every AI Image that a surviving `ai_picture` recipe names; the migration is complete only when its residual count is zero |

A null left on a used picture is a failure of PI-10, not a harmless state. Rollback is the listing change reverted in code; the marker is kept, because history lost to a purge cannot be rebuilt. Memes purged before the backfill are not reconstructed: these pictures are recent and the restore window is 30 days, so the backfill reads what survives. Observability: the migration logs how many rows it set. The write on save is in the save's own transaction, so an Overhype cannot exist without its source being marked. Migration by SQL file, never `drizzle-kit push`.

## Admin/User UX Impact

- **Picture-source step.** Two choices with price beside each. States: drawing unavailable for this fact (AI choice shown unavailable with the existing reason, photo selected); no Hy (the existing buy path, photo still offered); not eligible (the existing refusal, photo still offered).
- **Drawing.** Unchanged progress, reveal and countdown. Failure and withheld states are today's, with the photo route offered beside the existing retry.
- **Caption step after a drawing.** Opens complete; nothing must be filled in before the primary button works.
- **Item pages.** One primary, pinned; the maker's AI Image page leads with "Turn this into an Overhype".
- **Async status.** Unchanged: the drawing's per-attempt progress page and the Library tile are the status surfaces.
- **Moderation.** No change to what is checked or when. Fewer bare pictures become public, so fewer reach the submitter's activity feed and public reports.

## Security, Permissions, and Validation

- Q6: 1 is enforced at settlement on the server, not by the form omitting a field: a request that asks for a public new AI Image still settles private.
- The listing predicate is server-side; a hidden AI Image is absent from the creator and search responses, not filtered in the browser.
- The used-as-source write checks that the AI Image belongs to the member saving, as the save route checks today.
- No new route. No change to `itemAccess`.
- Increment 7: the boxes say where a head is and never whose; no template, embedding or name is made, asked for or kept. They are returned by the maker's own read alone. The picture is sent to OpenAI only after it passes the output check, and `docs/legal/privacy.md` names that use in OpenAI's row and says positions are kept with the picture (an editorial version, as `CLAUDE.md` rules until the seed).

## Testing Plan

Acceptance tests, one or more per PI and MNC item, drive the dev app as a member would, under `artifacts/overhype-me/e2e/acceptance/`, mapped in `.agents/acceptance/one-builder.json`. Invariants they prove, with negatives:

- A watched drawing ends in the caption step complete; a failed or withheld one never does.
- A public save opens the share window once; a private save never does.
- With a competing draft and a refused storage write, the drawn picture still opens in the editor, and the page-to-page hand-off fails onto the picture with a retry.
- The making path contains one audience control.
- Finishing later from the Library changes the Hy balance by nothing.
- Both sources reach the same caption step; a fact with nothing to draw, and a member with no Hy, reach it by photo.
- The screens of PI-12 to PI-14 show the right names and never "meme", plurals included, asserted on product-written wording so a fact's or a member's own text cannot fail or pass it.
- Of two public AI Images of one fact, using one hides that one from the creator page and search and leaves the other discoverable; the used one stays in its maker's Library and still opens by link. A private first save hides it as a public one does. An integration test purges the Overhype's row and finds the picture still hidden (a browser delete alone leaves the recipe and would pass a wrong design).
- A request admitted public before the change settles public; a new request asking for public settles private; a lost response retried across the change is recognised and not charged again.
- With a photo draft, a drawing in progress and a purchase return on one fact, each way back opens the work it names; a drawing that finishes while a photo is being edited does not replace the editor.
- Leaving straight after a drawing arrives, with the Library visited earlier, shows the new picture there without a wait.
- A new AI Image is not found by a stranger's link until its maker publishes it.

Increment 4, with negatives:

- A drawn friend and shape reach the saved Overhype with none of the three questions on the screen; a photo's screen still asks all three, picker first, and saves them.
- After the member changes their profile's name and pronouns, an AI Image of them still previews and saves the ones it was drawn with, on a fact whose words change with the pronouns, after a reload too.
- An emoji typed into a pet's or a friend's name is not taken, and the hint says why; an AI Image that recorded no name saves with the member's own.
- One press selects an interpretation, no dialog opens, and the drawing uses that one.
- The four text sliders are there on arrival, and moving one changes what is saved; Advanced options is closed.
- A caption kept in the old shared place before this increment opens from its AI Image with its text, audience and watermark, never from the photo builder, and does not come back once saved (component test).
- With an unfinished AI Image caption, "My own photo" opens on a photo with no trace of the AI Image, and choosing that AI Image again from the drawing form's list and from its own page brings back its changed text, a photo Overhype made in between included; a second AI Image of the fact opens with none of it. The same with a fact that has nothing to draw, and from "Make your own" on somebody's shared photo Overhype.
- A fact with nothing left to draw opens the caption step on an AI Image already had.

Increment 5, with negatives:

- At 320 × 568 and 390 × 844, a fact of the longest length on the site today is whole, readable and in view at the top, the middle and the end of the form. One near the length the site accepts shows its beginning, ends in an ellipsis and leaves half the screen. Each control tabbed to is clear of the pinned fact's own bottom edge, after a short name is changed for a long one while scrolled too.
- A drawing in progress still shows its status and Show, under "How it works"; the reveal and Continue are laid out as before.
- "How it works" stands above the choice of picture on both choices, names both prices and all three steps in order, and says no time where none is measured. A member whose first is free is told so on both, a direct arrival on the photo choice included. With the options read refused, the photo choice still makes an Overhype and nothing claims a free one. A fact with nothing to draw offers the photo alone.
- With two AI Images of a fact already drawn, neither choice lists them, checked after the page has settled and long enough for a list to have appeared; the same on a fact with nothing to draw.
- From the Library, one of those opens and is saved as an Overhype with the balance unchanged, and an unfinished caption comes back as it was left.

Increment 6, with negatives:

- On the form, the first heading after the fact is "Who are we Overhyping?"; no explanation, no choice of source and no example precede it. With a drawing under way its row is there.
- A fact with two gags shows "Fact Visualizations" with two cards, one selected at a press; a fact with one shows one card, already picked; the old name is nowhere.
- With 1 Hy, with a free one, and with a purchase still arriving, the form never offers the own photo. With none it does, after both purchase buttons. With the options refused it is beside the message.
- With no Hy: a stored photo, a friend's name and pronouns and a square layout arrive in the photo builder; it saves an Overhype with those, no AI Image is made and the balance stays 0. The same with a pet's name. With a friend's newly uploaded photo the photo and the name arrive, nothing is confirmed or uploaded again, the Overhype saves, and the photo is in no list of the member's. An API test: another member's friend photo, a closed one, a restricted one and an expired one are refused; an open one saves, holds its cleanup, and once the photo is cleaned the Overhype still shows; every other use of it stays refused. An unfinished photo Overhype with other choices is offered to continue, with no Hy and after getting some, and is saved with its own photo, name, layout and text. With no Hy and another person and layout chosen on the form, a new one starts with those, is saved, and the first is still there to continue as it was. Back shows the form as it was. With storage refused by the browser the choices still arrive.
- At Make it: "1 Hy", or the free one, where it is kept, and no time where none is measured.
- The photo builder starts with the picker, on an ordinary fact and on one with nothing to draw, which also says why.
- From a form that had enough Hy: the last one spent in another tab, then Make it, shows the offer; an account's AI stop shows the own-photo way, and a photo already stored is saved as an Overhype through it.

Increment 7, with negatives. The looks are scripted as the acceptance server already scripts members' other AI calls (`controls.json`), told apart by the answer shape's name, `picture_layout`, and counted; so the tests draw a real AI Image and never plant boxes in a table.

- PI-31: today's place collides and another at full size clears everything; clearing needs a smaller size, and the largest that clears is used; both read from the pixels of the preview and of the saved file. The same with an original of another ratio than the canvas, a box at the cropped edge and the picture slow to load, saved at once and untouched. A one-block caption moves too.
- PI-32: a caption that must cover the star or a bubble covers the bubble; one that must cover a bubble or another head covers the head; a small star beside a larger other head is the one kept clear.
- PI-33: the first change made through each of the three controls, then the split and the face changed, reloaded and saved: the settings stay, once with an edit that still fits and once with one today's rules must fit. Before any change, a new split finds a clear place. A landscape caption under 32 px shows its size, can be enlarged, brought back to it and saved.
- PI-34: exactly one look is sent for a drawing, and none on a Library return, a reload or a save; its maker's read returns the boxes and a stranger's read of the same picture, made public, does not.
- MNC-16: an empty answer, nonsense, one slower than the limit and a spending stop each deliver the picture, charge once and open the caption as today; an old AI Image and a photo open as today, and a photo sends no look (its existing checks are not counted).
- MNC-17: drafts holding a size alone, positions alone and all three open and save as they were.
- Through the real queue and spending seam (integration): a stop met at the look leaves the job finished, not waiting; a stop at the output check still withholds and refunds; a store that fails after the answer, and a lost worker, end in one look, one delivery and one charge; a worker lost before the claim still looks; a recovered picture close to its settlement deadline is delivered without a look, not refunded.
- Property test over random boxes and captions, against an independent brute-force comparison of the whole order of preference; today's three rules hold for every placement.
- The time to place a caption while the split slider moves is measured in a phone-sized browser before merge.
- A test that already passes today is mapped to a `required` item, never left as part of a pending one's expected failure.

A paid check on 6 fresh drawings before the merge, about $0.50 with the drawings and stopped at $2: a comic look, an anime look, a pet and a crowded scene among them. The boxes and the captioned results are both judged by eye, and every head or bubble missed, misnamed or still covered is recorded; if they contradict the margin or the order of preference, those change before merge. UAT asks David two things: whether the words are readable, and whether where they open helps the joke.

**The acceptance PR runs against today's product.** New behaviour enters as `pending`, with its failure inside the obligation step; a protection already true today (most MNC items) enters as `required`; each item has one starting state, shared by all its mapped tests. Where a protection already passes and new behaviour still fails, they are separate numbered items (as MNC-11 beside PI-8, and MNC-12 beside PI-2), or the existing locked coverage is kept for the protection and the new obligation tested separately. Each item's results are checked against its proposed state on the admission head and on every intermediate increment. Before admission the IDs `parsePlan` reads from this plan are checked against PI-1 to PI-34 and MNC-1 to MNC-17.

**Existing locked tests are amended in the increment that replaces what they assert, never earlier**, so required coverage passes on every intermediate head; each amendment is the exact change both assessors agree to. The acceptance PR carries the inventory: every locked item, spec and helper that names either fact button, a making address, the drawing step's Private control, Continue's destination, "Make my meme" or "Send meme", found by search and checked against the manifests in `.agents/acceptance/`. Known at this revision: `makingPages.spec.ts`, `makingPagesReal.spec.ts` and `makingPagesKit.ts`; `drawingShow.spec.ts`; `walkPageChanges.spec.ts`; `upgradeReturnMaking.spec.ts` and `upgradeReturnRoute.spec.ts`; `aiSpendKit.ts` and `aiSpendAlert.spec.ts`; `welcomeScreen.spec.ts`; `sharing.spec.ts` (whose manifest has an increment still pending, to be coordinated). The inventory sorts each into **superseded** (the four requirements named in the Summary, item 7) or **preserved with a changed journey or wording** (spending and maintenance checks, the return from a purchase to a real offer with the work unchanged, signed-out entry and its sign-up explanation, a private item never shared, the Mine shortcut).

Unit and component tests cover `itemActions`' matrix and the listing predicate. Runners: `pnpm --filter overhype-me test`, `pnpm --filter api-server test`, and the acceptance shard (`docs/tests/TESTING.md`).

UAT, judgement only: whether the picture-source step reads as one obvious choice, and whether arriving in the caption step after the reveal feels like a continuation.

## Implementation Steps

1. **Acceptance PR**: this plan, the manifest, the new tests (`pending` or `required` by what is true today), and the inventory of existing locked tests each increment will amend.
2. **Increment 1**: PI-1 to PI-4, PI-11, PI-12, MNC-1 to MNC-7, MNC-11, MNC-12.
3. **Increment 2**: PI-5 to PI-7, PI-13, MNC-8, MNC-9.
4. **Increment 3**: PI-8 to PI-10, PI-14, MNC-10, the migration.

5. **Increment 4's acceptance PR**: this revision, PI-15 to PI-20 pending, MNC-13 and MNC-14 required.
6. **Increment 4**: those items. It amends the locked tests that assert what it replaces: PI-1's test (name and shape changed on the caption step) and PI-12's (the text panel opened by pressing it) in `oneBuilder.spec.ts`, and the larger view of an interpretation in `makingPages.spec.ts` and `upgradeReturnMaking.spec.ts`. The overhypes and making-memes help pages change with it.
7. **Increment 5's acceptance PR**: this revision, PI-21 to PI-24 pending, MNC-15 required.
8. **Increment 5**: those items. It amends PI-19's two tests in `oneBuilderCaption.spec.ts` that reach an AI Image through the form's list, to reach that particular image from the Library, keeping every other check. The help pages that mention the list change with it.
9. **Increment 6's acceptance PR**: this revision, PI-25 to PI-30 pending.
10. **Increment 6**: those items. It amends the locked tests that assert what it replaces: PI-5's, PI-6's and PI-7's checks of the source choice in `oneBuilder.spec.ts`; PI-15's and PI-19's in `oneBuilderCaption.spec.ts` (the "Make your own" journey keeps its destination); PI-22's, PI-23's and PI-24's in `oneBuilderFirst.spec.ts`, where PI-22 and PI-23 are mapped to the tests of the items that replace them; the source helper in `oneBuilderKit.ts` and `renameKit.ts`; and any other locked spec found naming the old words. Outside the lock, `AiPictureFlow.test.tsx` and `e2e/aiPictureFlow.spec.ts` change with it and keep their measured-time and whole-example checks. Every protection those tests hold beside the source choice stays. `PictureSource` and `HowItWorks` are deleted, and the help pages, the Manual and `decisions.md` change with it.
11. **Increment 7's acceptance PR**: this revision, the scripted look in the acceptance server, PI-31 to PI-34 pending, MNC-16 and MNC-17 required.
12. **Increment 7**: the migration, the look, the placement, the caption step, the privacy page, the help and Manual pages that say where a caption starts, `decisions.md` and the glossary's word for the star if it lacks one. It amends the locked `ai-spend-alert` MNC-6 test in `aiSpendAlert.spec.ts`, which counts exactly three cost-history rows for a drawing: the three stay, and the look's row is shown separately beside the unchanged balance and retention checks.

## Risks and Mitigations

- **The free way is found by fewer people (increment 6).** Intended by David's direction. The address, "Make your own" on a photo Overhype, and the offer to a member with no Hy remain.
- **The boxes are wrong (increment 7).** The caption then covers something, as it always does today, and the sliders are in view. Nothing is lost or charged.
- **A moved caption covers another part of the joke (increment 7)**, such as a sash or a sign. Only heads and bubbles are looked for; UAT judges whether that is enough.
- **A second AI Image bought because the first was forgotten (increment 5).** Accepted as the consequence of David's direction, and named in the Summary.
- **A mistyped friend's name costs a redraw (increment 4).** Accepted as the consequence of David's direction, and named in the Summary.

- **The paid choice loses to the free one beside it.** Mitigated by opening on the AI Image with the example as preview. Not measurable before launch; the choice is one default and is reversible.
- **Two sessions editing neighbouring copy.** Mitigated by the surface split in Settled Decisions and by this plan merging first where they meet.
- **A locked-test amendment is refused.** Each amendment states the protection it keeps; three refusals over one requirement go to Astra as one focused question (`planning-contract.md`, section 9).
- **Members who relied on a bare picture being public by default.** Under Q6: 1 they publish it from its page; existing public ones are untouched until used.

## Questions for David

Increments 4, 5 and 6 have none. Increment 7 had Q8, answered on 2026-12-25 (Q8: 1): PI-31's floor is 60% of the usual size. Q6 below was answered on 2026-12-24 (Q6: 1) and is kept as the record of the choice.

- **Q6: When someone has drawn an AI Image but not yet saved an Overhype, who can see the picture?** Options and recommendation as in the Summary. Supporting detail: today the form's choice is applied at settlement, and a public delivery can at once appear in search, on the creator page and in the fact submitter's activity; a later "private" on the Overhype cannot undo that. Under option 2, PI-11 is dropped, and PI-3 becomes "asked once, before the picture is chosen, and carried into the caption step as its adjustable default", on the photo path as on the drawing path.

## Definition of Done

- Every item in `.agents/acceptance/one-builder.json` is `required` and passing; none is `pending`.
- The intended behaviour can be exercised on the dev site from a fact, by both sources, to the share window.
- The migration has run on the dev database and its log line is in the PR's post-merge verification.
- `decisions.md` carries Q2, Q3, Q5, Q6, the vocabulary reversal and increment 4's direction.
