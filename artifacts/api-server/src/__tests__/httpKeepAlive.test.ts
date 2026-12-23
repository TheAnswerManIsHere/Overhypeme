import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { keepIdleConnectionsOpen } from "../lib/httpKeepAlive.js";
import { attachShutdownHandlers } from "../shutdown.js";

/** One request over a connection that is then left open and idle. */
function requestAndIdle(port: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    http.get({ port, host: "127.0.0.1", agent: new http.Agent({ keepAlive: true }) }, (res) => {
      res.resume();
      res.once("end", () => resolve(res.headers["keep-alive"] as string | undefined));
    }).once("error", reject);
  });
}

describe("idle connections to the API (#2200)", () => {
  it("stay open longer than the load balancer in front keeps one, and still close at once on shutdown", async () => {
    const server = http.createServer((_req, res) => res.end("ok"));
    keepIdleConnectionsOpen(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const exits: number[] = [];
    const serverClosed = new Promise<void>((r) => server.once("close", () => r()));
    const shutdown = attachShutdownHandlers(server, { gracePeriodMs: 5_000, exit: (code) => exits.push(code) });

    assert.equal(await requestAndIdle((server.address() as AddressInfo).port), "timeout=620");

    shutdown("SIGTERM");
    await serverClosed;
    assert.deepEqual(exits, [0]);
  });
});
