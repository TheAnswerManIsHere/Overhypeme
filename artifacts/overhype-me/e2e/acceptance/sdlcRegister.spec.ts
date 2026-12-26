/**
 * Acceptance tests for docs/plans/PLAN_SDLC.md (Issue #2386): the operational
 * register, the pages made from it, and the readiness it decides. They change a
 * copy of the repository and start nothing. LOCKED once merged: each test maps
 * to one plan item in .agents/acceptance/sdlc.json.
 *
 * They hold the build to `infra/register.json`, in the shape of `Register`
 * below (an entry may hold more), and to `scripts/register.mjs`, each command
 * with `--root <checkout>`:
 *  - `check`: refuses what the repository uses and the register does not hold;
 *  - `write`: writes David's page and the index again;
 *  - `recovery-copy --out <file>`: the one file David keeps elsewhere;
 *  - `dates --today <day>`: opens an issue for what runs out within 45 days;
 *  - `ready --for <cutover|seed> --today <day>`: whether that gate is met.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, obligation, test } from "./fixture";
import { REPO, REPOSITORY } from "./awsHostingKit";
import { GitHub, command, copyOfRepository, folder, tidy, workflow } from "./sdlcKit";

test.afterEach(() => tidy());

interface Register {
  entries: Array<{ id: string; name: string; neededFor: string[]; credentials: Array<{ name: string; expires: string }>; settings: string[]; runbook: string; duties: string[] }>;
  duties: Array<{ id: string; title: string; runbook: string }>;
  runbooks: Array<{ id: string; title: string; path: string; owner: string; emergency?: boolean }>;
  /** Every way back, and everyone and everything that can be missing: each has a drill. */
  covers: Array<{ id: string; title: string }>;
  drills: Array<{ id: string; title: string; before: "cutover" | "seed"; covers: string[]; targetMinutes: number | null; result: { date: string; minutes: number | null; voidedBy: string | null } | null }>;
  /** The day David accepted each part, or null. */
  accepted: { register: string | null; runbooks: string | null; drills: string | null; duties: string | null };
}
const FILE = "infra/register.json";
const PAGE = "docs/operations/davids-page.md";
const INDEX = "docs/operations/runbooks.md";
const day = (after: number) => new Date(Date.UTC(2027, 0, 10 + after)).toISOString().slice(0, 10);

class Copy {
  readonly root = copyOfRepository();
  read(): Register { expect(fs.existsSync(path.join(this.root, FILE)), `there is a register: ${FILE}`).toBe(true); return JSON.parse(this.text(FILE)) as Register; }
  text(file: string): string { return fs.readFileSync(path.join(this.root, file), "utf8"); }
  write(file: string, text: string): void { fs.mkdirSync(path.dirname(path.join(this.root, file)), { recursive: true }); fs.writeFileSync(path.join(this.root, file), text); }
  /** The register with this changed. It is as it was for the next change. */
  with(change: (r: Register) => void, from: Register): void { const r = structuredClone(from); change(r); this.write(FILE, JSON.stringify(r, null, 2)); }
  run(...args: string[]) { return command("scripts/register.mjs", [args[0]!, "--root", this.root, ...args.slice(1)]); }
}
/** Something members would notice the loss of. */
const forMembers = (r: Register) => { const e = r.entries.find((x) => x.neededFor.includes("members") && x.credentials.length > 0); expect(e, "a credential members depend on is in the register").toBeDefined(); return e!; };
const allLasting = (r: Register) => { for (const e of r.entries) for (const c of e.credentials) c.expires = "never"; };

