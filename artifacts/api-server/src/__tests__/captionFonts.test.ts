/**
 * The caption fonts (names-and-fonts plan): every face in the shared catalogue
 * ships with the built server and with the web app as the same file, registers,
 * and draws differently from every other face; a new request can only name a
 * catalogue face; a stored recipe from before the catalogue renders byte for
 * byte as it did; and a face that failed to register refuses to render rather
 * than saving an Overhype in a fallback face.
 *
 * @purpose Proves each caption font ships to the server build and the web app as one identical file, registers and renders distinctly, that requests accept catalogue ids only while stored legacy font strings render exactly as before, and that an unregistered face refuses to render.
 * @subsystem overhype-studio
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts, createCanvas } from "@napi-rs/canvas";
import { CAPTION_FONTS, CAPTION_FONT_IDS, captionFontById, captionLayout, captionWidths, overhypeCaption } from "@workspace/api-zod";

import { captionCanvasFont, fontFileCandidates, generateOverhypeBuffer, withCaptionFontUnregisteredForTest, type TextOptions } from "../lib/overhypeGenerator.js";
import { StoredTextOptionsSchema, TextOptionsSchema } from "../lib/validators/overhypeBuilder.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactDir = path.resolve(here, "..", "..");
const serverFonts = path.join(artifactDir, "src", "assets", "fonts");
const webFonts = path.resolve(artifactDir, "..", "overhype-me", "public", "fonts", "caption");

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

function background(): Buffer {
  const c = createCanvas(320, 320);
  const g = c.getContext("2d");
  g.fillStyle = "#336699";
  g.fillRect(0, 0, 320, 320);
  g.fillStyle = "#cc9933";
  g.fillRect(40, 40, 120, 200);
  return c.toBuffer("image/png");
}

const render = (opts: TextOptions) => generateOverhypeBuffer({ type: "image", imageData: background() }, "x", opts, "square");

describe("caption fonts", () => {
  it("each face is one file, identical on the server and in the web app, under src/assets where the build copies it", () => {
    for (const font of CAPTION_FONTS) {
      const server = path.join(serverFonts, font.file);
      assert.ok(fs.existsSync(server), `${font.file} is in src/assets/fonts`);
      assert.equal(sha(fs.readFileSync(path.join(webFonts, font.file))), sha(fs.readFileSync(server)), `${font.file} matches in the web app`);
      const [built] = fontFileCandidates(path.join(artifactDir, "dist"), font.file);
      assert.ok(!path.relative(path.join(artifactDir, "dist", "assets"), built!).startsWith(".."), "the built path is inside dist/assets");
    }
  });

  it("every face renders, and no two faces draw the same caption", async () => {
    const seen = new Map<string, string>();
    for (const font of CAPTION_FONTS) {
      // Kept under David's Q27 (Issue #983): the accented letters are what every caption font must draw.
      const hash = sha(await render({ topText: "Zoë Nguyễn counted", bottomText: "to infinity twice", fontFamily: font.id }));
      assert.ok(!seen.has(hash), `${font.id} draws differently from ${seen.get(hash)}`);
      seen.set(hash, font.id);
    }
  });

  it("words are as wide wherever they are measured, so the preview and the saved file break lines alike", () => {
    // 662.6 px of a line that holds 662.4: a browser that rounds each letter to whole pixels made it 662.
    const caption = overhypeCaption("", { topText: "{NAME} naps.", bottomText: "The whole world naps too." }, "Casey Tester", "they/them");
    const ctx = createCanvas(10, 10).getContext("2d");
    const wholePixels = {
      get font() { return ctx.font; }, set font(f: string) { ctx.font = f; },
      measureText: (text: string) => ({ width: [...text].reduce((sum, letter) => sum + Math.round(ctx.measureText(letter).width), 0) }),
    };
    const at = (size: number) => captionCanvasFont({ fontFamily: "block" }, size);
    const { unitsPerEm } = captionFontById("block");
    const lines = (on: Parameters<typeof captionWidths>[0]) =>
      captionLayout(captionWidths(on, at, unitsPerEm), { aspectRatio: "portrait", caption, style: {} }).blocks.map((b) => b.lines.length);
    ctx.font = at(89);
    assert.ok(Math.abs(ctx.measureText("CASEY TESTER NAPS.").width - 662.6) < 0.1, "the words are the ones that failed");
    assert.deepEqual(lines(ctx as never), [2, 2], "as the server breaks them");
    assert.deepEqual(lines(wholePixels as never), [2, 2], "and as a browser that rounds widths does");
  });

  it("each face's unitsPerEm is its file's own", () => {
    for (const font of CAPTION_FONTS) {
      const file = fs.readFileSync(path.join(serverFonts, font.file));
      const tables = Array.from({ length: file.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
      const head = tables.find((t) => file.toString("latin1", t, t + 4) === "head")!;
      assert.equal(font.unitsPerEm, file.readUInt16BE(file.readUInt32BE(head + 8) + 18), font.file);
    }
  });

  it("draws a catalogue face at its own fixed weight, whatever bold says", () => {
    for (const font of CAPTION_FONTS) {
      for (const bold of [true, false, undefined]) {
        assert.equal(captionCanvasFont({ fontFamily: font.id, bold }, 40), `${font.weight} 40px "${font.family}", sans-serif`);
      }
    }
  });

  it("a request names a catalogue face or nothing; a stored recipe may hold an old string", () => {
    for (const id of CAPTION_FONT_IDS) assert.ok(TextOptionsSchema.safeParse({ fontFamily: id }).success, id);
    assert.ok(TextOptionsSchema.safeParse({}).success);
    for (const bad of ["Impact", "'Bebas Neue', Impact, sans-serif", "OH Block", "Comic Sans MS"]) {
      assert.equal(TextOptionsSchema.safeParse({ fontFamily: bad }).success, false, `${bad} is refused on a request`);
      assert.ok(StoredTextOptionsSchema.safeParse({ fontFamily: bad }).success, `${bad} is kept on a stored recipe`);
    }
  });

  // A stored recipe keeps its face: the renderer gives it the exact canvas
  // font string the code before the catalogue built (overhypeGenerator.ts at main
  // 61a2d8b3: `${italic}${bold}${size}px "${fontFamily ?? "Impact"}", sans-serif`,
  // bold by default), Impact is still Anton, and the old picker's stacks still
  // draw in Anton, so no new caption face can capture them. Machine-independent
  // by design: hard-coded image hashes from one machine failed on CI's.
  it("a stored recipe with an old font string, or none, renders as it always has", async () => {
    for (const fontFamily of [undefined, "Impact", "'Bebas Neue', Impact, sans-serif", "Anton"]) {
      for (const bold of [true, false, undefined]) {
        for (const italic of [true, false]) {
          const before = `${italic ? "italic " : ""}${(bold ?? true) ? "bold " : ""}40px "${fontFamily ?? "Impact"}", sans-serif`;
          assert.equal(captionCanvasFont({ fontFamily, bold, italic }, 40), before, JSON.stringify({ fontFamily, bold, italic }));
        }
      }
    }
    const text = { topText: "Zoë counted", bottomText: "to infinity twice" };
    assert.equal(sha(await render(text)), sha(await render({ ...text, fontFamily: "Impact" })), "no font is Impact, as before");
    assert.ok(GlobalFonts.has("Impact") && GlobalFonts.has("Anton"), "Anton is still registered as Impact");
    // The canvas reads "Impact" inside the old picker's stack, so those
    // recipes have always drawn in Anton; they still do.
    assert.equal(
      sha(await render({ ...text, fontFamily: "'Bebas Neue', Impact, sans-serif" })),
      sha(await render({ ...text, fontFamily: "Impact" })),
      "an old picker stack still draws in Anton, not a caption face",
    );
  });

  it("a face that did not register refuses to render instead of saving a fallback face", async () => {
    await withCaptionFontUnregisteredForTest("script", async () => {
      await assert.rejects(render({ topText: "Zoë", fontFamily: "script" }), /caption font "script" is not available/);
    });
    assert.ok((await render({ topText: "Zoë", fontFamily: "script" })).length > 0, "it renders once registered again");
  });
});
