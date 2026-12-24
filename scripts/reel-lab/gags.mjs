/**
 * The eight test gags for the Overhype Reel bake-off (Issue #2235).
 *
 * `card` is what David approved on 2026-12-24 (the issue comment "Test gag
 * cards, draft 3: APPROVED", which stays canonical): plain words, no camera
 * terms. `brief` is the engine-neutral director's brief made from it. The brief
 * names no engine and uses no engine's syntax; `compile.mjs` does that.
 *
 * In brief text, STAR is the person the reel is about, and {their} {them}
 * {themself} are STAR's pronouns. Write STAR, never a pronoun, as the subject
 * of a verb, so no verb has to agree with one.
 *
 * A beat's `at` is [start, end] in seconds. Exactly one beat has each of the
 * roles `setup`, `proof` and `reaction`: those are what the viewing page lines
 * clips up by. A beat with `cut` opens a new shot, framed as it says; a brief
 * with no cut is one continuous take. `check` lists the statements a clip is
 * scored against, frame by frame, and the cold reader's account is marked
 * against.
 */

const G8_CARD = {
  title: "Fitted sheet",
  idea: "The humour is the impossible act itself, so we see it happen.",
  proof: "The fold in progress, ending on the perfect square.",
  laugh: "The comparison in one frame; the other person's look.",
  tests: "Cloth and fast hand work, which engines draw worst.",
};
const G8_FACT = "{NAME} can fold a fitted sheet on the first try.";

