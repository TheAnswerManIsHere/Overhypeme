/**
 * What any S3 server must keep for the app's stored files and their backup
 * (docs/plans/PLAN_AWS_HOSTING.md, *Storage on S3*): the acceptance for
 * replacing one such server by another. Runs on a real server, never a stand-in
 * for one; `helpers/s3Server.ts` says which.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { File } from "@google-cloud/storage";
import { s3Unavailable, startS3, type S3Server } from "./helpers/s3Server.js";

const { storageClient } = await import("../lib/storageClient.js");
const { ObjectStorageService } = await import("../lib/objectStorage.js");
const { MediaBackupUnavailableError, MediaChangeConflictError, changeObject, deletePreserved, setMetadataPreserved, stateKey } = await import("../lib/mediaBackup/preserve.js");
const { capturePair, readManifest } = await import("../lib/mediaBackup/capture.js");
const { runBackupExpiry } = await import("../lib/mediaBackup/expiry.js");
const { restorePairMedia } = await import("../lib/mediaBackup/restore.js");
const { LocalObjectStorage } = await import("../lib/localObjectStorage.js");
const { moveBucket } = await import("../lib/mediaMove.js");

const DAY = 24 * 60 * 60 * 1000;
const bytes = (s: string) => Buffer.from(s);
const code = (want: number) => (err: unknown) => (err as { code?: number }).code === want;

describe("stored files on an S3 server", { skip: s3Unavailable() ?? false }, () => {
  let server: S3Server;
  const saved: Record<string, string | undefined> = {};
  const set = (env: Record<string, string>) => {
    for (const [k, v] of Object.entries(env)) {
      if (!(k in saved)) saved[k] = process.env[k];
      process.env[k] = v;
    }
  };
  before(async () => {
    server = await startS3();
    set({ ...server.env, PRIVATE_OBJECT_DIR: `/${server.live}/private`, PUBLIC_OBJECT_SEARCH_PATHS: `/${server.live}/public`, MEDIA_BACKUP_BUCKET: server.backup });
  });
  after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    server?.stop();
  });

  const run = randomBytes(4).toString("hex");
  const live = (name: string): File => storageClient().bucket(server.live).file(name);
  const inBackup = (name: string): File => storageClient().bucket(server.backup).file(name);
  const fresh = (label: string) => `private/uploads/${run}-${label}`;
  const create = (file: File, body: string, metadata: Record<string, string> = {}) =>
    file.save(bytes(body), { contentType: "image/png", resumable: false, metadata: { metadata }, preconditionOpts: { ifGenerationMatch: 0 } });
  const stateOf = async (name: string) => {
    const [m] = await live(name).getMetadata();
    return { ifGenerationMatch: String(m.generation), ifMetagenerationMatch: String(m.metageneration) };
  };
  const names = async (bucket: string, prefix: string) => (await storageClient().bucket(bucket).getFiles({ prefix }))[0].map((f) => f.name);
  const capture = () => capturePair({ backupBucket: server.backup, sourceBucket: server.live, environment: `test-${run}`, databaseUrl: process.env.DATABASE_URL, dump: false });

  it("keeps bytes, type and metadata exactly, letter case and non-Latin text included, and answers not-found as Google does", async () => {
    const name = fresh("wörld & +1%20");
    await create(live(name), "hello", { "custom:aclPolicy": '{"owner":"Zoë"}', MixedCase: "Ünï" });
    const [m] = await live(name).getMetadata();
    assert.deepEqual(m.metadata, { "custom:aclPolicy": '{"owner":"Zoë"}', MixedCase: "Ünï" });
    assert.equal(m.contentType, "image/png");
    assert.equal(Number(m.size), 5);
    assert.deepEqual((await live(name).download())[0], bytes("hello"));
    const chunks: Buffer[] = [];
    for await (const c of live(name).createReadStream({ start: 1, end: 3 })) chunks.push(c as Buffer);
    assert.deepEqual(Buffer.concat(chunks), bytes("ell"));
    assert.deepEqual(await names(server.live, name), [name]);

    await live(name).setMetadata({ metadata: { MixedCase: "2" } });
    assert.equal((await live(name).getMetadata())[0].metadata?.["MixedCase"], "2", "a name with spaces and signs can be changed too");

    const none = live(fresh("none"));
    assert.deepEqual(await none.exists(), [false]);
    for (const ask of [() => none.getMetadata(), () => none.download(), () => none.delete(), async () => { for await (const _ of none.createReadStream()); }]) await assert.rejects(ask, code(404));
    assert.deepEqual(await live("private/uploads/../restricted/x").exists(), [false], "a key that would be rewritten on the way names nothing");
  });

  it("lets one of several competing creations win, and the rest lose cleanly", async () => {
    const name = fresh("race");
    const tries = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => create(live(name), `try ${i}`)));
    const won = tries.flatMap((t, i) => (t.status === "fulfilled" ? [i] : []));
    assert.equal(won.length, 1);
    for (const t of tries) if (t.status === "rejected") assert.ok(code(412)(t.reason), String(t.reason));
    assert.deepEqual((await live(name).download())[0], bytes(`try ${won[0]}`));
  });

  it("refuses metadata that does not fit, and writes nothing", async () => {
    const name = fresh("fat");
    await assert.rejects(create(live(name), "x", { long: "y".repeat(2000) }), /nothing was written/);
    assert.deepEqual(await live(name).exists(), [false]);
    await create(live(name), "x");
    await assert.rejects(live(name).setMetadata({ metadata: { long: "y".repeat(2000) } }), /nothing was written/);
    assert.equal((await live(name).getMetadata())[0].metageneration, "1");
  });

  it("refuses a change to anything but the state named: after another change in the same second, and after a replacement with the same bytes", async () => {
    const name = fresh("cas");
    await create(live(name), "same");
    const first = await stateOf(name);
    const [{ timeCreated }] = await live(name).getMetadata();
    await live(name).setMetadata({ metadata: { a: "1" } }, first);
    await assert.rejects(live(name).setMetadata({ metadata: { a: "2" } }, first), code(412));
    await assert.rejects(live(name).delete(first), code(412));
    const [changed] = await live(name).getMetadata();
    assert.equal(changed.generation, first.ifGenerationMatch, "a metadata change is the same creation");
    assert.equal(changed.timeCreated, timeCreated, "created when it was");

    await live(name).delete(await stateOf(name));
    await create(live(name), "same");
    await assert.rejects(live(name).delete(first), code(412), "revision 1 again, of another creation");
    await assert.rejects(storageClient().bucket(server.live).file(name, { generation: first.ifGenerationMatch }).download(), code(404), "a replaced state cannot be read");
  });

  it("makes competing changes of one state one at a time: one lands, the others are refused", async () => {
    const name = fresh("lock");
    await create(live(name), "x");
    const state = await stateOf(name);
    const tries = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => live(name).setMetadata({ metadata: { by: String(i) } }, state)));
    assert.equal(tries.filter((t) => t.status === "fulfilled").length, 1);
    assert.equal((await live(name).getMetadata())[0].metageneration, "2");
  });

  it("preserves before it changes, and leaves the object alone when it cannot", async () => {
    const svc = new ObjectStorageService();
    const stored = await svc.uploadObjectBuffer({ subPath: `uploads/${run}-kept`, buffer: bytes("kept"), contentType: "image/png", aclPolicy: { owner: "u1", visibility: "private" } });
    const name = fresh("kept");
    const before = await stateOf(name);
    // Metadata that fits on the object and not beside the backup's own record of it: the copy fails.
    const full = fresh("full");
    await create(live(full), "full", { pad: "y".repeat(1300) });
    await assert.rejects(setMetadataPreserved(server.live, full, { a: "1" }), MediaBackupUnavailableError);
    await assert.rejects(deletePreserved(server.live, full), MediaBackupUnavailableError);
    assert.equal((await stateOf(full)).ifMetagenerationMatch, "1");
    await live(full).delete();

    await svc.trySetObjectEntityAclPolicy(stored, { owner: "u1", visibility: "public" });
    const copy = inBackup(stateKey(server.live, name, before.ifGenerationMatch, before.ifMetagenerationMatch));
    assert.deepEqual((await copy.download())[0], bytes("kept"));

    // Changed by someone else between every preservation and its change.
    await assert.rejects(
      changeObject(server.live, name, async (file, current) => {
        await live(name).setMetadata({ metadata: { n: String(Math.random()) } });
        await file.delete({ ifGenerationMatch: current.generation, ifMetagenerationMatch: current.metageneration });
      }),
      MediaChangeConflictError,
    );
    assert.deepEqual(await live(name).exists(), [true]);
  });

  it("captures and restores what a picture was, forgets a deleted one after the grace period, and expires every revision of it", async () => {
    const name = fresh("life");
    const evidence = `private/restricted/${run}`;
    await create(live(evidence), "evidence");
    await create(live(name), "life", { v: "private" });
    await setMetadataPreserved(server.live, name, { v: "public" });
    await setMetadataPreserved(server.live, name, { v: "private again" });
    const pair = await capture();
    assert.deepEqual([pair.status, pair.reasons], ["completed", []]);
    const held = pair.objects.find((o) => o.name === name);
    assert.deepEqual([held?.metageneration, held?.metadata], ["3", { v: "private again" }]);
    assert.equal(pair.objects.some((o) => o.name === evidence), false);

    await deletePreserved(server.live, name);
    assert.deepEqual((await names(server.backup, `states/${server.live}/${name}`)).length, 3, "each state it had is kept");

    const target = { bucket: server.live, prefix: `_restores/${run}` };
    const read = await readManifest(server.backup, `test-${run}`, pair.pairId);
    const restored = await restorePairMedia(server.backup, read, target);
    assert.equal(restored.restored, pair.objects.length);
    const back = live(`_restores/${run}/${pair.pairId}/${name}`);
    assert.deepEqual([(await back.download())[0], (await back.getMetadata())[0].metadata], [bytes("life"), { v: "private again" }]);
    assert.equal((await restorePairMedia(server.backup, read, target)).alreadyPresent, pair.objects.length, "a second restore overwrites nothing");
    await assert.rejects(restorePairMedia(server.backup, read, { bucket: server.live, prefix: "private" }), /refused/);

    const later = await capturePair({ backupBucket: server.backup, sourceBucket: server.live, environment: `test-${run}`, databaseUrl: process.env.DATABASE_URL, dump: false, deletionGraceMs: -5_000 });
    assert.equal(later.status, "completed", later.reasons.join("; "));
    assert.equal(later.objects.some((o) => o.name === name), false, "past the grace period it is in no recovery point");

    const cases = inBackup(`cases/${run}.json`);
    await create(cases, "case");
    await runBackupExpiry({ backupBucket: server.backup, now: new Date(Date.now() + 6 * DAY) });
    assert.equal((await names(server.backup, `states/${server.live}/${name}`)).length, 3, "within its seven days");
    await runBackupExpiry({ backupBucket: server.backup, now: new Date(Date.now() + 8 * DAY) });
    assert.deepEqual(await names(server.backup, `states/${server.live}/${name}`), [], "every revision gone");
    assert.deepEqual(await names(server.backup, `tombstones/${server.live}/${name}`), []);
    assert.deepEqual((await names(server.backup, `pairs/test-${run}/`)).filter((n) => n.endsWith("manifest.json")).length, 1, "the latest completed pair stays, whatever its age");
    for (const o of later.objects) assert.deepEqual(await inBackup(o.backupKey).exists(), [true], "with every state it names");
    assert.deepEqual(await cases.exists(), [true]);
    assert.deepEqual(await names(server.backup, `states/${server.live}/${evidence}`), []);
  });

  it("does not complete a recovery point a visibility change ran into", async () => {
    const name = fresh("overlap");
    await create(live(name), "x");
    const pair = await capturePair({
      backupBucket: server.backup, sourceBucket: server.live, environment: `overlap-${run}`, databaseUrl: process.env.DATABASE_URL, dump: false,
      beforeDatabasePoint: async () => { await setMetadataPreserved(server.live, name, { v: "public" }); },
    });
    assert.equal(pair.status, "incomplete");
    assert.match(pair.reasons.join("\n"), new RegExp(`changed while the database point was taken: ${name}`));
  });

  it("does not complete a recovery point over an object the app did not write", async () => {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    const { s3ClientFor } = await import("../lib/s3ObjectStorage.js");
    const s3 = s3ClientFor({ region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3 });
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    const at = { Bucket: server.live, Key: fresh("stranger") };
    await s3.send(new PutObjectCommand({ ...at, Body: "x" }));
    try {
      const pair = await capturePair({ backupBucket: server.backup, sourceBucket: server.live, environment: `stranger-${run}`, databaseUrl: process.env.DATABASE_URL, dump: false });
      assert.equal(pair.status, "incomplete");
      assert.match(pair.reasons.join("\n"), /cannot be established/);
    } finally {
      await s3.send(new DeleteObjectCommand(at));
    }
  });

  it("moves every object from another backend as it was, runs again without harm, and says when the two sides are not equal", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "move-"));
    const from = new LocalObjectStorage(dir);
    const to = storageClient();
    // A bucket of its own on the test server; on Amazon's, the live one, emptied of what the tests above left.
    for (const f of (await to.bucket(server.live).getFiles())[0]) await f.delete();
    const old = (name: string) => from.bucket(server.live).file(name);
    try {
      await create(old("private/a"), "a", { "custom:aclPolicy": '{"owner":"u","visibility":"public"}' });
      await old("private/a").setMetadata({ metadata: { more: "1" } });
      await create(old("private/restricted/b"), "b");
      const first = await moveBucket(from, to, server.live);
      assert.deepEqual([first.moved, first.complete], [2, true], JSON.stringify(first));
      const [was] = await old("private/a").getMetadata();
      const [is] = await live("private/a").getMetadata();
      for (const k of ["generation", "metageneration", "timeCreated", "updated", "md5Hash", "metadata", "size"] as const) assert.deepEqual(is[k], was[k], k);

      const again = await moveBucket(from, to, server.live);
      assert.deepEqual([again.moved, again.alreadyThere, again.complete], [0, 2, true]);

      await live("private/a").setMetadata({ metadata: { more: "2" } });
      await create(live("private/c"), "c");
      const unequal = await moveBucket(from, to, server.live);
      assert.deepEqual([unequal.complete, unequal.failed.map((f) => f.name), unequal.extra], [false, ["private/a"], ["private/c"]]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
