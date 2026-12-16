# Doc coverage: what ties the explanatory docs to the app

The metadata behind #1933's checks ([plan](../plans/PLAN_DOCS_STAY_CURRENT.md)).
It lives here, outside the documents, so help and legal text stays as readers see it.

## `anchors.json` — names help tells a reader to find

One entry per instruction in member help (`docs/manual/help/`, keyed `help/<page>.md`)
and in the admin Manual's chapters and README (`docs/manual/*.md`, keyed
`manual/<file>.md`): each bold, and each plain-text name the classification found (an
entry with `"plain": true`, counted wherever its words appear in the section, inside a
bolded statement too), keyed by document, `##` section, words and occurrence. Two
**Top** controls on one page are two entries. Admin prose bolds many words that are not
names: those are `not-a-name` entries with a one-word reason (`emphasis`, `term`,
`description`, `structure`, `code`, `history`). A route through the console written as
one bold, **Admin → Billing → Check against Stripe**, is a `path` entry whose steps are
each checked as a name (or carry a one-word reason, like `Admin`). `pnpm --filter @workspace/overhype-me run check:doc-anchors` runs in the
Build job and fails when:

- a bold has no entry, or an entry's instruction has left its document;
- a `name` entry's (or a `path` step's) `render` file is missing, a test, outside the app's source, or no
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

## `coverage.json` and `coverage.lock.json` — the code each section describes

One entry per section of member help (`help/<page>.md`), the admin Manual
(`manual/<file>.md`, README included) and the four legal pages (`legal/<page>.md`):
each `##` heading with everything under it, keyed `<doc>#<heading>`, and `<doc>#_intro`
for the text before the first heading (a legal page's front matter is not part of it).
A section whose `###` parts describe unrelated behaviour is subdivided: once any entry
names `<doc>#<heading> > <subheading>`, every `###` under that heading is its own section.
Each entry is either

- `{ "covers": [ … ] }`: the code whose behaviour the section describes, each source a
  whole file (`artifacts/api-server/src/lib/seedInvites.ts`), a top-level declaration
  (`…/seedInvites.ts#admitBySeedInvite`), or an Express route registration as written in
  its file (`artifacts/api-server/src/routes/stripe.ts#POST /stripe/checkout`, which
  reaches an inline handler no name can); or
- `{ "none": "<one line>" }`: why the section makes no claim about code.

`coverage.lock.json` is written by `docs:confirm`, never by hand: each section's text and
each declared source, fingerprinted at its last confirmation (a declaration or route over
its tokens, so comments and formatting don't count). `pnpm --filter @workspace/overhype-me run check:doc-coverage`
runs in the Build job and fails when:

- a section has no entry, or an entry names a section that no longer exists;
- a declared source is missing, or a route is registered more than once in its file;
- a section's text or any of its sources differs from the lock. The failure names the
  section, what changed, and the command to confirm it.

When it fails, read each section it names against the change. If it is still true,
confirm it; if not, correct it first. Confirmation names sections one by one, with no
wildcard and no "all":

    pnpm --filter @workspace/overhype-me run docs:confirm 'help/facts.md#How do comments work?'

It writes only `coverage.lock.json`, so confirming a legal section never changes the
legal page, its generated module or `docs/legal/versions.lock.json`. Editing a section's
text also needs a confirmation: new prose can't bring in a claim whose sources were never
considered. Changing a declaration (adding or dropping a source) needs one too.

`scripts/replay-doc-coverage.ts <sha>…` replays the declarations over past squash commits
and lists the sections each would have asked to be confirmed; Phase 2's pull request
measured the burden with it.