export const GAGS = [
  {
    id: "g1",
    factId: 32,
    fact: "When {NAME} does pushups, {they} {don't} push {themself} up, {they} {push} the Earth down.",
    card: {
      title: "Pushups",
      idea: "Each push shoves the whole Earth down a few feet; each time STAR bends their arms the Earth comes back up. STAR never moves. Everything else is left behind by its own inertia, three times.",
      proof: "The hang on push 1; the laugh builds on pushes 2 and 3.",
      laugh: "Surprise, then dread, then adaptation.",
      tests: "A repeated impossible beat in rhythm; a camera locked for the whole reel; three cycles inside the length.",
    },
    brief: {
      seconds: 12,
      shape: "16:9",
      star: "man",
      setting: "a park lawn at midday with a city skyline behind it, a wooden bench at the edge of the grass",
      wardrobe: "a plain grey T-shirt and dark shorts",
      cast: ["a jogger in a yellow top, one foot up on the bench, tying a shoe", "a small brown dog lying on the grass", "a paper coffee cup on the bench"],
      camera: { framing: "Wide side view at ground height, STAR in full profile", move: "locked" },
      beats: [
        { role: "setup", at: [0, 1.5], see: "STAR holds a pushup position on the grass, arms bent, back level with the horizon. The jogger ties the shoe on the bench beside {them}." },
        { role: "proof", at: [1.5, 5], see: "STAR straightens both arms and does not rise at all. Instead the push sends the whole ground down three feet in an instant, lawn, bench and skyline together, away from under STAR, who stays hanging level at exactly the same height in the frame, arms straight, hands and toes clear of the grass. The jogger, the coffee cup and the dog stay hanging in mid-air where they were, a clear gap of daylight under each, for one held beat; then they fall and land. STAR bends both arms and the ground rises back up to meet {their} hands and toes, and the jogger's knees buckle." },
        { role: "build", at: [5, 8.5], see: "STAR straightens both arms again and the ground drops three feet again. The jogger hangs in the air, eyes wide, clutching the shoe; the coffee leaves the cup and hangs beside it as a round blob. They land, and the ground rises back." },
        { role: "reaction", at: [8.5, 12], see: "The jogger grabs the bench with both arms before the third push. The ground drops three feet and the jogger goes down with the bench this time, legs trailing up behind. The dog hops just before the drop and lands neatly on four legs. The ground rises back up one last time. STAR stays level and still, lips moving as if counting, with no voice heard." },
      ],
      sounds: ["a deep ground thud on each of the three drops", "the cup and the shoes landing just after each thud", "quiet park birdsong"],
      speech: [],
      counts: [{ word: "three", of: "feet" }],
      classes: ["repetition", "suspended-objects", "liquid", "animal"],
      check: [
        "STAR's body stays at the same height in the frame through all three pushes",
        "The ground, bench and skyline visibly drop when STAR's arms straighten",
        "The jogger, the cup and the dog hang in the air with a visible gap beneath them on the first push",
        "There are three separate pushes",
        "On the third push the jogger holds the bench and goes down with it",
        "The camera does not move and there is no cut",
        "Nobody speaks",
      ],
    },
  },
  {
    id: "g2",
    factId: 42,
    fact: "{NAME} can slam a revolving door.",
    card: {
      title: "Revolving door",
      idea: "STAR shoves one wing so hard it breaks free of the post and swings into the next, until all four are stacked flat against each other.",
      proof: "The cascade and the final stack of four, in one view.",
      laugh: "The three bangs in rhythm; then the bare post.",
      tests: "Glass; counted things (exactly four wings); a chain of cause and effect; sound.",
    },
    brief: {
      seconds: 8,
      shape: "9:16",
      star: "woman",
      setting: "a marble office lobby by day, a tall round glass drum in the middle holding a revolving door with four glass wings on one central steel post, a receptionist's desk at the near left",
      wardrobe: "a dark green coat over office clothes",
      cast: ["a receptionist in a white shirt at the desk, pen above a form"],
      camera: { framing: "Wide view from inside the lobby, the whole revolving door in frame", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2.5], see: "STAR turns away from the receptionist's desk and strides up to the revolving door." },
        { role: "proof", at: [2.5, 5.5], see: "STAR shoves the nearest glass wing with a flat palm. That wing snaps off the central post and, still upright and whole, skids round the inside of the curved drum wall into the second wing. The second snaps off and skids round into the third, and the third into the fourth. Three hard impacts, one after another, and no glass breaks." },
        { role: "reaction", at: [5.5, 8], see: "All four glass wings rest stacked flat together at one side of the drum, unbroken. The central post stands bare and the doorway is wide open. STAR walks out through it. The receptionist sits still, pen frozen above the form." },
      ],
      sounds: ["three loud glass-and-metal bangs in an even rhythm, one per impact", "footsteps on marble", "a hush after the last bang"],
      speech: [],
      counts: [{ word: "four", of: "wings" }, { word: "three", of: "impacts" }],
      classes: ["glass", "counted", "chain"],
      check: [
        "The revolving door has exactly four glass wings at the start",
        "STAR pushes one wing with an open hand",
        "The wings come off the post one after another, each set off by the one before",
        "Three separate bangs are heard",
        "At the end the wings are stacked flat together and the post is bare",
        "The glass does not shatter",
        "STAR walks out through the open doorway and the receptionist stays frozen",
      ],
    },
  },
  {
    id: "g3",
    factId: 55,
    fact: "{NAME} once parallel parked a train.",
    card: {
      title: "Parallel parked a train",
      idea: "No track anywhere. The train comes down the street like a car that has lost its grip and is slid backwards into the space, perfectly.",
      proof: "The slide into the gap and the dead stop, cars and man giving its size.",
      laugh: "The action, then STAR's small nod.",
      tests: "Scale; a heavy thing in dynamic motion; sparks and weight.",
    },
    brief: {
      seconds: 8,
      shape: "16:9",
      star: "man",
      setting: "a city street with plain tarmac and no rails, one very long empty space at the kerb with a red hatchback parked at one end and a white van at the other",
      wardrobe: "a navy work jacket",
      cast: ["a man in a brown coat on the pavement, eating a sandwich"],
      camera: { framing: "Very wide view from across the street, taking in the whole length of the empty space, both parked vehicles and the man with the sandwich", move: "locked" },
      beats: [
        { role: "setup", at: [0, 1.5], see: "The kerb space sits empty between the red hatchback and the white van. The man on the pavement bites into the sandwich." },
        { role: "proof", at: [1.5, 5.5], see: "A full-size diesel locomotive pulling two carriages skids broadside down the tarmac into view, steel wheels throwing sparks. In the same unbroken skid its tail swings in to the kerb and the whole train slides backwards into the space between the red hatchback and the white van, and stops dead with a hand's width to spare at each end, towering over both." },
        { role: "reaction", at: [5.5, 8], cut: "Medium view of the locomotive's cab window, the man on the pavement below it", see: "STAR leans out of the cab window, looks to the front, looks to the back, and gives one small nod. Below, the man has stopped chewing, the sandwich halfway to his mouth." },
      ],
      sounds: ["a long steel screech on tarmac", "one heavy thump as the train stops", "a hiss of air brakes"],
      speech: [],
      counts: [{ word: "two", of: "carriages" }],
      classes: ["scale", "vehicle"],
      check: [
        "There are no rails on the street",
        "A full-size locomotive with two carriages slides sideways with sparks at its wheels",
        "It ends up in the space between the red hatchback and the white van without touching either",
        "The train is far larger than the cars beside it",
        "STAR leans out of the cab window and nods once",
        "The man with the sandwich has stopped eating",
      ],
    },
  },
  {
    id: "g4",
    factId: 66,
    fact: "When {NAME} goes camping, bears hang up their food to keep it away from {them}.",
    card: {
      title: "Bears",
      idea: "The campsite rule, reversed.",
      proof: "The two bears hoisting the sack with STAR and the fire small in the background of the same frame.",
      laugh: "On the bears' faces and the faster pulling.",
      tests: "Real animals acting (never talking); exactly two bears; rope.",
    },
    brief: {
      seconds: 8,
      shape: "16:9",
      star: "woman",
      setting: "a pine forest clearing at dusk, a small campfire beside a fallen log",
      wardrobe: "a red checked shirt and jeans",
      cast: ["two real brown bears, full size, who never speak"],
      camera: { framing: "Medium view of STAR by the campfire", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2], see: "STAR sits on the log by the fire, shoulders loose, turning one marshmallow on a stick." },
        { role: "proof", at: [2, 5.5], cut: "Wide view from the edge of the trees, the two bears large in the foreground, STAR and the campfire small behind them", see: "Two brown bears stand on their hind legs and haul together on one rope that runs up over a branch, hoisting their own bulging sack of fish and berries high up where STAR cannot reach it. Both glance back over their shoulders at STAR." },
        { role: "reaction", at: [5.5, 8], see: "In the background STAR looks up from the marshmallow towards the bears. Both bears freeze, sack swinging. Then both pull the rope much faster." },
      ],
      sounds: ["rope creaking over a branch", "low bear huffs", "a small fire crackling"],
      speech: [],
      counts: [{ word: "two", of: "bears" }],
      classes: ["animal", "counted", "rope"],
      check: [
        "There are exactly two bears",
        "The bears stand on their hind legs and pull a rope that goes over a branch",
        "A sack rises off the ground on the rope",
        "STAR and the campfire are visible behind the bears in the same frame",
        "STAR looks up, the bears freeze, then pull faster",
        "The bears look and move like real bears and do not talk",
      ],
    },
  },
  {
    id: "g5",
    factId: 67,
    fact: "When {NAME} left for college, {they} told {their} dad,",
    card: {
      title: "Man of the house",
      idea: "The parent's line, said by the child, and the dad accepts it.",
      proof: "Close on STAR and Dad, hand on shoulder, STAR speaking.",
      laugh: "Mismatch of words and roles; then Dad's salute.",
      tests: "A line spoken by STAR in an invented voice, word for word, nothing else spoken; narrator hands over to STAR.",
    },
    brief: {
      seconds: 10,
      shape: "16:9",
      star: "man",
      setting: "a suburban driveway in morning light, a packed estate car with its boot open",
      wardrobe: "a plain college sweatshirt with no lettering",
      cast: ["Dad, a grey-haired man in slippers and a dressing gown, holding a mug of coffee by the front step"],
      camera: { framing: "Wide view of the driveway, the car, STAR and Dad", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2.5], see: "STAR pushes the car boot shut and walks up to Dad." },
        { role: "proof", at: [2.5, 7.5], cut: "Close view of STAR and Dad together, both faces visible", see: "STAR puts one hand on Dad's shoulder and holds his gaze for a moment. Then STAR speaks one line, slowly and kindly. Dad's mouth stays closed." },
        { role: "reaction", at: [7.5, 10], see: "Dad straightens his back, nods once, and salutes with the hand holding the mug. Coffee slops over the rim. STAR turns towards the car." },
      ],
      sounds: ["the boot closing with a thunk", "quiet suburban birdsong", "coffee splashing on the driveway"],
      speech: [{ by: "STAR", role: "proof", from: 4.4, line: "You're the man of the house now.", voice: "a warm, serious, adult voice" }],
      counts: [],
      classes: ["speech", "liquid"],
      check: [
        "STAR shuts the car boot",
        "STAR puts a hand on Dad's shoulder",
        "STAR says \"You're the man of the house now.\" word for word",
        "Nobody says anything else",
        "Dad nods and salutes with the hand holding the mug",
        "Coffee spills from the mug",
      ],
    },
  },
  {
    id: "g6",
    factId: 69,
    fact: "When {NAME} goes swimming, {they} {don't} get wet, the water gets {NAME}.",
    card: {
      title: "Swimming",
      idea: "The water is the one that can't touch them. It surrounds STAR but stays an inch off their skin everywhere.",
      proof: "The underwater walk with the inch of air visible all round.",
      laugh: "The dry climb-out.",
      tests: "Liquid as the star; a thin precise effect that must hold for seconds.",
    },
    brief: {
      seconds: 10,
      shape: "16:9",
      star: "man",
      setting: "a sunny outdoor public pool with pale blue tiles, a lifeguard on a high white chair",
      wardrobe: "plain blue swim shorts",
      cast: ["a lifeguard in red shorts, a whistle held between the lips"],
      camera: { framing: "Wide poolside view with the lifeguard's chair in frame", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2], see: "STAR jumps feet first off the edge into the deep end." },
        { role: "proof", at: [2, 6.5], cut: "Underwater side view, STAR in full figure on the pool floor", see: "STAR walks steadily along the tiled pool floor from left to right, completely dry, inside a thin shell of clear air that fits the exact outline of {their} body like a second skin, never a round bubble. The water stops one inch short of {their} skin, hair and shorts on every side, its surface shining like glass all round {them}." },
        { role: "reaction", at: [6.5, 10], cut: "Poolside view of the ladder, the lifeguard's chair behind it", see: "STAR climbs the ladder out of the pool with dry hair, dry skin and dry shorts, no drips at all, and walks away across the wet poolside. The whistle drops out of the lifeguard's open mouth." },
      ],
      sounds: ["one splash at the jump", "muffled underwater hush during the walk", "the whistle hitting the poolside with a small click"],
      speech: [],
      counts: [{ word: "one", of: "inch" }],
      classes: ["liquid", "thin-effect"],
      check: [
        "STAR jumps into the pool",
        "Underwater, STAR walks along the pool floor",
        "A thin layer of air is visible between the water and STAR's body all the way round",
        "The layer of air holds for the whole walk",
        "STAR climbs out completely dry",
        "The whistle falls out of the lifeguard's mouth",
      ],
    },
  },
  {
    id: "g7",
    factId: 39,
    fact: "{NAME} makes onions cry.",
    card: {
      title: "Onions",
      idea: "The onion is a little character, and STAR makes it cry.",
      proof: "The onion crying, STAR's unmoved hand beside it.",
      laugh: "The onion's face.",
      tests: "A face on an object, acting; STAR's face close (likeness).",
    },
    brief: {
      seconds: 8,
      shape: "9:16",
      star: "woman",
      setting: "a home kitchen counter in soft daylight, one wooden chopping board",
      wardrobe: "a plain linen apron over a white T-shirt",
      cast: ["one whole brown onion on the board, with a small face in its skin: two eyes and a mouth"],
      camera: { framing: "Medium view across the counter, STAR's face and the onion both in frame", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2], see: "STAR picks up a kitchen knife and looks down at the onion. The onion's two eyes look up at {them}." },
        { role: "proof", at: [2, 5.5], cut: "Close view of the onion on the board, STAR's still hand resting beside it, holding the knife", see: "The onion's lower lip wobbles, its two eyes fill, and tears roll down its skin and pool on the board. The hand holding the knife does not move." },
        { role: "reaction", at: [5.5, 8], cut: "Medium close view of STAR's face with the onion in the lower foreground", see: "STAR, dry-eyed, slowly raises one eyebrow. The onion sniffs." },
      ],
      sounds: ["a tiny wet sniffle from the onion", "small drops landing on wood", "quiet kitchen room tone"],
      speech: [],
      counts: [{ word: "one", of: "onion" }, { word: "two", of: "eyes" }],
      classes: ["face-on-object", "liquid", "small-prop"],
      check: [
        "There is one onion and it has a face with two eyes and a mouth",
        "The onion looks up at STAR",
        "Tears roll down the onion and pool on the board",
        "The knife never cuts the onion",
        "STAR's eyes stay dry and one eyebrow goes up",
        "Nobody speaks, the onion included",
      ],
    },
  },
  {
    id: "g8a",
    factId: null,
    fact: G8_FACT,
    card: { ...G8_CARD, title: "Fitted sheet (show the folding)" },
    brief: {
      seconds: 8,
      shape: "16:9",
      star: "woman",
      setting: "a tidy bedroom in daylight, a laundry basket by a made bed",
      wardrobe: "a pale blue shirt with rolled sleeves",
      cast: ["a second person sitting on the bed in a grey jumper, a crumpled ball of white fitted sheet beside them"],
      camera: { framing: "Medium wide view of STAR standing at the foot of the bed, hands and the bed both in frame", move: "locked" },
      beats: [
        { role: "setup", at: [0, 2], see: "STAR lifts a white fitted sheet out of the laundry basket. Its elastic corners pucker and it sags and bunches, refusing to hang flat." },
        { role: "proof", at: [2, 5.5], see: "STAR folds the sheet very fast with sure hands, in ordinary real-time footage: each puckered corner is seen tucking into the next, the cloth whips and snaps flat, and it gets smaller and squarer with every fold." },
        { role: "reaction", at: [5.5, 8], see: "STAR sets down a perfectly square, flat, crisp folded sheet beside the crumpled one. The second person looks at one, then at the other." },
      ],
      sounds: ["quick snaps of cotton", "a soft pat as the folded square lands on the bed"],
      speech: [],
      counts: [],
      classes: ["cloth", "hands"],
      check: [
        "The sheet starts loose, with puckered elastic corners",
        "STAR is seen folding it, fast",
        "Hands and cloth stay whole and believable while folding",
        "The result is a flat, square, crisp folded sheet",
        "The crumpled sheet and the folded one are in the same frame at the end",
        "The second person looks from one to the other",
      ],
    },
  },
  {
    id: "g8b",
    factId: null,
    fact: G8_FACT,
    card: { ...G8_CARD, title: "Fitted sheet (cut over it)", proof: "By cut: one snap, then the perfect square beside the failed one." },
    brief: {
      seconds: 7,
      shape: "16:9",
      star: "woman",
      setting: "a tidy bedroom in daylight, a laundry basket by a made bed",
      wardrobe: "a pale blue shirt with rolled sleeves",
      cast: ["a second person sitting on the bed in a grey jumper, a crumpled ball of white fitted sheet beside them"],
      camera: { framing: "Medium wide view of STAR standing at the foot of the bed, hands and the bed both in frame", move: "locked" },
      beats: [
        { role: "setup", at: [0, 3], see: "STAR lifts a white fitted sheet out of the laundry basket. Its elastic corners pucker and it sags. STAR snaps it out once at arm's length and the cloth cracks through the air." },
        { role: "proof", at: [3, 5], cut: "Close view of the bedspread, the crumpled ball of sheet at the left", see: "STAR's two hands set down the same white sheet, now a perfectly square, flat, crisp fold, beside the crumpled one." },
        { role: "reaction", at: [5, 7], see: "The second person leans into frame and looks at the crumpled sheet, then at the perfect square." },
      ],
      sounds: ["one sharp snap of cotton", "a soft pat as the folded square lands on the bed"],
      speech: [],
      counts: [],
      classes: ["cloth"],
      check: [
        "The sheet starts loose, with puckered elastic corners",
        "STAR snaps it out once",
        "There is a cut straight from the snap to the finished square",
        "The result is a flat, square, crisp folded sheet",
        "The crumpled sheet and the folded one are in the same frame",
        "The second person looks from one to the other",
      ],
    },
  },
];

export function gagById(id) {
  const gag = GAGS.find((g) => g.id === id);
  if (!gag) throw new Error(`no gag "${id}" (have ${GAGS.map((g) => g.id).join(", ")})`);
  return gag;
}

/** Who can star. The photos are the picture pipeline's example people. */
export const STARS = {
  man: { noun: "man", photo: "male.jpg", name: "Alex", they: "he", them: "him", their: "his", themself: "himself", plural: false },
  woman: { noun: "woman", photo: "female.jpg", name: "Alex", they: "she", them: "her", their: "her", themself: "herself", plural: false },
  cat: { noun: "cat", photo: "nonhuman-animal.jpg", name: "Alex", they: "it", them: "it", their: "its", themself: "itself", plural: false },
};

/** The fact as the narrator says it. A spoken line stops where STAR takes over. */
export function narration(gag, star) {
  const s = STARS[star];
  const words = { NAME: s.name, they: s.they, them: s.them, their: s.their, themself: s.themself, "don't": "doesn't", push: "pushes" };
  return gag.fact.replace(/\{([^}]+)\}/g, (_, k) => {
    if (!(k in words)) throw new Error(`${gag.id}: the narration uses an unknown token {${k}}`);
    return words[k];
  });
}
