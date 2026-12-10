/**
 * @purpose Removes a JPEG's embedded data without touching its picture (#1744): the camera's EXIF (a phone photo's location among it), XMP, IPTC, comments, extra embedded pictures and anything after the end of the image are cut out (a JFIF header's thumbnail too), the compressed picture data is copied byte for byte, and only the orientation tag is kept, rewritten on its own, so the photo still shows the right way up.
 * @subsystem security
 */

/** Thrown when the bytes are not a JPEG whose segments can be walked. */
export class JpegStructureError extends Error {
  constructor(detail: string) { super(`jpeg_structure: ${detail}`); }
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;

const EXIF_ID = Buffer.from("Exif\0\0", "latin1");
const ICC_ID = Buffer.from("ICC_PROFILE\0", "latin1");
const JFIF_ID = Buffer.from("JFIF\0", "latin1");
const ADOBE_ID = Buffer.from("Adobe", "latin1");

/**
 * The segments a decoder needs to draw the picture as the sender saw it are
 * kept: everything that is not an application segment or a comment (tables,
 * frame and scan headers), JFIF, the colour profile, and Adobe's colour
 * transform flag. Every other application segment and every comment goes.
 * Returns the bytes unchanged in content when there was nothing to remove.
 */
export function stripJpegEmbeddedData(input: Buffer): Buffer {
  const size = input.byteLength;
  if (size < 4 || input[0] !== 0xff || input[1] !== SOI) throw new JpegStructureError("no start of image");
  const out: Buffer[] = [Buffer.from([0xff, SOI])];
  let pos = 2;
  let sawScan = false;

  while (pos < size) {
    if (input[pos] !== 0xff) throw new JpegStructureError(`expected a marker at ${pos}`);
    // Any number of 0xFF fill bytes may precede a marker.
    while (pos < size && input[pos] === 0xff) pos++;
    if (pos >= size) break;
    const marker = input[pos]!;
    pos++;

    if (marker === EOI) {
      if (!sawScan) throw new JpegStructureError("no picture data");
      out.push(Buffer.from([0xff, EOI]));
      // Anything after the end of the image (a second picture, a maker's
      // trailer) is not the picture and is dropped.
      return Buffer.concat(out);
    }
    // Restart markers and TEM carry no length; outside a scan they are stray.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (pos + 2 > size) throw new JpegStructureError("truncated segment length");
    const length = input.readUInt16BE(pos);
    if (length < 2 || pos + length > size) throw new JpegStructureError(`bad segment length at ${pos}`);
    const segmentStart = pos - 2;
    const payload = input.subarray(pos + 2, pos + length);
    pos += length;

    if (marker === SOS) {
      sawScan = true;
      out.push(input.subarray(segmentStart, pos));
      // The compressed picture data runs until a marker that is not a
      // stuffed 0xFF00 or a restart marker; it is copied as it is.
      const dataStart = pos;
      while (pos < size) {
        if (input[pos] === 0xff && pos + 1 < size) {
          const next = input[pos + 1]!;
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7) && next !== 0xff) break;
          if (next === 0xff) { pos++; continue; }
          pos += 2;
          continue;
        }
        pos++;
      }
      out.push(input.subarray(dataStart, pos));
      continue;
    }

    const isApp = marker >= APP0 && marker <= 0xef;
    if (!isApp && marker !== COM) {
      out.push(input.subarray(segmentStart, pos));
      continue;
    }
    if (marker === APP0 && startsWith(payload, JFIF_ID)) out.push(jfifWithoutThumbnail(input.subarray(segmentStart, pos)));
    else if (marker === APP2 && startsWith(payload, ICC_ID)) out.push(input.subarray(segmentStart, pos));
    else if (marker === APP14 && startsWith(payload, ADOBE_ID)) out.push(input.subarray(segmentStart, pos));
    else if (marker === APP1 && startsWith(payload, EXIF_ID)) {
      const orientation = exifOrientation(payload.subarray(EXIF_ID.length));
      if (orientation !== null && orientation !== 1) out.push(orientationOnlyExif(orientation));
    }
    // Every other application segment and every comment is dropped.
  }

  // A file whose picture data simply stops, with no end marker, is kept as far
  // as it goes: nothing after the last scan is embedded data.
  if (!sawScan) throw new JpegStructureError("no picture data");
  return Buffer.concat(out);
}

/**
 * A JFIF segment holds a small thumbnail picture after its fixed header
 * (Codex, PR #1800): only the header is kept, with the thumbnail's width and
 * height set to 0. A segment with no thumbnail, or one too short to hold the
 * header, comes back as it is.
 */
function jfifWithoutThumbnail(segment: Buffer): Buffer {
  // FF E0, the length, then "JFIF\0", version (2), units (1), density (2 + 2), thumbnail width and height (1 + 1).
  const HEADER = 4 + 14;
  if (segment.byteLength <= HEADER) return segment;
  const kept = Buffer.from(segment.subarray(0, HEADER));
  kept.writeUInt16BE(HEADER - 2, 2);
  kept[HEADER - 2] = 0;
  kept[HEADER - 1] = 0;
  return kept;
}

function startsWith(buf: Buffer, prefix: Buffer): boolean {
  return buf.length >= prefix.length && buf.subarray(0, prefix.length).equals(prefix);
}

/** The Orientation tag (0x0112) of a TIFF structure's first IFD, or null. */
export function exifOrientation(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const le = order === "II";
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) !== 0x0112) continue;
    // SHORT, one value, held in the first two bytes of the value field.
    if (u16(entry + 2) !== 3 || u32(entry + 4) !== 1) return null;
    const value = u16(entry + 8);
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

/** An APP1 EXIF segment holding nothing but the Orientation tag. */
function orientationOnlyExif(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 straight after the header
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // one value
  tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([EXIF_ID, tiff]);
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = APP1;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}
