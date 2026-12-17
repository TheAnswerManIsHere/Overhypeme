/**
 * The real-render capture run's pure parts (Phase 2, increment 8, #631; plan
 * D6, D7): the manifest line the evidence store reads, the shot writer, and
 * the refusals `acceptance-run.ts --mode capture` applies before anything is
 * created. The run itself spends real money and runs only on the Repl.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CAPTURE_DOCS, captureRefusals, extForFormat, manifestLine, writeShot } from "../testing/acceptance/captureShots.js";
import { JOURNEYS } from "../testing/acceptance/captureJourneys.js";
import { captureRedReasons } from "../testing/acceptance/verdict.js";

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "capture-test-"));
const KEYS = { FAL_AI_API_KEY: "x", OPENAI_API_KEY: "x" };
/** A declared capture for the refusal tests; none is declared on main now. */
const DOCS = { EXAMPLE_UAT: ["example-s1-render"] };
const base = (over: Partial<Parameters<typeof captureRefusals>[0]> = {}) =>
  captureRefusals({ env: KEYS, allowance: "2", out: path.join(tmp(), "new"), doc: "EXAMPLE_UAT", variant: "fixture", control: undefined, ...over }, DOCS);

describe("the capture manifest", () => {
  it("has exactly the browser capture kit's keys, in its order", () => {
    const bytes = Buffer.from("image bytes");
    const line = manifestLine("example-s1-render", "example-s1-render.png", { doc: "EXAMPLE_UAT", step: "1", shows: "a render" }, "abc123", bytes);
    assert.deepEqual(Object.keys(line), ["shot", "file", "doc", "step", "shows", "commit", "sha256", "bytes"]);
    assert.equal(line.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(line.bytes, bytes.length);
    assert.equal(line.commit, "abc123");
  });

  it("writes the bytes unaltered beside an appended manifest line, and refuses an empty image", () => {
    const dir = tmp();
    const bytes = Buffer.alloc(5000, 7);
    writeShot(dir, "example-s1-render", bytes, "jpeg", { doc: "EXAMPLE_UAT", step: "1", shows: "x" }, "c1");
    writeShot(dir, "example-s1-second", bytes, "png", { doc: "EXAMPLE_UAT", step: "1", shows: "y" }, "c1");
    assert.ok(fs.readFileSync(path.join(dir, "example-s1-render.jpg")).equals(bytes));
    const lines = fs.readFileSync(path.join(dir, "manifest.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.file), ["example-s1-render.jpg", "example-s1-second.png"]);
    assert.throws(() => writeShot(dir, "empty", Buffer.alloc(10), "png", { doc: "d", step: "1", shows: "z" }, "c1"), /is 10 bytes/);
    assert.equal(fs.existsSync(path.join(dir, "empty.png")), false);
    assert.equal(extForFormat("webp"), "webp");
  });
});

describe("the capture run's refusals", () => {
  it("accepts a run with keys, an allowance and an empty or absent --out", () => {
    assert.deepEqual(base(), []);
    assert.deepEqual(base({ out: tmp() }), []);
  });

  it("refuses without a positive allowance, and needs no date from David above any amount (2026-11-17)", () => {
    assert.match(base({ allowance: undefined }).join("\n"), /needs --allowance/);
    assert.match(base({ allowance: "0" }).join("\n"), /positive/);
    assert.deepEqual(base({ allowance: "4" }), []);
  });

  it("refuses CI, missing keys, a non-empty --out, no --out, another variant and a control", () => {
    assert.match(base({ env: { ...KEYS, CI: "true" } }).join("\n"), /never runs in CI/);
    assert.match(base({ env: { OPENAI_API_KEY: "x" } }).join("\n"), /needs FAL_AI_API_KEY/);
    const full = tmp();
    fs.writeFileSync(path.join(full, "old.png"), "x");
    assert.match(base({ out: full }).join("\n"), /is not empty/);
    assert.match(base({ out: undefined }).join("\n"), /needs --out/);
    assert.match(base({ variant: "fresh" }).join("\n"), /fixture variant only/);
    assert.match(base({ control: "render-failure" }).join("\n"), /no --control/);
  });

  it("refuses a run that names no one UAT doc, or a doc it has no captures for", () => {
    assert.match(base({ doc: undefined }).join("\n"), /needs --doc <UAT doc stem>, one of: EXAMPLE_UAT$/m);
    assert.match(base({ doc: "PR398_MEME_SPLIT_CAPTION_PERSONALIZATION_UAT" }).join("\n"), /\(got PR398_MEME_SPLIT_CAPTION_PERSONALIZATION_UAT\)/);
    assert.match(base({ doc: "toString" }).join("\n"), /needs --doc/);
    assert.deepEqual(base({ doc: "EXAMPLE_UAT" }), []);
  });

  it("refuses every doc while none is declared, and says so", () => {
    const r = captureRefusals({ env: KEYS, allowance: "2", out: path.join(tmp(), "new"), doc: "EXAMPLE_UAT", variant: "fixture", control: undefined }, {});
    assert.deepEqual(r, ["capture mode needs --doc <UAT doc stem>, and no UAT declares a real-render capture now (captureShots.ts, CAPTURE_DOCS) (got EXAMPLE_UAT)"]);
  });

  it("is applied by the runner before anything is created", () => {
    const r = spawnSync(process.execPath, ["--import", "tsx/esm", "scripts/acceptance-run.ts", "--mode", "capture", "--allowance", "5", "--out", path.join(tmp(), "out")], {
      cwd: API_ROOT,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: process.env.DATABASE_URL, CI: "true" },
      encoding: "utf8",
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /never runs in CI/);
    assert.doesNotMatch(r.stderr, /cap is|raised-by-david/);
    assert.match(r.stderr, /needs --doc/);
  });
});

describe("the real-render captures, by doc", () => {
  it("each declared doc has a journey, and each journey a declared doc", () => {
    assert.deepEqual(Object.keys(JOURNEYS).sort(), Object.keys(CAPTURE_DOCS).sort());
  });
});

describe("the capture run's verdict", () => {
  it("is green when its own shots were produced, and never asks for journeys 2–7", () => {
    assert.deepEqual(captureRedReasons({ capture: { problems: [] } }), []);
  });

  it("is red on a missing shot, a setup or inner failure, or journeys that never ran", () => {
    assert.deepEqual(captureRedReasons({ capture: { problems: ["example-s1-render: no image was produced"] } }), ["example-s1-render: no image was produced"]);
    assert.deepEqual(captureRedReasons({ setupError: "no db", capture: { problems: [] } }), ["setup: no db"]);
    assert.deepEqual(captureRedReasons({ innerError: "boom\nstack", capture: { problems: [] } }), ["the inner program failed: boom"]);
    assert.deepEqual(captureRedReasons({}), ["the capture journeys never ran"]);
  });
});
