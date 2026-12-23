// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The dev site's address answers the open internet, so a dev server may hand
 * out what its app loads and nothing else in the workspace. Each config boots
 * a real server here and is asked over HTTP, so a Vite upgrade that changes
 * how it reads `server.fs` fails this too.
 */
const REPO = path.resolve(import.meta.dirname, "../../..");
const APPS = [
  {
    name: "overhype-me",
    loads: ["src/main.tsx", "../../lib/redact/src/index.ts", "../../lib/api-zod/src/index.ts"],
  },
  { name: "mockup-sandbox", loads: ["src/main.tsx"] },
];
// How a file can be asked for: as it is, and through Vite's own import queries.
const QUERIES = ["", "?raw", "?import&raw", "?url", "?inline"];

describe.each(APPS)("the $name dev server's files", ({ name, loads }) => {
  const app = path.join(REPO, "artifacts", name);
  // A stand-in for a private folder an install leaves in the workspace.
  const dotFolder = path.join(REPO, `.dev-server-files-test-${name}`);
  // Its own dependency cache, never the one a running dev server is using.
  let cacheDir: string;
  let server: ViteDevServer;
  let origin: string;

  const get = (file: string, query = "") => fetch(`${origin}/@fs${file}${query}`);

  beforeAll(async () => {
    fs.mkdirSync(dotFolder, { recursive: true });
    fs.writeFileSync(path.join(dotFolder, "history.jsonl"), '{"private":true}\n');
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "dev-server-files-"));
    process.env.PORT ??= "5173";
    process.env.BASE_PATH ??= "/";
    server = await createServer({
      root: app,
      configFile: path.join(app, "vite.config.ts"),
      logLevel: "silent",
      cacheDir,
      // No page is rendered, so no dependency is bundled; the scan would only
      // hold up the close.
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: "127.0.0.1", port: 0, strictPort: false },
    });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === "string") throw new Error("the dev server has no port");
    origin = `http://127.0.0.1:${address.port}`;
  }, 60_000);

  afterAll(async () => {
    fs.rmSync(dotFolder, { recursive: true, force: true });
    await server?.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }, 30_000);

  it("serves what the app loads", async () => {
    for (const file of loads) {
      expect((await get(path.resolve(app, file))).status, file).toBe(200);
    }
    // A dependency's real path is under the repository's own node_modules.
    const react = fs.realpathSync(path.join(app, "node_modules/react/package.json"));
    expect((await get(react, "?raw")).status).toBe(200);
  }, 30_000);

  it.each([
    ["a document", "docs/ai-context/product-strategy.md"],
    ["API server source", "artifacts/api-server/src/app.ts"],
    ["the workspace manifest", "package.json"],
    ["an agent's settings folder", ".claude/settings.json"],
    ["a file inside an untracked dot folder", `.dev-server-files-test-${name}/history.jsonl`],
  ])("refuses %s, however it is asked for", async (_what, file) => {
    const full = path.join(REPO, file);
    expect(fs.existsSync(full), `${file} exists, so a refusal means something`).toBe(true);
    for (const query of QUERIES) {
      expect((await get(full, query)).status, `${file}${query}`).toBe(403);
    }
  }, 30_000);
});
