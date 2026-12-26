/**
 * Acceptance tests for "one builder", increment 7: on a new AI Image the
 * caption opens clear of heads and speech bubbles (docs/plans/PLAN_ONE_BUILDER.md,
 * Issue #2377). LOCKED once merged: .agents/acceptance/one-builder.json maps
 * each to its plan item. Every picture is really drawn, looked at and kept;
 * only the engine's and the look's answers are scripted
 * (oneBuilderPlaceKit.ts).
 *
 * A picture's caption is wide, so the boxes here span the picture unless a
 * test says why not: "clear" can then only mean above or below.
 */
import type { Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { goBack, hypiumOf, member, signInHere, sql, takeOffer } from "./purchaseKit";
import { DRAWN, PHONE, SOON, carryOn, finishedOf, id, imagesOf, photoPage, preview, readyToDraw, draw, save, saveIt, turnInto, upload } from "./oneBuilderKit";
import { CONTROLS, USUAL, expectClear, factWith, inkOn, looksAt, pictured, press, ready, savedInk, savedSettings, settings, slider, toCaption, valueOf, type Box, type Control } from "./oneBuilderPlaceKit";

test.describe.configure({ mode: "parallel" });
test.beforeEach(() => { test.setTimeout(240_000); });

const TEXT = "{NAME} naps. The whole world naps too.";
/** Across the picture, between two heights. */
const band = (kind: Box["kind"], from: number, to: number): Box => ({ kind, x: 0.05, y: from, w: 0.9, h: to - from });
const SPLIT = /split position/i;
const openCaption = async (page: Page, slug: string): Promise<void> => {
  await page.goto(`/i/${slug}`);
  await turnInto(page).click();
  await ready(page);
};

// ── PI-31: clear of the star's head and every bubble ─────────────────

test("a caption that would cover the star's head opens clear of it at its usual size, and is saved as shown", async ({ browser }) => {
  const star = band("star", 0.06, 0.32);
  const { page } = await pictured(browser, "clear", TEXT, { boxes: [star] });
  await obligation("PI-31", async () => {
    await toCaption(page);
    expectClear(await inkOn(page, [star]), "the preview");
    expect(await valueOf(page, CONTROLS.size), "at its usual size").toBe(USUAL.portrait);
    const shown = await inkOn(page);
    await saveIt(page);
    const saved = await savedInk(page, [star]);
    expectClear(saved, "the saved Overhype");
    expect(Math.abs(saved.rows[0]! - shown.rows[0]!), "where the preview had it").toBeLessThan(0.01);
    expect(Math.abs(saved.rows.at(-1)! - shown.rows.at(-1)!)).toBeLessThan(0.01);
  });
});

test("a caption with too little clear space gets smaller, and no smaller than coming clear takes", async ({ browser }) => {
  const star = band("star", 0.02, 0.4);
  const bubble = band("bubble", 0.4, 0.68);
  const { page } = await pictured(browser, "smaller", TEXT, { boxes: [star, bubble] });
  await obligation("PI-31", async () => {
    await toCaption(page);
    expectClear(await inkOn(page, [star, bubble]), "the preview");
    const size = await valueOf(page, CONTROLS.size);
    expect(size, "smaller than usual").toBeLessThan(USUAL.portrait);
    expect(size, "and at least 60% of it").toBeGreaterThanOrEqual(Math.ceil(USUAL.portrait * 0.6));
    await saveIt(page);
    expectClear(await savedInk(page, [star, bubble]), "the saved Overhype");
    // The largest size that comes clear: two sizes up, with both blocks as low as they go, the words are within a sliver of the bubble or over it.
    await page.goBack();
    await ready(page);
    await press(page, CONTROLS.size, "ArrowRight", 2);
    for (const name of [CONTROLS.bottom, CONTROLS.top]) {
      // One already as low as it goes has nowhere to move, and takes no keys.
      if (await slider(page, name).getAttribute("data-disabled") === null) await press(page, name, "End");
    }
    expect(await valueOf(page, CONTROLS.size)).toBe(size + 2);
    const nearly: Box = { ...bubble, h: bubble.h + 0.035 };
    expect((await inkOn(page, [nearly])).on[0], "a larger caption has no clear place").toBeGreaterThan(0.001);
  });
});

test("a picture drawn in another shape, cropped and slow to load, still opens and saves clear", async ({ browser }) => {
  // Drawn square and shown upright: the canvas keeps the middle 56% of its width, so this head is cut by the left edge.
  const star: Box = { kind: "star", x: 0.1, y: 0.05, w: 0.5, h: 0.3 };
  const kept = 720 / 1280;
  const onCanvas: Box = { ...star, x: (star.x - (1 - kept) / 2) / kept, w: star.w / kept };
  const { page, image } = await pictured(browser, "cropped", TEXT, { boxes: [star], drawn: { width: 1280, height: 1280 } });
  await obligation("PI-31", async () => {
    await page.route("**/*", async (r) => {
      if (r.request().resourceType() === "image" && !r.request().url().startsWith("data:")) await new Promise((go) => setTimeout(go, 4_000));
      await r.continue();
    });
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    // Pressed the moment it can be, with nothing touched.
    await expect(save(page)).toBeEnabled({ timeout: 40_000 });
    await saveIt(page);
    await page.unrouteAll({ behavior: "wait" });
    expectClear(await savedInk(page, [onCanvas]), "the saved Overhype");
  });
});

test("a caption of a single block moves clear too", async ({ browser }) => {
  const star = band("star", 0.03, 0.6);
  const { page } = await pictured(browser, "oneblock", "{NAME}.", { boxes: [star] });
  await obligation("PI-31", async () => {
    await toCaption(page);
    expectClear(await inkOn(page, [star]), "the preview");
    expect(await valueOf(page, CONTROLS.size)).toBe(USUAL.portrait);
    await saveIt(page);
    expectClear(await savedInk(page, [star]), "the saved Overhype");
  });
});

// ── PI-32: what gives way first ──────────────────────────────────────

test("where something must be covered it is a bubble before the star's head, and another head before a bubble", async ({ browser }) => {
  const cases: { label: string; keeps: Box; covers: Box; star?: Box }[] = [
    { label: "starorbubble", keeps: band("star", 0.45, 0.94), covers: band("bubble", 0.01, 0.45) },
    // The star is known, and is nowhere the choice is between: with none known the largest head would be taken as theirs.
    { label: "bubbleorhead", keeps: band("bubble", 0.45, 0.94), covers: band("head", 0.01, 0.45), star: { kind: "star", x: 0.4, y: 0.6, w: 0.2, h: 0.1 } },
  ];
  // One after the other: a finished picture's own screen moves on by itself if it is left waiting.
  for (const { label, keeps, covers, star } of cases) {
    const { page } = await pictured(browser, label, TEXT, { boxes: [keeps, covers, ...(star ? [star] : [])] });
    await obligation("PI-32", async () => {
      await toCaption(page);
      const ink = await inkOn(page, [keeps, covers]);
      expectClear({ ...ink, on: [ink.on[0]!] }, label);
      expect(ink.on[1], `${label}: the other gives way`).toBeGreaterThan(0.001);
    });
  }
});

test("a small star beside a much larger head is the one kept clear", async ({ browser }) => {
  // The large heads leave no clear place but the star's own: a size's worth of room, where the bottom block sits today.
  const star = band("star", 0.7, 0.94);
  const heads = [band("head", 0.01, 0.7)];
  const { page } = await pictured(browser, "smallstar", TEXT, { boxes: [...heads, star] });
  await obligation("PI-32", async () => {
    await toCaption(page);
    const ink = await inkOn(page, [star, ...heads]);
    expectClear({ ...ink, on: [ink.on[0]!] }, "the star");
    expect(ink.on[1], "the larger head gives way").toBeGreaterThan(0.001);
  });
});

// ── PI-33: until the member changes it ───────────────────────────────

const STAR = band("star", 0.06, 0.32);
const near = (a: Record<Control, number>, b: Record<Control, number>, what: string, but?: Control): void => {
  for (const c of ["size", "top", "bottom"] as const) if (c !== but) expect(Math.abs(a[c] - b[c]), `${what}: ${c}`).toBeLessThanOrEqual(1);
};

for (const control of ["size", "top", "bottom"] as const) {
  test(`the first change to the ${control} keeps all three settings, through other edits, a reload and the save`, async ({ browser }) => {
    const { page, email } = await pictured(browser, `first${control}`, TEXT, { boxes: [STAR] });
    await obligation("PI-33", async () => {
      await toCaption(page);
      expectClear(await inkOn(page, [STAR]), "as it opened");
      const opened = await settings(page);
      await press(page, CONTROLS[control], "ArrowLeft", control === "size" ? 6 : 2);
      const chosen = await settings(page);
      expect(chosen[control], `the ${control} moved`).not.toBe(opened[control]);
      near(chosen, opened, "the others stay where they were drawn", control);
      // Edits that would each have placed the caption afresh: another face, and another split and back.
      await page.getByRole("button", { name: /advanced options/i }).click();
      // There and back: in another face the same words can need more lines, and be held inside the picture while they do.
      for (const face of [1, 0]) {
        await page.getByRole("radiogroup", { name: /style/i }).getByRole("radio").nth(face).click();
        await expect(save(page)).toBeEnabled(SOON);
      }
      await press(page, SPLIT, "ArrowRight");
      await press(page, SPLIT, "ArrowLeft");
      near(await settings(page), chosen, "after other edits");
      await page.reload();
      await ready(page);
      near(await settings(page), chosen, "after a reload");
      await saveIt(page);
      const saved = savedSettings(email);
      near({ size: saved.fontSize ?? 0, top: saved.topY ?? 0, bottom: saved.bottomY ?? 0 }, chosen, "saved");
    });
  });
}

test("a size the words no longer fit is fitted while it must be, and comes back when they fit again", async ({ browser }) => {
  const { page } = await pictured(browser, "fitted", "{NAME} naps. The whole world naps, and the moon and every star in the sky above it naps too, and so do all the ships at sea, and the owls that watch them, and the clocks that count for them.", { boxes: [STAR] });
  await obligation("PI-33", async () => {
    await toCaption(page);
    expectClear(await inkOn(page, [STAR]), "as it opened");
    await press(page, CONTROLS.size, "End");
    const chosen = await valueOf(page, CONTROLS.size);
    const split = await valueOf(page, SPLIT);
    // Halves this uneven wrap to more lines, so the size drawn drops to what fits inside the picture.
    await press(page, SPLIT, "End");
    const last = await valueOf(page, SPLIT);
    expect(await valueOf(page, CONTROLS.size), "this split cannot be drawn at the size they chose").toBeLessThan(chosen - 1);
    const { rows } = await inkOn(page);
    expect(rows[0], "inside the top edge").toBeGreaterThan(0.01);
    expect(rows.at(-1), "and above the marks at the foot").toBeLessThan(0.94);
    await press(page, SPLIT, "ArrowLeft", last - split);
    expect(await valueOf(page, SPLIT)).toBe(split);
    expect(Math.abs((await valueOf(page, CONTROLS.size)) - chosen), "the size they chose is back").toBeLessThanOrEqual(1);
  });
});

test("until anything is changed, a new split finds a clear place of its own", async ({ browser }) => {
  const bubble = band("bubble", 0.02, 0.5);
  const { page, email } = await pictured(browser, "resplit", TEXT, { boxes: [bubble] });
  await obligation("PI-33", async () => {
    await toCaption(page);
    for (const key of ["Home", "End"] as const) {
      const many = key === "Home" ? "ArrowLeft" : "ArrowRight";
      await press(page, SPLIT, many, 8);
      expectClear(await inkOn(page, [bubble]), `split to its ${key}`);
    }
    const shown = await settings(page);
    await saveIt(page);
    const saved = savedSettings(email);
    near({ size: saved.fontSize ?? 0, top: saved.topY ?? 0, bottom: saved.bottomY ?? 0 }, shown, "saved as shown");
    expectClear(await savedInk(page, [bubble]), "the saved Overhype");
  });
});

test("a size under the control's usual start is shown, can be left, and can be come back to", async ({ browser }) => {
  // On a wide picture 60% of the usual 50 is 30, under the 32 the control starts at on a photo.
  const star = band("star", 0.01, 0.795);
  const { page, email } = await pictured(browser, "undermin", "{NAME} naps. The world naps.", { boxes: [star] }, "landscape");
  await obligation("PI-33", async () => {
    await toCaption(page);
    expectClear(await inkOn(page, [star]), "as it opened");
    const size = await valueOf(page, CONTROLS.size);
    expect(size).toBeGreaterThanOrEqual(30);
    expect(size).toBeLessThan(32);
    await press(page, CONTROLS.size, "ArrowRight", 6);
    expect(await valueOf(page, CONTROLS.size)).toBe(size + 6);
    await press(page, CONTROLS.size, "ArrowLeft", 6);
    expect(await valueOf(page, CONTROLS.size), "back to where it opened").toBe(size);
    await saveIt(page);
    expect(savedSettings(email).fontSize).toBe(size);
  });
});

// ── PI-34: one look, positions only, for the maker ───────────────────

/** The `boxes` an answer about an AI Image carries, wherever in it; null when it carries none. */
function boxesIn(said: unknown): Box[] | null {
  if (!said || typeof said !== "object") return null;
  for (const [key, value] of Object.entries(said)) {
    if (key === "boxes" && value) return value as Box[];
    const inside = boxesIn(value);
    if (inside) return inside;
  }
  return null;
}

test("a new AI Image is looked at once, and only its maker is told where things are", async ({ browser }) => {
  // Values nothing else on the picture has, so finding them in an answer means the positions are in it.
  const boxes: Box[] = [{ kind: "star", x: 0.1234, y: 0.0731, w: 0.3, h: 0.2 }, { kind: "head", x: 0.6173, y: 0.0917, w: 0.1, h: 0.1 }, { kind: "bubble", x: 0.5419, y: 0.3313, w: 0.2, h: 0.1 }];
  const { page, email, image, mark } = await pictured(browser, "onelook", TEXT, { boxes });
  const stranger = await member(browser, "lookstranger");
  const read = async (p: Page) => { const res = await p.request.get(`/api/ai-images/${image.slug}`); return { status: res.status(), said: await res.text() }; };
  await obligation("PI-34", async () => {
    expect(looksAt(mark), "looked at as it was drawn").toBe(1);
    await toCaption(page);
    await page.reload();
    await ready(page);
    await page.goto("/library");
    await openCaption(page, image.slug);
    const kept = boxesIn(JSON.parse((await read(page)).said));
    expect(kept, "the maker's read has every one").toHaveLength(boxes.length);
    for (const b of boxes) {
      const k = kept!.find((o) => o.kind === b.kind)!;
      expect(k, `the ${b.kind}`).toBeTruthy();
      for (const side of ["x", "y", "w", "h"] as const) expect(k[side], `the ${b.kind}'s ${side}`).toBeCloseTo(b[side], 3);
      expect(Object.keys(k).sort(), "a place and a kind, and nothing else").toEqual(["h", "kind", "w", "x", "y"]);
    }
    await saveIt(page);
    expect(looksAt(mark), "and never again").toBe(1);
    // Public, so a stranger may read it, and is told nothing of where anything is.
    await page.goto(`/i/${image.slug}`);
    await id(page, "ai-image-make-public").click();
    await expect.poll(() => imagesOf(email)[0]!.isPublic, SOON).toBe(true);
    const theirs = await read(stranger.page);
    expect(theirs.status).toBe(200);
    for (const b of boxes) for (const n of [b.x, b.y]) expect(theirs.said, "a stranger's does not").not.toContain(String(n));
    expect(theirs.said).not.toContain('"bubble"');
    expect(boxesIn(JSON.parse(theirs.said))).toBeNull();
  });
});

// ── MNC-16: a look that says nothing changes nothing ─────────────────

/** Where today's caption opens on an upright AI Image: its usual size, one block near the top and one near the foot. */
async function opensAsToday(page: Page, what: string): Promise<void> {
  const at = await settings(page);
  expect(at.size, `${what}: the usual size`).toBe(USUAL.portrait);
  expect(at.top, `${what}: the first words near the top`).toBeLessThanOrEqual(18);
  expect(at.bottom, `${what}: the last near the foot`).toBeGreaterThanOrEqual(82);
}

for (const [what, look] of [
  ["finds nothing", { boxes: [] }],
  ["answers nonsense", { raw: "A lovely picture of the moon." }],
  ["puts a box outside the picture", { boxes: [{ kind: "star", x: 0.2, y: -3, w: 9, h: 5 }] as Box[] }],
  ["takes too long", { boxes: [band("star", 0.06, 0.32)], afterMs: 25_000 }],
] as const) {
  test(`a look that ${what} still delivers the AI Image for 1 Hy, and its caption opens as today`, async ({ browser }) => {
    const { page, email, image } = await pictured(browser, `nolook${what.length}`, TEXT, look);
    await obligation("MNC-16", async () => {
      await expect.poll(() => hypiumOf(email), SOON).toBe(0);
      expect(imagesOf(email)).toHaveLength(1);
      await toCaption(page);
      await opensAsToday(page, what);
      await saveIt(page);
      expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, shape: "portrait" }]);
      expect(hypiumOf(email), "charged once").toBe(0);
    });
  });
}

