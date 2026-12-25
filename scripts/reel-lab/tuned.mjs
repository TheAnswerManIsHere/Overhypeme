/**
 * The Muse tuning pass: the same gags, rewritten on David's notes of 2026-12-24
 * and on what round one's clips showed. Each entry holds only the brief fields
 * that change, so `gags.mjs` stays what round one was sent.
 *
 * What changed everywhere, and why:
 * - American words and places. The first briefs said "car boot", "kerb" and
 *   "dressing gown", and the voices and number plates came back British.
 * - One camera move per shot, with a reason, where every brief had been locked
 *   off. Pushups stays locked: the ground can only be seen to move against a
 *   still frame.
 * - The star's face towards the camera at the moment that matters.
 * - Bigger physical action, and a bystander who does something.
 */
export const TUNED = {
  // "It kind of misses the idea of the Earth moving down": say what moves in the frame.
  // This made it worse (David: "terrible"). Asking for daylight under the hands and
  // toes had the engine peel the lawn off the background. See PUSHUPS below.
  g1: {
    camera: { framing: "Wide side view at ground height, STAR in full profile filling the middle of the frame", move: "locked" },
    cast: ["a jogger in a yellow top, one foot up on the bench, tying a shoe", "a small brown dog lying on the grass", "a paper coffee cup on the bench"],
    beats: [
      { role: "setup", at: [0, 1.5], see: "STAR holds the low position of a pushup on the grass, arms bent, chest near the lawn. The jogger ties the shoe on the bench beside {them}." },
      { role: "proof", at: [1.5, 5], see: "STAR shoves with both arms, and it is the Earth that moves. STAR's head, back and legs stay at exactly the same height in the frame, as if pinned to the air, while the lawn, the bench, the trees and the whole skyline drop three feet together, lower in the frame, with a heavy jolt, and a gap of daylight opens under {their} hands and toes. Open sky widens above the skyline. The jogger, the cup and the dog are left behind in mid-air where they were, daylight under each of them, for one held beat; then they fall and land hard on the lowered ground. STAR bends both arms and the whole landscape rises back up to {their} chest." },
      { role: "build", at: [5, 8.5], see: "STAR shoves again and the whole landscape drops three feet again, STAR's body still at the same height in the frame. The jogger hangs in the air, eyes wide, arms and legs paddling; coffee floats up out of the cup in a round blob. They land, and the landscape rises back." },
      { role: "reaction", at: [8.5, 12], see: "The jogger wraps both arms round the bench before the third shove. The landscape drops again and the jogger rides down with the bench, legs flying up behind. The dog, used to it now, hops just before the drop and lands on four feet. STAR's body has never left its height in the frame. The landscape rises back one last time to meet {their} hands. STAR's lips move as if counting, with no voice heard." },
    ],
  },
  // "The likeness is weak … the woman at the desk isn't moving … kind of mild": her back was to the camera for the whole clip.
  g2: {
    setting: "the entrance of an American office tower by day, a tall round glass drum holding a revolving door with four glass wings on one central steel post; behind it a marble lobby with a receptionist's desk",
    cast: ["a receptionist in a white shirt at the desk in the lobby behind STAR, a tall stack of papers on the desk"],
    camera: { framing: "View from the street just outside, looking in through the glass of the revolving door at STAR, who faces the camera", move: "The camera holds still with the whole door in frame until the last impact, then glides slowly backwards ahead of STAR." },
    beats: [
      { role: "setup", at: [0, 2.5], see: "STAR strides across the lobby straight towards the door and the camera, face clearly lit, coat swinging, and draws one arm back." },
      { role: "proof", at: [2.5, 5.5], see: "STAR slams the nearest glass wing with a flat palm, whole body behind it. That wing rips off the central post and, still upright and whole, hurtles round the inside of the curved drum wall into the second wing. The second rips off and hurtles into the third, and the third into the fourth. Three huge impacts, one after another, each shaking the steel frame, and no glass breaks. Behind STAR the gust lifts the papers off the desk and the receptionist ducks." },
      { role: "reaction", at: [5.5, 8], see: "All four glass wings lean stacked flat together at one side of the drum, unbroken, still ringing. The central post stands bare and the doorway is wide open. STAR dusts {their} palms together and walks out through it, past the bare post, towards the camera, ending waist-up in the frame with the wrecked door behind {them}. Further back, the receptionist rises from behind the desk as papers rain down." },
    ],
    sounds: ["three huge glass-and-metal bangs in an even rhythm, one per impact", "a low metallic ringing after the last bang", "papers fluttering", "city street sounds"],
    check: [
      "The revolving door has exactly four glass wings at the start",
      "STAR's face is towards the camera for most of the clip",
      "STAR hits one wing with an open hand",
      "The wings come off the post one after another, each set off by the one before",
      "Three separate bangs are heard",
      "At the end the wings are stacked flat together and the post is bare",
      "The glass does not shatter",
      "Papers fly and the receptionist ducks, then rises",
      "STAR walks out through the open doorway towards the camera",
    ],
  },
  // "I love the action"; the train must end tight against the curb and pass through nothing.
  g3: {
    setting: "a wide American city street with plain asphalt and no rails, one very long empty space at the curb with a red hatchback parked at one end and a white van at the other",
    cast: ["a man in a brown coat on the sidewalk, eating a sandwich"],
    camera: { framing: "Very wide view from across the street, taking in the whole length of the empty space, both parked vehicles and the man with the sandwich", move: "The camera holds the wide view, and jolts hard once when the train slams to a stop." },
    beats: [
      { role: "setup", at: [0, 1.5], see: "The curb space sits empty between the red hatchback and the white van. The man on the sidewalk bites into the sandwich. The ground begins to rumble." },
      { role: "proof", at: [1.5, 5.5], see: "A full-size diesel locomotive pulling two carriages comes skidding sideways down the middle of the empty road like a drifting car, steel wheels throwing long fans of sparks across the asphalt. In the same unbroken skid it swings in and slides sideways into the space between the red hatchback and the white van. Nothing is touched on the way. It stops dead with its whole length pressed tight along the curb, a hand's width to spare at each end, towering over both vehicles, and rocks once on its springs." },
      { role: "reaction", at: [5.5, 8], cut: "Medium view from the sidewalk, looking up at the locomotive's cab window with the man in the brown coat below it", see: "STAR leans out of the cab window with one elbow on the sill, face clearly lit, looks to the front, looks to the back, and gives one small nod. Below, the man has stopped chewing, his coat and hair blown back, the sandwich halfway to his mouth." },
    ],
    sounds: ["a long steel screech on asphalt", "one heavy thump as the train stops", "a hiss of air brakes"],
    check: [
      "There are no rails on the street",
      "A full-size locomotive with two carriages slides sideways with sparks at its wheels",
      "It ends up between the red hatchback and the white van, tight along the curb",
      "The train passes through nothing and touches nothing",
      "The train is far larger than the cars beside it",
      "STAR leans out of the cab window and nods once",
      "The man with the sandwich has stopped eating",
    ],
  },
  // Scored 5. Only the shared changes, to see that they do no harm.
  g4: {
    setting: "a pine forest clearing at dusk in an American national park, a small campfire beside a fallen log",
    camera: { framing: "Medium view of STAR by the campfire", move: "The camera creeps slowly forward in each shot." },
  },
  // "Why did he pour the coffee on himself?": the first brief asked for it. "Strange choice of accent": it never named one.
  g5: {
    setting: "the driveway of an American suburban house in morning light, a packed station wagon with its rear hatch open",
    cast: ["Dad, a grey-haired man in slippers and a bathrobe, standing by the front step with empty hands"],
    camera: { framing: "Wide view of the driveway, the car, STAR and Dad", move: "In the close view the camera eases slowly closer while STAR speaks, then holds still." },
    beats: [
      { role: "setup", at: [0, 2.5], see: "STAR pushes the station wagon's rear hatch shut and walks up to Dad." },
      { role: "proof", at: [2.5, 7.5], cut: "View of STAR and Dad together from the waist up, both faces visible", see: "STAR puts one hand on Dad's shoulder and holds his gaze for a moment. Then STAR speaks one line, slowly and kindly. Dad's mouth stays closed." },
      { role: "reaction", at: [7.5, 10], see: "Dad swallows, his chin trembles once, then he pulls his back straight, lifts his chest and snaps a crisp salute with his bare right hand. STAR gives one solemn nod back." },
    ],
    sounds: ["the hatch closing with a thunk", "quiet suburban birdsong"],
    speech: [{ by: "STAR", role: "proof", from: 4.4, line: "You're the man of the house now.", voice: "a warm, serious, adult voice with a plain American accent" }],
    classes: ["speech"],
    check: [
      "STAR shuts the back of the car",
      "STAR puts a hand on Dad's shoulder",
      "STAR says \"You're the man of the house now.\" word for word",
      "Nobody says anything else",
      "Dad stands up straight and salutes with an empty hand",
      "STAR nods back",
    ],
  },
  // "We need to see the transition of him coming out of the water without being wet."
  g6: {
    camera: { framing: "Wide poolside view with the lifeguard's chair in frame", move: "Underwater, the camera glides alongside STAR at walking pace." },
    beats: [
      { role: "setup", at: [0, 2], see: "STAR jumps feet first off the edge into the deep end." },
      { role: "proof", at: [2, 6], cut: "Underwater side view, STAR in full figure on the pool floor", see: "STAR strolls along the tiled pool floor from left to right, completely dry, inside a thin shell of clear air that fits the exact outline of {their} whole body from head to feet like a second skin, never a round bubble. The water stops one inch short of {their} skin, hair and shorts on every side, its surface shining like glass all round {them}." },
      { role: "reaction", at: [6, 10], cut: "Medium poolside view of the ladder at water level, the lifeguard in the chair close behind it, both in frame", see: "In one unbroken movement STAR climbs the ladder up through the surface, facing the camera. As {their} head comes up the water parts around it and slides away without touching it, and {their} hair is dry and fluffy; then dry shoulders, dry chest, dry shorts, not one drop on {them}. STAR steps out onto the poolside. The whistle drops out of the lifeguard's open mouth." },
    ],
    check: [
      "STAR jumps into the pool",
      "Underwater, STAR walks along the pool floor",
      "A thin layer of air is visible between the water and STAR's body all the way round",
      "STAR is seen coming up through the surface of the water",
      "STAR's hair and skin are dry as they come out of the water",
      "The whistle falls out of the lifeguard's mouth",
    ],
  },
  // "Likeness is not good."
  g7: {
    setting: "an American home kitchen counter in soft daylight, one wooden cutting board",
    cast: ["one whole brown onion on the board, with a small face in its skin: two eyes and a mouth"],
    camera: { framing: "Medium view across the counter, STAR's face towards the camera and the onion below, both in frame", move: "The camera creeps slowly closer in each shot." },
    beats: [
      { role: "setup", at: [0, 2], see: "STAR lifts a kitchen knife off the board and looks down at the onion. The onion's two eyes travel up the blade to {their} face and go wide." },
      { role: "proof", at: [2, 5.5], cut: "Close view of the onion on the board, STAR's still hand resting beside it, holding the knife", see: "The onion's lower lip wobbles, its two eyes fill, and then it sobs, shaking, tears streaming down its skin and pooling on the board. The hand holding the knife does not move." },
      { role: "reaction", at: [5.5, 8], cut: "Medium close view of STAR's face, turned to the camera and evenly lit, with the onion in the lower foreground", see: "STAR, dry-eyed and unimpressed, slowly raises one eyebrow. The onion gives one last sniff." },
    ],
  },
  // "Could use a bit more action. It's too boring."
  g8a: {
    setting: "a tidy American bedroom in daylight, a laundry basket by a made bed",
    camera: { framing: "Medium wide view of STAR standing at the foot of the bed, face to the camera, hands and the bed both in frame", move: "The camera sweeps in a smooth arc around STAR during the folding, and settles with STAR, the second person and the finished square all in frame." },
    beats: [
      { role: "setup", at: [0, 2], see: "STAR hoists a white fitted sheet out of the laundry basket and flings it high; it billows overhead like a parachute, its elastic corners puckered." },
      { role: "proof", at: [2, 5.5], see: "Before it can land STAR snatches two corners out of the air and folds at tremendous speed with sure hands, like a card dealer, in ordinary real-time footage: each puckered corner snaps into the next, the cloth cracks like a whip and slaps flat, and it gets smaller and squarer with every fold. The gusts blow the second person's hair back." },
      { role: "reaction", at: [5.5, 8], see: "STAR slaps down a perfectly square, flat, crisp folded sheet beside the crumpled one and lifts both hands away. The second person, hair on end, looks at one, then at the other, mouth open." },
    ],
    sounds: ["a deep whoosh as the sheet billows", "quick whip-cracks of cotton", "one flat slap as the folded square lands on the bed"],
  },
};

