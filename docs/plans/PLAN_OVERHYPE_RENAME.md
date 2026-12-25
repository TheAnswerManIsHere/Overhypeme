# One name everywhere: the finished thing is an Overhype, the bare picture is an AI Image

Acceptance lock: required

Workstream: #2297

## Summary for David

1. **Problem.** The bare AI picture is called an Overhype and the finished, captioned thing people share is called a meme, on screen and in the code, the database and the addresses.
2. **What you get.**
   - A finished Overhype lives at `/o/<slug>`, an AI Image at `/i/<slug>`. `/m/` is gone.
   - The Library opens on **My Overhypes**, then **My AI Images**, then My Photos (link keys `overhypes`, `ai-images`, `photos`).
   - Every screen, message, preview, help page, email, legal page and admin screen says "Overhype" and "AI Image", never "meme". Pricing says 1 Hy makes an AI Image and an Overhype on your own photo is free.
   - Tables, routes, stored values, files and code use the same two names.
   - Nothing a member made is lost: reactions, shares, reports and history stay with their item.
3. **What it leaves out.** Reels; redirects from old addresses; moving files already stored; rewriting history (applied migrations, dated plans).
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - The AI Image's address is `/i/<slug>`.
   - It builds after the other session's last builder increment merges.
   - The AI Image is renamed first, freeing "overhype" for the finished thing. An old `/o/` link to an AI Image then shows not-found, unless a finished Overhype has the same slug.
   - The brand shortened to "Overhype" in copy becomes "Overhype.me".
   - Instructions sent to the AI and their records, and the fact tag "internet meme", are left as written.
6. **How you'll check it.** Whether the Library's two collections make sense at a glance and the new wording reads naturally. Addresses, counts, permissions and nothing-lost are checked by automated tests.
7. **Costs and risks that are yours.**
   - **It needs your approval because its blast radius is not small:** it renames tables and stored values, touches a payments file, and reaches Stripe and Cloudflare.
   - **Undo is limited.** Each step is rehearsed and has a written reverse, usable only while nothing has been written under the new names. Once a new release starts, problems are fixed forward.
   - **Publishing** a release that carries a rename means: you pause the site, production is migrated first, you publish, it is checked and resumed. I give you the steps then.
   - **Stripe's** checkout descriptions are edited in Stripe, by you or by me on your word then.
   - Until both sessions finish, some screens still say "meme".

## Problem

David, 2026-12-24: "We should get rid of the work "meme" everywhere on the site and instead refer to them as "Overhypes". … What we're currently calling Overhypes (the bare AI image without the words) should be renamed "AI Images" or something like that. Keep the name Overhype for a completed product that is the meme." And, reversing his first answer on addresses: "Let's do it now when breaking something is cheap. … Please make overhypes use /o/ and update the library link keys. Nobody is using the site yet so we don't need to maintain consistency with the past. Make sure everything in the system is named and referenced appropriately with the new naming convention."

## Direction

Serves the product strategy's loop, personalize → render → share ([`product-strategy.md`](../ai-context/product-strategy.md)): the product's name sits on the thing that is shared, in what people read and in what the system calls it. This plan makes true that no name or word in the running system says "meme" for the finished thing or "overhype" for the bare picture.

## Product Intent

Vocabulary: an **Overhype** is the finished, captioned thing; an **AI Image** is the bare AI picture (a `user_ai_images` row of `image_type = 'member_picture'`). "Product-written" means words the product supplies, as opposed to anything a person wrote, and as opposed to an exact record of something sent or stored earlier.

