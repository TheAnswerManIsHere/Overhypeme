/**
 * The HEIC converter (plan PLAN_PHASE7_IMAGE_OFFERING.md §7): it turns a
 * phone's HEIC into a JPEG in a worker thread, and fails rather than hangs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";

import { heicToJpeg } from "../lib/heicToJpeg.js";

const PHONE_HEIC = fs.readFileSync(new URL("./fixtures/phone-photo.heic", import.meta.url));

test("sharp alone cannot decode a phone's HEIC, which is why the converter exists", async () => {
  const meta = await sharp(PHONE_HEIC).metadata();
  assert.equal(meta.format, "heif");
  assert.equal(meta.compression, "hevc");
  await assert.rejects(sharp(PHONE_HEIC).jpeg().toBuffer(), /HEVC/);
});

test("a HEIC converts to a JPEG, several at once", async () => {
  const outs = await Promise.all([heicToJpeg(PHONE_HEIC), heicToJpeg(PHONE_HEIC), heicToJpeg(PHONE_HEIC)]);
  for (const out of outs) {
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, "jpeg");
    assert.deepEqual([meta.width, meta.height], [600, 800]);
  }
});

test("bytes that are not a HEIC are refused", async () => {
  await assert.rejects(heicToJpeg(Buffer.from("not a heic at all")), /HEIC conversion failed/);
});

test("a conversion that runs past its time limit is stopped and refused", async () => {
  await assert.rejects(heicToJpeg(PHONE_HEIC, { timeoutMs: 1 }), /timed out/);
  // The slot it held is free again.
  const meta = await sharp(await heicToJpeg(PHONE_HEIC)).metadata();
  assert.equal(meta.format, "jpeg");
});
