# Shortcuts taken (prototype, Issue #2235)

- An unfinished direction is kept in the browser it was typed in, not on the server.
- What the AI is asked (a draft, a suggestion, a read-back) is held in the server's memory: a restart loses an answer that was paid for, the page says so, and nothing is asked again by itself. Leaving the fact while the AI is working loses it too.
- An unresolved take is settled by hand: look for the clip in fal's own history.
- A deleted fact's takes stay.
- The price is a number in the code (`REEL_USD_PER_SECOND`, read with the app's own key on 2026-12-25); nothing notices if fal changes it.
- The face close-up is a fixed crop of our own example photo; a member's photo has none.
- The AI's instructions are in `lib/reels/prompts.ts` and are not shown on the AI Settings page.
- Only the newest 100 takes of a fact are listed, and there is no way to delete one.
- The clips are kept in private storage with no clean-up.
- The page does not show its build; the version is named in chat.
- The Manual does not mention the page, since only the dev site has it.
- A clip carries no provenance record of its own: it stars only our example photos and only admins on the dev site see it.
