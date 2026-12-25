/**
 * The playful drawing animations, as agreed (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md; Issue #2046):
 * what a member sees, hears and can do while an Overhype is being drawn. One or more tests per plan
 * item; `.agents/acceptance/drawing-show-live.json` maps them. LOCKED once merged.
 *
 * Every test opens the real drawing screen for a picture the stubbed server says is under way, and
 * observes it at the browser's boundary (drawingShowKit.ts says how). A test about touch or tilt
 * compares two runs that differ only by the gesture, so an animation that merely moves cannot pass.
 */
import { expect, obligation, test } from "./fixture";
import {
  APPROVED, EDGE_COLOUR, MAGENTA, MAGENTA_COLOUR, QUADRANTS, QUADRANT_COLOURS, RETIRED, Screen, average, changed, colourAt, copies, distance, drawing, lasting, mostChanged, painted, stance,
  type Drawing, type Frame, type Shape,
} from "./drawingShowKit";

// A browser draws these without a graphics card here, and slower still on a busy runner.
test.describe.configure({ mode: "parallel", timeout: 240_000 });

/** Five pictures in a row: PI-2 holds them to five different animations. */
const FIVE = [0, 1, 2, 3, 4];
/** Quiet enough to be nothing at all. */
const SILENT = 0.0002;
/** Loud enough to be the music, which reaches 0.026 here. A show's own low roar reaches 0.0013 without it, and must not pass for it. */
const MUSIC = 0.005;
/** How much brighter the lightning makes the star than the same moments untouched: 2.4 times here, never less on a machine kept far too busy, and 1.5 with the crackle at half strength. */
const CRACKLES = 1.9;
/** The same moments of two untouched stretches agree within 3% here; half a crackle left over adds 40%. */
const RECOVERED = 1.2;
/** A moment of the wait with no change of phrase due for several seconds. */
const MID_PHRASE = 22_000;
/** Two runs with the same input may differ by this share of the frame; a gesture must beat it clearly. */
const ANSWERED = 0.04;
/** A page loaded afresh repeats itself less exactly, by up to 5%; a lean moves a quarter of the frame or more. */
const LEANED = 0.12;

const near = (a: number[], b: number[], within: number) => a.every((v, i) => Math.abs(v - b[i]!) <= within);
const QUARTERS: Record<keyof typeof QUADRANT_COLOURS, [number, number, number, number]> = { tl: [0.1, 0.1, 0.4, 0.4], tr: [0.6, 0.1, 0.9, 0.4], bl: [0.1, 0.6, 0.4, 0.9], br: [0.6, 0.6, 0.9, 0.9] };
/** The outermost line of the frame along each side, clear of its corners. */
const SIDES: Array<[number, number, number, number]> = [[0.2, 0, 0.8, 0.01], [0.2, 0.99, 0.8, 1], [0, 0.2, 0.01, 0.8], [0.99, 0.2, 1, 0.8]];
/** Whether the frame is filled by the four-colour picture, each colour in its own corner. Zoomed into or not, it has appeared: this is what must not be so before its time. */
const showsQuadrants = (f: Frame) => (Object.keys(QUARTERS) as Array<keyof typeof QUARTERS>).every((k) => near(colourAt(f, ...QUARTERS[k]), QUADRANT_COLOURS[k], 45));
/** Whether that picture is there whole: its edge along every side of the frame too. This is what must be so once it is ready. */
const showsWhole = (f: Frame) => showsQuadrants(f) && SIDES.every((side) => near(colourAt(f, ...side), EDGE_COLOUR, 60));

/** The show on screen is one of the five: nothing else said about a show means anything until it is. */
async function isOneOfTheFive(s: Screen): Promise<void> { expect(APPROVED as readonly string[]).toContain(await s.name()); }

/** Turns the sound off the way a member does; it is remembered from then on. */
async function muteOnce(s: Screen): Promise<void> {
  if ((await s.mute.getAttribute("aria-pressed")) !== "true") await s.mute.click();
}

/** A gesture lasting exactly 720 ms, from a phone held level, seen as it happens and as it settles: any two of these runs are read at the same moments. */
type Gesture = (s: Screen) => Promise<void>;
async function played(s: Screen, d: Drawing, gesture: Gesture, open = () => s.open(d)): Promise<Frame[]> {
  await open();
  await s.tilt(0, 0);
  await s.run(80);
  await gesture(s);
  const out: Frame[] = [];
  for (const wait of [0, 160, 400]) { await s.run(wait); out.push(await s.shot()); }
  return out;
}
const nothing: Gesture = (s) => s.run(720);
/** Both too short to be a long press, whose own surprise would tell them apart. */
const pressedStill: Gesture = async (s) => { await s.run(360); await s.down(0.2, 0.85); await s.run(360); await s.up(); };
/** Each gesture must differ from a run left alone, and a drag from a finger that only presses. */
const GESTURES: Array<[string, Gesture]> = [
  ["a drag", async (s) => {
    await s.run(360);
    await s.down(0.2, 0.85);
    for (const [x, y] of [[0.3, 0.6], [0.4, 0.35], [0.5, 0.6], [0.6, 0.35], [0.7, 0.6], [0.8, 0.35]] as const) { await s.move(x, y); await s.run(60); }
    await s.up();
  }],
  ["a tap", async (s) => { await s.run(654); await s.tap(0.5, 0.8); }],
  ["a tilt to the side", async (s) => { await s.tilt(20, 0); await s.run(720); }],
  ["a tilt back", async (s) => { await s.tilt(0, -20); await s.run(720); }],
];

