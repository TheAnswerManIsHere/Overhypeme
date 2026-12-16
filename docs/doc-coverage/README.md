# Doc coverage: what ties the explanatory docs to the app

The metadata behind #1933's checks ([plan](../plans/PLAN_DOCS_STAY_CURRENT.md)).
It lives here, outside the documents, so help and legal text stays as readers see it.

## `anchors.json` — names help tells a reader to find

One entry per instruction in member help (`docs/manual/help/`): each bold, keyed by
document, `##` section, words and occurrence. Two **Top** controls on one page are two
entries. `pnpm --filter @workspace/overhype-me run check:doc-anchors` runs in the
Build job and fails when:

- a bold has no entry, or an entry's instruction has left its document;
- a `name` entry's `render` file is missing, a test, outside the app's source, or no
  longer reached from its `screen`'s page;
- the number of uses whose complete wording, in the declared `channel`, equals the
  instruction's words has changed;
- an `asserted` entry's test is gone, no longer names the words, or does not render
  the control through the screen's page.

The rules, including how wording is resolved and the three kinds of entry, are
[`doc-anchors.ts`](../../artifacts/overhype-me/scripts/doc-anchors.ts). When the check
fails, look at the screen: if the control changed, update help to what it now says; if
help is right and the control only moved, update the entry. A new bold needs an entry
in the same pull request.
