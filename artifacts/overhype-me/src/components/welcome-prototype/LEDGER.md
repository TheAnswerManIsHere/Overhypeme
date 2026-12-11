# Welcome screen prototype — ledger of shortcuts

Issue #1731. Prototype phase, `main` regime (`docs/ai-context/overlay-declarations.md`, *Feature phases*). One line per shortcut, added as each is taken; at the flip to production this list is the scope of the hardening plan.

- Slow or failed loads: the screen shows an empty headline while the top three load, and the gradient while the picture loads or when a fact has none; no retry, no error message.
- The welcome line's rotation is a random pick per visit, with no memory of the last one shown.
- Desktop is the phone column centred, not a second design.
- The Facts page's own queries still run behind the welcome screen (it returns early after its hooks); nothing is shown from them.
- Version 2: every ask draws the one welcome panel (`WelcomePanel.tsx`) full screen over the page; the old sheet's two layouts, slide-in motion and backdrop are gone. "Make it about you" and a nameless "Make your own" open it through `requestIdentity`, a module-level request beside the identity decision, not through the decision itself.
- The panel takes its starting values when it mounts; a name another tab saves while it is open redraws it.
- The he/him fallback lives in this prototype's dialog and screen only (`welcomeIdentity.ts`); the identity sheet and Profile keep theirs.
- The analytics notice is a slim strip everywhere (version 2), two lines at most on a phone with a tap to read the rest; only its foot position differs on the welcome screen, through `AnalyticsNoticeHost.tsx`.
- The pronoun chips carry no pressed state for screen readers (the shared `PronounEditor`, unchanged).
- The #1 picture (2026-12-09): its frame takes the loaded picture's own ratio, guessed from the shape until it loads; the fact's lettering is fitted by measuring in a layout effect, steps of 1 px down to 18 px, then broken.
- Sideways (2026-12-10): the Facts page's message and its one tab-lifetime "view it horizontally" choice, shared with the Facts page; seen anyway, the picture keeps an upright phone's height cap, read from the screen once per render.
- Beside a tall picture (2026-12-10, Q3: 1): the name form moves into the fact's column, compact, its pronoun chips two by two through a child selector on the shared PronounEditor; it renders under the fact until the picture answers, so a name typed in that moment loses focus when the form moves.
- Version 3: a signed-out builder route redirects from the fact page (`FactDetail.tsx`) to Create account, so a make button navigates there first and is replaced; the fact page may flash its loading state. The meme builder's guest photo panel (`GuestPhotoSignupPanel.tsx`) is now unreachable and is left in place.
- Version 3: returning from Create account by Back lands on the fact page after its landing exception has lapsed, so a nameless visitor is asked there (the existing identity-flow rule, unchanged).
- Version 4 (2026-12-11): "Make it about you" leaves a fact's page too, where it duplicated Overhype me and Make a meme; the component is deleted. A nameless visitor on a shared fact now names themselves only through an in-page ask or the header's AS chip.
