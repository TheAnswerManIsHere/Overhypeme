/**
 * The local object-storage double (lib/localObjectStorage.ts), driven through
 * the real ObjectStorageService, ACL (objectAcl.ts) and access check
 * (objectAccess.ts) — the layers that run unchanged above it.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "storage-double-"));
// Every read of these is at call time, so they are set for this suite only and
// restored after it. Under `--test-isolation=none` a shard shares one process,
// and a module-scope assignment left STORAGE_BACKEND=local-double in place for
// every later file — a production-mode boot there refuses to start.
const ENV = {
  STORAGE_BACKEND: "local-double",
  STORAGE_DOUBLE_DIR: ROOT,
  PRIVATE_OBJECT_DIR: "/test-bucket/private",
  PUBLIC_OBJECT_SEARCH_PATHS: "/test-bucket/public",
};

const { ObjectStorageService, ObjectNotFoundError } = await import("../lib/objectStorage.js");
const { ObjectPermission } = await import("../lib/objectAcl.js");
const { LocalObjectStorage } = await import("../lib/localObjectStorage.js");

const svc = new ObjectStorageService();
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

describe("local storage double", () => {
  const saved: Record<string, string | undefined> = {};
  before(() => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
  });
  after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(ROOT, { recursive: true, force: true });
  });

  it("stores bytes under its own directory and returns the /objects path", async () => {
    const objectPath = await svc.uploadObjectBuffer({ subPath: "uploads/ab/one", buffer: PNG, contentType: "image/png" });
    assert.equal(objectPath, "/objects/uploads/ab/one");
    assert.deepEqual(fs.readFileSync(path.join(ROOT, "data/test-bucket/private/uploads/ab/one")), PNG);
  });

  it("serves the object with its stored type and size, and reads back the same bytes", async () => {
    const file = await svc.getObjectEntityFile("/objects/uploads/ab/one");
    const [bytes] = await file.download();
    assert.deepEqual(bytes, PNG);
    await svc.trySetObjectEntityAclPolicy("/objects/uploads/ab/one", { owner: "user-a", visibility: "private" });
    const response = await svc.downloadObject(file, 60);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("content-length"), String(PNG.length));
    assert.equal(response.headers.get("cache-control"), "private, max-age=60");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  });

  it("applies the real ACL: the owner reads a private object, nobody else does", async () => {
    const file = await svc.getObjectEntityFile("/objects/uploads/ab/one");
    assert.equal(await svc.canAccessObjectEntity({ userId: "user-a", objectFile: file }), true);
    assert.equal(await svc.canAccessObjectEntity({ userId: "user-b", objectFile: file }), false);
    assert.equal(await svc.canAccessObjectEntity({ objectFile: file }), false);
  });

  it("a public object is readable by anyone, writable only by its owner", async () => {
    await svc.uploadObjectBuffer({ subPath: "exports/pub", buffer: PNG, contentType: "image/png" });
    await svc.trySetObjectEntityAclPolicy("/objects/exports/pub", { owner: "user-a", visibility: "public" });
    const file = await svc.getObjectEntityFile("/objects/exports/pub");
    assert.equal(await svc.canAccessObjectEntity({ objectFile: file }), true);
    assert.equal(
      await svc.canAccessObjectEntity({ userId: "user-b", objectFile: file, requestedPermission: ObjectPermission.WRITE }),
      false,
    );
  });

  it("an object with no ACL policy is unreadable, as with the real bucket", async () => {
    await svc.uploadObjectBuffer({ subPath: "uploads/no-acl", buffer: PNG, contentType: "image/png" });
    const file = await svc.getObjectEntityFile("/objects/uploads/no-acl");
    assert.equal(await svc.canAccessObjectEntity({ userId: "user-a", objectFile: file }), false);
  });

  it("refuses a second write to a key that holds an object (write-once), leaving it as it was", async () => {
    await assert.rejects(
      svc.uploadObjectBuffer({ subPath: "uploads/ab/one", buffer: Buffer.from("new"), contentType: "text/plain" }),
      (e: { code?: number }) => e.code === 412,
    );
    const file = await svc.getObjectEntityFile("/objects/uploads/ab/one");
    assert.deepEqual((await file.download())[0], PNG);
    assert.equal(await svc.canAccessObjectEntity({ userId: "user-a", objectFile: file }), true);
  });

  it("sets an ACL given with the upload in the same write", async () => {
    await svc.uploadObjectBuffer({ subPath: "uploads/with-acl", buffer: PNG, contentType: "image/png", aclPolicy: { owner: "user-c", visibility: "private" } });
    const file = await svc.getObjectEntityFile("/objects/uploads/with-acl");
    assert.equal(await svc.canAccessObjectEntity({ userId: "user-c", objectFile: file }), true);
    const [meta] = await file.getMetadata();
    assert.equal(String(meta.metageneration), "1", "one write, no later metadata change");
  });

  it("a missing object is ObjectNotFoundError, and deleting it is a no-op", async () => {
    await assert.rejects(svc.getObjectEntityFile("/objects/uploads/never"), ObjectNotFoundError);
    await svc.deleteObject("/objects/uploads/never");
  });

  it("deletes bytes and metadata", async () => {
    await svc.deleteObject("/objects/exports/pub");
    await assert.rejects(svc.getObjectEntityFile("/objects/exports/pub"), ObjectNotFoundError);
    assert.equal(fs.existsSync(path.join(ROOT, "meta/test-bucket/private/exports/pub.json")), false);
  });

  it("still refuses to delete quarantine evidence without force", async () => {
    await assert.rejects(svc.deleteObject("/objects/restricted/x"), /Refusing to delete restricted/);
  });

  it("finds public objects under the search paths", async () => {
    const client = new LocalObjectStorage(ROOT);
    await client.bucket("test-bucket").file("public/logo.png").save(PNG, { contentType: "image/png" });
    const found = await svc.searchPublicObject("logo.png");
    assert.ok(found, "the public object is found");
    assert.equal(await svc.searchPublicObject("absent.png"), null);
  });

  it("treats a key with an empty, '.' or '..' segment as absent, never as another object", async () => {
    const client = new LocalObjectStorage(ROOT);
    await client.bucket("test-bucket").file("private/secret.png").save(PNG, { contentType: "image/png" });
    for (const key of ["public/../private/secret.png", "public/./../private/secret.png", "private//secret.png", "../../../etc/passwd"]) {
      const file = client.bucket("test-bucket").file(key);
      assert.deepEqual(await file.exists(), [false], key);
      await assert.rejects(file.download(), (e: { code?: number }) => e.code === 404, key);
      await assert.rejects(file.save(PNG), /refusing a key/, key);
    }
    // The public route's lookup: a crafted path finds nothing rather than the private object.
    assert.equal(await svc.searchPublicObject("../private/secret.png"), null);
    assert.throws(() => client.bucket(".."), /invalid bucket name/);
  });

  it("refuses non-Buffer data and a non-string content type", async () => {
    const file = new LocalObjectStorage(ROOT).bucket("test-bucket").file("private/typed");
    await assert.rejects(file.save(["a"] as unknown as Buffer), /takes a Buffer/);
    await assert.rejects(file.save(PNG, { contentType: ["image/png"] as unknown as string }), /must be a string/);
  });

  it("has every File method objectStorage.ts, objectAcl.ts and the routes call", () => {
    const file = new LocalObjectStorage(ROOT).bucket("b").file("o") as unknown as Record<string, unknown>;
    for (const method of ["exists", "getMetadata", "setMetadata", "save", "copy", "download", "createReadStream", "delete"]) {
      assert.equal(typeof file[method], "function", `File.${method}`);
    }
    assert.equal(file.name, "o");
  });

  it("is refused at the point of use in a production environment", async () => {
    const saved = process.env.APP_ENVIRONMENT;
    process.env.APP_ENVIRONMENT = "production";
    try {
      await assert.rejects(svc.getObjectEntityFile("/objects/uploads/ab/one"), /production boot refuses/);
    } finally {
      if (saved === undefined) delete process.env.APP_ENVIRONMENT;
      else process.env.APP_ENVIRONMENT = saved;
    }
  });
});
