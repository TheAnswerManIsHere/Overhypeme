# Overhype Studio

> The end-user-facing flow for actually making an Overhype: photo Overhypes, the tier
> gates on them, and where the resulting media lives. (Video
> was deleted in launch Phase 4, removal 2, and the old AI image memes with
> PuLID in removal 3 — ledger [`docs/retired/README.md`](../retired/README.md),
> lessons [`docs/retired/video.md`](../retired/video.md) and
> [`docs/retired/pulid.md`](../retired/pulid.md).) **This is not the shared rendering machinery** — the Visual
> Concept, planner, and compiler that back AI image generation live in
> [`visual-pipeline.md`](./visual-pipeline.md); this spec covers the
> user-facing entry points into that machinery plus everything visual-pipeline
> doesn't own (photo Overhypes, tier gates, storage). **This is not
> tier derivation either** — how `membershipTier` itself is computed lives in
> [`membership-entitlements.md`](./membership-entitlements.md); this spec
> only covers what each tier unlocks in the studio. Primary code:
> `artifacts/api-server/src/routes/overhypes.ts` (save, render),
> `artifacts/api-server/src/lib/createOverhypeRecord.ts` (the shared insert
> path), `artifacts/api-server/src/lib/storageKeys.ts` +
> `artifacts/api-server/src/lib/objectStorage.ts` (media storage).

## Frontend entry points (one builder)

- **The Overhype builder's page:** `components/overhype-builder/wizard/OverhypeBuilderWizard.tsx`,
  mounted by `artifacts/overhype-me/src/pages/MakingPage.tsx` on `/facts/:id/overhype`,
  for someone signed in alone. It and the Overhype page are pages of their own,
  drawn on one shell (`artifacts/overhype-me/src/components/making/MakingShell.tsx`):
  the document's one scroll, with the top row, the Overhype's preview and the make
  button locked in view
  ([`decisions.md`](./decisions.md), 2026-12-23). It opens directly on
  its image builder, `wizard/step2-image/Step2Image.tsx`; the image-or-video
  first step went with video. Where every make button leads, signed in or out,
  is `artifacts/overhype-me/src/lib/makingAddress.ts`.
