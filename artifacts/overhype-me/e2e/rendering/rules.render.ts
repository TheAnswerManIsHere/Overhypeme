/**
 * @purpose Proof that the rendering rules work (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md, "the fault fixtures"): static pages with a known fault must fail with the right rule, and pages with deliberate scrolling, truncation, long content, hidden headings and a declared composite control must pass — in every engine, at the phone and desktop sizes. Needs no stack.
 * @subsystem public-site
 */
import { expect, test, type Page } from "@playwright/test";
import { checkLayout, type LayoutSpec, type RuleId } from "./rules";

const SIZES_RUN = new Set(["phone-ios", "desktop"]);

test.beforeEach(({}, info) => {
  test.skip(!SIZES_RUN.has(String(info.project.metadata["size"])), "the fixtures run at the phone and desktop sizes only");
});

const BASE = `<style>*{box-sizing:border-box} body{margin:0;font:16px/1.4 sans-serif} button{font:inherit;padding:8px 12px}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}</style>`;

async function open(page: Page, body: string): Promise<void> {
  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">${BASE}</head><body>${body}</body></html>`);
}

const byId = (id: string, name = id, kind: "control" | "block" = "control", firstView = false) => ({ name, kind, firstView, locate: (p: Page) => p.locator(`#${id}`) });
const LONG = "AI Image counted to infinity twice and then asked for a recount just to be sure of it";

/** `expect`: rules that must fire. `also`: rules the same fault may set off as well (a clipped button is also cut-off text). */
interface Fixture { name: string; body: string; spec: LayoutSpec; expect: RuleId[]; also?: RuleId[] }

const MUST_FAIL: Fixture[] = [
  { name: "a block wider than the screen", body: `<div style="width:150vw;height:20px;background:#ccc"></div>`, spec: { keys: [] }, expect: ["R1"] },
  {
    name: "two buttons overlapping",
    body: `<div style="position:relative;height:60px"><button style="position:absolute;left:10px;top:10px;width:120px">One</button><button style="position:absolute;left:80px;top:15px;width:120px">Two</button></div>`,
    spec: { keys: [] }, expect: ["R2"],
  },
  {
    name: "a button drawn over the second line of a wrapping link",
    body: `<div style="position:relative;width:220px"><p style="margin:0;line-height:20px">Read the <a href="#a">Terms of Service and everything else in them</a> now.</p><button style="position:absolute;left:0;top:22px;width:80px;height:16px">Over</button></div>`,
    spec: { keys: [] }, expect: ["R2"],
  },
  {
    name: "a date field wider than its slot, over the button beside it",
    body: `<div style="display:flex;gap:8px;width:300px"><div style="width:150px;flex:none"><input type="date" style="width:240px"></div><button>Apply</button></div>`,
    spec: { keys: [] }, expect: ["R2"],
  },
  {
    name: "a button fully covering an unrelated button",
    body: `<div style="position:relative;height:60px"><button style="position:absolute;left:10px;top:10px;width:80px">Under</button><button style="position:absolute;left:0;top:0;width:200px;height:60px">Over</button></div>`,
    spec: { keys: [] }, expect: ["R2"],
  },
  {
    name: "two buttons overlapping inside one sticky bar",
    body: `<div style="height:200vh"></div><div style="position:sticky;bottom:0;height:60px;background:#222"><button style="position:absolute;left:10px;top:10px;width:120px">One</button><button style="position:absolute;left:80px;top:15px;width:120px">Two</button></div>`,
    spec: { keys: [] }, expect: ["R2"],
  },
  {
    name: "a page whose last button stays under its sticky bar",
    body: `<div style="height:150vh"></div><button id="last" style="display:block;height:40px">Make my Overhype</button>
      <div style="position:sticky;bottom:0;height:80px;margin-top:-80px;background:#222"><button style="width:100%">Next</button></div>`,
    spec: { keys: [byId("last")] }, expect: ["R5"],
  },
  {
    name: "a heading in a box too short for it",
    body: `<div style="height:24px;overflow:hidden;width:200px"><h1 id="h" style="margin:0">${LONG}</h1></div>`,
    spec: { keys: [byId("h", "heading", "block")] }, expect: ["R3", "R4"],
  },
  {
    name: "a key button pushed outside a clipping parent",
    body: `<div style="width:200px;overflow:hidden;white-space:nowrap"><span style="display:inline-block;width:300px"></span><button id="go">Go</button></div>`,
    spec: { keys: [byId("go")] }, expect: ["R3"], also: ["R4", "R5"],
  },
  {
    name: "a key element off the screen sideways",
    body: `<div style="position:relative;left:-500px"><button id="gone">Gone</button></div>`,
    spec: { keys: [byId("gone")] }, expect: ["R3"], also: ["R5"],
  },
  {
    name: "a pane whose last control stays under a fixed footer",
    body: `<div style="height:100vh;overflow:auto"><div style="height:150vh"></div><button id="last">Make my Overhype</button></div>
      <div style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#222"></div>`,
    spec: { keys: [byId("last")] }, expect: ["R5"],
  },
  {
    name: "a key picture taller than its fixed, clipping box",
    body: `<div style="position:fixed;top:0;left:0;width:200px;height:100px;overflow:hidden"><canvas id="pic" width="180" height="300" style="display:block;background:#888"></canvas></div>`,
    spec: { keys: [byId("pic", "preview", "block", true)] }, expect: ["R3"], also: ["R5"],
  },
  {
    name: "a key button spilling off the side of a fixed, vertically scrolling sheet",
    body: `<div style="position:fixed;top:0;left:0;right:0;bottom:0;overflow-y:auto"><div style="height:300vh;position:relative"><button id="spill" style="position:absolute;top:10px;left:calc(100% - 40px);width:160px">Spill</button></div></div>`,
    spec: { keys: [byId("spill")] }, expect: ["R3"], also: ["R4", "R5"],
  },
];

