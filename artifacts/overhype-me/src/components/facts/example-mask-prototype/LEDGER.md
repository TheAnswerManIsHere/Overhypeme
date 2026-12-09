# Example pictures with the face covered — shortcuts ledger (prototype, #1733)

One line per shortcut taken while this feature is in prototype phase. At the
flip to production this list is the scope of the hardening PR.

- The cut-out is composited in the visitor's browser on every page view (image decode, canvas, JPEG re-encode); nothing caches it across pages, and a slow phone pays for each example.
- While the cut-out draws, the example is held hidden; a picture that fails to draw shows untouched, silently.
- The "no oval yet" tag and the switch show to every visitor, signed in or out (prototype only).
- The build label beside the switch reads the Sentry release name, which is "dev" on a build without a commit.
- The admin route takes the attempt id as a 32-bit id from the path, while attempts are bigserial.
- The placement's JSON is validated by the API on write only; nothing in the database checks its shape.
- The editor has no undo and no keyboard placement; its handles are finger-sized (44px targets) but a small oval's handles can crowd the arrow's, and the oval's corners win where they overlap.
- The oval's turn is checked only to lie within a full turn either way, and its unturned box (not the turned outline) is what is kept inside the picture, so a turned oval near an edge can poke out of it.
- The rotate knob jumps below the oval when above would leave the picture; nothing else keeps a handle on screen.
- The label is one line, sized to fit its box; a long name shrinks it rather than wrapping.
- The admin editor's preview always says "YOUR FACE HERE"; a visitor's name is not previewed.
- An oval is not required to approve a gag; a published example without one shows untouched.
- Only the male example has a placement; the female and pet examples have none.
- Where the phone card crops a picture, the label and the arrow's bend are moved (and the label shrunk) to stay in view; the moderator's editor shows the whole picture, not the crop, so the card's label can sit somewhere other than where it was placed, and a strongly bent arrow can still brush the crop's edge.
- The editor's preview, the hero card and the fact page each draw the cut-out separately from one shared drawing module; only the module is tested, not that the three agree pixel for pixel.
- Version 3 puts the editor open on moderation's Approved Renders step, under each gag's hero render; the fact sheet keeps its folded copy. Nothing requires a placement before Approve for production, and the batch Ready to Publish list does not say whether one is placed.
