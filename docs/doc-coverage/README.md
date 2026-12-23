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

## `coverage.json` and `confirmed/` — the code each section describes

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

### Confirmations

`docs:confirm` writes what a pull request confirms to that branch's own file in `confirmed/`,
never edited by hand: for each section, the parts the branch changed (its text, a source, a
source it stopped declaring), fingerprinted as they were confirmed (a declaration or route over
its tokens, so comments and formatting don't count). Commit that file with the change. No two
pull requests write the same one, so confirmations never conflict (#1971).

The check compares the branch with the commit it left `main` at. A part the branch changed must
be in the branch's own file, fingerprinted as the branch now has it: code changed, or put back,
after it was confirmed must be confirmed again. A file already on `main` counts for nothing, and
may be deleted. Two pull requests that change the code behind one section are each confirmed
against their own change, not against the two together. Only when both changed the same source,
and `main` is then merged into the second branch, is that branch asked again.

`pnpm --filter @workspace/overhype-me run check:doc-coverage`
runs in the Build job and fails when:

- a section has no entry, or an entry names a section that no longer exists;
- a declared source is missing, or a route is registered more than once in its file;
- the branch changed a section's text or any of its sources and has not confirmed it. The failure names the
  section, what changed, and the command to confirm it.

When it fails, read each section it names against the change. If it is still true,
confirm it; if not, correct it first. Confirmation names sections one by one, with no
wildcard and no "all":

    pnpm --filter @workspace/overhype-me run docs:confirm 'help/facts.md#How do comments work?'

It writes only that file, so confirming a legal section never changes the
legal page, its generated module or `docs/legal/versions.lock.json`. Editing a section's
text also needs a confirmation: new prose can't bring in a claim whose sources were never
considered. Changing a declaration (adding or dropping a source) needs one too.

`scripts/replay-doc-coverage.ts <sha>…` replays the declarations over past squash commits
and lists the sections each would have asked to be confirmed; Phase 2's pull request
measured the burden with it.

## Agent-facing docs: a worklist, not a gate

The subsystem docs in `docs/ai-context/` and the runbooks in `docs/engineering/` are in the
same `coverage.json`, under `agent` (#1933, Phase 3), keyed `ai-context/<file>.md` and
`engineering/<file>.md`:

- `agent.sections` declares a document **whole**, keyed by the document alone
  (`ai-context/email.md`), or **section by section**, exactly like help
  (`ai-context/glossary.md#Payments and membership`, `#_intro`, `#<H2> > <H3>`). Section by
  section is for documents whose sections depend on unrelated code (the glossary, the
  architecture map). A document is one or the other, never both.
- `agent.excluded` lists every document that is out of scope, each with its `kind` and a one-line
  reason. The kinds are:
  - `product-intent`: strategy, brief, direction, roadmap, launch definition, decisions;
  - `process`: a contract for how agents work, or an environment;
  - `record`: a dated record, such as an audit or readiness evidence;
  - `kitt`: every file carrying `SYNCED FROM KITT`, which KITT keeps current.

  The check verifies the list against the two directories, so a new document must be declared
  or excluded in the pull request that adds it.

Agent sources can also be:

- a **directory**, written with a trailing `/` (`artifacts/api-server/src/lib/stripeCheck/`): every
  file under it except tests;
- **`@subsystem:<tag>`**: every file whose header carries that tag, except tests. It
  only supplements explicit sources. An entry made of tags alone fails, and a tag that no file
  carries is reported.

A stale agent document **fails nothing**. `check:doc-coverage` lists it as a worklist item for
the weekly pass ([`docs/engineering/doc-currency.md`](../engineering/doc-currency.md)), with each
changed source and the commit it was last confirmed at. The same applies to a declared source
that no longer resolves, which can't be confirmed until the declaration is mended. The check
still fails a declaration mistake: an agent document that is undeclared, both declared and
excluded, or declared both whole and by section; an exclusion naming no document; a KITT file
that isn't excluded as `kitt`; or an entry naming no section. To see only the worklist:

    pnpm --filter @workspace/overhype-me run check:doc-coverage -- --worklist

The worklist is computed from the code as it stands against `coverage.lock.json`, which records
what each agent document was last confirmed at, so an omitted week loses nothing. Confirming a document clears its item, whether in the weekly pass or in a pull request
that corrects it. A document declared whole is confirmed by its own key:

    pnpm --filter @workspace/overhype-me run docs:confirm 'ai-context/email.md'

## `audit-rotation.json` — the weekly cold read

The weekly pass also reads three documents cold, drawn in turn from the four trees (agent, member
help, admin help, legal). `audit-rotation.json` keeps the position: the last document audited in
each tree, and the tree the next pick comes from. `docs:audit-next` names the next three;
`docs:audit-next -- --advance` moves the position once a pass is complete, so an omitted week skips
nothing.
