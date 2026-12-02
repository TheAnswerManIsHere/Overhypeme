/**
 * The HEIC converter (plan PLAN_PHASE7_IMAGE_OFFERING.md §7): it turns a
 * phone's HEIC into a JPEG in a worker thread, at most two at once, with no
 * waiting line, and it fails rather than hangs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";

import { HeicConverterBusy, heicToJpeg, reserveHeicSlot } from "../lib/heicToJpeg.js";

const PHONE_HEIC = fs.readFileSync(new URL("./fixtures/phone-photo.heic", import.meta.url));

test("sharp alone cannot decode a phone's HEIC, which is why the converter exists", async () => {
  const meta = await sharp(PHONE_HEIC).metadata();
  assert.equal(meta.format, "heif");
  assert.equal(meta.compression, "hevc");
  await assert.rejects(sharp(PHONE_HEIC).jpeg().toBuffer(), /HEVC/);
});

test("two conversions run at once; a third is refused at once as busy, not queued", async () => {
  const both = [heicToJpeg(PHONE_HEIC), heicToJpeg(PHONE_HEIC)];
  const started = Date.now();
  await assert.rejects(heicToJpeg(PHONE_HEIC), HeicConverterBusy);
  assert.ok(Date.now() - started < 50, "the refusal does not wait for a slot");
  assert.equal(reserveHeicSlot(), null, "no slot is free while two run");
  for (const out of await Promise.all(both)) {
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, "jpeg");
    assert.deepEqual([meta.width, meta.height], [600, 800]);
  }
  // Both slots are free again once the conversions finish.
  const a = reserveHeicSlot();
  const b = reserveHeicSlot();
  assert.ok(a && b);
  a.release();
  b.release();
});

test("a slot comes back after a failure, a time-out or a release, and a second release frees nothing extra", async () => {
  await assert.rejects(heicToJpeg(Buffer.from("not a heic at all")), /HEIC conversion failed/);
  await assert.rejects(heicToJpeg(PHONE_HEIC, { timeoutMs: 1 }), /timed out/);

  const held = reserveHeicSlot()!;
  held.release();
  held.release();
  // Had the double release freed a second slot, three could now be taken.
  const a = reserveHeicSlot();
  const b = reserveHeicSlot();
  assert.ok(a && b);
  assert.equal(reserveHeicSlot(), null, "still only two");
  a.release();
  b.release();

  const meta = await sharp(await heicToJpeg(PHONE_HEIC)).metadata();
  assert.equal(meta.format, "jpeg");
});