test("an AI Image drawn before this is never looked at, and its caption opens as today", async ({ browser }) => {
  const { page, email, image, mark } = await pictured(browser, "oldpicture", TEXT, { boxes: [band("star", 0.06, 0.32)] });
  // The same picture as it was kept before this: every column there was then, and no more.
  const then = "id, user_id, fact_id, gender, storage_path, marked_path, image_type, audience, attempt_id, gag_id, look_style_id, permalink_slug, is_public, created_at";
  expect(sql(`WITH was AS (DELETE FROM user_ai_images WHERE id = :image RETURNING *) INSERT INTO user_ai_images (${then}) SELECT ${then} FROM was RETURNING id;`, { image: image.id })).toBe(image.id);
  const before = looksAt(mark);
  await obligation("MNC-16", async () => {
    await openCaption(page, image.slug);
    await opensAsToday(page, "an older picture");
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, shape: "portrait" }]);
    expect(looksAt(mark), "no look of its own").toBe(before);
  });
});

test("a member's own photo is never looked at, and its caption opens as today", async ({ browser }) => {
  const { page, email } = await member(browser, "photolook");
  await page.setViewportSize(PHONE);
  const { fact, mark } = factWith(TEXT, { boxes: [band("star", 0.06, 0.32)] });
  await obligation("MNC-16", async () => {
    await page.goto(photoPage(fact));
    await upload(page);
    await id(page, "aspect-portrait").click();
    await ready(page);
    await page.getByRole("button", { name: /adjust the text/i }).click();
    await expect(slider(page, CONTROLS.size)).toBeVisible();
    await opensAsToday(page, "a photo");
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", shape: "portrait" }]);
    expect(looksAt(mark)).toBe(0);
  });
});