// ── what is shown ────────────────────────────────────────────────────────────

test("every picture shows one of the five approved animations, live and different from the others, and none of the old eight", async ({ page }) => {
  const five = FIVE.map((ordinal) => drawing({ attemptId: 10 + ordinal, ordinal, elapsedMs: 40_000 }));
  const s = await Screen.prepare(page, five);
  const seen: Array<{ name: string; early: Frame; late: Frame }> = [];
  for (const d of five) {
    await s.open(d);
    const early = await s.shot();
    await s.run(700);
    seen.push({ name: await s.name(), early, late: await s.shot() });
  }
  await obligation("PI-1", async () => {
    for (const { name, early, late } of seen) {
      expect(APPROVED as readonly string[]).toContain(name);
      expect(RETIRED as readonly string[]).not.toContain(name);
      expect(changed(early, late), `${name} moves`).toBeGreaterThan(0.02);
    }
    for (const a of seen) for (const b of seen) if (a !== b) expect(changed(a.late, b.late, 30), `${a.name} and ${b.name} are different animations`).toBeGreaterThan(0.15);
  });
});

test("any five pictures in a row show five different animations, wherever in the member's history the row starts", async ({ page }) => {
  const rows = [[7, 3], [0, 2], [41, 6]].flatMap(([seed, from]) => FIVE.map((i) => drawing({ attemptId: 100 * (seed! + 1) + i, seed, ordinal: from! + i })));
  const s = await Screen.prepare(page, rows);
  const names: string[] = [];
  for (const d of rows) {
    // By its link each time, as a member coming back does.
    await page.goto(`/facts/1331/ai-image?attempt=${d.attemptId}`);
    await s.until(() => s.section.isVisible(), 20);
    names.push(await s.name());
  }
  await obligation("PI-2", async () => {
    for (let i = 0; i < names.length; i += 5) expect([...names.slice(i, i + 5)].sort()).toEqual([...APPROVED].sort());
  });
});

