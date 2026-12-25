/**
 * @purpose Proves an Overhype's background is drawn even when the renderer's own image decoder refuses a file that is a valid image (#1357): an AI Image drawn by GPT Image carries a C2PA `caBX` manifest that @napi-rs/canvas rejects ("Invalid SVG image") though sharp reads it. The decoder's first answer is kept whenever it succeeds, so an uploaded photo is decoded exactly as before; only a refusal goes through sharp's re-encode of the same pixels; bytes nothing can read still fail with the decoder's own error.
 * @subsystem studio
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { loadBackgroundImage } from "../lib/overhypeGenerator.js";

function photo(width: number, height: number): Buffer {
  const c = createCanvas(width, height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#f60";
  ctx.fillRect(0, 0, width, height);
  return c.toBuffer("image/png");
}

/** A decoder that refuses exactly the bytes it is told to, as canvas refuses the real AI Image file. */
function refusing(bad: Buffer) {
  const calls: Buffer[] = [];
  const decode = async (data: string | Buffer) => {
    calls.push(data as Buffer);
    if (Buffer.isBuffer(data) && data.equals(bad)) throw new Error("Invalid SVG image");
    return loadImage(data);
  };
  return { decode, calls };
}

test("a file the decoder refuses is decoded through sharp, at the same size (#1357)", async () => {
  const original = photo(1360, 768);
  const { decode, calls } = refusing(original);
  const img = await loadBackgroundImage(original, decode);
  assert.equal(img.width, 1360);
  assert.equal(img.height, 768);
  assert.equal(calls.length, 2, "the original, then sharp's re-encode");
  assert.ok(!calls[1]!.equals(original), "the retry is a different encoding of the same pixels");
});

test("a file the decoder reads is decoded once, untouched", async () => {
  const original = photo(64, 48);
  const { decode, calls } = refusing(Buffer.from("never"));
  const img = await loadBackgroundImage(original, decode);
  assert.equal(img.width, 64);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]!.equals(original));
});

test("bytes nothing can read still fail, with the decoder's own error", async () => {
  const junk = Buffer.from("not an image at all");
  const { decode } = refusing(junk);
  await assert.rejects(loadBackgroundImage(junk, decode), /Invalid SVG image/);
});
