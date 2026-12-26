# Chapter 6 · Overhype Studio

> How you actually turn a fact into an Overhype — with your own photo as its
> background — and what's true underneath.
>
> Deep spec: [`overhype-studio.md`](../ai-context/overhype-studio.md).
> Related: [`5-visual-pipeline.md`](./5-visual-pipeline.md) (the image
> machinery moderation uses), [`10-payments-and-membership.md`](./10-payments-and-membership.md)
> (what [Legendary](../ai-context/glossary.md#legendary) unlocks).

## What it does

Once you've found a fact you want to make into an Overhype, the [studio](../ai-context/glossary.md#studio) is where
you actually build it. You build an Overhype from your own photo, or from one of
your own [AI Images](../ai-context/glossary.md#ai-image) of the fact: the studio
composes that [background](../ai-context/glossary.md#background) with the fact's text and
saves it as your Overhype.

## How it works

### Building a background

Upload a photo, or pick one you uploaded before. This is available to anyone
signed in — no paid plan required — and it needs an account, so a visitor
who isn't signed in is asked to sign up first. A photo has to be at least 512
pixels on its shorter side, the smallest the AI can work with: a smaller one
is refused in the browser before it is sent, and by the server too. An older
photo under that size still makes a plain Overhype, but it isn't offered for an
AI Image or as a profile picture, and neither is one the AI's check found
unusable
([decision](../ai-context/decisions.md#2026-12-22--a-photo-that-cant-be-used-isnt-shown-one-line-says-what-a-photo-needs-walk-item-w13-issue-1566)). A JPEG goes up exactly as
it is. A PNG or WebP is turned into a JPEG in your browser before it is
sent, because only JPEGs are stored; any transparent area, such as the
background of a cut-out, comes out black, and the thumbnail shows the
converted picture, so what you see is what was stored. The built-in gradient
backgrounds and the [stock images](../ai-context/glossary.md#stock-image) from Pexels were deleted
before launch (the record is in [`docs/retired/`](../retired/README.md)),
so there is nothing a signed-out visitor can build on, and the plan is to
keep it that way: a fact's example pictures show its gag but are never Overhype
backgrounds, and the one free AI Image (an AI picture of you or your pet) needs a verified account
([product strategy](../ai-context/product-strategy.md#what-is-free)).

There are no video Overhypes. Video and the old AI image of you in the fact's
scene (PuLID) were deleted before launch, to be rebuilt later on stronger
models
([decisions](../ai-context/decisions.md#2026-10-05--launch-scope-video-deferred-the-share-loop-and-open-graph-previews-launch-critical-and-the-rest-of-the-feature-walk); the record is in
[`docs/retired/`](../retired/README.md)). AI pictures have since come back as
AI Images. One you already have is made into an Overhype from its own page, which your Library opens, for free, and that Overhype is labelled as made with AI.

You build Overhypes in one of two places. From a fact, "Overhype me" opens
the builder as a page of its own, on the form for an AI Image, for 1 Hy. It starts with who the Overhype is about, with nothing to read or choose first,
and the fact's text stays pinned at the top as it scrolls. A member with no Hy, or one AI cannot draw for, is offered an Overhype on a photo, free, at the end:
it takes along the photo, the person and the layout they chose, a friend's new photo included. After an AI Image, the caption step is only about the words: who it shows and its
shape came with the picture, so only the text is left to adjust. The words open clear of the star's face and of the speech bubbles where there is room, because each AI Image is looked at once, as it finishes, to note where those are. From the first size or position the member sets, the words stay where they put them. On your own photo, the same step also asks who it is
about and for its shape. On a shared Overhype's page, the "Make your own" button
opens that same builder on the Overhype's fact; a visitor who isn't signed in is sent to sign up
first, which brings them to the builder rather than back to the Overhype. An older studio that used to
sit behind the fact page was deleted before launch
([decisions](../ai-context/decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)).

### What actually gets saved

An Overhype you build is saved as a **[recipe](../ai-context/glossary.md#recipe)**: which
background you chose and what text goes with it. When you save it, the
picture is drawn from that recipe once and stored as a file, and that file is
what everyone who views the Overhype is shown from then on. Pages, tiles and link
previews load smaller copies of that file, made once at the size each place
draws it and marked like it; a download and the full-screen view give the
file itself, or its larger version once the Overhype is maxed.
Like any Overhype, it's public unless you turn the privacy option on yourself.

A finished AI Image opens the builder with that picture in place and the words
ready, so the next press can be the last. The AI Image itself starts out visible
to you alone, whatever you choose for the Overhype made from it.

Leave before saving, to look at Pricing or for any other reason, and the
unfinished Overhype is kept for a day in the same browser, for your account only.
An unfinished AI Image is kept the same way, with its permission tick.

### Where your media lives

A photo you uploaded is a real file, stored the same way any other user
content on Overhype.me is stored, and the recipe points at it.

## Why it works this way

- **Storing the finished picture at save keeps an Overhype as it was made.** The
  Overhype no longer depends on its photo, so it looks the same whatever happens
  to that photo afterwards; the trade-off is that a later improvement to how
  Overhypes are composed — better text placement, a rendering fix — doesn't
  change Overhypes already saved.
- **Making an Overhype is free for everyone signed in.** Building from your own
  photo costs Overhype.me nothing extra per Overhype. What Legendary adds here is keeping an Overhype private,
  leaving the Overhype.me watermark off, and a higher daily limit on how many
  Overhypes you can save
  ([chapter 10](./10-payments-and-membership.md)).

## Boundaries & known limitations

- **Uploading your own photo to build an Overhype isn't paywalled, on purpose.**
  The product has machinery elsewhere that suggests it once might have been;
  the approved [product strategy](../ai-context/product-strategy.md#what-is-free)
  (2026-11-11) settles it as free.

## Going deeper

- Spec: [`overhype-studio.md`](../ai-context/overhype-studio.md)
  — the exact routes, the recipe/`imageSource` shape, tier-gate specifics,
  and the storage layout.
- Related: [`5-visual-pipeline.md`](./5-visual-pipeline.md) (the image
  machinery moderation uses), [`10-payments-and-membership.md`](./10-payments-and-membership.md)
  (what Legendary unlocks generally).
- Rationale: the studio/media entries in [`decisions.md`](../ai-context/decisions.md).

**Next:** chapter 7 — [`7-public-site-and-sharing.md`](./7-public-site-and-sharing.md),
home, search, [hashtags](../ai-context/glossary.md#hashtags), leaderboard,
profiles, OG cards, and sharing — the surfaces
the loop closes through.

*Verified against `e9669d2` (2026-08-09) · claim inventory in PR #371.*
