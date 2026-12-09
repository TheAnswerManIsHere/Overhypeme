# Example pictures with the face covered — prototype, version 1

Issue #1733. Prototype phase, `main` regime (declared by David 2026-12-08;
registry PR #1734). A short plan: these four items are the whole plan
(`.agents/PLANS.md`). Questions file:
`artifacts/overhype-me/src/components/facts/example-mask-prototype/questions.json`;
shortcuts ledger beside it, `LEDGER.md`.

## 1. The design question

On the example pictures a visitor sees, does a **carnival cut-out** over the
face, with a "{Subj} face here" label and a curved arrow, make it obvious at a
glance that the picture is waiting for **their** face — and does it fit the
site? (A pixelated face was the other candidate; David dropped it,
2026-12-08: *"Let's not do pixelated. I've abandoned that."*)

The reason is not privacy (Q1, 2026-12-08): it is making clear the example is
meant to have the visitor's face swapped in.

The questions file asks David, after using it on real examples:
1. Compared with the untouched picture, does the cut-out make it clearer the picture is for your face? (scale 1–5)
2. Does it fit the site's tone? (choice: yes / too goofy / too plain)
3. Is the cut-out's label right — "Your face here", or your name once you've typed one ("Sam's face here")? (choice: generic / name / something else)
4. Does the label with its curved arrow, placed by the moderator, read well on the picture? (choice: yes / clutters it / arrow not needed)
5. Was placing the oval and the label quick enough to do for every example at moderation? (choice: yes / too slow / needs a better tool)
6. Anything else? (free text)

The version is answered when David has answered all six, in chat.

## 2. The hypothesis it tries

**The moderator places an oval and a label; the page draws the treatment over
them** (Q1 — no change to stored pictures; David, 2026-12-08: *"let the
moderator draw and position the oval over the right location in the existing
render"* and *"let the moderator position the text with a curved arrow for
'{Subj} face here'"*):

- **Placing the oval.** In the admin Gags panel — the moderation review's Gags
  step and the Facts editor — each male example gets a **Face oval** control:
  an oval inside a **bounding box** with no fixed aspect ratio, so it can be
  made taller or skinnier. The moderator **drags it by the middle** to the
  face and **resizes it by any of the box's four corners** (the opposite corner
  stays put; the oval fills the box), then saves. **It belongs to the
  picture**: stored against the example's render, so it carries over when a
  draft example is published, a different picture chosen for the example does
  not inherit it, and a picture without one has none. Every position and size
  is stored relative to the picture, so it fits whatever size the picture is
  shown at.
- **Placing the label.** In the same control the **"{Subj} face here"** label
  has its own bounding box: dragged by the middle to a clear spot, and resized
  by its corners, the text scaling to fill the box.
- **The arrow.** A **thick, cartoon-style curved arrow** — a bold tapered
  body with a dark outline and a big arrowhead, curving smoothly like a
  hand-drawn comic arrow — runs from the label to the oval's nearest
  edge. It has a handle at its middle; **dragging the handle bends the
  curve**. An arrow nobody has bent starts with a gentle automatic curve. The
  label's box and the arrow's bend are saved with the oval.
- **The cut-out:** the oval becomes a dark hole with a stencilled rim,
  like a carnival photo board, with the label **"YOUR FACE HERE"** in the
  site's display type in the moderator's label box and its curved arrow pointing
  into the hole (just under the oval when no label box was placed); once the visitor has typed a name it reads **"SAM'S FACE
  HERE"**. Only a name the visitor typed counts: a visitor who skipped the
  name prompt (and so sees facts in the site's stand-in name) gets "YOUR FACE
  HERE".
- **The covered picture is drawn once** at the picture's own size and then
  shown exactly where the original would be, so the hero card's crop and
  letterbox still line up with the oval.
- **No oval yet:** the picture shows untouched, with a small "no oval yet" tag
  in the corner during the prototype, so David can tell a missing oval from
  choosing "untouched".
- **A switch** at the foot of the phone Facts page and under the fact page's
  "See it drawn" — **Face: cut-out | untouched** — flips every example on
  the page, remembered in the browser; **cut-out by default**.
  The build's short SHA shows beside it so feedback can name the version.

## 3. The surface

- **Where the oval and label are placed:** the admin Gags panel's male example tiles
  (moderation review, Gags step; and the Facts editor), for admins only.
- **Where it is drawn:** every place the public sees a gag example —
  - the phone Facts page's hero card (`/hot`, `/goat`, `/fresh`, `/discover`)
    **when its picture is the gag example**; a member's own Overhype on that
    card is never touched (the server already marks which it is);
  - the fact page's **"See it drawn"** block (`/facts/<id>`), signed in or out.
- **Where it is stored:** one new small table, one row per example picture
  holding its oval, label box and arrow bend, added by an additive migration (dropping the table undoes
  it); the two public reads that already return example pictures return the
  oval beside each.
- **What stays:** stored pictures, the approval rules (an oval is not required
  to approve a gag in this version), the Overhype flow's gag chooser,
  shared-link previews, every picture a member made.
- **One small touch to a production card:** the hero card is in production and
  in UAT (#1673); the change there is the picture's address alone, swapped for
  the covered one when its source is the example. Nothing about its layout or
  swipe changes.
- **Proof it works, before David is asked (the machine lanes, scaled):**
  - `ci` — the migration applies to the test database; a server test that the
    oval saves (admins only), survives publishing a draft example, and reaches
    both public reads; tests of the drawing: the oval, the label's box and the arrow's bend map to the right
    pixels at any picture size, the arrow ends on the oval's edge, the label uses the
    typed name and reads "YOUR FACE HERE" for a visitor who skipped the name
    prompt. A component test: a member's own picture on the hero card is
    never covered; the switch changes every example on the page.
  - `scripted` — a browser run on a local stack: an admin places and saves an
    oval (taller than wide), a resized label and a bent arrow on an example; then, at phone (390×844) and desktop width, the
    cut-out draws over it on the hero card (portrait and landscape) and the
    fact page, lined up with the oval, with the label and arrow
    still readable in the phone card's crop; a member's own picture stays
    untouched.
    Screenshots kept for the hand-back.
  - `live` — after the merge's sync, the dev site answers, the shipped bundle
    is the merged commit, and the migration has run (the hero-pictures read
    answers); read-only, no paid run.

## 4. What it leaves out

- Privacy (Q1): no baked-in mask, no reprocessing of stored examples.
- Finding faces automatically, by a detector or by the image model (Q3's
  options, set aside by David's choice of a moderator-placed oval).
- Requiring an oval before a gag can be approved; female and pet examples.
- The Overhype flow's gag chooser, where the example helps a member pick a
  gag and covering it would hide what they are choosing.
- Shared-link preview images.
- Hardening: rotating the oval, undo, keyboard placement, accessibility
  beyond what costs nothing. Shortcuts go in `LEDGER.md` as they are taken.