- PI-1 [increment 1]: an AI Image's page is at `/i/<slug>`, and every link, preview and share the product writes for an AI Image uses that address.
- PI-2 [increment 1]: the Library tab listing bare AI pictures is **My AI Images**, at `?tab=ai-images`; search by type finds AI Images at `type=ai-images`. A link that promises the member their AI Images (the drawing-in-progress screen's, the AI Image page's) opens that collection with the promised picture or pending drawing in it. Product-written words on the screens that show an AI Image call it an "AI Image".
- PI-3 [increment 2]: a finished Overhype's page is at `/o/<slug>`, and every link, preview and share the product writes for one uses that address.
- PI-4 [increment 2]: a plain visit to the Library opens **My Overhypes**, first in the row, at `?tab=overhypes`, listing the member's finished Overhypes, those built on an AI Image included; My AI Images is second and My Photos third. Search by type finds finished Overhypes at `type=overhypes`.
- PI-5 [increment 2]: on the member screens, product-written words, accessible names, menus and dialogs included, say "Overhype" for the finished thing and never "meme": the Library (every tab, Recently deleted and its filter included), a member's public page, search, the profile and account pages, pricing and every upgrade prompt, the activity feed and Hypium statement, sign-up and onboarding, the photo-upload confirmation, the report, counter-notice and support forms, the missing-item and not-found pages, and whatever #2295's screens still say in the old words.
- PI-6 [increment 2]: where pricing or an upgrade prompt states what Hypium buys, it says one Hypium makes an AI Image, and that an Overhype on your own photo is free.
- PI-7 [increment 2]: text the server writes for a member follows the same words: a refusal or failure message, an activity line, a Hypium statement line, the title, description and image text of a link preview, and the text Share hands to another app.
- PI-8 [increment 3]: the member help pages follow the same words and addresses and describe the product as it stands after #2295; their own addresses and headings follow the new names.
- PI-9 [increment 3]: every email the product composes from now on follows the same words and addresses, in its HTML and plain text, and so does the standalone support-access page.
- PI-10 [increment 3]: the four legal pages follow the same words, the privacy page's retention table included, published as an editorial version.
- PI-11 [increment 4]: admin screens and admin help (its index included) follow the same words, the names and descriptions on the Features screen included.

## Must Not Change

- MNC-1 [increment 1]: every AI Image that exists before its rename opens afterwards for the same people, with the same picture, the same reactions and counts, the same share and report history, and the same activity entries leading to it.
- MNC-2 [increment 2]: the same for every finished Overhype, its larger ("Max it") file and its screen-size copies included.
- MNC-3 [increment 2]: a finished Overhype and an AI Image that share a numeric id keep their own reactions, shares, heat, reports and activity; neither gains or loses any to the other.
- MNC-4 [increment 2]: in the Library each collection keeps its own behaviour: its filter, its paging and count, delete and restore, the public or private control, the "Made with AI" label on an Overhype built on an AI Image, a drawing in progress and a recent failure, and the hidden-for-review card.
- MNC-5 [increment 2]: words a person wrote are shown as written. A fact, tag, comment or name containing "meme" still reads "meme".
- MNC-6 [increment 2]: a member who confirmed the photo-upload statement before the rewording is not asked again for the same photo, and an upload form opened before the release, when submitted after it, gets the reload-and-confirm answer and uploads nothing.
- MNC-7 [increment 2]: every way into the builder that exists after #2295 still arrives with its context (the photo choice, a named gag, Someone Else, a followed attempt, a return from sign-up or purchase), at its new address.
- MNC-8 [increment 3]: publishing the legal pages asks no account to accept again, and every earlier acceptance still counts.
- MNC-9 [increment 2]: what each membership tier may and may not do is unchanged by the renaming of a feature's key.
- MNC-10 [increment 1]: a report, a restriction, a preservation hold and a child-safety case on an AI Image still apply to that AI Image and to no other item; a later report on it joins its own case; resolving a report lifts only its own restriction, where today's rules lift one at all (a child-safety restriction stays). The same for a finished Overhype from increment 2.

## Settled Decisions