for (const ordinal of FIVE) {
  test(`picture ${ordinal + 1} of five in a row: its animation answers a drag, a tap, and a tilt on each axis, with sound on or off`, async ({ page }) => {
    const d = drawing({ ordinal, elapsedMs: 40_000 }); // Well into the wait, with plenty on screen to play with.
    const runs = copies(d, 2 * (3 + GESTURES.length));
    const s = await Screen.prepare(page, [d, ...runs]);
    await s.open();
    await obligation("PI-3", async () => {
      await isOneOfTheFive(s);
      for (const sound of ["on", "off"]) {
        if (sound === "off") await muteOnce(s);
        const quiet = await played(s, runs.shift()!, nothing);
        const again = mostChanged(quiet, await played(s, runs.shift()!, nothing));
        const pressed = await played(s, runs.shift()!, pressedStill);
        for (const [what, gesture] of GESTURES) {
          const answer = await played(s, runs.shift()!, gesture);
          const share = Math.min(mostChanged(quiet, answer), what === "a drag" ? mostChanged(pressed, answer) : 1);
          expect.soft(share, `${await s.name()} answers ${what}, sound ${sound} (left alone twice, it differs by ${again.toFixed(3)})`).toBeGreaterThan(Math.max(ANSWERED, again * 1.5));
        }
      }
    });
  });

  test(`picture ${ordinal + 1} of five in a row: a long press and a shake each bring a surprise beside the phrase, never a score`, async ({ page }) => {
    const first = drawing({ ordinal, elapsedMs: MID_PHRASE });
    const [second] = copies(first, 1) as [Drawing];
    const s = await Screen.prepare(page, [first, second]);
    await s.open(first);
    const phrase = await s.phrase.innerText();
    expect(phrase).not.toBe("");
    await obligation("PI-12", async () => {
      await isOneOfTheFive(s);
      for (const surprise of ["a long press", "a shake"]) {
        if (surprise === "a shake") await s.open(second);
        await expect(s.wink).toHaveText("");
        if (surprise === "a shake") { await s.shake(); await s.run(200); }
        else { await s.down(0.5, 0.8); for (let i = 0; i < 25 && !(await s.wink.innerText()); i++) await s.run(100); await s.up(); }
        await expect(s.wink, surprise).toHaveText(/\w+/);
        await expect(s.wink).not.toHaveText(/\d|score|points?\b|level up/i);
        await expect(s.phrase).toBeVisible();
        await expect(s.phrase).toHaveText(phrase);
        await s.run(5_000);
        await expect(s.wink).toHaveText("");
      }
    });
  });

  test(`picture ${ordinal + 1} of five in a row: playing never makes the picture look nearer`, async ({ page }) => {
    const now = drawing({ attemptId: 20, ordinal, elapsedMs: 12_000 });
    const [again] = copies(now, 1) as [Drawing];
    // Ten seconds further on: play must not be mistaken for even that much progress.
    const later = drawing({ attemptId: 21, ordinal, elapsedMs: 22_000 });
    const s = await Screen.prepare(page, [now, later, again]);
    // As long as the play below: three drags of 990 ms, four taps and a shake of eight jolts at 66 ms each.
    const PLAY_MS = 3 * 990 + (4 + 8) * 66;
    const look = async (d: Drawing, play?: () => Promise<void>) => {
      await s.open(d);
      await s.tilt(0, 0);
      if (play) await play(); else await s.run(PLAY_MS);
      const busy = await s.shot();
      await s.tilt(0, 0);
      await s.run(5_000);
      const bar = await s.bar();
      const after: Frame[] = [];
      for (let i = 0; i < 10; i++) { after.push(await s.shot()); await s.run(390); }
      return { busy, settled: average(after), bar };
    };
    const plain = await look(now);
    const ahead = await look(later);
    const busy = await look(again, async () => {
      for (let i = 0; i < 3; i++) { await s.drag(); await s.tilt(i % 2 ? 20 : -20, 15); }
      for (let i = 0; i < 4; i++) await s.tap(0.3 + i * 0.13, 0.7);
      await s.shake();
    });
    expect(ahead.bar).toBeGreaterThan(plain.bar + 10);
    await obligation("PI-13", async () => {
      await isOneOfTheFive(s);
      expect(changed(plain.busy, busy.busy), "the play was felt").toBeGreaterThan(ANSWERED);
      expect(Math.abs(busy.bar - plain.bar), "the bar").toBeLessThan(3);
      expect(distance(busy.settled, plain.settled), "the animation's own sign of progress").toBeLessThan(distance(busy.settled, ahead.settled));
    });
  });

  test(`picture ${ordinal + 1} of five in a row: its own music plays from the start, and every tap adds its sound`, async ({ page }) => {
    const first = drawing({ ordinal });
    const [untouched, tapped] = copies(first, 2) as [Drawing, Drawing];
    const s = await Screen.prepare(page, [first, untouched, tapped]);
    await s.open();
    await obligation("PI-4", async () => {
      expect((await s.listen(1200)).rms, "music").toBeGreaterThan(MUSIC);
      // Without its music, the show's own sound: two taps, far enough apart that the first has died away, each against the same moments of an untouched run.
      s.audioAnswer = "hold";
      const heard = async (d: Drawing, touch: () => Promise<void>) => {
        await s.open(d, "reload");
        await s.listen(1200);
        const out: number[] = [];
        for (let i = 0; i < 2; i++) { out.push((await s.listen(700, touch)).rms); await s.listen(2500); }
        return out;
      };
      const quiet = await heard(untouched, () => s.run(66));
      const taps = await heard(tapped, () => s.tap(0.5, 0.8));
      for (const i of [0, 1]) expect(taps[i], `tap ${i + 1}, against ${quiet[i]} untouched`).toBeGreaterThan(Math.max(SILENT * 2, quiet[i]! * 1.3));
    });
  });
}

// ── sound ────────────────────────────────────────────────────────────────────

test("five pictures in a row play five different recordings, all from our own site", async ({ page }) => {
  const five = FIVE.map((ordinal) => drawing({ attemptId: 10 + ordinal, ordinal }));
  const s = await Screen.prepare(page, five);
  const outside: string[] = [];
  page.on("request", (r) => { if (r.resourceType() === "media" || /\.(mp3|m4a|aac|ogg|opus|wav)(\?|$)/.test(r.url())) if (new URL(r.url()).origin !== new URL(page.url()).origin) outside.push(r.url()); });
  // A picture may load its music in more than one file; its first is its own.
  const own: string[] = [];
  for (const d of five) { const from = s.recordings.length; await s.open(d); own.push(s.recordings[from] ?? "none"); }
  await obligation("PI-10", async () => {
    expect(own).not.toContain("none");
    expect(new Set(own).size).toBe(5);
    expect(outside).toEqual([]);
  });
});

test("lightning crackles only while a finger is on the star", async ({ page }) => {
  const first = drawing({ ordinal: 1 });
  const [untouched, touched] = copies(first, 2) as [Drawing, Drawing];
  const s = await Screen.prepare(page, [first, untouched, touched]);
  await obligation("PI-4", async () => {
    // The music brightens and dims by itself, so a touched run is held against the same moments of an untouched one.
    const heard = async (d: Drawing, press: () => Promise<void>, release: () => Promise<void>) => {
      await s.open(d, "reload");
      expect(await s.name()).toBe("star");
      const before = (await s.listen(1200)).bright;
      await press();
      const held = (await s.listen(1200)).bright;
      await release();
      await s.listen(1200);
      return { before, held, after: (await s.listen(1200)).bright };
    };
    const nothing = async () => {};
    const quiet = await heard(untouched, nothing, nothing);
    const star = await heard(touched, () => s.down(0.3, 0.3), () => s.up());
    const readings = `untouched ${JSON.stringify(quiet)}, touched ${JSON.stringify(star)}`;
    expect(star.held, `a finger on the star, against the same moment untouched: ${readings}`).toBeGreaterThan(quiet.held * CRACKLES);
    expect(star.held, `against the moment before the touch: ${readings}`).toBeGreaterThan(star.before * 1.5);
    expect(star.held, `against the moment after it: ${readings}`).toBeGreaterThan(star.after * 1.5);
    expect(star.after, `let go, against the same moment untouched: ${readings}`).toBeLessThan(quiet.after * RECOVERED);
  });
});

