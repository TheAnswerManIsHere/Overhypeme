# Shortcuts taken (prototype, Issue #2235)

- What the AI is asked (a draft, a suggestion, a read-back) is held in the server's memory: a restart loses an answer that was paid for, the page says so, and nothing is asked again by itself. Closing the fact while the AI is working loses it too.
- An unresolved take is settled by hand: look for the clip in fal's own history.
- A deleted fact's takes stay.
- The price is a number in the code (`REEL_USD_PER_SECOND`, read with the app's own key on 2026-12-25); nothing notices if fal changes it.
- The face close-up is a fixed crop of our own example photo; a member's photo has none.
- The AI's instructions are in `lib/reels/prompts.ts` and are not shown on the AI Settings page.
- Only the newest 100 takes of a video gag are listed (its chosen one always is), and there is no way to delete one.
- The clips are kept in private storage with no clean-up.
- The screen does not show its build; the version is named in chat.
- The Manual gives video gags one sentence, since only the dev site has them.
- A removed video gag keeps its row and its takes for good.
- The scores and notes David gave takes 1 to 3 stay in the database (`reel_takes.score`, `notes`) and no screen shows them.
- The words a video gag starts from are offered from one browser's storage once; two browsers holding different ones each offer their own.
- The words are saved a moment after typing stops, with no history of earlier words beyond the takes made from them.
- A clip carries no provenance record of its own: it stars only our example photos and only admins on the dev site see it.
- A video gag's steps stop at the chosen take: covering its star's face, approving it, and the announcer reading the fact wait for David's choices from the 2026-12-26 tests (`scripts/reel-lab/README.md`).
- The screens' step marks are worked out in the browser from what is saved; the server keeps no step of its own.
