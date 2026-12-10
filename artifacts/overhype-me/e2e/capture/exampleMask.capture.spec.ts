/**
 * Captures for the face cut-out's label (Issue #1780; plan
 * docs/plans/PLAN_EXAMPLE_MASK_LABEL.md, Testing Plan, UAT): the drawn
 * cut-out on a placed example in each place the public sees it, the hero card
 * portrait and landscape on a phone, on a short screen (a phone held
 * sideways), and the fact page's examples, for a visitor with a long name, so
 * the label shows "YOUR FACE HERE" at full size; and a black label on a white
 * picture, its outline light. Claude
 * reads each shot against the UAT step's Expect (label, colours, arrow,
 * alignment with the picture) at run time; this spec proves the shots can be
 * produced, each only once the overlay reports it is drawn.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "../helpers/apiStubs";
import { EXAMPLE, FACTS, PLACEMENT, stubPictures } from "../helpers/exampleMaskStubs";
import { seedIdentity } from "../helpers/identity";
import { saveShot } from "./captureKit";

const DOC = "ISSUE1780_EXAMPLE_MASK_LABEL_UAT";
const LONG_NAME = "Bartholomew Montgomery-Fitzgerald";

async function shoot(target: Locator, name: string, shows: string, step = "T1") {
  await expect(target.getByTestId("masked-example")).toHaveAttribute("data-mask-state", "drawn");
  saveShot(name, await target.screenshot(), { doc: DOC, step, shows });
}

async function heroCard(page: Page): Promise<Locator> {
  await page.goto("/goat");
  const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${EXAMPLE}"]`);
  await card.scrollIntoViewIfNeeded();
  return card;
}

test.describe("Captures: the face cut-out's label on example pictures (Issue #1780)", () => {
  test.beforeEach(async ({ page }) => {
    await seedIdentity(page, LONG_NAME, "he/him");
  });

  test("the hero card, portrait on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: FACTS });
    await stubPictures(page, "portrait");
    await shoot(await heroCard(page), "cutout-hero-portrait-phone", "The hero card on a 390×844 phone: a portrait example on the right with YOUR FACE HERE in white with a dark outline, at full size whatever the long name, and its orange arrow into the oval over the face.");
  });

  test("the hero card, landscape on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: FACTS });
    await stubPictures(page, "landscape");
    await shoot(await heroCard(page), "cutout-hero-landscape-phone", "The hero card on a 390×844 phone: a landscape example whole under the fact, with the cut-out on it.");
  });

  test("the hero card on a short screen", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await stubPublicFacts(page, { facts: FACTS });
    await stubPictures(page, "portrait");
    await shoot(await heroCard(page), "cutout-hero-short", "The hero card on an 844×390 screen (a phone held sideways): the example beside the text, cropped to its frame, the cut-out's label and arrow kept in view.");
  });

  test("the fact page's hero card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: [factDetail({ id: EXAMPLE, text: "{NAME} cut-out fact on its own page.", overhypeExamples: [
      { gagId: 1, description: null, imageUrl: "/api/member-pictures/examples/1/image", faceMask: PLACEMENT },
    ] })] });
    await stubPictures(page, "portrait");
    await page.goto(`/facts/${EXAMPLE}`);
    const hero = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${EXAMPLE}"]`);
    await hero.scrollIntoViewIfNeeded();
    await shoot(hero, "cutout-fact-page", "The fact page's hero card on a 390×844 phone, the example beside the fact with the cut-out on it (Issue #1731, version 4).");
  });

  test("a black label on a white picture", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: FACTS });
    await stubPictures(page, "portrait", { ground: "#ffffff", placement: { ...PLACEMENT, labelColor: "#000000" } });
    await shoot(await heroCard(page), "cutout-black-label-white-picture", "The hero card on a 390×844 phone over a white picture: YOUR FACE HERE in black with a light outline, readable on the white; the arrow still orange with its dark outline.", "T2");
  });
});