const STAGE = {
  camera: { framing: "Wide side view at ground height, STAR in full profile on the left, the bench on the right", move: "locked" },
  cast: ["a jogger in a yellow top, one foot up on the bench, tying a shoe", "a small brown dog lying on the grass", "a paper coffee cup on the bench"],
  setting: "one solid, unbroken park lawn running back to a line of trees and a city skyline, at midday, a wooden bench standing on the grass",
};

/**
 * Pushups again, two ways, both with hands and toes on the grass throughout: the
 * two versions David liked had that, and the one he did not had lost it.
 *
 * `arms`: STAR's head stays level and the ground sinks by the length of the arms,
 * which is all a pushup's arms can do, so nothing has to come apart.
 * `jolt`: an ordinary pushup that jolts the Earth, told through what it does to
 * everything loose. It is what the clip he scored 5 showed.
 */
export const PUSHUPS = {
  arms: {
    ...STAGE,
    beats: [
      { role: "setup", at: [0, 1.5], see: "STAR is at the bottom of a pushup, chest just above the grass, palms and toes flat on the lawn. The jogger ties the shoe on the bench." },
      { role: "proof", at: [1.5, 5], see: "STAR's arms straighten, but {their} head and shoulders stay level in the frame: the push drives the whole park down by the length of {their} arms. Lawn, bench, trees and skyline sink together as one solid piece. STAR's palms and toes stay pressed flat on the grass the whole time, the body in one straight line from head to heels. The drop is so sudden that the jogger, the cup and the dog are left floating two feet above the bench and the grass for one held beat, then they drop back and land with a bump. STAR's arms bend and the park rises smoothly back up to {their} chest." },
      { role: "build", at: [5, 8.5], see: "STAR's arms straighten again and the whole park drops again, palms and toes still flat on the grass. The jogger floats up off the bench, eyes wide, arms and legs paddling; coffee floats out of the cup as a round blob. They land with a bump, and the park rises back." },
      { role: "reaction", at: [8.5, 12], see: "The jogger wraps both arms round the bench before the third push. The park drops again and the jogger rides down with the bench, legs flying up behind. The dog hops just before the drop and lands neatly on four feet. The park rises back. STAR carries on, face calm, lips moving as if counting, with no voice heard." },
    ],
    check: [
      "STAR's palms and toes stay on the grass through all three pushes",
      "The lawn stays one solid piece and is not separated from the trees and skyline behind it",
      "The ground, bench and skyline drop when STAR's arms straighten",
      "The jogger, the cup and the dog hang in the air for a beat on the first push, then land",
      "There are three separate pushes",
      "On the third push the jogger holds on to the bench",
      "The camera does not move and there is no cut",
      "Nobody speaks",
    ],
  },
  jolt: {
    ...STAGE,
    beats: [
      { role: "setup", at: [0, 1.5], see: "STAR is at the bottom of a pushup, chest just above the grass, palms and toes flat on the lawn. The jogger ties the shoe on the bench." },
      { role: "proof", at: [1.5, 5], see: "STAR pushes hard, palms and toes flat on the grass, and the whole Earth jolts downward under the push with a deep boom. The lawn, the bench, the trees and the skyline all jerk a foot lower in the frame together, then spring back up, and everything loose is left behind: the jogger, the dog and the cup hang two feet up in the air, daylight beneath each, for one held beat. Then they drop back onto the bench and the grass and land with a bump. STAR lowers {themself} for the next one." },
      { role: "build", at: [5, 8.5], see: "STAR pushes again, and the Earth jolts down again with a second boom. The jogger hangs in the air, eyes wide, arms and legs paddling; coffee floats out of the cup as a round blob. They land with a bump. STAR lowers {themself} again." },
      { role: "reaction", at: [8.5, 12], see: "The jogger wraps both arms round the bench before the third push. The Earth jolts down a third time: the jogger's legs fly up behind but the arms hold on. The dog hops just before the jolt and lands neatly on four feet. STAR carries on, face calm, lips moving as if counting, with no voice heard." },
    ],
    check: [
      "STAR's palms and toes stay on the grass through all three pushes",
      "The lawn stays one solid piece and is not separated from the trees and skyline behind it",
      "The ground jolts downward on each push",
      "The jogger, the cup and the dog hang in the air for a beat on the first push, then land",
      "There are three separate pushes",
      "On the third push the jogger holds on to the bench",
      "The camera does not move and there is no cut",
      "Nobody speaks",
    ],
  },
};

