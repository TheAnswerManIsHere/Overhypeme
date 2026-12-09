# Welcome screen prototype — ledger of shortcuts

Issue #1731. Prototype phase, `main` regime (`docs/ai-context/overlay-declarations.md`, *Feature phases*). One line per shortcut, added as each is taken; at the flip to production this list is the scope of the hardening plan.

- Slow or failed loads: the screen shows an empty headline while the top three load, and the gradient while the picture loads or when a fact has none; no retry, no error message.
- The welcome line's rotation is a random pick per visit, with no memory of the last one shown.
- Desktop is the phone column centred, not a second design.
- The Facts page's own queries still run behind the welcome screen (it returns early after its hooks); nothing is shown from them.
- "Make it about you" opens its own small dialog (`MakeItAboutYou.tsx`), not the identity sheet, so a link-supplied name can be replaced; it saves signed-out only, as the sheet does, and is not shown signed in.
- The he/him fallback lives in this prototype's dialog and screen only (`welcomeIdentity.ts`); the identity sheet and Profile keep theirs.
- The analytics notice's thin strip is a prop on the shared notice, mounted through `AnalyticsNoticeHost.tsx`.
- The pronoun chips carry no pressed state for screen readers (the shared `PronounEditor`, unchanged).