test("everything the product uses is in the register, and David hears before it runs out", async () => {
  test.setTimeout(300_000);
  await obligation("PI-2", async () => {
    const copy = new Copy();
    const register = copy.read();
    const now = await copy.run("check");
    expect(now.status, `the repository as it is passes:\n${now.said}`).toBe(0);
    for (const e of register.entries) for (const c of e.credentials) expect(c.expires, `${c.name} runs out on a day, never, or on a day nobody knows`).toMatch(/^(\d{4}-\d{2}-\d{2}|never|unknown)$/);

    // One new name at a time, in each kind of place that reads one.
    const readers: Array<[string, string, string]> = [
      ["the app", "artifacts/api-server/src/lib/acme.ts", `export const acme = process.env["ACME_API_KEY"];\n`],
      ["the app, a plain setting", "artifacts/api-server/src/lib/acme.ts", `export const acme = process.env.ACME_MODE;\n`],
      ["a library", "lib/db/src/acme.ts", `export const acme = process.env.ACME_LIBRARY_TOKEN;\n`],
      ["the site", "artifacts/overhype-me/src/lib/acme.ts", `export const acme = import.meta.env.VITE_ACME_KEY;\n`],
      ["the Worker", "cloudflare/og-router/src/acme.ts", `export const acme = (env: { ACME_WORKER_TOKEN: string }) => env.ACME_WORKER_TOKEN;\n`],
      ["a workflow", ".github/workflows/acme.yml", `name: Acme\non: { workflow_dispatch: {} }\njobs:\n  acme:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n        env: { KEY: "\${{ secrets.ACME_WORKFLOW_TOKEN }}" }\n`],
      ["the infrastructure", "infra/acme.tf", `resource "aws_ssm_parameter" "acme" {\n  name = "/overhype/production/ACME_INFRA_KEY"\n  type = "SecureString"\n}\n`],
    ];
    for (const [where, file, text] of readers) {
      const name = text.match(/(?:VITE_)?ACME_[A-Z_]+/)![0];
      copy.write(file, text);
      const r = await copy.run("check");
      expect(r.status, `refused: ${where} reads ${name}`).not.toBe(0);
      expect(r.said, `${name} is named`).toContain(name);
      fs.rmSync(path.join(copy.root, file));
    }
    const broken: Array<[string, (r: Register) => void]> = [
      ["a credential nobody holds an entry for any more", (r) => { const e = forMembers(r); e.credentials.shift(); }],
      ["a duty of David's with no runbook", (r) => { r.duties[0]!.runbook = ""; }],
      ["a duty whose runbook there is not", (r) => { r.duties[0]!.runbook = "acme"; }],
      ["a runbook with no owner", (r) => { r.runbooks[0]!.owner = ""; }],
      ["a runbook that is not there", (r) => { r.runbooks[0]!.path = "docs/operations/acme.md"; }],
      ["an entry with no runbook", (r) => { r.entries[0]!.runbook = ""; }],
    ];
    for (const [why, change] of broken) {
      copy.with(change, register);
      expect((await copy.run("check")).status, `refused: ${why}`).not.toBe(0);
    }

    // Running out: one issue, once, for what is inside the window and nothing else.
    const hub = await GitHub.open();
    const env = { GITHUB_API_URL: hub.url, GITHUB_REPOSITORY: REPOSITORY, GITHUB_TOKEN: "weekly", GH_TOKEN: "weekly" };
    const dates = (today: string) => command("scripts/register.mjs", ["dates", "--root", copy.root, "--today", today], env);
    const credential = forMembers(register).credentials[0]!.name;
    copy.with((r) => { allLasting(r); forMembers(r).credentials[0]!.expires = day(0); }, register);
    expect((await dates(day(-60))).status, "the dates are read").toBe(0);
    expect(hub.issues, "sixty days before, nothing").toEqual([]);
    expect((await dates(day(-44))).status).toBe(0);
    expect(hub.issues, "forty-four days before, one issue").toHaveLength(1);
    expect(hub.issues[0]!.title + hub.issues[0]!.body, "naming it and its day").toMatch(new RegExp(`${credential}[\\s\\S]*${day(0)}|${day(0)}[\\s\\S]*${credential}`));
    expect((await dates(day(-37))).status).toBe(0);
    expect(hub.issues, "a week later, still that one").toHaveLength(1);

    // A day nobody knows, on something members depend on, holds Seed back.
    copy.with((r) => { allLasting(r); forMembers(r).credentials[0]!.expires = "unknown"; }, register);
    const held = await copy.run("ready", "--for", "seed", "--today", day(0));
    expect(held.status, "Seed is not ready").not.toBe(0);
    expect(held.said, "and this is one reason").toContain(credential);
    copy.with(allLasting, register);
    expect((await copy.run("ready", "--for", "seed", "--today", day(0))).said, "known, it is a reason no more").not.toContain(credential);
  });
});

