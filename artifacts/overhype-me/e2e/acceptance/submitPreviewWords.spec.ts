/**
 * Acceptance tests for "Submit's preview says plainly what we swapped and why"
 * (docs/plans/PLAN_SUBMIT_PREVIEW_WORDS.md, Issue #2190). LOCKED once merged:
 * each test maps to one plan item in .agents/acceptance/submit-preview-words.json.
 *
 * They hold the facts the Preview step must state and the words it must not
 * use, never whole sentences, so its wording can change without opening the
 * lock. The conversion, the duplicate verdict, the hashtags and the final
 * submission are typed answers given in the browser: nothing is stored.
 */
import type { Locator, Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { factDetail, factSummary, json, stubPublicFacts } from "../helpers/apiStubs";

/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const expect = baseExpect.configure({ timeout: 10_000 });

test.use({ viewport: { width: 390, height: 844 } });
// Each test has its own browser and answers, so they may run side by side.
test.describe.configure({ mode: "parallel" });

// ── What the browser is answered ─────────────────────────────────────────────

const DISTINCT = { outcome: "distinct", isDuplicate: false, confidence: 10, llmChecked: true };

interface Sent { converted: string[]; submitted: string[] }

/** Signs in and opens Submit, whose conversion answers `template` once `after` resolves. */
async function openSubmit(page: Page, template: string, opts: { verdict?: object; after?: Promise<void> } = {}): Promise<Sent> {
  const login = await page.request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  const sent: Sent = { converted: [], submitted: [] };
  await page.route("**/api/ai/tokenize-fact", async (route) => {
    sent.converted.push((route.request().postDataJSON() as { text: string }).text);
    await opts.after;
    await json(route, { template });
  });
  await page.route("**/api/ai/check-duplicate", (route) => json(route, opts.verdict ?? DISTINCT));
  await page.route("**/api/ai/suggest-hashtags", (route) => json(route, { hashtags: [] }));
  await page.route("**/api/facts/submit-review", async (route) => {
    sent.submitted.push((route.request().postDataJSON() as { text: string }).text);
    await json(route, { id: 1 }, 201);
  });
  await page.goto("/submit", { waitUntil: "domcontentloaded" });
  return sent;
}

const wording = (page: Page) => page.getByPlaceholder(/When David does pushups/);
const pressPreview = (page: Page) => page.getByRole("button", { name: /^\s*Preview\s*$/ }).click();
const submitButton = (page: Page) => page.getByTestId("submit-fact");

/** Types `typed`, presses Preview and waits for the step. */
async function preview(page: Page, typed: string, template: string, opts: { verdict?: object } = {}): Promise<Sent> {
  const sent = await openSubmit(page, template, opts);
  await wording(page).fill(typed);
  await pressPreview(page);
  await expect(submitButton(page)).toBeVisible();
  return sent;
}

/** Rewrites the fact in the Advanced editor. */
async function advancedEdit(page: Page, template: string): Promise<Locator> {
  await page.getByRole("button", { name: /^Advanced/ }).click();
  const editor = page.locator("textarea");
  await editor.fill(template);
  return editor;
}

// ── What a member sees ───────────────────────────────────────────────────────

const examples = (page: Page) => page.getByTestId("submit-preview-example");
/** What the step says it did, without the examples. */
const says = (page: Page) => page.getByTestId("submit-preview-intro");

/** The step's own part of the page as read on screen: everything above the Advanced editor. */
const stepText = (page: Page) => page.locator("form").filter({ has: submitButton(page) })
  .innerText().then((all) => all.split(/advanced/i)[0]!);

/**
 * The text of `at` as drawn, with each run that stands out from the sentence
 * around it, in colour AND in weight, in [brackets]. Neighbouring runs parted
 * by a space read as one, so it does not matter how the page groups them.
 */
const drawn = (at: Locator) => at.evaluate((root) => {
  const runs: { text: string; color: string; weight: number }[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const style = getComputedStyle(n.parentElement!);
    if (n.textContent) runs.push({ text: n.textContent, color: style.color, weight: Number(style.fontWeight) });
  }
  // The sentence's own look: that of its closing quotation mark, which is never swapped.
  const plain = runs[runs.length - 1]!;
  const stands = (r: (typeof runs)[number]) => r.color !== plain.color && r.weight > plain.weight;
  let out = "";
  let open = false;
  for (const r of runs) {
    if (stands(r) !== open) { out += open ? "]" : "["; open = !open; }
    out += r.text;
  }
  return (out + (open ? "]" : "")).replace(/\](\s+)\[/g, "$1");
});

/** Every example, in order, holds its sentence with exactly these words marked. */
async function expectDrawn(page: Page, sentences: string[]): Promise<void> {
  await expect(examples(page)).toHaveCount(sentences.length);
  for (const [i, sentence] of sentences.entries()) {
    await expect.poll(() => drawn(examples(page).nth(i)), { message: `example ${i + 1}`, timeout: 10_000 }).toContain(`"${sentence}"`);
  }
}

const NAME_ONLY = { typed: "Alex counted to infinity. Twice.", template: "{NAME} counted to infinity. Twice." };
const NAME_AND_WORDS = {
  typed: "When Alex does pushups, he doesn't push himself up.",
  template: "When {NAME} does pushups, {SUBJ} {doesn't|don't} push {REFL} up.",
};
const WORDS_ONLY = { typed: "He once out-stared the sun.", template: "{Subj} once out-stared the sun." };
const NOTHING = { typed: "The moon is afraid of the dark.", template: "The moon is afraid of the dark." };

// ── The words ────────────────────────────────────────────────────────────────

for (const typed of ["Alex tells Simon what to do.", "David tells Simon what to do.", "David Franklin tells Simon what to do."]) {
  test(`the one example is David Franklin when they typed "${typed.split(" tells")[0]}"`, async ({ page }) => {
    await preview(page, typed, "{NAME} tells Simon what to do.");
    await obligation("PI-1", () => expectDrawn(page, ["[David Franklin] tells Simon what to do."]));
  });
}

test("with a name, the step says it was found and swapped as a test, so the fact works for any name", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await obligation("PI-2", async () => {
    await expect(says(page)).toContainText(/found the name/i);
    await expect(says(page)).toContainText(/test/i);
    await expect(says(page)).toContainText(/swapped/i);
    await expect(says(page)).toContainText("David Franklin");
    await expect(says(page)).toContainText(/any name/i);
  });
});

