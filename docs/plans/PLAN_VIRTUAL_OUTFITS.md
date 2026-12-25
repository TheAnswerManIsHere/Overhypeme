# Virtual outfits: pick an outfit for your OHP — version 1 (prototype phase, #2281)

Short plan for a prototype's first version (`.agents/PLANS.md`): the four items are the whole plan. Scope agreed by David 2026-12-24 ("I agree to the scope, go ahead").

## 1. The design question

Do outfits still look right when the picture goes through Overhype.me's own prompt-writing, and is picking one fun? David answers by making real OHPs in the dev app and answering `ai-picture/outfits/questions.json` in chat.

## 2. The hypothesis

They do. In 47 exploration pictures drawn directly on the two engines, the outfit held every time it was sent as a second picture, a diving helmet excepted (the rest were comparisons with no outfit picture). Our prompt differs from those tests in two ways that could break it: the scene is a moderator's, longer and sometimes naming clothes, and our identity wording says clothing changes only where the scene requires it. The costume wording from the tests, placed right after the identity wording, is expected to win. Picking is fun if the outfits are seen, not read.

## 3. The surface

**A "Pick an outfit" step on the page where an OHP is made**, after the look and before the layout: a row of picture tiles, one tap to choose. "Whatever the scene calls for" is first and is the default. The outfits are the ram's-head tunic, blue stunt jumpsuit, crimson opera gown and purple prizefighter for a person, and the cat admiral for a pet: our own original designs, nothing revealing or humiliating. They work with every look, and who may pick which look does not change. The tiles follow what the photo shows, a friend's pet included; changing to a photo of the other kind puts the choice back to the default. Until the photo's kind is known, the step says to pick a photo first.

**How the picture is made.** The page sends an outfit id, never a picture or any words. The server knows the outfits from a list in the code, each with its bundled design picture. It refuses an unknown outfit, or one that does not fit what the photo shows, before any Hy is spent. The chosen outfit, with its engine-readable picture address, is frozen on the picture's stored record, in the existing controls field, so no database change is needed. Every later step reads it from there: writing the prompt, sending the outfit as the second picture after the photo, a retry, and the second-engine attempt after a content refusal. The outfit is part of what identifies a request, so a resend with a different outfit is refused rather than answered with the first picture.

**It comes back with unfinished work.** The outfit returns with the other choices on an unfinished picture, including after a visit to Pricing (David's 2026-12-22 decision that an upgrade never costs a member their work). A picture sent again after a lost answer keeps the outfit it was sent with.

**What stays the same.** With no outfit chosen, the prompt, the engine request and the request's identity are byte for byte what they are today. The photo is always the first picture. Photo checks, moderation, the engines' safety settings, prices and Hy are untouched. The prompt's generation number is not raised, so no stored example is marked out of date.

**Dev only.** The step shows, and the server accepts an outfit, only outside a published deployment: publishing the site for another reason must not give the public an unlocked perk.

**A redo keeps the outfit.** Returning a picture for 1 Hy leaves the original picture and its outfit as they are; the app's redo gives the Hy back and draws nothing (David, Q69). Make another, after a failed picture, keeps the outfit with the other choices, and every retry of the same picture uses the outfit it was asked for with.

**Cost.** Each picture is 1 Hy, as today. An outfit adds about one to two cents to our own cost: measured on Nano Banana 2.1, estimated on GPT Image 2.6.

**Done when**, in automated checks: with no outfit, the stored prompt and the engine request match today's exactly, on both engines; with one, both engines receive the photo first and the outfit second, and the prompt carries the costume wording, on the first draw, a retry and the fallback; an unknown or wrong-kind outfit is refused with no Hy spent; the step works in a browser at phone and computer sizes, and the outfit is still chosen after a trip to Pricing and back; and a published build has no step and refuses an outfit. Then on the dev site, two real OHPs, one photoreal and one styled, drawn on the project's own example photo: about $0.15.

## 4. What it leaves out

The Legendary lock, marking gags that need their own clothes, OHRs, the helmet, and a back view of each outfit. Also left as ledger lines: showing the outfit in My Library or on the picture's own page, admin tools for outfits, and room in the prompt for the longest possible scene plus an outfit (such a picture fails safely, with the Hy returned).
