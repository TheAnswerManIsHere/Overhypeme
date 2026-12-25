/**
 * #1744: an Overhype photo's embedded data is cut out and its picture is not
 * touched. The invariant, for any JPEG: what comes out carries no EXIF beyond
 * the orientation tag, no XMP, IPTC, comment, extra embedded picture or
 * trailing bytes, decodes to exactly the same pixels, and holds the picture
 * data (every scan) byte for byte as it came in.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

import { JpegStructureError, exifOrientation, stripJpegEmbeddedData } from "../lib/jpegEmbeddedData.js";

const PHONE_EXIF = {
  IFD0: { Make: "PhoneMaker", Model: "Phone 15", Copyright: "secret-marker" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "0/1 7/1 0/1" },
};
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="51,30N" exif:Comment="xmp-marker"/></rdf:RDF></x:xmpmeta>`;

/** A segment of the given marker and payload, inserted straight after the start of image. */
function withSegment(jpeg: Buffer, marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, payload, jpeg.subarray(2)]);
}

/** Every marker before the first scan, in order. */
function headerMarkers(jpeg: Buffer): number[] {
  const markers: number[] = [];
  let pos = 2;
  while (pos < jpeg.length) {
    const marker = jpeg[pos + 1]!;
    markers.push(marker);
    if (marker === 0xda) break;
    pos += 2 + jpeg.readUInt16BE(pos + 2);
  }
  return markers;
}

/** The bytes from the first scan header to the end of image. */
function pictureData(jpeg: Buffer): Buffer {
  let pos = 2;
  while (jpeg[pos + 1] !== 0xda) pos += 2 + jpeg.readUInt16BE(pos + 2);
  const eoi = jpeg.lastIndexOf(Buffer.from([0xff, 0xd9]));
  return jpeg.subarray(pos, eoi + 2);
}

/** A JFIF APP0 header: version 1.01, no units, 1 × 1 density, the given thumbnail size. */
function jfifHeader(thumbWidth: number, thumbHeight: number): Buffer {
  return Buffer.concat([Buffer.from("JFIF\0", "latin1"), Buffer.from([1, 1, 0, 0, 1, 0, 1, thumbWidth, thumbHeight])]);
}

/** True when the encoder wrote no JFIF segment of its own. */
function sharpHasNoJfif(jpeg: Buffer): boolean {
  return !headerMarkers(jpeg).includes(0xe0);
}

const raw = async (jpeg: Buffer) => (await sharp(jpeg).raw().toBuffer({ resolveWithObject: true }));
const MARKERS = ["secret-marker", "PhoneMaker", "xmp-marker", "comment-marker", "trailer-marker", "MPF"];
const leaks = (bytes: Buffer) => MARKERS.filter((m) => bytes.includes(Buffer.from(m, "latin1")));

async function phonePhoto(opts: { progressive?: boolean; orientation?: number } = {}): Promise<Buffer> {
  let image = sharp({ create: { width: 120, height: 90, channels: 3, background: "#336699" } })
    .composite([{ input: Buffer.from('<svg width="60" height="40"><rect width="60" height="40" fill="#e33"/></svg>'), left: 10, top: 10 }])
    .jpeg({ progressive: opts.progressive ?? false })
    .withExif(PHONE_EXIF)
    .withXmp(XMP)
    .withIccProfile("srgb");
  if (opts.orientation) image = image.withMetadata({ orientation: opts.orientation });
  let jpeg: Buffer = await image.toBuffer();
  jpeg = withSegment(jpeg, 0xfe, Buffer.from("comment-marker", "latin1"));
  jpeg = withSegment(jpeg, 0xed, Buffer.from("Photoshop 3.0\0secret-marker IPTC", "latin1"));
  jpeg = withSegment(jpeg, 0xe2, Buffer.from("MPF\0MM\0*secret-marker", "latin1"));
  // A maker's trailer after the end of the image, holding its own photo data.
  return Buffer.concat([jpeg, Buffer.from("trailer-marker secret-marker", "latin1")]);
}