test("everything falls silent once the picture is ready, and stays silent", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  await s.open();
  await obligation("PI-4", async () => {
    expect((await s.listen(1000)).rms).toBeGreaterThan(MUSIC);
    await s.finish();
    await s.listen(4000);
    for (let i = 0; i < 2; i++) { expect((await s.listen(800, () => s.tap())).rms).toBeLessThan(SILENT); }
  });
});

test("music that arrives after the picture is ready never starts", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  s.audioAnswer = "hold";
  await s.open();
  await obligation("PI-4", async () => {
    expect(s.recordings.length, "it was on its way").toBeGreaterThan(0);
    await s.finish();
    await s.listen(3800);
    s.releaseAudio();
    expect((await s.listen(1500)).rms).toBeLessThan(SILENT);
  });
});

test("leaving the screen stops all of it", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  await s.open();
  await obligation("PI-4", async () => {
    expect((await s.listen(1000)).rms).toBeGreaterThan(MUSIC);
    const arrive = await s.leave();
    await s.listen(600);
    expect((await s.listen(800)).rms, "while the next page loads").toBeLessThan(SILENT);
    arrive();
    await s.listen(600);
    expect((await s.listen(800)).rms, "once it is there").toBeLessThan(SILENT);
  });
});

test("music that arrives after leaving the screen never starts", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  s.audioAnswer = "hold";
  await s.open();
  await obligation("PI-4", async () => {
    expect(s.recordings.length, "it was on its way").toBeGreaterThan(0);
    const arrive = await s.leave();
    s.releaseAudio();
    await s.listen(600);
    expect((await s.listen(1500)).rms, "while the next page loads").toBeLessThan(SILENT);
    arrive();
    await s.listen(600);
    expect((await s.listen(800)).rms, "once it is there").toBeLessThan(SILENT);
    expect(await s.kit("playing")).toEqual([]);
  });
});

test("mute silences it, and is remembered for the next picture and after a reload", async ({ page }) => {
  const [one, two] = [drawing({ attemptId: 5 }), drawing({ attemptId: 6, ordinal: 1 })];
  const s = await Screen.prepare(page, [one, two]);
  await s.open(one);
  await obligation("PI-5", async () => {
    await expect(s.mute).toBeVisible();
    expect((await s.listen(1000)).rms).toBeGreaterThan(MUSIC);
    await expect(s.mute).toHaveAttribute("aria-pressed", "false");
    await s.mute.click();
    await s.listen(500);
    await expect(s.mute).toHaveAttribute("aria-pressed", "true");
    expect((await s.listen(800, () => s.tap())).rms).toBeLessThan(SILENT);
    for (const d of [two, one]) {
      await s.open(d, d === two ? "switch" : "reload");
      await expect(s.mute).toHaveAttribute("aria-pressed", "true");
      expect((await s.listen(800, () => s.tap())).rms).toBeLessThan(SILENT);
    }
  });
});

test("a show that starts muted leaves the phone's audio alone, and sounds once unmuted without starting again", async ({ page }) => {
  const d = drawing();
  const s = await Screen.prepare(page, [d]);
  await s.open();
  await obligation("PI-5", async () => {
    await expect(s.mute).toBeVisible();
    await muteOnce(s);
    await s.open(d, "reload");
    const a = await s.shot();
    await s.run(700);
    expect(changed(a, await s.shot()), "it still plays").toBeGreaterThan(0.02);
    expect(await s.kit("contexts"), "nothing of ours claims the audio").toBe(0);
    const canvas = await s.canvas.elementHandle();
    const before = await s.shot();
    await s.mute.click();
    expect(distance(before, await s.shot()), "no restart").toBeLessThan(12);
    expect(await canvas!.evaluate((el) => el.isConnected), "no restart").toBe(true);
    expect((await s.listen(1500)).rms).toBeGreaterThan(MUSIC);
  });
});

// ── the one button ───────────────────────────────────────────────────────────

