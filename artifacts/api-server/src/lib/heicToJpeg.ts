/**
 * @purpose Converts a HEIC photo to JPEG with the WebAssembly decoder `heic-convert`, in a worker thread so a large phone photo does not stall other requests. At most two run at once and nothing waits: a caller reserves a slot first and is told at once when none is free; each conversion is stopped after a time limit, and a failure rejects (plan PLAN_PHASE7_IMAGE_OFFERING.md §7).
 * @subsystem studio
 */
import { Worker } from "node:worker_threads";

/**
 * `sharp` reads a phone HEIC's size but cannot decode it: its prebuilt
 * libvips has no HEVC decoder ("Support for this compression format has not
 * been built in: HEVC", measured on 0.35.5 and 0.35.6). `heic-convert` bundles
 * libde265 compiled to WebAssembly and can.
 *
 * The decoder is CPU-bound JavaScript and WebAssembly, so on the main thread a
 * 12-megapixel photo would hold every other request for about two seconds. It
 * runs in a worker instead. The worker is an inline CommonJS script that loads
 * `heic-convert` from this module's location, so the same code works under
 * tsx and from the esbuild bundle (the bundle never imports the package; it is
 * resolved from node_modules at run time, like `sharp`).
 */

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { createRequire } = require("node:module");
const convert = createRequire(workerData.anchor)("heic-convert");
convert({ buffer: workerData.input, format: "JPEG", quality: workerData.quality }).then(
  (out) => {
    const bytes = new Uint8Array(out);
    parentPort.postMessage({ ok: true, bytes }, [bytes.buffer]);
  },
  (err) => parentPort.postMessage({ ok: false, message: String((err && err.message) || err) }),
);
`;

/** JPEG quality of the converted photo, on heic-convert's 0–1 scale. */
const JPEG_QUALITY = 0.92;
/** A conversion still running after this long is stopped and refused. */
const HEIC_CONVERT_TIMEOUT_MS = 30_000;
/** Conversions running at once; each holds the decoded photo in memory (a 48-megapixel photo is about 200 MB). */
const MAX_CONCURRENT = 2;

let running = 0;

/** Thrown when every conversion slot is taken: a temporary shortage, not a bad file. */
export class HeicConverterBusy extends Error {
  constructor() {
    super("Every HEIC conversion slot is in use");
    this.name = "HeicConverterBusy";
  }
}

/** One of the converter's slots, held until it is used or released. */
export interface HeicSlot {
  /** Convert HEIC bytes to JPEG bytes in this slot, then free it. Rejects if the bytes do not decode or the time limit passes. */
  convert(input: Buffer, opts?: { timeoutMs?: number }): Promise<Buffer>;
  /** Free the slot without converting. Safe to call more than once, or after `convert`. */
  release(): void;
}

/**
 * Take a conversion slot, or null when all are in use. Nothing queues: a
 * caller that gets null refuses its request at once, so no upload is held in
 * memory waiting for a slot (Codex security review on PR #1452). A caller
 * reserves before it does anything that should not happen for a request it
 * then turns away, such as counting it against a daily allowance.
 */
export function reserveHeicSlot(): HeicSlot | null {
  if (running >= MAX_CONCURRENT) return null;
  running += 1;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    running -= 1;
  };
  return {
    release,
    async convert(input, opts = {}) {
      if (!held) throw new Error("HEIC conversion slot already released");
      try {
        return await convertInWorker(input, opts.timeoutMs ?? HEIC_CONVERT_TIMEOUT_MS);
      } finally {
        release();
      }
    },
  };
}

function convertInWorker(input: Buffer, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // One copy of the photo, moved to the worker rather than cloned again.
    const bytes = new Uint8Array(input);
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { anchor: import.meta.url, input: bytes, quality: JPEG_QUALITY },
      transferList: [bytes.buffer],
    });
    let settled = false;
    const finish = (err: Error | null, out?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (err) reject(err);
      else resolve(out!);
    };
    const timer = setTimeout(() => finish(new Error(`HEIC conversion timed out after ${timeoutMs} ms`)), timeoutMs);
    worker.once("message", (msg: { ok: true; bytes: Uint8Array } | { ok: false; message: string }) => {
      if (msg.ok) finish(null, Buffer.from(msg.bytes.buffer, msg.bytes.byteOffset, msg.bytes.byteLength));
      else finish(new Error(`HEIC conversion failed: ${msg.message}`));
    });
    worker.once("error", (err: unknown) => finish(err instanceof Error ? err : new Error(String(err))));
    worker.once("exit", (code) => finish(new Error(`HEIC conversion worker exited with code ${code}`)));
  });
}

/** Convert HEIC bytes to JPEG bytes off the request thread in a slot of its own. Rejects with `HeicConverterBusy` when none is free. */
export function heicToJpeg(input: Buffer, opts: { timeoutMs?: number } = {}): Promise<Buffer> {
  const slot = reserveHeicSlot();
  if (!slot) return Promise.reject(new HeicConverterBusy());
  return slot.convert(input, opts);
}
