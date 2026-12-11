/**
 * @purpose The Fact of the Day email's picture (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md, Testing Plan): at queue time each recipient's newest public, live, unrestricted picture of themselves for the fact (Q3: 1), never a friend's, a pet's, a removed or a restricted one; at serving time, with no session, that picture while it is still public, else the example with the cut-out, else the placeholder — refused slugs answered exactly as an unknown one, withdrawals seen on the next request, a cut-out that cannot be drawn shown as the placeholder; public for at most five minutes and embeddable; and the email's HTML carrying the address while its plain text, buttons and footer stay as they were.
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { loadImage } from "@napi-rs/canvas";
import request from "supertest";
import sharp from "sharp";

import { db } from "@workspace/db";
import { asyncJobsTable, contentRestrictionsTable, exampleFaceMasksTable, factsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, sql } from "drizzle-orm";

const { factOfTheDayPictureUrl, forgetDrawnCutouts, publicOwnPictureSlugs, EMAIL_PICTURE_MAX_WIDTH } = await import("../lib/factOfTheDayPicture.js");
const { buildFactOfTheDayEmail, queueFactOfTheDay } = await import("../jobs/factOfTheDay.js");
const { FRIEND, ME, PET, app, cleanup, fact, fetchPicture, isJpeg, isPlaceholder, member, overhype, png, restoreStorage, useStorageDouble } = await import("./helpers/fotdPictureFixtures.js");

describe("the Fact of the Day picture (Issue #1817)", () => {
  before(async () => {
    useStorageDouble();
    await cleanup();
  });
  after(async () => {
    await cleanup();
    restoreStorage();
  });

  describe("queue time: whose own picture", () => {
    it("takes the newest public picture of the member, past a newer private one (Q3: 1)", async () => {
      const u = await member();
      const { factId } = await fact();
      const older = await overhype(u, factId, ME);
      await overhype(u, factId, ME, { isPublic: false });
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.get(u), older.slug);
    });

    it("takes the newest of two public pictures", async () => {
      const u = await member();
      const { factId } = await fact();
      await overhype(u, factId, ME);
      const newer = await overhype(u, factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.get(u), newer.slug);
    });

    it("never takes a friend's, a pet's, a private, a removed, a restricted or another fact's picture", async () => {
      const u = await member();
      const { factId } = await fact();
      const other = await fact();
      await overhype(u, factId, FRIEND);
      await overhype(u, factId, PET);
      await overhype(u, factId, ME, { isPublic: false });
      await overhype(u, factId, ME, { extra: { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) } });
      const r = await overhype(u, factId, ME);
      await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: String(r.imageId), cause: "member_threshold" } as never);
      await overhype(u, other.factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.has(u), false);
    });

    it("reads each recipient's own, in one batch", async () => {
      const [a, b, c] = [await member(), await member(), await member()];
      const { factId } = await fact();
      const pa = await overhype(a, factId, ME);
      const pb = await overhype(b, factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [a, b, c]));
      assert.deepEqual([got.get(a), got.get(b), got.has(c)], [pa.slug, pb.slug, false]);
    });
  });

  describe("serving time, with no session", () => {
    it("serves the member's own public picture, publicly for at most five minutes, embeddable and unindexed", async () => {
      const u = await member();
      const { factId } = await fact();
      const bytes = await png(600, 900, "#11aa22");
      const o = await overhype(u, factId, ME, { bytes });
      const res = await fetchPicture(factId, o.slug);
      assert.equal(res.status, 200);
      assert.ok((res.body as Buffer).equals(bytes), "the Overhype's own bytes");
      const maxAge = Number(/max-age=(\d+)/.exec(String(res.headers["cache-control"]))?.[1]);
      assert.ok(/^public/.test(String(res.headers["cache-control"])) && maxAge <= 300, String(res.headers["cache-control"]));
      assert.ok(Number(/s-maxage=(\d+)/.exec(String(res.headers["cache-control"]))?.[1]) <= 300);
      assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
      assert.equal(res.headers["access-control-allow-origin"], "*");
      assert.match(String(res.headers["x-robots-tag"]), /noindex/);
    });

    it("serves the example with the cut-out drawn on, whole, as JPEG, when the member has no picture", async () => {
      forgetDrawnCutouts();
      const { factId } = await fact({ exampleBytes: await png(1600, 2400, "#3366aa") });
      const res = await fetchPicture(factId);
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "image/jpeg");
      const body = res.body as Buffer;
      assert.ok(isJpeg(body));
      const meta = await sharp(body).metadata();
      assert.equal(meta.width, EMAIL_PICTURE_MAX_WIDTH, "capped to the email's width");
      assert.equal(meta.height, 1800, "at the picture's own proportions");
      // The hole is dark where TEST_PLACEMENT put the oval (x 0.4–0.6, y 0.2–0.5): its centre.
      const { data } = await sharp(body).extract({ left: 600, top: 630, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
      assert.ok(data[0]! < 60 && data[1]! < 60 && data[2]! < 60, `the hole is dark (${[...data]})`);
      assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
    });

    it("answers a private, a friend's, another fact's and an unknown slug exactly as no slug at all", async () => {
      const u = await member();
      const { factId } = await fact();
      const other = await fact();
      const priv = await overhype(u, factId, ME, { isPublic: false });
      const friend = await overhype(u, factId, FRIEND);
      const elsewhere = await overhype(u, other.factId, ME);
      const none = await fetchPicture(factId);
      for (const slug of [priv.slug, friend.slug, elsewhere.slug, "nosuchslug12"]) {
        const res = await fetchPicture(factId, slug);
        assert.equal(res.status, 200, slug);
        assert.ok((res.body as Buffer).equals(none.body as Buffer), `${slug} answers as no slug`);
        assert.equal(res.headers["content-type"], none.headers["content-type"]);
        assert.equal(res.headers["cache-control"], none.headers["cache-control"]);
      }
    });

    it("serves the placeholder for an example with no placement, a fact with no example, and a fact that is not public", async () => {
      const unplaced = await fact({ placement: false });
      const bare = await fact({ example: false });
      const hidden = await fact();
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, hidden.factId));
      for (const id of [unplaced.factId, bare.factId, hidden.factId, 2_000_000_000]) {
        const res = await fetchPicture(id);
        assert.equal(res.status, 200, String(id));
        assert.equal(res.headers["content-type"], "image/png");
        assert.ok(await isPlaceholder(res.body as Buffer), `fact ${id} gets the placeholder`);
        assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
      }
    });

    it("sees a withdrawal on the next request: a picture made private, a placement cleared", async () => {
      forgetDrawnCutouts();
      const u = await member();
      const { factId, exampleId } = await fact();
      const o = await overhype(u, factId, ME);
      assert.equal((await fetchPicture(factId, o.slug)).headers["content-type"], "image/png", "their own picture first");
      await db.update(userAiImagesTable).set({ isPublic: false }).where(eq(userAiImagesTable.id, o.imageId));
      assert.equal((await fetchPicture(factId, o.slug)).headers["content-type"], "image/jpeg", "then the cut-out");
      await db.delete(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, exampleId!));
      assert.ok(await isPlaceholder((await fetchPicture(factId, o.slug)).body as Buffer), "then the placeholder");
    });

    it("draws the cut-out on a valid picture the canvas decoder refuses (a GPT Image PNG's C2PA manifest)", async () => {
      // The real file's caBX chunk embeds the generator's SVG icon; the canvas decoder sees "<svg" and fails with
      // "Invalid SVG image" though the PNG is valid (dev fact 56, 2026-12-11). The same refusal, built here.
      const plain = await png(800, 1200, "#3366aa");
      const manifest = Buffer.from('c2pa.icon image/svg+xml <svg width="716" height="716" xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');
      const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
        return Buffer.concat([len, body, crc]);
      };
      const afterIhdr = 8 + 12 + 13;
      const signed = Buffer.concat([plain.subarray(0, afterIhdr), chunk("caBX", manifest), plain.subarray(afterIhdr)]);
      await assert.rejects(loadImage(signed), /Invalid SVG image/, "the decoder refuses it on its own");
      forgetDrawnCutouts();
      const { factId } = await fact({ exampleBytes: signed });
      const res = await fetchPicture(factId);
      assert.equal(res.status, 200);
      assert.ok(isJpeg(res.body as Buffer), "the cut-out, not the placeholder");
      const meta = await sharp(res.body as Buffer).metadata();
      assert.deepEqual([meta.width, meta.height], [800, 1200]);
    });

    it("serves the placeholder when the cut-out cannot be drawn", async () => {
      forgetDrawnCutouts();
      const { factId } = await fact({ exampleBytes: Buffer.from("not a picture") });
      const res = await fetchPicture(factId);
      assert.equal(res.status, 200);
      assert.ok(await isPlaceholder(res.body as Buffer));
    });

    it("refuses a malformed fact id without an image", async () => {
      const res = await request(app()).get("/api/facts/abc/email-picture");
      assert.equal(res.status, 400);
      assert.equal(res.headers["cache-control"], "no-store");
    });
  });

  describe("the email", () => {
    const LINKS = { preferencesUrl: "https://overhype.me/profile#email", unsubscribeUrl: "https://overhype.me/unsubscribe#t=T&topic=fact_of_the_day" };

    it("puts the fact above the picture (Issue #1833), the picture linked to the fact's page; the plain text is as it was", () => {
      const url = factOfTheDayPictureUrl("https://overhype.me/", 7, "abc123");
      assert.equal(url, "https://overhype.me/api/facts/7/email-picture?overhype=abc123");
      const withPicture = buildFactOfTheDayEmail("Raena wins.", 7, LINKS, url);
      const other = buildFactOfTheDayEmail("Raena wins.", 7, LINKS, factOfTheDayPictureUrl("https://overhype.me", 7, null));
      assert.ok(withPicture.html.includes(`<img src="${url}"`));
      assert.ok(withPicture.html.indexOf("Raena wins.") < withPicture.html.indexOf("<img src="), "the fact comes before the picture");
      assert.match(withPicture.html, /<a href="[^"]*\/facts\/7" target="_blank"[^>]*><img src=/);
      assert.equal(withPicture.text, other.text, "the plain text does not depend on the picture");
      assert.ok(!withPicture.text.includes("email-picture"), "the plain text carries no picture");
    });

    it("queues each recipient's own address: the slug for a member with a public picture, none for the rest", async () => {
      const [a, b] = [await member(), await member()];
      const { factId } = await fact();
      const pa = await overhype(a, factId, ME);
      const [row] = await db.select({ id: factsTable.id, text: factsTable.text }).from(factsTable).where(eq(factsTable.id, factId));
      const recipients = (await db.select({ id: usersTable.id, email: usersTable.email, displayName: usersTable.displayName, pronouns: usersTable.pronouns }).from(usersTable).where(inArray(usersTable.id, [a, b]))) as never;
      const emails = (recipients as Array<{ id: string; email: string }>).map((r) => r.email);
      const emailOf = (id: string) => (recipients as Array<{ id: string; email: string }>).find((r) => r.id === id)!.email;
      await db.transaction(async (tx) => {
        await queueFactOfTheDay(tx, { id: row!.id, text: row!.text }, recipients, { insertUnderTestKey: true });
        const queued = await tx.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable)
          .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'kind' = 'fact_of_the_day' AND ${asyncJobsTable.payload}->>'to' IN (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})`);
        const htmlOf = (id: string) => String((queued.find((q) => (q.payload as { to?: string }).to === emailOf(id))?.payload as { html?: string } | undefined)?.html ?? "");
        assert.ok(htmlOf(a).includes(`/api/facts/${factId}/email-picture?overhype=${pa.slug}`), "a's own picture");
        assert.ok(htmlOf(b).includes(`/api/facts/${factId}/email-picture"`), "b's: the fact's");
        throw Object.assign(new Error("rollback"), { rollback: true });
      }).catch((e: { rollback?: boolean }) => { if (!e.rollback) throw e; });
    });
  });
});
