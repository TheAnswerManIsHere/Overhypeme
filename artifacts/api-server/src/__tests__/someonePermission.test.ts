/**
 * The Someone Else tick's wording lock, and migration 0204's strip of consent
 * from provenance snapshots (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md,
 * increment 2, product intent 5 and 6; Q47: 1, Q49: 1).
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable } from "@workspace/db/schema";
import { SOMEONE_TICK } from "../lib/photoConfirmationWording.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("the Someone Else tick (intent 5)", () => {
  /** The digest of each version's two texts. A text change keeps an old digest only by changing the version. */
  const LOCK: Record<string, string> = {
    "2026-12-03": "e69b00bccfd6e304902d3034e76ecfe4c1927788b94615b5187b796474ac2d8e",
  };
  it("each version names exactly one text", () => {
    const digest = createHash("sha256").update(JSON.stringify([SOMEONE_TICK.person, SOMEONE_TICK.pet])).digest("hex");
    assert.equal(LOCK[SOMEONE_TICK.version], digest,
      "the tick's text changed: give it a new version in lib/photoConfirmationWording.ts and add that version's digest here");
  });
  it("reads as David chose (Q49: 1); the pet-owner wording is unchanged", () => {
    assert.equal(SOMEONE_TICK.person, "I know them personally, I have their permission, and they're 18 or older.");
    assert.equal(SOMEONE_TICK.pet, "I have permission from their owner to use this photo.");
  });
});

describe("migration 0204: consent out of provenance (intent 6)", () => {
  const ids: number[] = [];
  after(async () => { if (ids.length) await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.id, ids)); });

  /** The migration's data step, as committed. */
  const strip = readFileSync(resolve(here, "../../../../lib/db/migrations/0204_someone_permission_events.sql"), "utf8")
    .split("--> statement-breakpoint").map((s) => s.trim()).find((s) => s.startsWith("DO $$"))!;

  async function row(snapshot: Record<string, unknown>): Promise<number> {
    const id = Math.floor(Math.random() * 2 ** 50) + 1;
    ids.push(id);
    await db.insert(imageProvenanceTable).values({
      id, kind: "ai_render", actorKind: "system", objectPath: `/objects/t-0204/${id}.png`,
      sha256: "0".repeat(64), mime: "image/png", byteSize: 1, snapshot,
    } as never);
    return id;
  }
  const snapshotOf = async (id: number) =>
    ((await db.execute(sql`SELECT snapshot FROM image_provenance WHERE id = ${id}`)).rows[0] as { snapshot: Record<string, unknown> }).snapshot;

  it("strips the field and nothing else; leaves other snapshots alone; a second run changes nothing", async () => {
    const withConsent = await row({ prompt: "p", attempt: { id: 1, memberSubject: { kind: "someone" }, memberConsent: { wording: "person", at: "2026-12-01T00:00:00Z" } } });
    const without = await row({ prompt: "q", attempt: { id: 2, memberSubject: { kind: "me" } } });
    const noAttempt = await row({ prompt: "r" });
    await db.execute(sql.raw(strip));
    assert.deepEqual(await snapshotOf(withConsent), { prompt: "p", attempt: { id: 1, memberSubject: { kind: "someone" } } });
    assert.deepEqual(await snapshotOf(without), { prompt: "q", attempt: { id: 2, memberSubject: { kind: "me" } } });
    assert.deepEqual(await snapshotOf(noAttempt), { prompt: "r" });
    const before = await Promise.all([withConsent, without, noAttempt].map(snapshotOf));
    await db.execute(sql.raw(strip));
    assert.deepEqual(await Promise.all([withConsent, without, noAttempt].map(snapshotOf)), before, "idempotent");
  });
});