for (const [waiting, browser] of [
  ["sound and tilt", { soundNeedsTap: true, tiltPrompt: "granted" }],
  ["sound", { soundNeedsTap: true }],
  ["tilt", { tiltPrompt: "granted" }],
] as const) {
  test(`when the phone holds ${waiting} for a tap, one button starts it and goes away`, async ({ page }) => {
    const d = drawing({ ordinal: 1 });
    const runs = copies(d, 6);
    const s = await Screen.prepare(page, [d, ...runs], browser);
    await s.open();
    await obligation("PI-6", async () => {
      await expect(s.invite).toHaveCount(1);
      await expect(s.invite).toBeVisible();
      for (const word of ["sound", "tilt"]) {
        if (waiting.includes(word)) await expect(s.invite).toHaveText(new RegExp(word, "i"));
        else await expect(s.invite).not.toHaveText(new RegExp(word, "i"));
      }
      if (waiting !== "tilt") expect((await s.listen(500)).rms).toBeLessThan(SILENT);
      await s.invite.click();
      await s.pass(500, 100);
      await expect(s.invite).toHaveCount(0);
      expect((await s.listen(1500)).rms, "sound").toBeGreaterThan(MUSIC);
      if (waiting === "sound") return;
      expect(await s.kit("asked"), "the phone was asked").toBeGreaterThan(0);
      const lean: Gesture = async () => { await s.tilt(20, 0); await s.run(720); };
      // A leaned run against level ones at the same moments: first on the very picture whose button was tapped, then on the pictures after it, which never ask.
      for (const [which, open] of [
        ["the picture on screen", async (next: Drawing) => { await s.open(next, "reload"); await s.invite.click(); await s.pass(500, 100); }],
        ["the next pictures", async (next: Drawing) => { await s.open(next); await expect(s.invite, "asked once").toHaveCount(0); }],
      ] as const) {
        const run = (gesture: Gesture) => { const next = runs.shift()!; return played(s, next, gesture, () => open(next)); };
        const level = await run(nothing);
        const again = mostChanged(level, await run(nothing));
        expect(mostChanged(level, await run(lean)), `tilt, on ${which}`).toBeGreaterThan(Math.max(LEANED, again * 1.5));
      }
    });
  });
}

test("a refused tilt prompt takes the button away for good and leaves touch working; nothing waiting means no button", async ({ page }) => {
  const d = drawing({ ordinal: 1 });
  const s = await Screen.prepare(page, [d], { tiltPrompt: "denied" });
  await s.open();
  await obligation("PI-6", async () => {
    await expect(s.invite).toBeVisible();
    await s.invite.click();
    await s.pass(3_000, 250);
    await expect(s.invite).toHaveCount(0);
    const before = await s.kit("buzzes");
    await s.tap();
    expect(await s.kit("buzzes")).toBeGreaterThan(before);
  });
});

test("a phone that holds nothing back shows no button", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  await s.open();
  await obligation("PI-6", async () => {
    await expect(s.mute).toBeVisible();
    await s.pass(2_000, 250);
    await expect(s.invite).toHaveCount(0);
  });
});

// ── the picture ──────────────────────────────────────────────────────────────

for (const shape of ["landscape", "square", "portrait"] as Shape[]) {
  test(`every animation opens into the member's own picture, filling a ${shape} frame`, async ({ page }) => {
    const five = FIVE.map((ordinal) => drawing({ attemptId: 10 + ordinal, ordinal, shape, image: QUADRANTS[shape] }));
    const s = await Screen.prepare(page, five);
    await obligation("PI-7", async () => {
      for (const d of five) {
        await s.open(d, "reload");
        expect(showsQuadrants(await s.shot()), "not before it is ready").toBe(false);
        await s.finish(d);
        await s.pass(2_600, 200);
        const f = await s.shot();
        expect(showsWhole(f), `${await s.name()}: each corner of the picture in its own corner`).toBe(true);
      }
    });
  });
}

test("a picture that loads late still appears, and one that never loads holds nobody up", async ({ page }) => {
  const late = drawing({ attemptId: 5, imageAnswer: "hold" });
  const later = drawing({ attemptId: 7, imageAnswer: "hold" });
  const never = drawing({ attemptId: 6, ordinal: 1, imageAnswer: "fail" });
  const s = await Screen.prepare(page, [late, later, never]);
  await obligation("PI-7", async () => {
    for (const [d, wait] of [[late, 1_000], [later, 4_000]] as const) {
      await s.open(d, "reload");
      await s.finish(d);
      await s.pass(wait, 200);
      expect(showsQuadrants(await s.shot())).toBe(false);
      // Continue keeps its own time: it is there before a very late picture is, and its countdown does not start again.
      const count = async () => Number(/\d+/.exec(await s.continueButton.innerText())![0]);
      const before = wait > 3_000 ? await count() : 11;
      s.releaseImages();
      await s.pass(3_000, 200);
      expect(showsWhole(await s.shot()), `arriving ${wait} ms after ready`).toBe(true);
      await expect(s.continueButton).toBeVisible();
      expect(await count()).toBeLessThan(before);
    }
    await s.open(never, "reload");
    await s.finish(never);
    await s.pass(3_000, 200);
    await expect(s.continueButton).toBeVisible();
    await s.continueButton.click();
    await s.until(async () => /\/overhype(\?|$)/.test(page.url()));
  });
});

