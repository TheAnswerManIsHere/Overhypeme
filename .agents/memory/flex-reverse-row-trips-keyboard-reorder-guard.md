# A `*-reverse` flex row with a link trips the keyboard guard

**The gotcha.** The keyboard guard (`e2e/a11y/keyboard.ts`, the "reordered"
rule) flags a `flex-row-reverse` (or `flex-col-reverse`) container whose
children hold two or more `a[href]` or buttons as visually reordered, **even
when one of them is `tabIndex=-1`**. The hero fact card put its picture first
in the DOM and reversed the row to show it on the right; once the picture
became a link to the fact's page, the guard failed (PR #1791).

**How to apply.** Put the DOM in visual order and use a plain `flex-row`;
never reverse a row that holds, or may later hold, a link or a button. Same
look, and DOM order then equals visual order for keyboard and screen-reader
users. A second focusable copy of a link (a picture link beside the text
link) is a duplicate Tab stop: give the decorative one `tabIndex=-1` and
`aria-hidden`.
