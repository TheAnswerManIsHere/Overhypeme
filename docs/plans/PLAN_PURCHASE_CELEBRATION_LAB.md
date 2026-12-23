# Purchase celebration lab — version 1 (prototype phase, #2186)

Short plan for a prototype's first version (`.agents/PLANS.md`): the four items are the whole plan. Scope agreed by David 2026-12-23.

## 1. The design question

What makes buying feel like an event, without making the app annoying? David answers it by playing three directions on his iPhone, each in a Legendary and a pack size, and answering `celebration-lab/questions.json` in chat: which feels extraordinary, which he would still welcome on a tenth pack, whether touching it adds enough to deserve the invitation, and whether each length is right.

## 2. The hypothesis

The buyer's own tap sets off the big moment, because a phone will usually let our page make sound only after a tap on it. Nobody has to tap: untouched, the celebration starts silently by itself, reaches its finale and leaves.

## 3. The surface

**One hidden lab page on the dev site**, where each celebration covers the whole screen, edge to edge. It is a standalone Vite HTML entry in `artifacts/overhype-me/src/components/checkout/celebration-lab/`, outside the app's router, accounts and checkout, and not in the production build. It is the pattern the drawing show lab used.

**The launcher.** A stand-in app page with some half-written work on it, so what the celebration covers and gives back is visible. It picks:
- the direction: The Entrance, The Forge, The Reaction;
- the purchase: Legendary (monthly, 20 Hy), one pack (10 Hy), three packs (30 Hy), 99 packs (990 Hy);
- a fictional buyer's name, editable, with a very long one to try;
- the device: full, light from the first frame, or reduced motion (which also follows the phone's own setting).

**An honest start.** Pressing Play is itself a tap, which a real purchase may not have. So the celebration opens after a short "confirming payment" pause and holds its sound until the buyer taps *inside* it. The first tap starts sound and asks for tilt directly, neither waiting for the other, and is also the direction's own interaction. A small line invites it and says the phone may ask about motion. If tilt is declined, touch and sound still work. Close and Mute never set off the spectacle.

**The rules every direction follows:**
- *Length:* Legendary plays for about 6 to 8 seconds and a pack for about 2, then it closes itself. The finale runs on its own clock, so touching never cuts the story short.
- *Still playing near the end:* it stays open until 2 seconds after the last touch. Leaning alone never extends it.
- *Leaving:* a large Close is there from the first frame, outside the play area. It, Escape and Back each end picture, sound and vibration at once.
- *What was bought is always readable:* "You're Legendary", or "10 Hy added. You now have 31 Hy.", as real text over the animation, said once to a screen reader. For Legendary the lab says nothing about when its Hypium arrives.
- *Mute* is the drawing screen's own remembered setting.

**The three directions:**
1. *The Entrance.* Black, then a title sequence: a searchlight finds the name, which slams in filling the width, then one impossible fact about this person going Legendary, then LEGENDARY. Leaning or dragging moves the light across the letters; a tap is a camera flash. **Pack:** one title card, the amount as the star, one sweep of light.
2. *The Forge.* The name lies in dull iron. Each blow heats it, throws sparks and lands deeper; the third takes it to white heat, shakes the whole screen, and it cools into a finished plate reading LEGENDARY. A tap is a blow where the finger lands; blows not struck strike themselves on time. **Pack:** one blow stamps the amount into a six-sided coin.
3. *The Reaction.* Six-sided Hy coins pour in and pile up; leaning slides them, a finger flings them. **Legendary:** 20 coins are drawn together, fuse and detonate into LEGENDARY and the name. **Pack:** one coin pours in for each Hy bought, 990 included, and the count runs to the exact amount. Large purchases use smaller, simpler coins in a denser cascade; the lighter version does less work per coin and never drops one.

**Look:** near-black, Overhype orange, off-white, and the site's own bold display face, Oswald (the design guide names Bebas Neue, which the site does not load). No crowns, confetti or gold gradients: the design guide keeps Legendary's everyday marks subtle, and this is the one loud moment, made loud with scale, light and impact. The impossible facts are a few lines written for the lab.

**Reused from the drawing screen (after PR #2176 merges):** its touch, tilt and shake input, iPhone and Android vibration, mute memory and rendering levels, imported, not copied. New here: a timeline for a short moment (the drawing screen's follows a minute's wait), and sounds made in code, so no recordings and no paid AI runs. The drawing screen's step-down takes about 4 seconds to react, longer than a whole pack celebration, so the lab adds a light start and steps down within half a second of unusable frames.

**Reduced motion:** a finished, well-composed still with a gentle fade, the same words and the same Close. No shake, flash or falling. **No WebGL:** the same still.

**Flashing:** no more than three full-screen flashes in any second, in every direction.

**Verification (machine lanes, scaled):**
- `ci` — typecheck; unit tests on the timeline: untouched length per purchase, blows completing themselves, an early touch never shortening the finale, a late one extending it and then releasing, the number of coins emitted and shown at 10, 30 and 990, and the flash limit.
- `scripted` — Playwright at iPhone size, on the lab page, for all six: it fills the screen, animates, reaches its finale and closes itself untouched within its length; a tap changes it and starts sound, and no sound starts before one; a granted tilt moves the Entrance's light and the Reaction's coins, and a refused one leaves dragging and flinging working; mute silences the celebration and is remembered on replay; Close, Escape and Back each end it at once with the audio stopped and the page beneath unchanged; light still animates, reduced motion shows the finished composition without moving effects, and both carry the same words; the long name fits in the loaded font; the production build contains no lab file. I read screenshots of each finale.
- `live` — after the merge's sync, the launcher itself appears at the lab address on the dev site (an unknown path also answers 200, so the status alone proves nothing).

How it feels, sounds and vibrates in the hand is David's.

**Increment test.** Makes true: six playable celebrations at one dev-site address. Bounded by: the lab folder, its tests, and nothing in checkout, Pricing, Profile or the drawing screen. Complete when: the lanes above pass and the address works on the dev site.

## 4. What it leaves out

The real purchase flow and everything that belongs to it: playing once per verified purchase, reloads, other tabs, returning work, and the locked purchase tests (next, for the winner). Real accounts, balances and Stripe. Other browsers' polish beyond iPhone Safari and Android Chrome. Any change to prices, charging or what Legendary includes. Publishing.
