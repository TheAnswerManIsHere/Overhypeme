/**
 * The picture archive (David, 2026-12-23, Issue #1566, W24), on the storage
 * double: every picture is copied and checked, nobody can be served a copy,
 * the originals stay as they were, a second run changes nothing, and a missing
 * or different file leaves no manifest.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "picture-archive-"));
const ENV: Record<string, string> = { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: ROOT, PRIVATE_OBJECT_DIR: "/live-bucket/private" };
const before = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
const { archiveFolder, archivePictures } = await import("../lib/pictureArchive.js");
const { LocalObjectStorage } = await import("../lib/localObjectStorage.js");
const { canAccessObject, ObjectPermission, ACL_POLICY_METADATA_KEY } = await import("../lib/objectAcl.js");
const { isExcludedFromBackup } = await import("../lib/mediaBackup/preserve.js");

const bucket = new LocalObjectStorage(ROOT).bucket("live-bucket");
const publicAcl = { [ACL_POLICY_METADATA_KEY]: JSON.stringify({ owner: "u1", visibility: "public" }) };
const store = (key: string, bytes: string) => bucket.file(`private/${key}`).save(Buffer.from(bytes), { contentType: "image/png", metadata: { metadata: publicAcl } });
const text = async (key: string) => (await bucket.file(`private/${key}`).download())[0].toString();
const names = async () => (await bucket.getFiles({ prefix: "private/_archive/" }))[0].map((f) => f.name);
const withEnv = async <T>(fn: () => Promise<T>): Promise<T> => {
  Object.assign(process.env, ENV);
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};
const picture = (id: number, key: string) => ({ id, storagePath: `/objects/${key}`, details: { ownerId: "u1", fact: `fact ${id}` } });

describe("the picture archive", () => {
  after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

  it("copies and checks every picture, keeps the originals, serves nobody, and does the same again harmlessly", () => withEnv(async () => {
    await store("ai-backgrounds/a.png", "picture a");
    await store("ai-backgrounds/b.png", "picture b");
    const pictures = [picture(2, "ai-backgrounds/b.png"), picture(1, "ai-backgrounds/a.png")];

    const first = await archivePictures("set-one", pictures);
    assert.deepEqual(first.failed, []);
    assert.equal(first.folder, "/live-bucket/private/_archive/set-one");
    assert.deepEqual(first.archived.map((p) => [p.id, p.file, p.originalPath, p.contentType]), [
      [1, "1.png", "/objects/ai-backgrounds/a.png", "image/png"], [2, "2.png", "/objects/ai-backgrounds/b.png", "image/png"],
    ]);
    assert.equal(await text("_archive/set-one/1.png"), "picture a");
    assert.equal(await text("ai-backgrounds/a.png"), "picture a", "the original stays");
    const manifest = JSON.parse(await text(`_archive/set-one/${first.manifest}`));
    assert.deepEqual(manifest.pictures, first.archived, "the manifest says what each file was");

    const copy = bucket.file("private/_archive/set-one/1.png");
    for (const userId of [undefined, "u1"]) {
      assert.equal(await canAccessObject({ userId, objectFile: copy, requestedPermission: ObjectPermission.READ }), false, "a public original's copy is nobody's");
    }
    assert.equal(isExcludedFromBackup("private/_archive/set-one/1.png", "private"), false, "the media backup covers it");

    const [{ generation }] = await copy.getMetadata();
    const again = await archivePictures("set-one", pictures);
    assert.deepEqual(again.archived, first.archived);
    assert.equal((await copy.getMetadata())[0].generation, generation, "no copy is written twice");
  }));

  it("leaves no manifest when a picture is missing, or another file already has its name", () => withEnv(async () => {
    await store("ai-backgrounds/c.png", "picture c");
    await store("ai-backgrounds/d.png", "picture d");
    await bucket.file("private/_archive/set-two/4.png").save(Buffer.from("something else"));
    const r = await archivePictures("set-two", [picture(3, "ai-backgrounds/c.png"), picture(4, "ai-backgrounds/d.png"), picture(5, "ai-backgrounds/gone.png")]);
    assert.deepEqual(r.archived.map((p) => p.id), [3]);
    assert.deepEqual(r.failed.map((f) => f.id), [4, 5]);
    assert.match(r.failed[0]!.error, /does not match/);
    assert.equal(r.manifest, null);
    assert.equal(await text("_archive/set-two/4.png"), "something else", "nothing is overwritten");
    assert.ok(!(await names()).some((n) => n.includes("set-two/manifest")));
  }));

  it("refuses a name that could leave its folder", () => withEnv(async () => {
    for (const bad of ["", "../x", "a/b", "A"]) assert.throws(() => archiveFolder(bad), /lowercase/);
  }));
});