- **The scope** (David, 2026-12-24; Issue #2297). First: Q2 "everything" a person reads, admin last; Q3: 1, the bare picture is an "AI Image". Then his reversal of Q1 and widening: finished Overhypes use `/o/`, the Library keys change, the past need not keep working, and "everything in the system is named and referenced appropriately with the new naming convention". The glossary and `decisions.md` (PR #2299, merged before the reversal) say addresses and internal names stay; a corrective Documentation PR replaces that before the acceptance PR.
- **The names** (on my recommendation; Astra supports them):

  | | Finished Overhype | AI Image |
  |---|---|---|
  | Page | `/o/<slug>` | `/i/<slug>` |
  | Library key | `overhypes` (the default) | `ai-images` |
  | Search type | `overhypes` | `ai-images` |
  | API | `/api/overhypes` | `/api/ai-images` |
  | Stored kind | `overhype` | `ai_image` |
  | Tables | `overhypes`, `overhype_enlargements`, `quarantined_overhypes` | `user_ai_images` (unchanged: already apt, and it holds other image types too) |
  | Referring column | `overhype_id`, `overhype_slug` | `ai_image_id` |

  Activity kinds, job and queue names, feature keys, setting keys, test ids, query keys, analytics and error-tracking names, file names and code identifiers follow the same two stems. Slugs and numeric ids do not change.
- **Order: the AI Image vacates first.** "overhype" names the AI Image today in columns, kinds, routes and identifiers, and a finished one and an AI Image can share a numeric id. Increment 1 moves every AI Image name to its new one and leaves nothing called "overhype" but the brand; increment 2 then gives "overhype" to the finished thing. No single change ever has the word meaning both. Between the two, `/o/` and `/api/overhypes` answer not-found.
- **No compatibility with the past** (David's reversal): no redirect from `/m/`, no alias for old Library or search keys, one public API. A plain or filtered `/library` shows finished Overhypes.
- **What is not renamed, and why.** Applied migration files, dated plans, decisions and retired docs: history. Model instructions and stored prompt or render records: changing them changes what is drawn or falsifies the record. The fact classification value `internet_meme`: a meme in the ordinary sense. "Overhype.me", the `overhype-me` package and directory, the database role and database names, "Overhype me" (the button) and "Overhype fit": the brand, the verb and a classification field. `image_type = 'member_picture'`: says nothing wrong. An email already queued goes out as composed.
- **Files already stored stay where they are.** A stored file's key is a record of where it physically is. New files are written under the new prefix; an existing file is found at its recorded location, not by rebuilding a path from the new name. Moving every object would add copying and reconciliation for nothing a person or an agent reads.
- **This plan builds after #2295** (its `PLAN_ONE_BUILDER.md`; where this plan describes who sees a new AI Image, it uses whatever #2295's Q6 was actually settled as, read at admission). The acceptance PR is admitted and every increment built after #2295's last increment has merged, on whatever names its code then uses. David's reversal supersedes that plan's address promises (its MNC-6, and the old builder address of its PI-7); what they protect (who may open an item, and reaching the builder with the photo choice) is carried here as MNC-1, MNC-2 and MNC-7 at the new addresses. #2295's audience and discovery decisions are not reopened. Its screens' remaining old words are in this plan's sweep, since after the rename one workstream must leave the whole tree consistent; that session has been told.
- **"Overhype" alone always means the finished thing.** The brand shortened to "Overhype" in product-written copy becomes "Overhype.me".
- **The photo-upload confirmation gets a new version**; earlier versions and their recorded text are kept and honoured (MNC-6).
- **Stripe's product descriptions** live in Stripe once a product exists; the catalogue comparison does not check this wording and is left alone. Increment 3 changes the templates, reads the existing products and hands David the replacements; the external edit is authorised by him when made; done means the existing descriptions read in the new words.
- **Affected-surface inventory.** Class: any name or product-written word that says "meme" for the finished thing or "overhype" for the bare picture. Oracles, run at `bb69e3c`: `git grep -I -i -c meme -- artifacts lib scripts ':!*.md'` gives about 9,400 occurrences in 819 files; three tables and the columns `meme_id`, `meme_slug`, `overhype_id`; the kinds `'meme'` and `'overhype'` in `reactions`, `heat_events`, `item_status_records`, `content_reports`, `content_restrictions`, `share_intents`, `picture_enlargements`, `vendor_file_cleanups` and the activity records, each with a check constraint or a uniqueness rule on the kind; activity occurrence keys and JSON that embed the kind and a destination address; `image_url` values that hold an `/api/memes/…/image` address; feature keys `meme_private_visibility` and `meme_rate_limit_high`, which `tier_feature_permissions` references with cascading delete; the storage prefix `memes/`; the upload route `/api/storage/upload-meme`; the Cloudflare preview worker (`cloudflare/og-router`, `scripts/check-cloudflare.mjs`); generated API sources and outputs; and for product-written copy, the reader in `scripts/check-currency-word.mjs` pointed at "meme" (407 places) plus the shapes it misses (interpolated plurals, noun maps, possessives, hyphenated prose, the privacy retention rows, the Features labels, the admin help index, `public/support-access.html`). **All of it is re-run on `main` as #2295 leaves it when the acceptance PR is written**, and each increment's PR accounts for every hit in its part.
- **Completeness is enforced by two checks, not by the inventory.** At the end of increment 1 a name check fails the build on any identifier, file path, route, SQL name or stored-kind literal containing "overhype" outside a named list (the brand forms above, brand-prefixed Stripe metadata keys); increment 2 turns the same check to "meme", with its named list (applied migrations and their tests, the fixture adapters, model instructions, `internet_meme`, the external reporting field `potentialMeme` in `moderation/ncmecXml.ts`, the legacy storage resolver), and lets "overhype" back in. **Each check's boundary is what its increment delivers**: a name that a later increment renames with its consumers (the help page files and their generated outputs, in increment 3) is on the list by path until that increment removes the entry, and increment 4 ends with no such entry left. The word check (Proposed Design) covers product-written copy. A check is a detector, so the claim is "checked", not "cannot": a name built at run time from pieces is outside both, and none is known.
- **Now / next / never.** Now: PI-1 to PI-11. Next: nothing queued. Never, in this work: Reels; moving stored files; redirects.
- **Ceremony tier.** Production-phase product feature: full loop, acceptance lock, UAT. Increments 1, 2 and 4 carry migrations and take the migration review, written at the Opus tier; increment 3 changes two strings in a payments module and takes the payments review for them.

## Source-of-Truth Analysis

- **What kind of thing a row refers to**: the stored kind beside the id (`'overhype'`, `'ai_image'`), never the id alone, because the two can share an id. Every table that stores a kind is converted in the same migration as the others in its increment, so no reader sees two vocabularies.
- **Where a stored file is**: for a file written before increment 2, the location recorded for it; for a new one, the key derived from the new name. One resolver answers for reads, enlargement, screen-size copies, provenance, reporting and deletion; none of them rebuilds a path on its own.
- **What a tier may do**: `ENTITLEMENT_GRID` in code (`featureAccess.ts`); the live permission rows were retired by migration 0222. `feature_flags` supplies the Features screen's labels by key. The reference from `tier_feature_permissions` cascades on delete and does not follow an update, so a key is never updated or deleted under its referencing rows: the new key row is written, any remaining referencing rows (the legacy fixture has some) are re-pointed, then the old key row is removed, in one transaction.

## Proposed Design

**Two renames, each complete in itself.** Increment 1 changes every AI Image name (address, routes, Library and search keys, stored kind, referring column, activity kinds, identifiers, files, the Cloudflare worker's paths, and the product-written noun on the screens that show one). Increment 2 does the same for the finished thing and reshapes the Library. Each leaves the product working and each is one pull request, because a rename split across pull requests leaves callers and callees disagreeing.

**The Library.** `pages/Library.tsx` already reads three separate collections with their own paging, filters and controls. The change is the keys, the order of the row, which collection a plain visit opens, the labels and the copy. No record moves. Recently deleted names each item's kind in two places that must agree, the label shown and the kind names its filter searches (`api-server/src/lib/myContent.ts`): both change together.

**Stored references that are not columns.** Activity records carry the kind inside an occurrence key and a destination address inside JSON; `image_url` carries an API address. Each is rewritten by the migration that renames its kind or route, so an old notification still leads to its item and a second one is not created for the same event. Outstanding enlargement jobs and any queued work naming an old kind or route are drained or rewritten in the same step.

**Copy is rewritten by hand, where it lives.** There is no runtime translation layer and no shared vocabulary module, because the two renames collide in a sentence ("your memes and Overhypes" becomes "your Overhypes and AI Images") and a mechanical replace of either word alone leaves it wrong. The increment order does for copy what it does for names: the old-sense "Overhype" becomes "AI Image" in increment 1, "meme" becomes "Overhype" in increment 2.

**Server text.** Messages the API returns for a member, activity and statement lines, share text (`CODE_SETTINGS.shareCopy`, read directly by `routes/shareCopy.ts`) and preview cards (`routes/og.ts`) change with the screens that show them. Machine-readable codes follow the new stems with everything else.

**Help and generated passages.** Member help is generated from `docs/manual/help/`. The page files and headings are renamed for what they now describe, and every in-product link and HelpTip passage that points at one is updated with it; old help addresses are not kept. Each increment updates what its own screens generate or anchor: the doc-coverage anchors for a relabelled control (`docs/doc-coverage/anchors.json`), and the passages `doc-regions` generates from product modules (the Legendary perks), regenerated in the increment that changes the module. The perks are reworded to what is true after #2295, read from what it merged: if its Q6 settles that a new AI Image starts private for everyone, privacy is described as what Legendary actually adds, not as a general benefit. The rest of member help, with the journey as #2295 leaves it, is increment 3.

**Legal.** The four pages change wording only and are published with `editorial: true`. The privacy page's retention table is generated from `lib/db/src/privacyRetention.ts`, whose published row text changes.

**The word check.** `scripts/check-currency-word.mjs` already answers "does product-written copy contain this word" for one word. Increment 4 makes that reader serve a second word with its own named exceptions, and extends it to the shapes it misses, each with a regression example. Like the name check it is part of verification, not a product requirement.

## Data Model and Migration Impact

Migrations by SQL file, never `drizzle-kit push`. Pre-Seed, a same-release contract is allowed: old and new code never run against the same database for longer than a restart.

**Increment 1 (AI Image).** Rename `share_intents.overhype_id` to `ai_image_id` and its index; convert the kind `'overhype'` to `'ai_image'` in every place that stores it as an identity; rename activity kinds `overhype_*` to `ai_image_*`, the activity enum included; rewrite stored destination addresses (`/o/` to `/i/`) and occurrence keys.

**Increment 2 (Overhype).** Rename `memes`, `meme_enlargements`, `quarantined_memes` and their constraints, indexes and sequences; rename `meme_id`, `meme_slug` and like columns; convert the kind `'meme'` to `'overhype'`; rewrite activity keys and addresses (`/m/` to `/o/`) and `image_url` values holding the old API address; record each existing baked file's present location on its row; move the two feature keys (`meme_private_visibility`, `meme_rate_limit_high`) with the code grid and callers that read them.

**Increment 4.** Set the Features screen's `display_name` and `description`, covering each known historical wording per key and reporting any it does not recognise.

**What "every place that stores a kind" means, by inventory and not by memory.** Columns with a check or uniqueness rule on the kind (`reactions`, `heat_events`, `item_status_records`, `content_reports`, `content_restrictions`, `share_intents`, `picture_enlargements`, `vendor_file_cleanups`); **the report and preservation references** `preservation_claims.target_kind` (which blocks destruction), `handling_copies.target_kind` (which locates retained copies) and the `kind` inside `content_reports.known_copies` (through which a restriction is applied and lifted); **the child-safety case identity**, `targetKind` and `targetKey` inside `quarantined_memes.request_metadata`, which `reports/handoff.ts` reads to find the case another report belongs to and `reports/childSafetyDisposal.ts` reads to decide which cases must finish evidence disposal before an item is destroyed; **`picture_copy_conversion.kind`** (`overhype`, `meme_bake`), whose matching row `pictureCopies/work.ts` requires before it generates or repairs a screen-size copy; **`image_provenance.kind`** (`meme_bake`, `meme_live`) and its check, by which an enlargement finds an Overhype's original bake; column defaults; trigger functions; the activity enum; and status keys of the form `status:<kind>:…` that `itemStatus.ts` reads back. A reference that still says `overhype` for an AI Image when the word is given to the finished thing would attach a hold or a restriction to the finished item with the same id, so these are identities to convert. A submitted report form, a snapshot, an evidence path and recorded wording are history and are left as written: where the durable link to a case survives only inside such a record, the structured identity is converted if it is mutable, or a separate operational reference is derived beside the exact original, and an ambiguous conversion stops the migration before the old kind is reused. Conversion rows move with their source kinds keeping `covers_since`, `started_at` and `started_by`; the provenance kind changes while the recorded recipe, rendered wording, identity and physical object path stay.

**Rules that guard the data are replaced with it, in the same transaction.** Migration 0240 installed two triggers on enlargements: one refuses any change to an existing row's `source_kind`, the other checks a new AI-picture source by the literal `overhype`. A plain update fails against the first, and a changed check constraint alone leaves the second wrong. Each conversion therefore drops or disables the guarding rule, converts, and installs the rule in its new words before commit; the migration test then proves the new rule still refuses an invalid source and a later change of kind.

| Row state | After its migration |
|---|---|
| A row with the old kind or name | the new one, same id, same relations |
| A finished one and an AI Image with the same id, each with reactions, shares, heat, activity, a report, a restriction, a preservation claim, a handling copy, a known-copy entry and its own child-safety case | each keeps exactly its own (MNC-3, MNC-10) |
| A row already converted (migration run twice, or interrupted and resumed) | unchanged: every statement matches on the old value only, inside one transaction per migration |
| A kind value the migration does not know, in a column | the migration stops before reusing the name; the new check is added only when a count of such rows is zero |
| An operational reference (an activity occurrence or status key, a known-copy entry) the migration cannot parse | the migration stops and lists it: it is repaired or explained before the old word is reused, never left to change meaning. Recorded text that only mentions the word is untouched |
| An enlargement whose source has since been purged | converted; its guard rules hold afterwards |
| A stored file whose recorded location is missing at read time | reported as missing, as today; nothing is deleted |
| A soft-deleted or quarantined row | converted like any other |

**Observability.** Each migration logs, per table and per reference kind, rows converted, rows already converted and rows left.

**Reversal, and where it stops being safe.** Each migration has a written inverse, tested by running it straight after the forward migration and comparing with the start. That inverse is available only while it can be established that no process has written under the new names: the rehearsal cancels at that point and checks the migration ledger allows a clean retry. Once the new release starts, writes are assumed possible, background work included (the API registers its job handlers and starts its worker on boot), and recovery is a forward repair unless a reversal is shown to keep those writes.

**Rehearsal and fixtures.** The historical fixture and applied SQL are kept as they are. The legacy fixture loader (`testing/legacyFixture/load.ts`) reads files by old table name and then replays historical migrations (0199, 0223, 0248) that name old tables and kinds; `lib/db/src/baseline.test.ts` replays every migration after its cutoff over the final schema, and 0115 requires `memes`; `scripts/upgrade-rehearsal.ts` compares counts by unchanged table name, so a rename reads as a lost table. So: fixture table, column and kind references are translated at the loader boundary before insertion; the historical backfills it replays are adapted to the schema they run against, as `testing/stageLabelsAsOf0155.ts` already does for one; the original fixture's row counts, relationships, media and reaction totals are verified after load; the rehearsal compares each renamed table under its corresponding name; and the replay is exercised on both sides of the rename boundary. The fresh-database and populated-upgrade checks stay. Because the rehearsal restores a dated dump, current files are covered separately: a read-only reconciliation of today's stored media against the rows that point at them, run before and after, with representative old-form, new, unbaked and enlarged files, telling an object that was already missing from one the rename made unreachable (a file stored before an interrupted bake recorded its completion is one such case, `memeBake.ts`).

**Publishing.** Replit's publish compares dev's catalogue with production's and applies its own change before the app's migrations run; for a renamed table or column it offers a drop-and-add or a guessed rename, and a data step that reads the old name then finds it gone (`docs/engineering/migrations-and-backfills.md`, *Replit's publish changes production's schema before the runner does*). So **for the publish that first carries any of these migrations** (one publish may carry several increments; David chooses when): the authorised production connection is confirmed to work first; David pauses the deployment; production is migrated with the migration-only command (`pnpm --filter @workspace/db run migrate`), so Replit's comparison finds no difference; David publishes; the Cloudflare worker is deployed in the same sitting; the checks below are read; the deployment's actual state is read after the publish (whether publishing a paused deployment resumes it is unverified, `replit-environment.md`) and it is resumed if needed. If Replit's prompt still offers to drop or rename one of these tables or columns, the publish is cancelled. If the connection cannot be confirmed, the publish stays blocked, as `replit-environment.md` already says for such a release. The steps are written into `replit-environment.md` as a one-off, with who does each (`docs/engineering/deploy-and-rollback.md`: David pauses and publishes; commands run through the connector or a PR).

## Admin/User UX Impact

- **Library.** Tab row: My Overhypes, My AI Images, My Photos, then Liked, Submitted, History, Recently deleted as today. Empty states: My Overhypes invites making one from a fact; My AI Images explains that an AI Image is the picture an Overhype can be built on. Loading, error and hidden-for-review states are today's, reworded.
- **An old address** (`/m/…`, the old `/o/…` of an AI Image) shows the ordinary not-found page; an old Library key shows the default tab.
- **Admin** screens change labels, filters, tooltips and confirmations only; no control moves.
- No async surface changes shape: an enlargement or drawing in progress across a rename finishes or is retried under the new names.

## Security, Permissions, and Validation

Who may open an item is decided where it is today (`itemAccess`), renamed, with no rule changed; MNC-1 and MNC-2 test it for an owner, a stranger and an admin on a private and a public item of each kind. Route protection moves with each route to its new path; no route is added beyond the renamed ones and none is left unprotected at an old path. Generated API validation schemas are regenerated from the renamed spec. Private images, the owner-only reference-image route included, stay excluded from the edge cache at their new addresses: asserted in the worker's own tests (`edgeCache.test.ts`, `route.test.ts`), since `scripts/check-cloudflare.mjs` checks deployed configuration and a crawler and browser probe, not privacy. After deployment both public address families are probed, and cached preview responses for `/o/…` are purged or keyed apart, because that address changes meaning. A stored file's path also decides who may read it and what it is a copy of (`objectAccess.ts`, `pictureCopies/maker.ts`), so the one resolver recognises both prefixes in both directions, and permissions, copy generation and deletion are tested for each. Tier permissions follow the renamed feature keys in the code grid (MNC-9). The old upload route `/api/storage/upload-meme` is replaced by its renamed route. A form opened before the release still gets the promised answer whichever increments a publish carries: a storage upload that matches no route and carries a superseded photo-confirmation version is answered with the existing `409 photo_confirmation_outdated` and stores nothing (MNC-6). That is a refusal keyed on the version header the client already sends, not a surviving old upload API, and it stays. For the same reason a reaction sent from a page opened before the rename must not land on a different item with the same id: the renamed reaction write is told apart from the old one, so a stale request is refused, not reinterpreted.

## Testing Plan

Acceptance tests under `artifacts/overhype-me/e2e/acceptance/`, mapped in `.agents/acceptance/overhype-rename.json`, drive the app as a member with a finished Overhype on a photo, a finished Overhype on an AI Image, that used AI Image, a second AI Image never used, and an uploaded photo; and as a stranger and an admin. Invariants:

- Each kind of item opens at its new address for the right people and for nobody else, and the product's own links, previews and shares lead there; the old addresses do not open it (PI-1, PI-3, MNC-1, MNC-2).
- The Library opens on My Overhypes and each key opens its collection; search by type returns each kind under its new type, using the unused public AI Image, since #2295 removes a used one from discovery on purpose (PI-2, PI-4).
- In each collection the menu, accessible name, delete confirmation and restored item use that collection's noun; each filter narrows only its collection; Recently deleted's filter finds an item by its displayed kind; "Made with AI", a drawing in progress, a recent failure, paging, counts, the visibility control and a hidden-for-review card behave per collection (MNC-4).
- On each screen PI-5 names, product-written text contains no "meme", asserted with seeded member-written text removed first; that member's fact containing "meme" shows the word intact (MNC-5). Pricing and an upgrade prompt state the two costs (PI-6). Server-written text is obtained by doing what produces it, with a preview whose words actually change (PI-7).
- The photo-confirmation cases, the old form's actual submission included, against increment 2 and against the final release (MNC-6); each entrance to the builder, an unfinished draft and a purchase return among them, whose browser-stored keys embed the kind today (MNC-7).
- A general Library visit opens finished Overhypes, and each link promising a collection is followed to that collection with the promised item or pending drawing present, the drawing-in-progress link and the AI Image page's links included (PI-2, PI-4).
- Positive wording, not only the absence of "meme": Hypium statement lines, the Fact of the Day picture, and the Legendary redo name the AI Image where they mean it (PI-5, PI-7).
- Help; emails read on a mail-capturing stack (account deletion, an invitation, a report notice, support-access, item sharing; HTML and plain text); the support-access page; the legal pages and non-re-acceptance (PI-8 to PI-10, MNC-8). Admin screens and the Features screen (PI-11).

**Data preservation (MNC-1 to MNC-3, MNC-10) is proved below the browser as well**: a migration test, run on a populated database with the preceding rules actually installed, seeds a finished one and an AI Image with the same numeric id, different owners and audiences, and distinct reactions, shares, heat, activity, a report with a known copy, an active restriction, a preservation claim and a handling copy; runs the migration, then runs it again; and compares every relation, count, permission and destination per item, that each hold still blocks destruction of its own item only, that resolving a report lifts only its own restriction, that a new report on each item finds that item's own child-safety case and disposal considers exactly the intended cases with historical evidence unchanged (building on `childSafety.bothVersions.test.ts` and `reports.childSafetyDisposal.test.ts`), that an eligible existing picture still gets a missing screen-size copy while an older one outside the conversion window stays outside it, and that an existing finished Overhype still finds its original bake when enlarged. It proves the replaced guard rules still refuse what they refused. The inverse is run over the result and compared with the start. The tier check runs the same allowed and denied actions for each tier before and after the key move (MNC-9).

**Starting states are read off the admission head**, `main` after #2295. New addresses, keys and words enter `pending`, failing inside the obligation step; a protection that holds today enters `required`, written so that it holds across the rename (it follows the item through the product's own links, not a typed old address).

**Existing locked tests.** The acceptance PR carries the inventory of every locked spec, helper and fixture that names an old address, key, route or word (known today: `sharing.spec.ts` and `sharingKit.ts`, the child-safety fixtures, `walkOldPictures.spec.ts`, `drawingShow.spec.ts`, and whatever #2295 adds). Each is amended in the increment that replaces what it names, as the exact change both assessors agree to, keeping the behaviour it protects.

**The two checks' own tests** (`node --test scripts/__tests__/`): the name check fails on a planted identifier, file name, route, SQL name and kind literal, and passes on each named exception; the word check fails on a planted "meme" in a string, JSX text, a help page, an interpolated plural, a noun map, a possessive and hyphenated prose, and passes on a person's words, a model instruction and a code span.

Runners: `pnpm --filter @workspace/overhype-me test`, `pnpm --filter @workspace/api-server test`, `pnpm --filter @workspace/db test`, `pnpm run check:doc-anchors`, `node scripts/check-cloudflare.mjs`, and the acceptance shard (`docs/tests/TESTING.md`).

UAT, judgement only: whether the Library's first two tabs read as "finished things" and "ingredients" without explanation, and whether any reworded sentence reads oddly.

## Implementation Steps

All after #2295's last increment has merged, except step 0.

0. **Documentation PR**, now: the glossary and `decisions.md` corrected for the reversal (addresses, keys and internal names will change; the table of names above).
1. **Acceptance PR**: this plan, the manifest, the new tests, the inventories re-run, the inventory of existing locked tests.
2. **Increment 1**: the AI Image rename. PI-1, PI-2, MNC-1, MNC-10; the name check, set to "overhype".
3. **Increment 2**: the Overhype rename, the feature keys, the Library, member-facing words. PI-3 to PI-7, MNC-2 to MNC-7, MNC-9; the name check turned to "meme".
4. **Increment 3**: PI-8 to PI-10, MNC-8, the Stripe templates and hand-over.
5. **Increment 4**: PI-11, the Features labels, the word check, the last name-check exceptions removed.

Every route-changing PR updates `launch-route-scope.md` and the subsystem docs that describe the renamed interface. Each rename increment is merged when no other session has a pull request open that it would collide with beyond a merge of `main`, and the sessions with open work are told before and after.

## Risks and Mitigations

- **History attached to the wrong item**, because the two kinds share ids. Mitigated by the vacate-first order, by converting the kind and never the id, and by the seeded same-id pair in the migration test and rehearsal.
- **A stored file no longer found.** Mitigated by recording existing locations and one resolver; the rehearsal opens every existing file after the migration.
- **Production's schema changed by the publish before the migration runs.** Mitigated by migrating production first, paused, and cancelling a publish whose prompt offers to drop or rename.
- **A pull request this large hides a behaviour change.** Mitigated by keeping each rename increment to renames, their migration and the nouns, so anything else reads as out of place; and by the name check.
- **Other sessions' open work breaks on merge.** Mitigated by announcing each rename and timing it between their merges.
- **#2295 changes shape or stalls.** This plan waits; if it is abandoned, the sequencing is reopened with David.
- **A locked-test amendment is refused.** Each states the protection it keeps; three refusals over one requirement go to David.

## Questions for David

None.

## Definition of Done

- Every item in `.agents/acceptance/overhype-rename.json` is `required` and passing; none is `pending`.
- Both checks run in CI with their named exceptions and pass.
- The migrations' logs on dev show no row or reference left unconverted, and the rehearsal's comparison and the media reconciliation are in each rename PR. The same on production once David has published; the live checks wait for that publish and do not hold the merges.
- The existing Stripe product descriptions have been read back in the new words, and the Cloudflare route check passes against the deployed worker.