test("a finished picture that loads after the member has switched never shows in the other picture's animation", async ({ page }) => {
  const one = drawing({ attemptId: 5, ordinal: 0, image: MAGENTA, imageAnswer: "hold" });
  const two = drawing({ attemptId: 6, ordinal: 1, imageAnswer: "hold" });
  const s = await Screen.prepare(page, [one, two]);
  await s.open(one);
  await obligation("PI-7", async () => {
    await s.finish(one);
    await s.until(async () => s.imagesWaiting > 0);
    await s.open(two);
    s.releaseImages();
    const never = async (what: string) => expect(painted(await s.shot(), MAGENTA_COLOUR), what).toBeLessThan(0.05);
    for (let i = 0; i < 20; i++) { await s.pass(200, 200); await never("while the second is drawn"); await expect(s.continueButton).toHaveCount(0); }
    await s.finish(two);
    for (let i = 0; i < 9; i++) { await s.pass(200, 200); await never("while the second waits for its own picture"); }
    s.releaseImages();
    await s.pass(3_000, 200);
    expect(showsWhole(await s.shot())).toBe(true);
  });
});

test("a pet's picture never shows a human figure, a friend's pet included", async ({ page }, info) => {
  const at = { elapsedMs: 58_000, shape: "portrait" as const };
  const all = FIVE.flatMap((ordinal) => [
    drawing({ attemptId: 100 + ordinal, ordinal, figure: "human", kind: "me", ...at }),
    drawing({ attemptId: 200 + ordinal, ordinal, figure: "pet", kind: "pet", ...at }),
    drawing({ attemptId: 300 + ordinal, ordinal, figure: "pet", kind: "someone", ...at }),
  ]);
  const s = await Screen.prepare(page, all);
  const look = async (d: Drawing) => { 
    await s.open(d);
    const moments = [await s.shot()];
    // Only the ink show draws a figure; its light is read over several seconds, which leaves the shape and loses the ink passing by.
    if ((await s.name()) === "hero") for (let i = 0; i < 6; i++) { await s.run(800); moments.push(await s.shot()); }
    return { name: await s.name(), frame: lasting(moments), png: await s.canvas.screenshot() };
  };
  const seen: Array<Awaited<ReturnType<typeof look>>[]> = [];
  for (let i = 0; i < all.length; i += 3) seen.push([await look(all[i]!), await look(all[i + 1]!), await look(all[i + 2]!)]);
  await obligation("PI-8", async () => {
    let figures = 0;
    for (const [human, pet, friends] of seen as Array<[typeof seen[0][0], typeof seen[0][0], typeof seen[0][0]]>) {
      expect(APPROVED as readonly string[]).toContain(human.name);
      if (human.name !== "hero") {
        // The others draw no figure, so they show the same thing whoever the picture is of.
        expect(changed(human.frame, pet.frame), human.name).toBeLessThan(0.02);
        expect(changed(human.frame, friends.frame), human.name).toBeLessThan(0.02);
        continue;
      }
      figures++;
      for (const [who, l] of [["human", human], ["pet", pet], ["a friend's pet", friends]] as const) await info.attach(who, { body: l.png, contentType: "image/png" });
      expect(stance(human.frame), "a person stands").toBeGreaterThan(1.25);
      expect(stance(pet.frame), "a pet does not").toBeLessThan(1.1);
      expect(stance(friends.frame), "nor does a friend's").toBeLessThan(1.1);
      expect(distance(pet.frame, friends.frame)).toBeLessThan(distance(pet.frame, human.frame) / 2);
    }
    expect(figures).toBe(1);
  });
});

// ── phones that cannot keep up ───────────────────────────────────────────────

test("a phone that cannot keep up gets a lighter version, then a lighter one, then a still image that still ends in the picture; thirty frames a second stays live", async ({ page }) => {
  const d = drawing();
  const s = await Screen.prepare(page, [d]);
  await s.open();
  await obligation("PI-9", async () => {
    const full = (await s.shot()).canvasW;
    await s.setFrameMs(33);
    await s.run(9_000);
    expect((await s.shot()).canvasW, "a steady 30 a second").toBe(full);

    await s.setFrameMs(100);
    const sizes = [full];
    for (let i = 0; i < 40; i++) {
      await s.run(500);
      const w = (await s.shot()).canvasW;
      if (w !== sizes.at(-1)) sizes.push(w);
    }
    expect(sizes.length, `sizes seen: ${sizes}`).toBeGreaterThanOrEqual(3);
    expect(sizes[1]!).toBeLessThan(sizes[0]!);
    expect(sizes[2]!).toBeLessThan(sizes[1]!);

    const a = await s.shot();
    await s.run(400);
    expect(changed(a, await s.shot()), "a still image").toBeLessThan(0.01);
    await expect(s.phrase).not.toHaveText("");
    expect(await s.bar()).toBeGreaterThan(20);
    await s.finish();
    await s.pass(3_000, 200);
    expect(showsWhole(await s.shot())).toBe(true);
    await expect(s.continueButton).toBeVisible();
  });
});

test("a browser with no WebGL gets the still image at once, with its phrases, bar and finished picture", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()], { noWebgl: true });
  await s.open();
  await obligation("PI-9", async () => {
    expect(APPROVED as readonly string[]).toContain(await s.name());
    const a = await s.shot();
    await s.run(400);
    expect(changed(a, await s.shot())).toBeLessThan(0.01);
    expect(a.px.some((v) => v > 60), "not a blank frame").toBe(true);
    const bar = await s.bar();
    await s.run(6_000);
    expect(await s.bar()).toBeGreaterThan(bar);
    await expect(s.phrase).not.toHaveText("");
    await s.finish();
    await s.pass(3_000, 200);
    expect(showsWhole(await s.shot())).toBe(true);
  });
});

