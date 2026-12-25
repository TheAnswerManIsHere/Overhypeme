/**
 * The quarantine helper every moderation reject goes through
 * (lib/moderation/quarantine.ts), run against the local storage double: the
 * picture is kept under the restricted prefix, the case row records whether a
 * report is owed and what that report needs, and an owed report gets its row.
 *
 * Until 2026-12-24 this file ran only where a real bucket was configured, so it
 * was skipped in every run, CI included.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db, usersTable } from "@workspace/db";
import { quarantinedOverhypesTable, ncmecReportsTable } from "@workspace/db/schema";

import { quarantineImage, type QuarantineImageInput } from "../lib/moderation/quarantine.js";
import { ObjectStorageService } from "../lib/objectStorage.js";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "quarantine-"));
// Set for this suite only and restored after it: a shard shares one process.
const ENV: Record<string, string> = {
  STORAGE_BACKEND: "local-double",
  STORAGE_DOUBLE_DIR: ROOT,
  PRIVATE_OBJECT_DIR: "/test-bucket/private",
  PUBLIC_OBJECT_SEARCH_PATHS: "/test-bucket/public",
};
const USER = `t-quar-${randomUUID()}`;
const BYTES = Buffer.from("not a real picture");

describe("moderation/quarantine", () => {
  const saved: Record<string, string | undefined> = {};
  const cases: number[] = [];
  const svc = new ObjectStorageService();

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    await db.insert(usersTable).values({ id: USER, email: `${USER}@test.local`, displayName: "Test Uploader" });
  });
  after(async () => {
    if (cases.length) {
      await db.delete(ncmecReportsTable).where(inArray(ncmecReportsTable.quarantineId, cases));
      await db.delete(quarantinedOverhypesTable).where(inArray(quarantinedOverhypesTable.id, cases));
    }
    await db.delete(usersTable).where(eq(usersTable.id, USER));
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(ROOT, { recursive: true, force: true });
  });

  async function quarantine(input: Partial<QuarantineImageInput> & Pick<QuarantineImageInput, "source" | "evidence">) {
    const result = await quarantineImage({ bytes: BYTES, mimeType: "image/png", userId: USER, ...input });
    cases.push(result.quarantineId);
    const [row] = await db.select().from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.id, result.quarantineId));
    const reports = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, result.quarantineId));
    return { result, row: row!, reports };
  }

  it("a known-image match keeps the picture, the case and the report it owes", async () => {
    const { result, row, reports } = await quarantine({
      source: "arachnid",
      evidence: { source: "arachnid", classification: "csam", matchType: "exact", raw: { hit: 1 } },
      ncmecMetadata: { ip: "203.0.113.9" },
      contentOrigin: "user_upload",
    });

    assert.match(result.evidenceObjectPath, /^\/objects\/restricted\/quarantine\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
    const [kept] = await (await svc.getObjectEntityFile(result.evidenceObjectPath)).download();
    assert.deepEqual(kept, BYTES, "the evidence is the picture itself");

    const snapshot = { email: `${USER}@test.local`, displayName: "Test Uploader", espIdentifier: USER };
    assert.deepEqual(
      { path: row.evidenceObjectPath, source: row.source, owed: row.reportIntent, match: row.matchType, classification: row.classification, raw: row.rawResponse, origin: row.contentOrigin, snapshot: row.reporterSnapshot },
      { path: result.evidenceObjectPath, source: "arachnid", owed: true, match: "exact", classification: "csam", raw: { hit: 1 }, origin: "user_upload", snapshot },
    );
    assert.equal((row.requestMetadata as Record<string, unknown>).ip, "203.0.113.9", "recovery can rebuild the report from the case alone");

    assert.equal(reports.length, 1);
    assert.equal(reports[0]!.id, result.ncmecReportId);
    assert.deepEqual(
      { source: reports[0]!.matchSource, evidence: reports[0]!.evidenceUri, user: reports[0]!.userId, status: reports[0]!.submissionStatus, snapshot: reports[0]!.reporterSnapshot, origin: reports[0]!.contentOrigin },
      { source: "arachnid", evidence: result.evidenceObjectPath, user: USER, status: "pending", snapshot, origin: "user_upload" },
    );
  });

  it("a classifier hit owes no report unless the caller says so, and then the report names the classifier", async () => {
    const evidence = { source: "classifier" as const, classifierScore: 0.98765, classifierModel: "test-model" };
    const quiet = await quarantine({ source: "classifier", evidence });
    assert.equal(quiet.row.reportIntent, false);
    assert.equal(quiet.row.reporterSnapshot, null, "the uploader's details are kept only for a report");
    assert.equal(quiet.row.requestMetadata, null);
    assert.equal(Number(quiet.row.classifierScore), 0.9877);
    assert.deepEqual(quiet.reports, []);

    const owed = await quarantine({ source: "classifier", evidence, reportToNcmec: true });
    assert.equal(owed.row.reportIntent, true);
    assert.deepEqual(owed.reports.map((r) => r.matchSource), ["classifier"]);
  });

  it("a picture that cannot be stored is refused, with no case claiming it was", async () => {
    const before = (await db.select({ id: quarantinedOverhypesTable.id }).from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.userId, USER))).length;
    delete process.env.PRIVATE_OBJECT_DIR;
    try {
      await assert.rejects(quarantineImage({ source: "arachnid", bytes: BYTES, mimeType: "image/png", userId: USER, evidence: { source: "arachnid" } }), /PRIVATE_OBJECT_DIR not set/);
    } finally {
      process.env.PRIVATE_OBJECT_DIR = ENV.PRIVATE_OBJECT_DIR;
    }
    const now = (await db.select({ id: quarantinedOverhypesTable.id }).from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.userId, USER))).length;
    assert.equal(now, before);
  });

  it("the restricted upload refuses any other prefix", async () => {
    await assert.rejects(
      svc.uploadRestrictedObjectBuffer({ subPath: "uploads/aa/x.jpg", buffer: Buffer.from([0]), contentType: "image/jpeg" }),
      /restricted\//,
    );
  });
});
