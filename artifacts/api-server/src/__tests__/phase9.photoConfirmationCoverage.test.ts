/**
 * @purpose Launch Phase 9, increment 3 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, Product Intent 9; Issue #1551): the likeness-consent attestation (the photo confirmation, lib/photoConfirmation.ts) covers every path a photo of a person enters by. This pins the inventory taken 2026-12-03, so a new entry path fails here until it is classified.
 * @subsystem accounts-auth
 *
 * The inventory (read from the code at the branch point of Issue #1551):
 *   - Bytes in: only `express.raw` routes take a file. Three are a member's:
 *     POST /storage/upload-avatar and POST /storage/upload-overhype (a friend's
 *     photo is `?purpose=friend` on the second) both go through
 *     `processAndStoreUserUpload`, which refuses a missing or outdated
 *     confirmation before anything is stored or sent out and records it first
 *     (behaviour: phase14.photoConfirmation.test.ts). POST
 *     /storage/prepare-heic makes a HEIC ready for the framing window, stores
 *     nothing, and refuses a missing or outdated confirmation first
 *     (`heicForFraming`; behaviour: prepareHeic.test.ts).
 *     POST /admin/provenance/trace-image is admin-only and never stored.
 *   - A picture fetched by the server: the Google profile picture
 *     (lib/providerPicture.ts), which goes through the same pipeline and is
 *     refused unconfirmed before it is fetched.
 *   - Every later use of a stored photo — a profile photo, an Overhype, a render, a
 *     member picture, a photo or subject check — reads the confirmation back
 *     (`isPhotoConfirmed` / `unconfirmedRefusalFor`; behaviour: the same test).
 * No member-reachable gap was found, so nothing was repaired. Two admin-only
 * routes send a photo David supplies to an image service without a
 * confirmation (POST /admin/source-image/analyze, POST /admin/image-prompt/preview);
 * they are David's own tools, not an entry path for members' photos.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "testing" ? [] : sources(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

const FILES = sources(SRC).map((p) => ({ rel: path.relative(SRC, p), text: readFileSync(p, "utf8") }));

/** The route path registered just before each `express.raw(` in a file. */
function rawRoutes(): string[] {
  const out: string[] = [];
  for (const f of FILES) {
    const re = /router\.(post|put|patch)\(\s*"([^"]+)",\s*(?:[A-Za-z_]+,\s*)*express\.raw\(/g;
    for (const m of f.text.matchAll(re)) out.push(`${m[1]!.toUpperCase()} ${m[2]} (${f.rel})`);
    // A webhook's signed JSON (Stripe, Resend in app.ts) is a raw body too, but never a file.
    const all = (f.text.match(/express\.raw\(/g) ?? []).length - (f.text.match(/express\.raw\(\{ type: "application\/json"/g) ?? []).length;
    const matched = [...f.text.matchAll(re)].length;
    assert.equal(matched, all, `${f.rel}: an express.raw body this check cannot attribute to a route`);
  }
  return out.sort();
}

describe("the photo confirmation covers every path a photo enters by", () => {
  it("every route that takes a file is classified", () => {
    assert.deepEqual(rawRoutes(), [
      "POST /admin/provenance/trace-image (routes/adminProvenance.ts)",
      "POST /storage/prepare-heic (routes/storage.ts)",
      "POST /storage/upload-avatar (routes/storage.ts)",
      "POST /storage/upload-overhype (routes/storage.ts)",
    ], "a new route taking a file: confirm it goes through processAndStoreUserUpload with the member's confirmation, or classify it here with why it needs none");
  });

  it("every call into the upload pipeline passes the member's confirmation", () => {
    const calls = FILES.flatMap((f) => [...f.text.matchAll(/processAndStoreUserUpload\(([\s\S]*?)\);/g)]
      .filter((m) => !/export async function/.test(f.text.slice(Math.max(0, m.index! - 30), m.index!)))
      .map((m) => ({ where: f.rel, args: m[1]! })));
    assert.deepEqual(calls.map((c) => c.where).sort(), ["lib/providerPicture.ts", "routes/storage.ts", "routes/storage.ts"]);
    for (const c of calls) assert.match(c.args, /confirmation:/, `${c.where} must pass the confirmation`);
  });

  it("the pipeline checks the confirmation before it does anything else, and records it before the photo is sent out", () => {
    const f = FILES.find((x) => x.rel === "lib/userImageUpload.ts")!.text;
    const body = f.slice(f.indexOf("export async function processAndStoreUserUpload"));
    const check = body.indexOf("checkConfirmationVersion(");
    const record = body.indexOf("recordPhotoConfirmation(");
    const store = body.indexOf("finishAndStore(");
    assert.ok(check > 0 && record > check && store > record, "check, then record, then store");
  });
});