for (const ordinal of FIVE) {
  test(`picture ${ordinal + 1} of five in a row: on a phone with no sound system it still moves, answers a touch and opens into the picture`, async ({ page }) => {
    const d = drawing({ ordinal, elapsedMs: 40_000 });
    const runs = copies(d, 3);
    const s = await Screen.prepare(page, [...runs, d], { noAudio: true });
    await s.open(d);
    await s.finish(d);
    await s.pass(3_000, 200);
    expect(showsWhole(await s.shot())).toBe(true);
    await expect(s.continueButton).toBeVisible();
    await obligation("PI-10", async () => {
      await s.open(runs[0]!);
      await isOneOfTheFive(s);
      const early = await s.shot();
      await s.run(700);
      expect(changed(early, await s.shot()), "live").toBeGreaterThan(0.02);
      const quiet = await played(s, runs[1]!, nothing);
      expect(mostChanged(quiet, await played(s, runs[2]!, GESTURES[1]![1]))).toBeGreaterThan(ANSWERED);
    });
  });
}

test("music that cannot be loaded changes nothing else", async ({ page }) => {
  const d = drawing();
  const s = await Screen.prepare(page, [d]);
  s.audioAnswer = "fail";
  await s.open();
  await obligation("PI-10", async () => {
    expect(s.recordings.length, "it was asked for").toBeGreaterThan(0);
    const a = await s.shot();
    await s.run(700);
    expect(changed(a, await s.shot()), "still live").toBeGreaterThan(0.02);
    await s.finish();
    await s.pass(3_000, 200);
    expect(showsWhole(await s.shot())).toBe(true);
    await expect(s.continueButton).toBeVisible();
  });
});

test("music that arrives late joins where it would have been", async ({ page }) => {
  const d = drawing({ elapsedMs: 4_000 });
  const s = await Screen.prepare(page, [d]);
  s.audioAnswer = "hold";
  await s.open();
  await obligation("PI-10", async () => {
    await s.run(5_000);
    s.releaseAudio();
    await s.pass(600, 50);
    const plays = await s.kit("playing");
    expect(plays.length, "it started").toBeGreaterThan(0);
    const music = plays.reduce((a, b) => (b.offset < a.offset ? b : a));
    const waited = (await s.bar()) / 80 * 60;
    // The bar reaches 80% at the typical minute, so it is the wait's own clock.
    expect(Math.abs(music.offset - waited), `music at ${music.offset}s, the wait at ${waited}s`).toBeLessThan(1.5);
    expect((await s.listen(1200)).rms).toBeGreaterThan(MUSIC);
  });
});

test("touching the show vibrates the phone", async ({ page }) => {
  const five = FIVE.map((ordinal) => drawing({ attemptId: 10 + ordinal, ordinal }));
  const s = await Screen.prepare(page, five);
  await s.open(five[0]);
  await obligation("PI-11", async () => {
    for (const d of five) {
      await s.open(d);
      const before = await s.kit("buzzes");
      await s.tap(0.5, 0.8);
      await s.run(100);
      expect(await s.kit("buzzes"), await s.name()).toBeGreaterThan(before);
    }
  });
});

// ── what stays as it is ──────────────────────────────────────────────────────

test("with reduced motion: a still image, the phrases, the bar, and the finished picture", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const s = await Screen.prepare(page, [drawing()]);
  await s.open();
  const a = await s.shot();
  const bar = await s.bar();
  await s.run(400);
  const b = await s.shot();
  await s.run(6_000);
  await obligation("PI-14", async () => {
    expect(changed(a, b)).toBeLessThan(0.01);
    expect(a.px.some((v) => v > 60), "not a blank frame").toBe(true);
    expect(await s.bar()).toBeGreaterThan(bar);
    await expect(s.phrase).not.toHaveText("");
    await s.finish();
    await s.pass(1_500, 150);
    expect(showsWhole(await s.shot())).toBe(true);
    await expect(s.continueButton).toBeVisible();
  });
});

test("only the server's word finishes it: however long the wait, the bar stays short of the end and Continue stays away", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing({ elapsedMs: 80_000 })]);
  await s.open();
  await obligation("MNC-1", async () => {
    for (let i = 0; i < 3; i++) {
      await s.pass(4_000, 1_000);
      expect(await s.bar()).toBeLessThan(97);
      await expect(s.continueButton).toHaveCount(0);
      await expect(page.getByTestId("ai-picture-stage-drawing")).toHaveAttribute("aria-current", "step");
      expect(showsQuadrants(await s.shot())).toBe(false);
    }
    await s.finish();
    await s.pass(3_000, 200);
    expect(await s.bar()).toBe(100);
    await expect(s.continueButton).toBeVisible();
  });
});