test("with a name and other words, the step says the same of the name", async ({ page }) => {
  await preview(page, NAME_AND_WORDS.typed, NAME_AND_WORDS.template);
  await obligation("PI-2", async () => {
    await expect(says(page)).toContainText(/found the name/i);
    await expect(says(page)).toContainText(/test/i);
    await expect(says(page)).toContainText(/swapped/i);
    await expect(says(page)).toContainText(/any name/i);
  });
});

test("what they wrote is shown above the swapped version", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await obligation("PI-2", async () => {
    const wrote = page.getByText(NAME_ONLY.typed);
    await expect(wrote).toBeVisible();
    await expect(page.getByText(/^you wrote$/i)).toBeVisible();
    const [mine, swapped] = [await wrote.boundingBox(), await examples(page).first().boundingBox()];
    expect(mine!.y + mine!.height, "their own words come first").toBeLessThanOrEqual(swapped!.y);
  });
});

test("typing on while the conversion runs still compares with the wording that was sent", async ({ page }) => {
  let answer!: () => void;
  const sent = await openSubmit(page, NAME_ONLY.template, { after: new Promise<void>((r) => { answer = r; }) });
  await wording(page).fill(NAME_ONLY.typed);
  await pressPreview(page);
  await expect.poll(() => sent.converted.length).toBe(1);
  // Whether the box still takes typing is the page's business; what it shows next is not.
  if (await wording(page).isEditable()) await wording(page).fill("Raena ate the ocean.");
  answer();
  await expect(submitButton(page)).toBeVisible();
  await obligation("PI-2", async () => {
    await expect(page.getByText(NAME_ONLY.typed)).toBeVisible();
    await expect(page.getByText("Raena ate the ocean.")).toHaveCount(0);
  });
});

test("after an Advanced rewrite, their old wording is no longer shown as what made it", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await obligation("PI-2", () => expect(page.getByText(NAME_ONLY.typed)).toBeVisible());
  await advancedEdit(page, "{NAME} ate the ocean.");
  await expect(examples(page)).toContainText("David Franklin ate the ocean.");
  await expect(page.getByText(NAME_ONLY.typed)).toHaveCount(0);
});

test("a draft that comes back on Preview does not claim what was written", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await obligation("PI-2", () => expect(page.getByText(NAME_ONLY.typed)).toBeVisible());
  await expect.poll(() => page.evaluate(() => JSON.stringify({ ...localStorage })), { message: "the draft is saved" }).toContain("{NAME} counted");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(submitButton(page)).toBeVisible();
  await expect(examples(page)).toContainText("counted to infinity.");
  await expect(page.getByText(/^you wrote$/i)).toHaveCount(0);
});