// ── MNC-17: a caption left unfinished before this ────────────────────

for (const [kept, fields] of [["a size alone", ["fontSize"]], ["positions alone", ["topY", "bottomY"]], ["a size and positions", ["fontSize", "topY", "bottomY"]]] as const) {
  test(`an unfinished caption that kept ${kept} opens and saves with it`, async ({ browser }) => {
    // Where the star is would move a caption that is nobody's yet.
    const { page, email, image } = await pictured(browser, `kept${fields.length}${fields[0].toLowerCase()}`, TEXT, { boxes: [band("star", 0.3, 0.6)] });
    await toCaption(page);
    await press(page, CONTROLS.size, "ArrowLeft", 9);
    await press(page, CONTROLS.top, "ArrowRight", 9);
    await press(page, CONTROLS.bottom, "ArrowLeft", 9);
    const values = { fontSize: 71, topY: 38, bottomY: 74 };
    // As the builder kept one before this: only what was set, in the same place and shape.
    const planted = await page.evaluate(([keep, set]) => {
      const key = Object.keys(localStorage).find((k) => k.includes("making.draft.overhype."))!;
      const row = JSON.parse(localStorage.getItem(key)!) as { data: { textOptions?: Record<string, unknown> } };
      const { fontSize: _f, topY: _t, bottomY: _b, ...rest } = row.data.textOptions ?? {};
      row.data.textOptions = { ...rest, ...Object.fromEntries((keep as string[]).map((k) => [k, (set as Record<string, number>)[k]])) };
      return [key, JSON.stringify(row)] as const;
    }, [fields as readonly string[], values] as const);
    await page.goto("/help");
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), planted);
    await obligation("MNC-17", async () => {
      await openCaption(page, image.slug);
      const at = await settings(page);
      const set = fields as readonly string[];
      expect(at.size, "the size").toBe(set.includes("fontSize") ? values.fontSize : USUAL.portrait);
      if (set.includes("topY")) {
        expect(Math.abs(at.top - values.topY), "the first words' place").toBeLessThanOrEqual(1);
        expect(Math.abs(at.bottom - values.bottomY), "the last words' place").toBeLessThanOrEqual(1);
      } else {
        expect(at.top, "the places nobody set, as today").toBeLessThanOrEqual(18);
        expect(at.bottom).toBeGreaterThanOrEqual(82);
      }
      await saveIt(page);
      const saved = savedSettings(email) as Record<string, number>;
      for (const f of set) expect(saved[f], `saved with its ${f}`).toBe(values[f as keyof typeof values]);
    });
  });
}