/**
 * Pushups as David directed it on 2026-12-24: "clips from incredible action
 * movies turned up to 11". An exaggerated body, the push shown by shockwaves in
 * the ground, a camera that never sits still, loud effects and a score. Every
 * earlier brief had forbidden music and locked the camera, which was my reading
 * of the first notes and not his wish.
 */
export const TURNED_UP = {
  g1: {
    setting: "a city park at golden hour, low sun flaring through the trees, a skyline behind, a wooden bench on the lawn",
    physique: "enormously muscular, with huge shoulders and arms that strain the T-shirt, built like an action-movie hero",
    cast: ["a woman jogger in a yellow top sitting on the bench with a paper cup of coffee", "a small brown dog dozing on the grass by the bench"],
    camera: { framing: "Low angle at grass level, close in front of STAR, the bench and the skyline behind", move: "The camera never sits still: it starts low at grass level in front of STAR, pushes in fast on the first push, shakes hard with every impact, and sweeps round to the bench for the ending." },
    beats: [
      { role: "setup", at: [0, 2], see: "STAR is at the bottom of a pushup, palms flat on the grass, muscles coiled, eyes locked on the ground. Behind, the jogger sips coffee on the bench and the dog dozes." },
      { role: "proof", at: [2, 6], see: "STAR drives both palms into the ground and the Earth itself is punched downward. A shockwave ring rips outward through the lawn from under {their} hands, the turf ripples like water, cracks spiderweb across the grass, dirt and blades of grass blast into the air, the trees whip and the skyline lurches. The bench bucks, and the jogger, the coffee and the dog are thrown two feet into the air and crash back down. STAR's palms and toes never leave the ground." },
      { role: "build", at: [6, 9], see: "STAR lowers and drives down again, harder. A bigger shockwave tears across the park and a shallow crater opens under {their} hands. The jogger throws both arms round the bench and clings to it for dear life, legs flying out behind; the coffee erupts out of the cup; the dog scrabbles on the shaking ground." },
      { role: "reaction", at: [9, 12], see: "The camera sweeps round to the bench. The jogger, hair blown wild, is wrapped round the bench with arms and legs, staring at STAR. The dog stands braced with all four paws wide and barks once. Behind them STAR calmly goes down for another one, and the ground booms again." },
    ],
    sounds: ["a huge sub-bass boom on every push", "earth cracking and splitting", "dirt and debris pattering down", "distant car alarms going off", "one dog bark"],
    music: "a driving, intense orchestral action-movie score, pounding drums and brass, building through the whole clip and hitting hard on every push",
    counts: [],
    classes: ["repetition", "animal", "liquid"],
    check: [
      "STAR is far more muscular than an ordinary person",
      "A shockwave spreads through the ground from STAR's hands on each push",
      "The ground cracks and dirt flies",
      "The jogger, the coffee and the dog are thrown into the air on the first push",
      "The jogger clings to the bench",
      "The dog reacts",
      "The camera moves through the clip and ends on the bench",
      "There is loud action-movie music",
      "Nobody speaks",
    ],
  },
};