test("the words around the show are today's", async ({ page }) => {
  const d = drawing({ elapsedMs: 20_000 });
  const s = await Screen.prepare(page, [d]);
  await s.open();
  await obligation("MNC-2", async () => {
    await expect(page.getByTestId("ai-picture-drawing-guide")).toContainText("We're drawing your AI Image now.");
    await expect(page.getByTestId("ai-picture-drawing-guide")).toContainText("You can leave: it keeps drawing and will be waiting in your Library.");
    await expect(page.getByTestId("ai-picture-typical")).toHaveText("Usually takes about a minute.");
    await expect(s.phrase).toBeVisible();
    expect(await s.bar()).toBeGreaterThan(20);
    await expect(page.getByTestId("ai-picture-long-wait")).toHaveCount(0);
    await page.route(/\/api\/member-pictures\/\d+$/, (r) => r.fulfill({ status: 500, body: "{}" }));
    await s.until(() => page.getByTestId("ai-picture-read-failed").isVisible());
    await expect(page.getByTestId("ai-picture-read-failed")).toHaveText("Couldn't check — retrying.");
    await page.unroute(/\/api\/member-pictures\/\d+$/);
  });
});

test("a wait past the usual says so", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing({ elapsedMs: 95_000 })]);
  await s.open();
  await obligation("MNC-2", async () => {
    await expect(page.getByTestId("ai-picture-long-wait")).toHaveText("Taking longer than usual, but it'll keep going.");
  });
});

test("Continue appears once the picture has opened, and moves on by itself after ten seconds", async ({ page }) => {
  const s = await Screen.prepare(page, [drawing()]);
  await s.open();
  const went: string[] = [];
  page.on("framenavigated", (f) => went.push(f.url()));
  await s.finish();
  await obligation("MNC-3", async () => {
    await s.pass(1_600, 200);
    await expect(s.continueButton).toHaveCount(0);
    await s.pass(1_200, 200);
    await expect(s.continueButton).toHaveText(/^Continue \((10|9)\)$/i);
    await s.pass(7_500, 500);
    expect(page.url()).toMatch(/\/ai-image(\?|$)/);
    await expect(s.continueButton).toHaveText(/^Continue \([1-3]\)$/i);
    await s.pass(3_500, 500);
    await expect.poll(() => went.some((u) => u.endsWith("/overhype?picture=rexlift01")), "on to the caption step, with this picture").toBe(true);
    // And it stays there: the address lets the picture go once the builder holds it, and nothing moves the member on again.
    await s.until(() => page.getByRole("button", { name: "Make my Overhype" }).isVisible());
    await s.pass(3_000, 500);
    expect(new URL(page.url()).pathname, "the caption step, still").toMatch(/^\/facts\/\d+\/overhype$/);
    await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
  });
});

test("leaving, returning and switching show each picture's own animation at its true point, and never another picture", async ({ page }) => {
  const one = drawing({ attemptId: 5, ordinal: 0, elapsedMs: 10_000, image: MAGENTA });
  const two = drawing({ attemptId: 6, ordinal: 1, elapsedMs: 40_000 });
  const s = await Screen.prepare(page, [one, two]);
  await s.open(one);
  const first = await s.name();
  const barOne = await s.bar();
  await obligation("MNC-4", async () => {
    // Switching to the other picture, from this page.
    await page.getByTestId("ai-picture-other-drawing").getByRole("button", { name: "Show" }).click();
    await s.arrive();
    const second = await s.name();
    expect(second).not.toBe(first);
    expect(await s.bar()).toBeGreaterThan(barOne + 30);
    // The first finishes meanwhile: its picture is never this one's.
    one.status = "done";
    await s.pass(6_000, 500);
    const f = await s.shot();
    expect(near(colourAt(f, 0.1, 0.1, 0.9, 0.9), [230, 20, 220], 60)).toBe(false);
    await expect(s.continueButton).toHaveCount(0);
    // Leaving, and returning later: the same animation, further on.
    await page.getByTestId("ai-picture-drawing-library").click();
    await s.until(async () => !(await s.section.isVisible()));
    two.elapsedMs = 55_000;
    await s.open(two, "reload");
    expect(await s.name()).toBe(second);
    expect(Math.abs((await s.bar()) - (56 / 60) * 80)).toBeLessThan(3);
    await s.finish(two);
    await s.pass(2_800, 200);
    expect(showsWhole(await s.shot())).toBe(true);
  });
});

test("each picture is dealt the phrases it is dealt today", async ({ page }) => {
  // Recorded from the product before this feature: seed, ordinal, phrase set.
  const dealt = [[7, 0, 4], [7, 1, 1], [7, 2, 11], [7, 3, 7], [0, 5, 10], [0, 11, 3], [41, 24, 9], [123456, 60, 8]];
  const rows = dealt.map(([seed, ordinal], i) => drawing({ attemptId: 50 + i, seed: seed!, ordinal: ordinal! }));
  const s = await Screen.prepare(page, rows);
  await obligation("MNC-5", async () => {
    const seen: number[][] = [];
    for (const [i, d] of rows.entries()) {
      await page.goto(`/facts/1331/ai-image?attempt=${d.attemptId}`);
      await s.until(() => s.section.isVisible(), 20);
      seen.push([...dealt[i]!.slice(0, 2), Number(await s.section.getAttribute("data-phrase-set"))]);
    }
    expect(seen).toEqual(dealt);
  });
});
