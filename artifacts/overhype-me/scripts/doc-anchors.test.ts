// @vitest-environment node
/**
 * @purpose Holds `check:doc-anchors` to the plan's Testing Plan (#1933, Phases 1b and 1c): a name passes only while its declared screen renders it, in its declared channel, with its complete wording — a rename fails even when the words survive elsewhere, in a test, in another channel or behind another constant; each instruction fails alone; an undeclared bold, a stale entry, an unreachable render file and an asserted entry whose test is gone or isolated from its screen all fail; a path through the console fails when any named step is renamed; a name quoted inside a bolded statement is checked; the admin console's shapes (a null heading, a tuple-mapped list, a const-held element, a function's returns, a keyed read) resolve; and the real member and admin help pass.
 * @subsystem public-site
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AppModel, checkAnchors, instructionsOf, normalise, readDocs, type Entry, type Manifest } from "./doc-anchors";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── A small app: a router, two pages, a shared component, a words module ─────

const BASE: Record<string, string> = {
  "src/App.tsx": `
    import { lazy } from "react";
    import { Route, Switch } from "wouter";
    import Shop from "@/pages/Shop";
    import Console from "@/pages/Console";
    const Item = lazy(() => import("@/pages/Item"));
    export function App() {
      return (<Switch>
        <Route path="/shop" component={Shop} />
        <Route path="/items/:id/:sub?" component={Item} />
        <Route path="/console" component={Console} />
        <Route path="/old"><div /></Route>
      </Switch>);
    }`,
  "src/lib/words.ts": `export const HYPIUM = "Hypium";\nexport const HYPIUM_PACK = "Hypium pack";`,
  "src/lib/creditWord.ts": `export { HYPIUM, HYPIUM_PACK } from "./words";`,
  "src/pages/Shop.tsx": `
    import { HYPIUM } from "@/lib/creditWord";
    import { Filter } from "@/components/Filter";
    import { Comments } from "@/components/Comments";
    const SORTS = [{ id: "top", label: "Top" }, { id: "new", label: "Newest" }] as const;
    export default function Shop() {
      return (<div>
        <a href="/pricing" aria-label={\`Buy \${HYPIUM}\`}>Buy {HYPIUM}</a>
        <Filter listName="these facts" />
        {SORTS.map((s) => <button key={s.id}>{s.label}</button>)}
        <Comments />
        <button aria-label="Dismiss"><svg /></button>
      </div>);
    }`,
  "src/components/Filter.tsx": `export function Filter({ listName }: { listName: string }) { return <input placeholder={\`Filter \${listName}\`} />; }`,
  "src/components/Comments.tsx": `
    export function Comments() {
      return (<div>
        <select><option value="top">Top</option><option value="new">Newest</option></select>
        <button>Post</button>
      </div>);
    }`,
  "src/pages/Console.tsx": `
    import { WORDS, ACTIONS, statusWord } from "@/lib/consoleWords";
    const GROUPS: Array<{ heading: string | null; items: string[] }> = [{ heading: null, items: ["Dashboard"] }, { heading: "Money", items: ["Billing"] }];
    export default function Console({ stage }: { stage: "ok" | "off" }) {
      const content = (<><span>{GROUPS.length}</span>{"Triage"}</>);
      const tags = <button>Tags</button>;
      return (<div>
        {GROUPS.map((g) => <div key={g.heading ?? "top"}>{g.heading && <h3>{g.heading}</h3>}{g.items.map((i) => <a key={i}>{i}</a>)}</div>)}
        {([[null, "Queue"], ["renders", "Renders to review"]] as Array<[string | null, string]>).map(([v, label]) => <button key={label}>{label}</button>)}
        <button>{content}</button>
        <div>{tags}</div>
        <p>{statusWord(stage)}</p>
        {ACTIONS.map((a) => <button key={a}>{WORDS[a].label}</button>)}
        <button>Send by email</button>
        <button data-testid="gag-save">Save change</button>
        <button data-testid="gag-create">Save gag</button>
      </div>);
    }`,
  "src/lib/consoleWords.ts": `
    export const ACTIONS = ["rerun", "redraw"] as const;
    export const WORDS: Record<(typeof ACTIONS)[number], { label: string }> = { rerun: { label: "Re-run taxonomy" }, redraw: { label: "Redraw examples" } };
    export function statusWord(s: "ok" | "off"): string { if (s === "ok") return "Account verified"; return "Not verified"; }`,
  "docs/help/console.md": [
    "# Console",
    "",
    "## Moving around",
    "",
    "Press **Save change** to keep an edit. Open **Console → Money → Billing**. The **Triage** step, the **Renders to review** view, **Tags**, the **Re-run taxonomy** button and **Account verified**.",
    "",
    "- **\"Send by email\" sends a link on our own address.** Every time.",
    "",
  ].join("\n"),
  "src/pages/Item.tsx": `export default function Item() { return <h1>Item</h1>; }`,
  "src/components/Examples.tsx": `export function Examples() { return <button>See it drawn</button>; }`,
  "src/components/Examples.test.tsx": `import { Examples } from "./Examples"; it("shows See it drawn", () => { Examples(); });`,
  "src/pages/Shop.test.tsx": `import Shop from "./Shop"; it("help's × is Dismiss", () => { Shop(); });`,
  "docs/help/shop.md": [
    "# Shop",
    "",
    "## Buying",
    "",
    "Choose **Buy Hypium**. Type in **Filter these facts** to narrow the list.",
    "",
    "## Sorting",
    "",
    "Sort the list by **Top** or **Newest**. Sort comments by **Top** or **Newest**, then **Post**.",
    "",
    "## Closing",
    "",
    "Tap **×** to close. An *aside* and **emphasis** are not names.",
    "",
  ].join("\n"),
};

const SHOP = "src/pages/Shop.tsx";
const COMMENTS = "src/components/Comments.tsx";
const name = (section: string, text: string, render: string, channel: Entry["channel"] & string, count = 1, extra: object = {}, occurrence?: number): Entry =>
  ({ doc: "help/shop.md", section, text, ...(occurrence ? { occurrence } : {}), kind: "name", screen: "/shop", render, channel, count, ...extra }) as Entry;
const CONSOLE = "src/pages/Console.tsx";
function CONSOLE_ENTRIES(): Entry[] {
  const at = { doc: "help/console.md", section: "Moving around" };
  const c = (text: string, count = 1): Entry => ({ ...at, text, kind: "name", screen: "/console", render: CONSOLE, channel: "text", count }) as Entry;
  return [
    { ...at, text: "Console → Money → Billing", kind: "path", steps: [
      { text: "Console", reason: "console" },
      { text: "Money", screen: "/console", render: CONSOLE, channel: "text", count: 1 },
      { text: "Billing", screen: "/console", render: CONSOLE, channel: "text", count: 1 },
    ] } as Entry,
    { ...at, text: "Save change", kind: "name", screen: "/console", render: CONSOLE, channel: "text", count: 1, testid: "gag-save" } as Entry,
    c("Triage"), c("Renders to review"), c("Tags"), c("Re-run taxonomy"), c("Account verified"),
    { ...at, text: "\"Send by email\" sends a link on our own address.", kind: "not-a-name", reason: "emphasis" },
    { ...at, text: "Send by email", plain: true, kind: "name", screen: "/console", render: CONSOLE, channel: "text", count: 1 } as Entry,
  ];
}
const BASE_ENTRIES: Entry[] = [
  name("Buying", "Buy Hypium", SHOP, "text"),
  name("Buying", "Filter these facts", "src/components/Filter.tsx", "placeholder", 1, { parts: [{ render: SHOP, component: "Filter", prop: "listName" }] }),
  name("Sorting", "Top", SHOP, "text"),
  name("Sorting", "Newest", SHOP, "text"),
  name("Sorting", "Top", COMMENTS, "text", 1, {}, 2),
  name("Sorting", "Newest", COMMENTS, "text", 1, {}, 2),
  name("Sorting", "Post", COMMENTS, "text"),
  { doc: "help/shop.md", section: "Closing", text: "×", kind: "asserted", screen: "/shop", test: "src/pages/Shop.test.tsx" },
  { doc: "help/shop.md", section: "Closing", text: "emphasis", kind: "not-a-name", reason: "emphasis" },
  ...CONSOLE_ENTRIES(),
];

let dir: string;
function write(files: Record<string, string>) {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
}
function check(over: Record<string, string> = {}, entries: Entry[] = BASE_ENTRIES): string[] {
  write(over);
  const model = new AppModel({ srcDir: join(dir, "src"), appFile: join(dir, "src/App.tsx") });
  const manifest: Manifest = { entries };
  return checkAnchors({ model, docs: readDocs(join(dir, "docs/help"), "help"), manifest, repoRoot: dir }).map((p) => `${p.where}: ${p.message}`);
}
const edit = (file: string, from: string, to: string) => ({ [file]: BASE[file].replace(from, to) });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "doc-anchors-")); write(BASE); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("anchored names", () => {
  it("passes when every instruction matches its control", () => {
    expect(check()).toEqual([]);
  });

  it("resolves wording through a re-export to its definition", () => {
    expect(check(edit("src/lib/words.ts", `HYPIUM = "Hypium"`, `HYPIUM = "Hype"`)).join("\n")).toMatch(/Buy Hypium\*\*: expected 1 use/);
  });

  it("fails a rename on the render file although the words survive in another component and a test", () => {
    const out = check({
      ...edit(COMMENTS, "<button>Post</button>", "<button>Send</button>"),
      "src/components/Elsewhere.tsx": "export const E = () => <button>Post</button>;",
      "src/components/Comments.test.tsx": `it("Post", () => {});`,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/\*\*Post\*\*: expected 1 use\(s\) of "Post" in src\/components\/Comments.tsx \(text\), found 0/);
  });

  it("fails when the caller-supplied part changes", () => {
    expect(check(edit(SHOP, `listName="these facts"`, `listName="these overhypes"`)).join("\n")).toMatch(/Filter these facts\*\*: expected 1 use/);
  });

  it("fails when the constant part changes", () => {
    expect(check(edit("src/components/Filter.tsx", "`Filter ${listName}`", "`Narrow ${listName}`")).join("\n")).toMatch(/Filter these facts\*\*: expected 1 use/);
  });

  it("fails swapping Buy {HYPIUM} for another existing constant", () => {
    const out = check(edit(SHOP, "Buy {HYPIUM}</a>", "Buy {HYPIUM_PACK}</a>"));
    expect(out.join("\n")).toMatch(/Buy Hypium\*\*: expected 1 use/);
  });

  it("fails appending to Buy {HYPIUM}", () => {
    expect(check(edit(SHOP, "Buy {HYPIUM}</a>", "Buy {HYPIUM} packs</a>")).join("\n")).toMatch(/Buy Hypium\*\*: expected 1 use/);
  });

  it("fails a visible-text change that leaves the old wording in the aria-label", () => {
    expect(check(edit(SHOP, "Buy {HYPIUM}</a>", "Get more</a>")).join("\n")).toMatch(/Buy Hypium\*\*: expected 1 use.*found 0/);
  });

  it("fails only the instruction whose control was renamed: the comments' Top alone", () => {
    const out = check(edit(COMMENTS, `<option value="top">Top</option>`, `<option value="top">Best</option>`));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/§ "Sorting" — \*\*Top\*\* \(occurrence 2\)/);
  });

  it("fails only the instruction whose control was renamed: the list's Top alone", () => {
    const out = check(edit(SHOP, `label: "Top"`, `label: "Best"`));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/§ "Sorting" — \*\*Top\*\*:/);
  });

  it("fails an undeclared bold", () => {
    const out = check({ "docs/help/shop.md": BASE["docs/help/shop.md"] + "\nThen choose **Checkout**.\n" });
    expect(out).toEqual([expect.stringMatching(/\*\*Checkout\*\* \(line \d+\): has no entry/)]);
  });

  it("fails a stale entry whose instruction left its document", () => {
    const out = check({ "docs/help/shop.md": BASE["docs/help/shop.md"].replace(", then **Post**", "") });
    expect(out).toEqual([expect.stringMatching(/\*\*Post\*\*: is no longer in its document/)]);
  });

  it("fails a render file its screen no longer reaches: the See it drawn case", () => {
    const out = check(
      { "docs/help/shop.md": BASE["docs/help/shop.md"] + "\n## Examples\n\n**See it drawn** shows examples.\n" },
      [...BASE_ENTRIES, name("Examples", "See it drawn", "src/components/Examples.tsx", "text")],
    );
    expect(out).toEqual([expect.stringMatching(/See it drawn\*\*: src\/components\/Examples.tsx is not reachable from \/shop's page/)]);
  });

  it("fails a render file that is a test", () => {
    const out = check({}, BASE_ENTRIES.map((e) => (e.text === "Post" && e.kind === "name" ? { ...e, render: "src/components/Examples.test.tsx" } : e)));
    expect(out.join("\n")).toMatch(/is a test, not the shipped screen/);
  });

  it("fails a screen the router does not render", () => {
    const out = check({}, BASE_ENTRIES.map((e) => (e.text === "Post" && e.kind === "name" ? { ...e, screen: "/old" } : e)));
    expect(out.join("\n")).toMatch(/screen \/old is not a page the app router renders/);
  });

  it("fails an asserted entry whose test is removed", () => {
    rmSync(join(dir, "src/pages/Shop.test.tsx"));
    expect(check().join("\n")).toMatch(/\*\*×\*\*: asserted by src\/pages\/Shop.test.tsx, which does not exist/);
  });

  it("fails an asserted entry whose test no longer names the wording", () => {
    expect(check({ "src/pages/Shop.test.tsx": `import Shop from "./Shop"; it("dismiss", () => { Shop(); });` }).join("\n")).toMatch(/no longer names "×"/);
  });

  it("fails an asserted entry whose test renders the component outside its screen", () => {
    const out = check({}, BASE_ENTRIES.map((e) => (e.kind === "asserted" ? { ...e, test: "src/components/Examples.test.tsx", text: "×" } : e)));
    expect(out.join("\n")).toMatch(/does not render the control through \/shop's page/);
  });

  it("matches a route parameter and a list mapped from as-const data, and drops a count beside a name", () => {
    const model = new AppModel({ srcDir: join(dir, "src"), appFile: join(dir, "src/App.tsx") });
    expect(model.routeFor("/items/:id/overhype")?.component).toMatch(/pages\/Item\.tsx$/);
    expect(normalise("Liked Facts (\u0000)")).toBe("liked facts");
    expect(normalise("Community\u0000")).toBe("community");
  });

  it("keys instructions by section and occurrence, and exempts the chapter footer", () => {
    const got = instructionsOf("x.md", "## A\n\n**Top** and **Top**\n\n**Next:** chapter 2\n").map((i) => `${i.section}|${i.text}|${i.occurrence}`);
    expect(got).toEqual(["A|Top|1", "A|Top|2"]);
  });
});

describe("the admin console's names (Phase 1c)", () => {
  it("fails a path when one named step is renamed, naming the step", () => {
    const out = check(edit(CONSOLE, `heading: "Money"`, `heading: "Payments"`));
    expect(out).toEqual([expect.stringMatching(/Console → Money → Billing\*\*: step "Money": expected 1 use/)]);
  });

  it("fails a path whose steps do not spell its words", () => {
    const out = check({}, BASE_ENTRIES.map((e) => (e.kind === "path" ? { ...e, steps: e.steps.slice(0, 2) } : e)));
    expect(out.join("\n")).toMatch(/steps, joined by " → ", are its words/);
  });

  it("checks a name quoted inside a bolded statement, and fails its rename", () => {
    const out = check(edit(CONSOLE, "<button>Send by email</button>", "<button>Email it</button>"));
    expect(out).toEqual([expect.stringMatching(/\*\*Send by email\*\*: expected 1 use/)]);
  });

  it("resolves a step list mapped from a const and rendered through a const-held fragment", () => {
    expect(check(edit(CONSOLE, `{"Triage"}`, `{"Screening"}`)).join("\n")).toMatch(/\*\*Triage\*\*: expected 1 use/);
  });

  it("resolves a tuple-mapped list", () => {
    expect(check(edit(CONSOLE, `"Renders to review"]]`, `"Renders"]]`)).join("\n")).toMatch(/Renders to review\*\*: expected 1 use/);
  });

  it("counts a const-held element once, not again in the element that renders it", () => {
    expect(check()).toEqual([]);
    expect(check(edit(CONSOLE, "<button>Tags</button>", "<button>Topics</button>")).join("\n")).toMatch(/\*\*Tags\*\*: expected 1 use/);
  });

  it("fails a swap of wording between two controls when the entry names its control's data-testid", () => {
    const swapped = BASE[CONSOLE]
      .replace(`<button data-testid="gag-save">Save change</button>`, `<button data-testid="gag-save">Save</button>`)
      .replace(`<button data-testid="gag-create">Save gag</button>`, `<button data-testid="gag-create">Save change</button>`);
    expect(check({ [CONSOLE]: swapped }).join("\n")).toMatch(/\*\*Save change\*\*: expected 1 use\(s\) of "Save change" in src\/pages\/Console.tsx \(text, inside data-testid="gag-save"\), found 0/);
  });

  it("resolves a keyed read over a const list's keys", () => {
    expect(check(edit("src/lib/consoleWords.ts", `"Re-run taxonomy"`, `"Classify again"`)).join("\n")).toMatch(/Re-run taxonomy\*\*: expected 1 use/);
  });

  it("resolves a function's returns", () => {
    expect(check(edit("src/lib/consoleWords.ts", `return "Account verified"`, `return "Verified"`)).join("\n")).toMatch(/Account verified\*\*: expected 1 use/);
  });

  it("reads a name run into its sentence or quoted as the name", () => {
    expect(normalise("Triage.")).toBe(normalise("Triage"));
    expect(normalise("\u201CKeep my account\u201D")).toBe(normalise("Keep my account"));
    expect(normalise("Next:")).toBe("next");
  });
});

describe("the real help", () => {
  it("every member-help and admin-help instruction matches its screen", () => {
    const root = resolve(__dirname, "..", "..", "..");
    const src = resolve(__dirname, "..", "src");
    const model = new AppModel({ srcDir: src, appFile: resolve(src, "App.tsx"), tsconfig: resolve(__dirname, "..", "tsconfig.json") });
    const manifest = JSON.parse(readFileSync(resolve(root, "docs/doc-coverage/anchors.json"), "utf8")) as Manifest;
    const docs = new Map([...readDocs(resolve(root, "docs/manual/help"), "help"), ...readDocs(resolve(root, "docs/manual"), "manual")]);
    expect(checkAnchors({ model, docs, manifest, repoRoot: root })).toEqual([]);
  }, 60_000);
});
