import test from "node:test";
import assert from "node:assert/strict";

import { problems, specFilter, specPattern } from "../../artifacts/overhype-me/e2e/lanes.mjs";
import { check, staleEvidence } from "../check-e2e-lanes.mjs";

const lanes = () => ({
  jobs: {
    smoke: { runs: "build.yml, the dev stack", ci: true },
    storage: { runs: "the storage-double environment", ci: false },
  },
  specs: {
    "a.spec.ts": { lane: "parallel", reason: "reads only its own records", jobs: ["smoke"] },
    "b.spec.ts": { lane: "serial", reason: "flips the read-only switch", jobs: ["smoke"] },
    "photo.spec.ts": { lane: "parallel", reason: "runs in the storage-double environment", jobs: ["storage"] },
  },
});
const world = (over = {}) => ({
  files: ["a.spec.ts", "b.spec.ts", "photo.spec.ts"],
  scripts: { "e2e:smoke": "node e2e/run-job.mjs smoke", "e2e:storage": "node e2e/run-job.mjs storage" },
  workflow: "      - run: E2E_BASE_URL=x pnpm --filter @workspace/overhype-me run e2e:smoke\n",
  before: ["a.spec.ts", "b.spec.ts", "photo.spec.ts"],
  ...over,
});

test("a sound classification has no problems", () => {
  assert.deepEqual(problems(lanes(), world()), []);
});

test("a spec on disk with no entry is in neither lane", () => {
  const found = problems(lanes(), world({ files: ["a.spec.ts", "b.spec.ts", "photo.spec.ts", "new.spec.ts"] }));
  assert.deepEqual(found, ["new.spec.ts is in neither lane: give it an entry in e2e/lanes.json"]);
});

test("an entry with no file, a bad lane, no reason and no job are each refused", () => {
  const l = lanes();
  l.specs["gone.spec.ts"] = { lane: "parallel", reason: "was here once", jobs: ["smoke"] };
  l.specs["a.spec.ts"].lane = "quarantine";
  l.specs["b.spec.ts"].reason = "";
  l.specs["photo.spec.ts"].jobs = [];
  const found = problems(l, world());
  assert.ok(found.includes("gone.spec.ts is listed in e2e/lanes.json but is not a spec file on disk"));
  assert.ok(found.includes('a.spec.ts: lane "quarantine" is neither "parallel" nor "serial"'));
  assert.ok(found.includes("b.spec.ts: give the reason for its lane in words"));
  assert.ok(found.includes("photo.spec.ts is in no job, so nothing would run it"));
  assert.ok(found.includes("job storage runs no spec"));
});

test("a spec added since says why it needs a browser; an older one need not; one that is gone leaves the list", () => {
  const files = ["a.spec.ts", "b.spec.ts", "photo.spec.ts", "new.spec.ts"];
  const l = lanes();
  l.specs["new.spec.ts"] = { lane: "parallel", reason: "reads only its own records", jobs: ["smoke"] };
  const refused = ['new.spec.ts: say in "browserBecause" what a cheaper test could not show, or that it only makes requests (docs/tests/TESTING.md)'];
  assert.deepEqual(problems(l, world({ files })), refused);
  l.specs["new.spec.ts"].browserBecause = "layout";
  assert.deepEqual(problems(l, world({ files })), refused);
  l.specs["new.spec.ts"].browserBecause = "Only a real browser lays the sheet out under the phone's keyboard.";
  assert.deepEqual(problems(l, world({ files })), []);
  const { "a.spec.ts": _gone, ...rest } = lanes().specs;
  assert.deepEqual(problems({ ...lanes(), specs: rest }, world({ files: files.slice(1, 3) })), [
    'a.spec.ts is gone: take it off the list of specs older than "browserBecause"',
  ]);
});

test("an undeclared job is refused", () => {
  const l = lanes();
  l.specs["a.spec.ts"].jobs = ["smoke", "smok"];
  assert.deepEqual(problems(l, world()), ['a.spec.ts: job "smok" is not declared under "jobs"']);
});

test("a CI job with no script, or a script no workflow step runs, is refused; a non-CI job needs neither", () => {
  assert.deepEqual(problems(lanes(), world({ scripts: { "e2e:storage": "node e2e/run-job.mjs storage" } })), [
    "job smoke: no package.json script runs exactly `node e2e/run-job.mjs smoke`",
  ]);
  assert.deepEqual(problems(lanes(), world({ workflow: "run e2e:smoke-extra\n" })), [
    "job smoke: .github/workflows/build.yml never runs `e2e:smoke`",
  ]);
});

test("a spec's pattern and filter match it and not a longer name beside it", () => {
  const re = specPattern("authJourney.spec.ts");
  assert.ok(re.test("/w/artifacts/overhype-me/e2e/authJourney.spec.ts"));
  assert.ok(!re.test("/w/artifacts/overhype-me/e2e/authJourneyEmailList.spec.ts"));
  assert.ok(specPattern("capture/activity.capture.spec.ts").test("/w/e2e/capture/activity.capture.spec.ts"));
  const f = new RegExp(specFilter("exampleMask.spec.ts"));
  assert.ok(f.test("/w/e2e/exampleMask.spec.ts"));
  assert.ok(!f.test("/w/e2e/capture/exampleMask.capture.spec.ts"));
  // Every regular-expression character in a name is taken literally, backslashes included.
  const odd = new RegExp(specFilter("a+b(1)\\[x].spec.ts"));
  assert.ok(odd.test("/w/e2e/a+b(1)\\[x].spec.ts"));
  assert.ok(!odd.test("/w/e2e/aab1x.spec.ts"));
});

test("a part of the acceptance evidence that a re-run would leave beside the old one is refused", () => {
  const workflow = (overwrite) => `
      - name: Upload the acceptance results
        uses: actions/upload-artifact@v6
        with:
          name: acceptance-results-\${{ matrix.shard }}
          # overwrite: true
          path: out/
${overwrite}      - name: Upload traces
        uses: actions/upload-artifact@v6
        with:
          name: traces
      - name: Join
        uses: actions/upload-artifact/merge@v6
        with:
          name: acceptance-results
          pattern: acceptance-results-*
`;
  assert.deepEqual(staleEvidence(workflow("          overwrite: true\n")), []);
  for (const bad of ["", "          overwrite: false\n"]) {
    const found = staleEvidence(workflow(bad));
    assert.equal(found.length, 1);
    assert.match(found[0], /acceptance-results-.*needs `overwrite: true`/);
  }
  assert.match(staleEvidence("      - run: echo\n")[0], /no upload found/);
});

test("the repository's own classification is sound", () => {
  assert.deepEqual(check(), []);
});