describe("#1744: cutting a JPEG's embedded data out keeps its picture exactly", () => {
  for (const progressive of [false, true]) {
    it(`a ${progressive ? "progressive" : "baseline"} phone photo loses everything embedded and keeps every pixel`, async () => {
      const phone = await phonePhoto({ progressive });
      assert.deepEqual(leaks(phone), MARKERS, "the fixture carries every kind of embedded data");
      const out = stripJpegEmbeddedData(phone);

      assert.deepEqual(leaks(out), [], "nothing embedded survives");
      const meta = await sharp(out).metadata();
      assert.equal(meta.exif, undefined, "no EXIF with no orientation to keep");
      assert.equal(meta.xmp, undefined);
      assert.equal(meta.iptc, undefined);
      assert.ok(meta.icc, "the colour profile is kept");
      assert.equal(out.subarray(-2).toString("hex"), "ffd9", "nothing follows the end of the image");

      assert.ok(pictureData(out).equals(pictureData(phone)), "the picture data is byte for byte as sent");
      const [before, after] = [await raw(phone), await raw(out)];
      assert.deepEqual(after.info, before.info);
      assert.ok(after.data.equals(before.data), "the decoded pixels are identical");
    });
  }

  it("keeps the orientation tag, and only it, so the photo still shows the right way up", async () => {
    const phone = await phonePhoto({ orientation: 6 });
    const out = stripJpegEmbeddedData(phone);
    const meta = await sharp(out).metadata();
    assert.equal(meta.orientation, 6);
    assert.deepEqual(leaks(out), []);
    assert.equal(meta.exif!.length, 6 + 26, "the EXIF holds the orientation tag and nothing else");
    assert.equal(exifOrientation(meta.exif!.subarray(6)), 6);
    const [upright, original] = [await sharp(out).rotate().toBuffer(), await sharp(phone).rotate().toBuffer()];
    assert.deepEqual([(await sharp(upright).metadata()).width, (await sharp(upright).metadata()).height], [90, 120]);
    assert.ok((await raw(upright)).data.equals((await raw(original)).data), "upright, it is the same picture");
  });

  it("an orientation of 1 is not written back", async () => {
    const out = stripJpegEmbeddedData(await phonePhoto({ orientation: 1 }));
    assert.equal((await sharp(out).metadata()).exif, undefined);
  });

  it("cutting twice changes nothing more", async () => {
    const once = stripJpegEmbeddedData(await phonePhoto({ orientation: 8 }));
    assert.ok(stripJpegEmbeddedData(once).equals(once));
  });

  it("a JPEG with nothing embedded comes back unchanged", async () => {
    const plain = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    assert.ok(stripJpegEmbeddedData(plain).equals(plain));
  });

  it("the JFIF and Adobe segments a decoder reads are kept, as they are", async () => {
    const plain = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#654321" } }).jpeg().toBuffer();
    const adobe = withSegment(plain, 0xee, Buffer.from([0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 1]));
    const both = withSegment(adobe, 0xe0, jfifHeader(0, 0));
    assert.equal(sharpHasNoJfif(plain), true, "the fixture's only JFIF segment is the one inserted here");
    const out = stripJpegEmbeddedData(both);
    assert.ok(out.equals(both), "a JFIF header with no thumbnail and an Adobe segment come back byte for byte");
  });

  it("a JFIF header's thumbnail picture is cut out, and its header kept with no thumbnail (Codex, PR #1800)", async () => {
    const plain = await sharp({ create: { width: 48, height: 32, channels: 3, background: "#2266aa" } }).jpeg().toBuffer();
    // A 3 × 2 RGB thumbnail whose pixels spell a marker.
    const thumb = Buffer.from("secret-marker-xxx", "latin1").subarray(0, 18);
    const withThumb = withSegment(plain, 0xe0, Buffer.concat([jfifHeader(3, 2), thumb]));
    assert.ok(withThumb.includes(Buffer.from("secret-marker", "latin1")), "the fixture carries the thumbnail");
    assert.ok((await sharp(withThumb).metadata()).width, "the fixture decodes");

    const out = stripJpegEmbeddedData(withThumb);
    assert.equal(out.includes(Buffer.from("secret-marker", "latin1")), false, "no thumbnail byte survives");
    assert.ok(out.equals(withSegment(plain, 0xe0, jfifHeader(0, 0))), "only the header is kept, its thumbnail size set to 0");
    assert.ok(pictureData(out).equals(pictureData(withThumb)), "the picture data is byte for byte as sent");
    assert.ok((await raw(out)).data.equals((await raw(withThumb)).data), "the decoded pixels are identical");
    assert.ok(stripJpegEmbeddedData(out).equals(out), "cutting twice changes nothing more");
  });

  it("a JFIF segment too short for its header is kept as it is, not refused", async () => {
    const plain = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#112233" } }).jpeg().toBuffer();
    const short = withSegment(plain, 0xe0, Buffer.from("JFIF\0\x01", "latin1"));
    assert.ok(stripJpegEmbeddedData(short).equals(short));
  });

  it("bytes that are not a walkable JPEG are refused", () => {
    for (const bad of [
      Buffer.from("<!doctype html>"),
      Buffer.from([0xff, 0xd8]),
      Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x00]),
      Buffer.from([0xff, 0xd8, 0x00, 0x00]),
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    ]) {
      assert.throws(() => stripJpegEmbeddedData(bad), JpegStructureError, bad.toString("hex"));
    }
  });
});