test("every swapped word is marked in all three examples, the name included", async ({ page }) => {
  await preview(page, NAME_AND_WORDS.typed, NAME_AND_WORDS.template);
  await obligation("PI-3", () => expectDrawn(page, [
    "When [David Franklin] does pushups, [he doesn't] push [himself] up.",
    "When [Raena Franklin] does pushups, [she doesn't] push [herself] up.",
    "When [Alex Franklin] does pushups, [they don't] push [themselves] up.",
  ]));
});

test("a word that was not swapped is not marked beside the same word that was", async ({ page }) => {
  await preview(page, "When a rival says he is strong, Alex's dog laughs and he wins.", "When a rival says he is strong, {NAME_POSSESSIVE} dog laughs and {SUBJ} {wins|win}.");
  await obligation("PI-3", () => expectDrawn(page, [
    "When a rival says he is strong, [David Franklin's] dog laughs and [he wins].",
    "When a rival says he is strong, [Raena Franklin's] dog laughs and [she wins].",
    "When a rival says he is strong, [Alex Franklin's] dog laughs and [they win].",
  ]));
});

test("a contraction made of a swapped verb is marked whole", async ({ page }) => {
  await preview(page, "He doesn't sleep.", "{Subj} {does|do}n't sleep.");
  await obligation("PI-3", () => expectDrawn(page, ["[He doesn't] sleep.", "[She doesn't] sleep.", "[They don't] sleep."]));
});

for (const [what, typed, template, named, not] of [
  ["a verb", "Alex doesn't sleep.", "{NAME} {doesn't|don't} sleep.", /["“]doesn['’]t["”]/, /["“](he|she|his|her)["”]/i],
  ["a possessive", "Alex lost his keys once.", "{NAME} lost {POSS} keys once.", /["“]his["”]/, /["“](he|she|doesn['’]t)["”]/i],
] as const) {
  test(`when ${what} is the only other word swapped, the step names that word and no other`, async ({ page }) => {
    await preview(page, typed, template);
    await obligation("PI-3", async () => {
      await expect(says(page)).toContainText(/swapped/i);
      await expect(says(page)).toContainText(named);
      await expect(says(page)).not.toContainText(not);
    });
  });
}

test("with no name and nothing swapped, the step says no name was found and points to Edit", async ({ page }) => {
  await preview(page, NOTHING.typed, NOTHING.template);
  await obligation("PI-4", async () => {
    await expect.poll(() => stepText(page)).toMatch(/didn['’]t find a name/i);
    await expect(says(page)).toContainText("Edit");
    expect(await stepText(page), "no swap is claimed").not.toMatch(/Franklin|swapped/i);
    await expectDrawn(page, [NOTHING.typed]);
  });
});

test("with no name but other words swapped, the step says both", async ({ page }) => {
  await preview(page, WORDS_ONLY.typed, WORDS_ONLY.template);
  await obligation("PI-4", async () => {
    await expect(says(page)).toContainText(/didn['’]t find a name/i);
    await expect(says(page)).toContainText("Edit");
    await expect(says(page)).toContainText(/["“]he["”]/i);
    await expect(says(page), "no name swap is claimed").not.toContainText(/found the name/i);
    await expectDrawn(page, ["[He] once out-stared the sun.", "[She] once out-stared the sun.", "[They] once out-stared the sun."]);
  });
});

test("the step never says token, template, placeholder, grammar or pronoun", async ({ page }) => {
  // The case that explains the most is read first; an Advanced edit then brings each of the others.
  await preview(page, NAME_AND_WORDS.typed, NAME_AND_WORDS.template);
  const plain = async () => expect(await stepText(page)).not.toMatch(/token|template|placeholder|grammar|pronoun/i);
  await obligation("PI-5", plain);
  const editor = await advancedEdit(page, NAME_ONLY.template);
  await expect(examples(page)).toHaveCount(1);
  await plain();
  await editor.fill(WORDS_ONLY.template);
  await expect(examples(page)).toHaveCount(3);
  await plain();
  await editor.fill(NOTHING.template);
  await expect(examples(page)).toHaveCount(1);
  await plain();
});

// ── What must not change ─────────────────────────────────────────────────────

for (const [what, template] of [["a pronoun", "{NAME} lost {POSS} keys once."], ["only a verb", "{NAME} {doesn't|don't} sleep."]] as const) {
  test(`a fact with ${what} that changes shows three people`, async ({ page }) => {
    await preview(page, "Alex wrote this one.", template);
    await obligation("MNC-1", async () => {
      await expect(examples(page)).toHaveCount(3);
      for (const [i, name] of ["David Franklin", "Raena Franklin", "Alex Franklin"].entries()) await expect(examples(page).nth(i)).toContainText(name);
    });
  });
}

const MATCH = { isDuplicate: true, outcome: "duplicate", matchingFactId: 4242, matchingFactText: NAME_ONLY.template, matchingCanonicalText: "Alex counted to infinity." };

test("a similar fact is still shown on Preview, with Submit anyway", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template, { verdict: { ...MATCH, confidence: 82, llmChecked: true } });
  await obligation("MNC-2", async () => {
    await expect(page.getByTestId("duplicate-warning")).toContainText("Alex counted to infinity.");
    await expect(submitButton(page)).toHaveText(/Submit anyway/);
  });
});

test("identical wording is still refused on Preview", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template, { verdict: { ...MATCH, confidence: 100, llmChecked: false } });
  await obligation("MNC-2", async () => {
    await expect(page.getByTestId("identical-refusal")).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();
  });
});

