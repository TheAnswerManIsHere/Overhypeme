/**
 * @purpose How long the API keeps an idle connection open: longer than anything in front of it does, so a request is never sent on a connection the API is closing (Issue #2200).
 * @subsystem operations
 *
 * Node closes an idle connection after five seconds by default. A client that
 * reuses connections can send its next request at that moment, and it is reset
 * instead of answered. Google's load balancer, which fronts the published site,
 * keeps a connection to a server for ten minutes, so ours outlasts that and the
 * side that sends requests is the one that closes. Shutdown is not slowed:
 * shutdown.ts closes idle connections itself. The web server's twin is
 * `artifacts/overhype-me/server/serve.mjs`.
 */
import type { Server } from "node:http";

const KEEP_ALIVE_TIMEOUT_MS = 620_000;

export function keepIdleConnectionsOpen(server: Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
}
