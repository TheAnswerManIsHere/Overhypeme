/**
 * @purpose Serves the production build through the published web server's own handler (server/serve.mjs, enforced CSP) for the enforced-CSP E2E lane, standing in for Replit's path router by sending /api to a local API and recording every CSP report the browser sends.
 * @subsystem security
 *
 * Launch Phase 15, increment 3f. The ordinary E2E stacks run the app under
 * Vite, which sends no Content Security Policy, so a journey that would break
 * under the published site's policy passes there. This server is the
 * published deployment in miniature: the built `dist/public` answered by
 * `createHandler` exactly as production answers it (framing refused, the
 * enforced policy on every HTML page), and `/api/*` forwarded to the API the
 * way Replit's router forwards it, on the same origin.
 *
 * A CSP report addressed to the collector (`/api/csp-report/web` or `/api`)
 * is not forwarded: it is appended as one JSON line to `CSP_REPORT_LOG` and
 * answered 204, so the lane can fail on any violation after the journeys
 * (`assertNoCspReports.mjs`). A blocked resource is otherwise silent unless a
 * journey happens to depend on it; the report is what makes it a failure.
 *
 * Environment: `PORT` (required), `API_PROXY_TARGET` (required, e.g.
 * `http://localhost:8080`), `CSP_REPORT_LOG` (required, a file path),
 * `WEB_PUBLIC_DIR` (default: the app's `dist/public`).
 */
import { request as httpRequest } from "node:http";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler, createSiteServer } from "../../server/serve.mjs";

const REPORT_PATH = /^\/api\/csp-report\/[a-z]+$/;
/** A report body is small; anything bigger is recorded truncated rather than buffered without limit. */
const MAX_REPORT_BYTES = 64 * 1024;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`builtSite: ${name} is required`);
  return value;
}

const port = Number(required("PORT"));
const apiTarget = new URL(required("API_PROXY_TARGET"));
const reportLog = required("CSP_REPORT_LOG");
const root =
  process.env.WEB_PUBLIC_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/public");

const site = createHandler(root, { denyFraming: true });

function recordReport(req, res) {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    if (size < MAX_REPORT_BYTES) chunks.push(chunk);
    size += chunk.length;
  });
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8").slice(0, MAX_REPORT_BYTES);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }
    const pathname = new URL(req.url ?? "/", "http://local").pathname;
    appendFileSync(
      reportLog,
      `${JSON.stringify({ at: new Date().toISOString(), path: pathname, contentType: req.headers["content-type"] ?? null, body })}\n`,
    );
    res.writeHead(204, { "cache-control": "no-store" });
    res.end();
  });
}

function forwardToApi(req, res) {
  const upstream = httpRequest(
    {
      protocol: apiTarget.protocol,
      hostname: apiTarget.hostname,
      port: apiTarget.port,
      method: req.method,
      path: req.url,
      // The Host header is kept, as Vite's proxy keeps it: the API sees the
      // browser's own origin, as it does behind Replit's router.
      headers: req.headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", (err) => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end(`builtSite: the API did not answer (${err.message})`);
  });
  req.pipe(upstream);
}

createSiteServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://local").pathname;
  if (req.method === "POST" && REPORT_PATH.test(pathname)) return recordReport(req, res);
  if (pathname === "/api" || pathname.startsWith("/api/")) return forwardToApi(req, res);
  return site(req, res);
}).listen(port, () => {
  console.log(`[builtSite] ${root} on http://localhost:${port}, /api -> ${apiTarget.origin}, CSP reports -> ${reportLog}`);
});