test("the Advanced editor keeps what is typed, and the examples follow it in the house style", async ({ page }) => {
  await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await obligation("MNC-3", async () => {
    const editor = await advancedEdit(page, "{SUBJ} out-ran a train,");
    await expect(editor).toHaveValue("{SUBJ} out-ran a train,");
    await expect(examples(page)).toHaveCount(3);
    for (const [i, words] of ["He out-ran a train.", "She out-ran a train.", "They out-ran a train."].entries()) await expect(examples(page).nth(i)).toContainText(words);
  });
});

for (const [what, fact] of [["with a name", NAME_ONLY], ["with no name", NOTHING]] as const) {
  test(`a fact ${what} goes from Preview to sent in one press`, async ({ page }) => {
    const sent = await preview(page, fact.typed, fact.template);
    await obligation("MNC-4", async () => {
      await submitButton(page).click();
      await expect(page.getByRole("heading", { name: "You're Done!" })).toBeVisible();
      expect(sent.submitted).toHaveLength(1);
    });
  });
}

test("on the welcome screen a fact reads as it did, with only the name coloured", async ({ page }) => {
  const FACT = { id: 8201, text: "{NAME} taught {POSS} shadow to fetch, and {SUBJ} {doesn't|don't} share it." };
  await stubPublicFacts(page, { facts: [factDetail(FACT)] });
  await page.route(/\/api\/facts(\?.*)?$/, (route) => json(route, { facts: [{ ...factSummary(FACT), rank: 1 }], total: 1 }));
  await page.route(/\/api\/facts\/hero-pictures(\?.*)?$/, (route) => json(route, { pictures: [{ factId: FACT.id, imageUrl: null, source: null, shape: null }] }));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("textbox", { name: "Your name", exact: true }).fill("Raena");
  await page.getByRole("button", { name: "she/her", exact: true }).click();
  await obligation("MNC-5", async () => {
    const fact = page.getByTestId("welcome-hero-fact");
    await expect(fact).toContainText("Raena taught her shadow to fetch, and she doesn't share it.");
    const coloured = await fact.evaluate((root) => {
      const of = (n: Node) => getComputedStyle(n.parentElement!).color;
      const nodes: Node[] = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent) nodes.push(n);
      const plain = of(nodes[nodes.length - 1]!);
      return nodes.filter((n) => of(n) !== plain).map((n) => n.textContent);
    });
    expect(coloured).toEqual(["Raena"]);
  });
});

test("what is converted is what they typed, and what is submitted is the converted fact", async ({ page }) => {
  const sent = await preview(page, NAME_AND_WORDS.typed, NAME_AND_WORDS.template);
  await obligation("MNC-6", async () => {
    expect(sent.converted).toEqual([NAME_AND_WORDS.typed]);
    await submitButton(page).click();
    await expect.poll(() => sent.submitted).toEqual([NAME_AND_WORDS.template]);
  });
});

test("after an Advanced edit, what is submitted is the edit", async ({ page }) => {
  const sent = await preview(page, NAME_ONLY.typed, NAME_ONLY.template);
  await advancedEdit(page, "{NAME} ate the ocean.");
  await obligation("MNC-6", async () => {
    await expect(submitButton(page)).toBeEnabled();
    await submitButton(page).click();
    await expect.poll(() => sent.submitted).toEqual(["{NAME} ate the ocean."]);
  });
});