- **The loop's "Make your own"** (launch Phase 6, increment 3; Q3: 3, Q4: 1):
  anyone but the owner of an Overhype (`pages/OverhypePage.tsx`) or an AI Image
  (`pages/AiImagePage.tsx`) gets one button, "Make your own" with "about
  you or a friend" beneath (`artifacts/overhype-me/src/components/loop/MakeYourOwnButton.tsx`). It
  goes to the builder that makes what was shared, on that fact
  (`artifacts/overhype-me/src/lib/loop-journey.ts`): from an Overhype, this wizard on `/facts/:id/overhype`;
  from an AI Image, the fact's AI Image page, `/facts/:id/ai-image`.
  Signed in, it goes straight there (#851, David, 2026-11-03: *"it should
  simply take you to the existing builder as if you had clicked on the 'Make
  a meme' button … The only difference being that you don't have to select
  the meme"*). Signed out, it goes to `/signup?from=<that destination>`,
  the sign-in page opened on Create account (Issue #1541), so the sign-up stores the destination (`users.signup_return_to`) and set-up
  ends there, not back on the shared page. The Overhype page's own remix
  builder (`components/overhype-builder/MemeBuilder.tsx`, mounted by
  `pages/memePage/BuilderOverlay.tsx`) was deleted with #851; the "See it
  with your name" form the signed-out card once had is at the tag
  `pre-cut/stock-pexels`.
- **Whose name the caption carries** (Q15): a signed-in builder offers Me,
  the account's own name and pronouns (the default), or Someone Else, with a
  name the member gives (`step2-image/CaptionWhoControl.tsx`), and pronouns
  only when the fact's words change with them (`wordsChangeWithPronouns`).
  The Overhype page always asks for both. A pronouns choice already made is
  hidden, not cleared, and is still saved with the Overhype. No photo and no
  permission tick. It opens
  as the unfinished Overhype left it, and sends it with the save as the Overhype's
  `name` and `pronouns`. On an AI Image none of this is asked: the caption is
  about whoever the image was drawn as, or the member when it recorded nobody
  (`docs/plans/PLAN_ONE_BUILDER.md`, PI-17); `createOverhypeRecord` bakes those and falls back to the
  profile only when they are absent. The member's profile and a picture's
  recorded subject are untouched. The deleted remix builder's
  Legendary stylise toggle and "Try AI mode" upsell went with PuLID (see *The
  old AI image memes*).

- **Where a caption opens on an AI Image** (`docs/plans/PLAN_ONE_BUILDER.md`,
  increment 7): clear of the picture's recorded heads and bubbles
  (`user_ai_images.boxes`). `clearCaptionPlacement`
  (`lib/api-zod/src/overhypeCanvas.ts`) covers the least of the star's head,
  then of the bubbles, then of other heads, then keeps the words largest (never
  under 60% of their usual size), then nearest their usual place. It only
  chooses `fontSize`, `topY` and `bottomY`, which `captionLayout` draws and
  bounds as ever, so the drawing and every stored Overhype are untouched. It is
  worked out afresh as the words, split or style change, until the member sets
  a size or a position; that keeps all three. A photo, and a picture with no
  boxes, opens as it always did.

- **Unfinished work comes back** (`docs/plans/PLAN_UPGRADE_RETURN.md`): an
  unfinished Overhype or AI Image is kept on the device for a day after its last
  change, per account and fact, each piece of work as its own draft
  (`artifacts/overhype-me/src/lib/makingDrafts.ts`), a caption on an
  AI Image under that image and apart from the photo work, so two tabs never
  overwrite each other. A tab with none of its own opens the newest, which stays
  the other tab's, reopened or not, and is never written to: the first change
  here, or a link that names something else, starts a draft of its own, and an
  AI Image begun that way needs its own permission tick (MNC-4). A save replaces
  only the version its page last saw. An answer belongs to its request, not to
  the screen: it finishes the drafts that carry the request, wherever they are,
  and work changed since keeps its changes. A page nobody has changed keeps
  nothing, what the page picks by itself is never a change, and a chosen photo
  that has gone is asked for, never replaced by a pick. An AI Image's
  permission tick is kept with the photo, name, kind and wording it was given
  for and holds only while all four match, and a request whose answer never came
  is kept whole, so it can only be sent again as itself
  (`components/ai-picture/aiImageDraft.ts`). Finishing a piece of work removes
  its draft; signing out removes them all. Leaving for Pricing saves first, asks
  before anything the browser refuses to keep is lost, and brings the member back
  to the control they left by (`artifacts/overhype-me/src/lib/leavingWork.ts`). A
  photo still uploading as the page is left goes on, and joins the draft or the
  page come back to (`artifacts/overhype-me/src/lib/uploadsUnderWay.ts`); a full
  page load ends it.

The legacy Overhype studio (`MemeStudio.tsx`, its legacy builder, video tab and
pickers, and the `VITE_MBFO_WIZARD` flag that chose between it and the wizard)
was deleted in launch Phase 4, removal 1, with the routes only it called
([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes);
ledger: [`docs/retired/README.md`](../retired/README.md)). Its code and this
doc's description of it are at the `pre-cut/legacy-meme-studio` tag.

**Where the visibility (Public/Private) choice lives.** `VisibilityToggle`
(`overhype-builder/parts/VisibilityToggle.tsx`), the last of the image builder's choices
(`step2-image/Step2Image.tsx`), with the watermark.
It is set **at creation time only** — no route or UI changes an Overhype's
visibility afterwards. The client's lock is tier-only —
`tier !== "legendary"` — and does not consult the
`overhype_private_visibility` feature flag (see *Tier gates*), so the "Private"
pill is locked-but-visible for every lower tier even when an operator has
granted that tier the flag via Admin → Features: tapping opens
`UnifiedUpgradeModal` and the private state is unreachable through this UI.
That keeps the control from ever offering a choice `createOverhypeRecord` would
now refuse outright (a 403, not a silent overwrite) — at the cost of also
hiding the choice from a tier the server would actually honor it for; that
combination has no UI path today.

## Backend entry point and the `imageSource` union

`POST /overhypes` (`overhypes.ts:268-354`) requires `req.isAuthenticated()` (401
otherwise, `overhypes.ts:270-273`) — **auth only, no tier check** for the base
save. It's a thin delegate (`overhypes.ts:282-286`) to `createOverhypeRecord()`
(`createOverhypeRecord.ts`), so every Overhype — however it was built — goes
through this one insert path.

**There is no distinct "AI image Overhype" `imageSource` type.** The type is a
discriminated union, `ImageSourceSchema` (`overhypeBuilder.ts:77-114`):

| `type` | What it represents | Bytes or pointer? |
| --- | --- | --- |
| `"upload"` | User's own uploaded photo | Pointer (`uploadKey`) — bytes already landed via a separate upload call |
| `"identity"` | "Use my profile photo" | Resolved server-side into `"upload"` pointing at the stored profile photo (`createOverhypeRecord.ts:205-219`); 400 if none exists |

A `"video"` variant, written only by the video pipeline, went with video in
launch Phase 4; a stored video Overhype is a soft-deleted row (migration 0103). A
`"template"` variant (a built-in gradient background) went with the templates
in launch Phase 4, removal 5; an Overhype whose recipe named one is a soft-deleted
row (migration 0106), while a gradient Overhype stored as an image before recipes
existed keeps serving from storage (ledger
[`docs/retired/README.md`](../retired/README.md), tag `pre-cut/templates`). A
`"stock"` variant (a Pexels photo, re-fetched from Pexels on every view) went
with Pexels in launch Phase 4, removal 6; an Overhype whose recipe named one is a
soft-deleted row (migration 0107), while a `photo_stock`-labelled Overhype stored
as an image keeps serving from storage (tag `pre-cut/stock-pexels`, lessons
[`docs/retired/pexels.md`](../retired/pexels.md)). The fixture exporter's
`StoredImageSourceSchema` still describes both historic variants, because old
rows carry them.

An AI-*generated* image background was just a file in object storage — it
re-entered `createOverhypeRecord` as an `"upload"`-shaped `imageSource`, same as
any other upload, which is why the Overhypes built on one still render. (The
per-fact AI gallery picker was the legacy studio's and was deleted with it;
the rest went with PuLID.) The `overhypes.image_transform` column (`"pulid"`,
`"pulid_fallback_text"`) marked a PuLID-stylized Overhype; no path has written it
since PuLID's removal, and the labels stay on old rows as history.
`templateId` is always `"photo_upload"` for a new Overhype (`createOverhypeRecord.ts`);
older rows also carry `"photo_stock"` and the gradient template ids they were
rendered on.

## Photo Overhypes

Upload: `POST /storage/upload-overhype` (`routes/storage.ts`), JPEG, PNG or
HEIC (415 otherwise), delegates to
`processAndStoreUserUpload(..., {variant:"overhype"})` — the same pipeline
used for profile photos (`userImageUpload.ts`). Every Overhype upload is stored
as JPEG (launch Phase 7, increment 7, plan `PLAN_PHASE7_IMAGE_OFFERING.md`
§7): its bytes must first decode as the type it claims (422 otherwise); a PNG
is converted by `sharp`, its transparency coming out black as the browser's
conversion does; a HEIC by the WebAssembly decoder `heic-convert` in a worker
thread (`artifacts/api-server/src/lib/heicToJpeg.ts`), because `sharp`'s prebuilt libvips has no HEVC
decoder; and the resulting JPEG goes through the same JPEG check, size limit
and moderation scans as an uploaded one. The browser still converts to JPEG
first where it can, as an optimisation, and sends a PNG or HEIC it cannot
read as it is. The framing window for a profile photo cannot do that: a HEIC
the browser cannot open is sent to `POST /storage/prepare-heic`, which hands it
back as a JPEG through the same checks and converter and stores nothing
(`heicForFraming`; 5 a day free, 10 Legendary; Issue #2189). A JPEG's picture data is stored as sent, no server-side
resize/recompress, but its embedded data is cut out first
(`artifacts/api-server/src/lib/jpegEmbeddedData.ts`, #1744): EXIF (a phone's
location among it), XMP, IPTC, comments, extra embedded pictures and anything
after the end of the image go, the colour profile and the orientation tag
stay, and the moderation scans still see the JPEG as it arrived; a row lands in
`upload_image_metadata` (schema `lib/db/src/schema/overhypes.ts:81-119`,
tracking width/height/size/Arachnid scan/`isProfile`/`transform`).

**An Overhype is a file from the moment it is saved** (launch Phase 5, plan S16,
David 2026-10-30: *"once the meme is generated it has its own life and should
not be tied back to the source photo in any way"*). `POST /overhypes`
(`createOverhypeRecord`) renders the recipe once with `generateOverhypeBuffer()`
(`artifacts/api-server/src/lib/overhypeGenerator.ts`), through `renderOverhypeRecipe`
in `artifacts/api-server/src/lib/overhypeBake.ts`, stores the JPEG at
`overhypeKey(slug, "jpg")` and only then writes the row, with `baked_at` set. The
caption is personalised with the identity the save used, the one
`rendered_fact_text` records. The recipe (`imageSource` pointer, text options,
framing, aspect) stays on the row as metadata for remix and provenance;
nothing renders from it again.

**The saved file is the preview** (#870, David 2026-11-04: *"The preview must
be pixel identical to the final meme file that is rendered."*). The builder's
`LivePreview` and the server's `generateOverhypeBuffer` both draw with one routine,
`drawOverhype` in `lib/api-zod/src/overhypeCanvas.ts`, in one logical canvas
(`OVERHYPE_CANVAS_DIMS`: 1280×720, 1080×1080, 720×1280 — the units a stored
`framingTransform` and `fontSize` are in). The server draws it scaled up to the
photo's own resolution, so the file is the preview at a larger size; the
caption's runs come from `overhypeCaption` (the shared token renderer, the name
marked so it is drawn in `OVERHYPE_NAME_COLOR`, the brand orange the fact pages
use). "Pixel identical" means identical to the eye (David, 2026-11-06): glyph
edges may differ by a shade because each canvas anti-aliases on its own; text
is placed on the alphabetic baseline because the two canvases disagree about
`"middle"`. **The watermark** says where an Overhype came from to anyone who sees it
posted elsewhere (David, 2026-11-06): "overhype.me", small, in the default
caption face, in the bottom-right corner, and moved to the nearest clear spot
(`watermarkPlacement`) when the caption would cover it. Every Overhype carries it
today; dropping it for Legendary members is a perk still to be built. Until
#870 the server had its own renderer, and every difference between the two
reached the saved file; it also drew an orange left bar, a darkening wash and
ghost "OM" letters the preview never showed, which David removed (2026-11-04).
Anything an Overhype should show is added to `drawOverhype`, never to one side.

`GET /overhypes/:slug/image` serves the stored file for a baked Overhype and for a
legacy Overhype stored before recipes existed (`imageSource === null`), with one
ETag per slug (stored files are write-once). Deleting the source photo touches
no Overhype. A recipe Overhype saved before baking (`baked_at` null) is baked by the
boot backfill (`backfillOverhypeBakes`, run from `index.ts` a few minutes after
boot; idempotent, counts logged); until then it is rendered live, as every
recipe Overhype was before. Private Overhypes get `setNoStore` instead of public
caching.

Two structural safeguards on every save, independent of Overhype type: a
tier-differentiated daily save cap (`createOverhypeRecord.ts:221-247`) and a
short-lived idempotency check keyed on the caller + a canonicalized body
hash, so a double-click can't create duplicate rows
(`createOverhypeRecord.ts:50-77,249-270`). The server never stores a
browser-rendered image: the unused client-preview path, which NSFW-classified
a canvas the browser sent, was removed when baking at save arrived (plan S16).

## The old AI image memes

**There are none.** (An Overhype made on an [AI Image](./glossary.md#ai-image) is a different, live thing.) The last user path to one, PuLID face-in-scene
stylising (the wizard's "AI you" source through `/memes/pulid-jobs`, and the
remix builder's stylise toggle through `POST /memes/ai/:factId/generate`), was
deleted in launch Phase 4, removal 3, with the `meme_pulid_stylize` and
`meme_ai_background` features (migration 0104). Launch Phase 7 rebuilds AI pictures of a real person on credits
([product strategy](./product-strategy.md#what-is-paid)). The record is the ledger row and
[`docs/retired/pulid.md`](../retired/pulid.md); the code is at the
`pre-cut/pulid` tag.

The legacy studio's AI image routes — the no-photo branch of `generate`,
`generate-v2`, `analyze-source`, the user render poll
`GET /memes/ai/renders/:renderJobId`, the per-fact AI image read and delete
`GET`/`DELETE /memes/ai/:factId/image`, and the admin scene-prompt pair —
were deleted with it (removal 1). Migration 0102 retired their queued user
render jobs. The per-fact `facts.legacyAiImages` arrays those routes served are
written by nothing and sent by nothing since launch Phase 7, increment 2,
which removed the render worker's copy into them and the facts listing's
field. Removal 11 kept them, because Taxonomy
Health's "Backfill AI memes" action still writes them; only the pipeline's
unreached per-user path went (ledger [`docs/retired/README.md`](../retired/README.md)). The generate paths lived in `routes/overhypes.ts`, not
`routes/ai.ts` — `routes/ai.ts` is fact-authoring tooling (duplicate-check,
tokenize-fact, admin enrichment tokenization), not an Overhype-creation surface.

## Tier gates

`requireRole("admin"|"legendary"|"registered")`
(`tierMiddleware.ts:19-58`) uses `req.user.realUserRole` — DB truth,
ignores the admin "view as user" toggle. `requireLegendary` is a shim for
`requireRole("legendary")` (`tierMiddleware.ts:64`).

**Gated to Legendary (or admin):** every one of these now resolves through
`featureAccess.ts` rather than a role comparison, so the grid is the place to
change them. Private Overhype visibility (Legendary-level by
default, or any tier an operator has separately granted the
`overhype_private_visibility` feature flag via Admin → Features — a caller with
neither who explicitly requests `isPublic: false` gets a 403, not a silent
downgrade to public. See
[`membership-entitlements.md`](membership-entitlements.md)'s reader
inventory for why the role-vs-tier resolution matters,
`createOverhypeRecord.ts:174-202`); the higher daily-save-cap /
higher-rate-limit tier feature.

**NOT gated by tier (auth-only):** `POST /overhypes` itself — any
authenticated user, not Legendary-only. The upload and identity
`imageSource` types carry no tier check in `createOverhypeRecord`. An
unauthenticated caller can no longer preview or download an Overhype: the render
routes answer 403 `mode_requires_auth` for every source, since the only
source a signed-out visitor could render (stock) went with Pexels. No
signed-out render returns: a fact's hero renders become examples, never Overhype
backgrounds, and the free AI picture needs a verified account
([product strategy](./product-strategy.md#what-is-free)).

**Vestigial gate — flag before touching this area:** a `meme_upload_photo`
tier feature flag exists in `tier_feature_permissions` (seeded and later
flipped on for `registered` by two migrations), but **no route or
`createOverhypeRecord` code path reads it anywhere** (repo-wide grep finds
only the migration files). Photo-upload Overhype creation is, in the actual
code today, gated by nothing beyond authentication. **Needs David
confirmation** on whether this is a removed check or an
intended-but-never-wired one before relying on either reading.

## Where media actually lives

`ObjectStorageService` (`artifacts/api-server/src/lib/objectStorage.ts`) wraps GCS via a Replit
sidecar credential exchange (`objectStorage.ts:13-31`) — still the live
storage backend today, not legacy.

| Content | Stored (real bytes)? | Key builder |
| --- | --- | --- |
| Photo Overhype background (upload) | Yes | `uploadKey()`, `storageKeys.ts:41-47` — `uploads/{hash2}/{uploadId}.{ext}` |
| Overhype image (every Overhype, baked at save) | Yes | `overhypeKey()`, `storageKeys.ts:33-38` — `overhypes/{hash2}/{slug}.{ext}` |
| An Overhype's file stored before migration 0254 | Yes | none: the row's `file_path` says where it is, under the old `memes/` prefix (`overhypeObjectPaths()` lists every form) |
| Old AI-generated background (shared gallery) | Yes | `aiBackgroundKey()`, `storageKeys.ts:14-29` — `ai-backgrounds/{hash2}/{factId}-{gender}-{uniqueKey}.{ext}` |

**Where an Overhype's file is, is what its row says** (`overhypes.file_path`,
migration 0254), never a path rebuilt from its slug: files stored before the
rename stayed under `memes/`, and a baked row without a recorded place is
refused by the database (`overhypes_baked_file_check`). Reads, screen-size
copies, enlargement, provenance, reports and the purge all ask
`storageKeys.ts`.

The `{hash2}` path segment is a 2-hex-char SHA-256 prefix of the filename
(`hashPrefix()`, `storageKeys.ts:6-11`), used to avoid sequential-prefix
hotspotting on the bucket — not a security or ownership mechanism.

**The old AI pictures** (`user_ai_images` types `reference` and `generic`,
from the styling launch Phase 4 retired) left the site with migration 0248
(W24, Issue #1566), rows and files, except any an Overhype names. All of them are
kept in the private archive folder `_archive/old-ai-pictures/`, which nothing
on the site reads ([`media-backup-and-restore.md`](../engineering/media-backup-and-restore.md),
*The archive folder*). One an Overhype names
belongs to its Overhype: the server draws the Overhype from it, and no member route
lists, serves, deletes or restores it. Removing one before its Overhypes are gone
would leave those Overhypes undrawable.

**Ownership is not the object ACL.** `user_ai_images` rows can carry a
**public** object ACL — the real authorization gate is
`userOwnsAiReferenceImage()` (`artifacts/api-server/src/lib/objectAccess.ts`), used by the AI-user-image
read route (`GET /overhypes/ai-user/image`, the Library's AI Images). Uploads instead authorize via
`userCanReadObject()` — ACL first, then a legacy upload-owner-table
fallback that also heals a missing ACL when it fires.

**Account deletion and Overhypes:** since launch Phase 5 every account
deletion — a member's own after 14 days, or an admin's removal
(`DELETE /admin/users/:id?hard=true`) at once — goes through the deletion
engine, whose purge deletes the person's Overhypes and each Overhype's own baked
file, their uploads and their generations, through preserve
([`accounts-and-auth.md`](./accounts-and-auth.md#account-deletion)). An
Overhype is no longer kept with its creator nulled. (Video artifacts were the one Overhype type the old hard delete skipped; video was
deleted in launch Phase 4 and its MP4s and stills were left unreferenced in
storage — see [`docs/retired/video.md`](../retired/video.md).)

## Files to inspect before studio/media work

- `artifacts/api-server/src/routes/overhypes.ts` — save, render.
- `artifacts/api-server/src/lib/createOverhypeRecord.ts` — the single shared
  insert path every Overhype type goes through.
- `artifacts/api-server/src/lib/validators/overhypeBuilder.ts` —
  `ImageSourceSchema`, the discriminated union.
- `artifacts/api-server/src/lib/storageKeys.ts` +
  `artifacts/api-server/src/lib/objectStorage.ts` — key patterns, GCS
  access.
- `artifacts/api-server/src/lib/objectAccess.ts` — real ownership checks
  (`userOwnsAiReferenceImage`, `userCanReadObject`), distinct from the
  object ACL.
- `artifacts/api-server/src/middlewares/tierMiddleware.ts` — `requireRole`
  / `requireLegendary`.
- `artifacts/api-server/src/lib/accountDeletion.ts` — the account purge,
  which deletes a departing person's Overhypes and baked files.
- Frontend: `components/overhype-builder/wizard/` (the one builder, reached from
  the fact page, and from "Make your own" on someone else's Overhype).
- Tests: `__tests__/createOverhypeRecord.test.ts`, `__tests__/tierMiddleware.test.ts`.
- For *what a tier is derived from*, not *what it unlocks here*:
  [`membership-entitlements.md`](./membership-entitlements.md). For the
  shared rendering machinery behind AI image generation:
  [`visual-pipeline.md`](./visual-pipeline.md).
