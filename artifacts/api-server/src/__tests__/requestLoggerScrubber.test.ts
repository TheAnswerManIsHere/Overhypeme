/**
 * @purpose What the running server writes to its log for a request: an address's sensitive values are filtered, and nothing sensitive from a body appears. Reads the lines `createApp()`'s own request logger writes, so a change to its serializers fails here.
 * @subsystem security
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Express } from "express";
import pino from "pino";
import request, { type Test } from "supertest";

import { createApp } from "../app.js";
import { logger } from "../lib/logger.js";

interface LoggedRequest { method: string; url: string }

describe("what the server logs for a request", () => {
  const streamOf = logger as unknown as Record<symbol, unknown>;
  const lines: string[] = [];
  let app: Express;
  let realStream: unknown;

  before(() => {
    realStream = streamOf[pino.symbols.streamSym];
    streamOf[pino.symbols.streamSym] = { write: (line: string) => { lines.push(line); return true; } };
    app = createApp();
  });
  after(() => { streamOf[pino.symbols.streamSym] = realStream; });

  /** Send it, and return the request as the log holds it, with the whole line. */
  async function logged(send: Test): Promise<{ req: LoggedRequest; line: string }> {
    lines.length = 0;
    await send;
    for (let i = 0; i < 200; i++) {
      const line = lines.find((l) => l.includes('"req":'));
      if (line) return { req: (JSON.parse(line) as { req: LoggedRequest }).req, line };
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("the request was never logged");
  }

  // The logger is mounted ahead of the body parsers and serialises the request as it arrives, so today no
  // body is logged at all. The serializer filters one too, for the day that order changes; either way
  // nothing from a body may appear.
  it("writes nothing sensitive from a body, parsed or raw, in any line", async () => {
    const { req } = await logged(request(app).post("/api/log-scrub-test").send({
      password: "s3cr3t", email: "raena@example.com", nested: { accessToken: "tok-abc" },
    }));
    assert.equal(req.method, "POST");
    assert.doesNotMatch(lines.join(""), /s3cr3t|raena@example\.com|tok-abc/);

    await logged(request(app).post("/api/stripe/webhook").set("content-type", "application/json").send('{"note":"sensitive webhook payload"}'));
    assert.doesNotMatch(lines.join(""), /sensitive webhook payload/);
  });

  it("filters an address's sensitive values and keeps the others", async () => {
    const { req, line } = await logged(request(app).get("/api/log-scrub-test?token=super-secret&code=oauth-code&email=raena%40example.com&page=2"));
    const query = new URL(req.url, "http://x").searchParams;
    assert.deepEqual([...query].sort(), [["code", "[Filtered]"], ["email", "[Filtered]"], ["page", "2"], ["token", "[Filtered]"]]);
    assert.doesNotMatch(line, /super-secret|oauth-code|raena/);
  });

  it("leaves an address with nothing sensitive as it was", async () => {
    for (const path of ["/api/log-scrub-test", "/api/log-scrub-test?page=2&sort=asc"]) {
      assert.equal((await logged(request(app).get(path))).req.url, path);
    }
  });
});