const MUST_PASS: Fixture[] = [
  {
    name: "a sideways-scrolling rail of chips",
    body: `<div style="display:flex;gap:8px;overflow-x:auto">${Array.from({ length: 20 }, (_, i) => `<button style="flex:none;width:120px">Tag ${i}</button>`).join("")}</div>`,
    spec: { keys: [] }, expect: [],
  },
  {
    name: "a sideways rail of chips inside a fixed sheet, its last chip a key",
    body: `<div style="position:fixed;left:0;right:0;bottom:0;height:120px;overflow:hidden;background:#222"><div style="display:flex;gap:8px;overflow-x:auto">${Array.from({ length: 20 }, (_, i) => `<button style="flex:none;width:120px">Tag ${i}</button>`).join("")}<button id="lastchip" style="flex:none;width:120px">Last</button></div></div>`,
    spec: { keys: [byId("lastchip", "last chip")] }, expect: [],
  },
  {
    name: "links in a sentence, wrapping across lines",
    body: `<p style="width:220px">Read the <a href="#a">Terms of Service and everything else in them</a> and the <a href="#b">Privacy Policy, all of it</a> before going on.</p>`,
    spec: { keys: [] }, expect: [],
  },
  {
    name: "two password fields, each with its reveal button inside",
    body: `${[1, 2].map((n) => `<div style="position:relative;width:260px;margin:8px"><input type="password" placeholder="Field ${n}" style="width:100%;box-sizing:border-box;padding-right:36px"><button aria-label="Show password" style="position:absolute;right:4px;top:2px;width:24px;height:24px">o</button></div>`).join("")}`,
    spec: { keys: [], composites: [{ name: "password reveal", outer: (p) => p.locator("div:has(> button) input"), inner: (p) => p.locator("div:has(> input) > button") }] }, expect: [],
  },
  {
    name: "a label truncated with an ellipsis",
    body: `<p id="t" style="width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${LONG}</p>`,
    spec: { keys: [byId("t", "label", "block")] }, expect: [],
  },
  {
    name: "a three-line clamp",
    body: `<p style="width:200px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${LONG} ${LONG} ${LONG}</p>`,
    spec: { keys: [] }, expect: [],
  },
  {
    name: "a page five screens tall",
    body: `<h1 id="top" style="margin:0">Top</h1><div style="height:500vh"></div><button id="end">At the end</button>`,
    spec: { keys: [byId("top", "heading", "block", true), byId("end")] }, expect: [],
  },
  {
    name: "a fixed bottom bar over nothing but background",
    body: `<main style="padding-bottom:100px"><p>${LONG}</p><button id="b">Action</button></main>
      <nav style="position:fixed;left:0;right:0;bottom:0;height:64px;background:#222"><button>Tab</button></nav>`,
    spec: { keys: [byId("b", "action", "control", true)] }, expect: [],
  },
  {
    name: "a pane scrolling on its own, its last control clear of the fixed footer",
    body: `<div style="height:100vh;overflow:auto;padding-bottom:120px"><div style="height:150vh"></div><button id="last">Make my Overhype</button></div>
      <div style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#222"></div>`,
    spec: { keys: [byId("last")] }, expect: [],
  },
  {
    name: "a scrolling pane's controls passing under its fixed action bar",
    body: `<div style="height:100vh;overflow:auto;padding-bottom:120px">${Array.from({ length: 30 }, (_, i) => `<button style="display:block;width:100%;margin:8px 0">Option ${i}</button>`).join("")}</div>
      <div style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#222"><button id="act" style="width:100%">Make my Overhype</button></div>`,
    spec: { keys: [byId("act", "action", "control", true)] }, expect: [],
  },
  {
    name: "a page's controls passing under its sticky action bar",
    body: `<div>${Array.from({ length: 40 }, (_, i) => `<button style="display:block;width:100%;margin:8px 0">Option ${i}</button>`).join("")}</div>
      <div style="position:sticky;bottom:0;background:#222"><button id="act" style="width:100%;height:60px">Make my Overhype</button></div>`,
    spec: { keys: [byId("act", "action", "control", true)] }, expect: [],
  },
  {
    name: "a visually-hidden heading beside the visible one",
    body: `<h1 class="sr-only">${LONG}</h1><h2 id="v">Build your Overhype</h2>`,
    spec: { keys: [byId("v", "visible heading", "block", true)] }, expect: [],
  },
  {
    name: "a reveal button inside the password field, declared as a pair",
    body: `<div style="position:relative;width:300px"><input id="pw" type="password" style="width:100%;padding:8px 64px 8px 8px"><button id="eye" style="position:absolute;right:4px;top:2px;padding:4px">Show</button></div>`,
    spec: {
      keys: [byId("pw", "password"), byId("eye", "reveal")],
      composites: [{ name: "password reveal", outer: (p) => p.locator("#pw"), inner: (p) => p.locator("#eye") }],
    },
    expect: [],
  },
];

for (const f of MUST_FAIL) {
  test(`must fail: ${f.name}`, async ({ page }) => {
    await open(page, f.body);
    const found = await checkLayout(page, f.spec);
    const rules = [...new Set(found.map((v) => v.rule))];
    for (const r of f.expect) expect(rules, `${f.name}: expected ${r}; found ${JSON.stringify(found, null, 1)}`).toContain(r);
    for (const v of found) expect([...f.expect, ...(f.also ?? [])], `${f.name}: unexpected ${v.rule} — ${v.element}: ${v.detail}`).toContain(v.rule);
  });
}

for (const f of MUST_PASS) {
  test(`must pass: ${f.name}`, async ({ page }) => {
    await open(page, f.body);
    expect(await checkLayout(page, f.spec), f.name).toEqual([]);
  });
}