test("David's page and the index hold every duty and runbook and no other, and the copy he keeps opens with no network", async ({ browser }) => {
  test.setTimeout(300_000);
  await obligation("PI-3", async () => {
    const copy = new Copy();
    const register = copy.read();
    const sorted = (names: string[]) => [...names].sort();
    const duties = () => sorted([...copy.text(PAGE).matchAll(/^### (.+)$/gm)].map((m) => m[1]!.trim()));
    const runbooks = () => sorted([...copy.text(INDEX).matchAll(/^\| *\[([^\]]+)\]\(([^)]+)\)/gm)].map((m) => `${m[1]} ${path.posix.normalize(path.posix.join(path.posix.dirname(INDEX), m[2]!.split("#")[0]!))}`));
    const same = (r: Register, when: string) => {
      expect(duties(), `his page has a heading for each duty and no other, ${when}`).toEqual(sorted(r.duties.map((d) => d.title)));
      expect(runbooks(), `the index has a row for each runbook and no other, ${when}`).toEqual(sorted(r.runbooks.map((b) => `${b.title} ${b.path}`)));
    };
    expect(register.duties.length, "he has duties").toBeGreaterThan(0);
    same(register, "as they are kept in the repository");
    const listed = new Set(register.entries.flatMap((e) => e.duties));
    expect(register.duties.map((d) => d.id).filter((id) => !listed.has(id)), "every duty comes from something in the register").toEqual([]);

    // One added and one taken away: the pages are out of date until they are made again.
    const changed = structuredClone(register);
    const gone = changed.duties.shift()!;
    for (const e of changed.entries) e.duties = e.duties.filter((d) => d !== gone.id);
    changed.runbooks.push({ id: "acme", title: "Acme stops", path: "docs/operations/acme.md", owner: "David", emergency: true });
    changed.duties.push({ id: "acme", title: "Pay Acme", runbook: "acme" });
    changed.entries[0]!.duties.push("acme");
    copy.write("docs/operations/acme.md", "# Acme stops\n\n## The steps\n\n1. Ring Acme on the number in the password manager.\n");
    copy.write(FILE, JSON.stringify(changed, null, 2));
    expect((await copy.run("check")).status, "pages that no longer say what the register says are refused").not.toBe(0);
    const made = await copy.run("write");
    expect(made.status, `they are made again:\n${made.said}`).toBe(0);
    same(changed, "once made again");

    // The copy he keeps: one file, opened from a disk, with nothing else reachable.
    const file = path.join(folder("recovery"), "recovery-copy.html");
    const saved = await copy.run("recovery-copy", "--out", file);
    expect(saved.status, `the copy is made:\n${saved.said}`).toBe(0);
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const asked: string[] = [];
    page.on("request", (r) => { if (r.url() !== `file://${file}`) asked.push(r.url()); });
    await page.goto(`file://${file}`);
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    for (const duty of changed.duties) expect(text, "it has every duty").toContain(duty.title);
    const emergencies = changed.runbooks.filter((b) => b.emergency);
    expect(emergencies.length, "some runbooks are for an emergency").toBeGreaterThan(1);
    // Whole, and not as a link: its own headings and its own steps are in it.
    for (const b of emergencies) for (const m of copy.text(b.path).matchAll(/^##+ (.+)$/gm)) expect(text, `${b.title} is in it, "${m[1]}" included`).toContain(m[1]!.replace(/[`*_]/g, "").trim());
    expect(text, "steps included").toContain("Ring Acme on the number in the password manager.");
    expect(asked, "it asks for nothing outside itself").toEqual([]);
    await context.close();
  });
});

test("Seed is not ready until every drill has a result that holds and David has accepted every part", async () => {
  test.setTimeout(300_000);
  await obligation("PI-6", async () => {
    const copy = new Copy();
    const register = copy.read();
    // The plan's own table of drills is the least there must be.
    const plan = fs.readFileSync(path.join(REPO, "docs/plans/PLAN_SDLC.md"), "utf8");
    const table = plan.slice(plan.indexOf("### 11. Drills"), plan.indexOf("## Data Model")).split("\n").filter((l) => l.startsWith("| ") && !/^\| Drill \|/.test(l));
    expect(table.length, "the plan's table is found").toBeGreaterThan(10);
    const least = (gate: string) => table.filter((l) => l.replace(/ \|$/, "").split("|").pop()!.trim().toLowerCase() === gate).length;
    for (const gate of ["cutover", "seed"] as const) expect(register.drills.filter((d) => d.before === gate).length, `the drills due before ${gate}`).toBeGreaterThanOrEqual(least(gate));

    const complete = structuredClone(register);
    allLasting(complete);
    for (const d of complete.drills) d.result = { date: day(-10), minutes: d.targetMinutes, voidedBy: null };
    complete.accepted = { register: day(-1), runbooks: day(-1), drills: day(-1), duties: day(-1) };
    const ready = async (gate: "cutover" | "seed", change: (r: Register) => void = () => {}) => { copy.with(change, complete); return copy.run("ready", "--for", gate, "--today", day(0)); };
    for (const gate of ["cutover", "seed"] as const) { const r = await ready(gate); expect(r.status, `with everything done, ${gate} is ready:\n${r.said}`).toBe(0); }

    // Any one thing missing, and it is not; it says which.
    for (const drill of complete.drills) {
      const r = await ready("seed", (x) => { x.drills.find((d) => d.id === drill.id)!.result = null; });
      expect(r.status, `Seed is not ready without "${drill.title}"`).not.toBe(0);
      expect(r.said, "and it is named").toContain(drill.title);
    }
    const cutover = complete.drills.find((d) => d.before === "cutover")!;
    const later = complete.drills.find((d) => d.before === "seed")!;
    expect((await ready("cutover", (r) => { r.drills.find((d) => d.id === cutover.id)!.result = null; })).status, "cutover waits for its own drills").not.toBe(0);
    expect((await ready("cutover", (r) => { r.drills.find((d) => d.id === later.id)!.result = null; })).status, "and not for Seed's").toBe(0);
    const timed = complete.drills.find((d) => d.targetMinutes !== null);
    expect(timed, "a drill has a target time").toBeDefined();
    const covered = complete.covers.map((c) => c.id);
    expect(covered.length, "there are ways back, and people who can be missing").toBeGreaterThan(10);
    const others: Array<[string, (r: Register) => void, string]> = [
      ["a drill a later change made void", (r) => { r.drills.find((d) => d.id === cutover.id)!.result!.voidedBy = "a later change"; }, cutover.title],
      ["a drill over its target", (r) => { const d = r.drills.find((x) => x.id === timed!.id)!; d.result!.minutes = d.targetMinutes! + 1; }, timed!.title],
      ["a timed drill with no time", (r) => { r.drills.find((x) => x.id === timed!.id)!.result!.minutes = null; }, timed!.title],
      ["a drill dated in the future", (r) => { r.drills.find((d) => d.id === cutover.id)!.result!.date = day(5); }, cutover.title],
      ["a way back with no drill", (r) => { r.covers.push({ id: "acme", title: "Acme is lost" }); }, "Acme is lost"],
      ...covered.map((id): [string, (r: Register) => void, string] => [`${id} left without its drill`, (r) => { for (const d of r.drills) d.covers = d.covers.filter((c) => c !== id); }, complete.covers.find((c) => c.id === id)!.title]),
      ...(["register", "runbooks", "drills", "duties"] as const).map((part): [string, (r: Register) => void, string] => [`David's acceptance of the ${part}`, (r) => { r.accepted[part] = null; }, part]),
    ];
    for (const [why, change, says] of others) {
      const r = await ready("seed", change);
      expect(r.status, `Seed is not ready with ${why}`).not.toBe(0);
      expect(r.said, `and it says so: ${why}`).toContain(says);
    }

    // The launch readiness table has its row, and it holds Seed.
    const launch = fs.readFileSync(path.join(REPO, "docs/ai-context/launch-definition.md"), "utf8");
    expect(launch.split("\n").filter((l) => /^\| *14 *\|/.test(l)), "row 14 of the readiness table").toHaveLength(1);
    expect(Object.values(workflow("build.yml").jobs["build"]!.steps!).some((s) => /register\.mjs|check:register/.test(s.run ?? "")), "and Build checks the register").toBe(true);
  });
});
