/**
 * The selection rule for deploy-selectable doubles (lib/doubleSelection.ts):
 * named explicitly or not at all, an unrecognised value refused everywhere,
 * and any double refused in a production boot — before the server listens.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { doubleSelectionRefusals, selectedBackend, SELECTORS } from "../lib/doubleSelection.js";
import { portForChildProcess } from "./helpers/childProcessPort.js";

const DEV = { NODE_ENV: "development" };
const DOUBLE = { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: "/tmp/storage-double" };

describe("double selection", () => {
  it("uses the real backend when unset, empty, or named", () => {
    for (const value of [undefined, "", "  ", "replit"]) {
      assert.deepEqual(doubleSelectionRefusals({ ...DEV, STORAGE_BACKEND: value }), []);
      assert.equal(selectedBackend("STORAGE_BACKEND", { ...DEV, STORAGE_BACKEND: value }), "replit");
    }
  });

  it("selects the double only when named, and only with its directory", () => {
    assert.equal(selectedBackend("STORAGE_BACKEND", { ...DEV, ...DOUBLE }), "local-double");
    assert.match(doubleSelectionRefusals({ ...DEV, STORAGE_BACKEND: "local-double" }).join(), /STORAGE_DOUBLE_DIR/);
    assert.match(
      doubleSelectionRefusals({ ...DEV, STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: "relative" }).join(),
      /STORAGE_DOUBLE_DIR/,
    );
  });

  it("refuses an unrecognised value everywhere, including outside production", () => {
    for (const value of ["local", "LOCAL-DOUBLE", "gcs", "true"]) {
      assert.match(doubleSelectionRefusals({ ...DEV, STORAGE_BACKEND: value }).join(), /not recognised/);
      assert.throws(() => selectedBackend("STORAGE_BACKEND", { ...DEV, STORAGE_BACKEND: value }), /not recognised/);
    }
  });

  it("refuses every double in a production boot, by either production signal", () => {
    for (const [name, selector] of Object.entries(SELECTORS)) {
      for (const double of selector.doubles) {
        for (const prod of [{ APP_ENVIRONMENT: "production" }, { REPLIT_DEPLOYMENT: "1" }]) {
          const env = { ...DOUBLE, ...prod, [name]: double };
          assert.match(doubleSelectionRefusals(env).join(), /production boot refuses/, `${name}=${double} under ${JSON.stringify(prod)}`);
          assert.throws(() => selectedBackend(name as keyof typeof SELECTORS, env), /production boot refuses/);
        }
      }
    }
  });

  it("keeps an import graph that cannot reach the database before boot checks run", () => {
    const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib");
    // Every module the file can load: static and side-effect imports, re-exports,
    // and dynamic `import()` / `require()` with a literal specifier. A dynamic
    // load with a computed specifier is reported as "<computed>" so it fails too.
    const importsOf = (file: string) => {
      const source = ts.createSourceFile(file, fs.readFileSync(path.join(lib, file), "utf8"), ts.ScriptTarget.ESNext, true);
      const found: string[] = [];
      const specifier = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : "<computed>");
      const visit = (node: ts.Node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
          found.push(specifier(node.moduleSpecifier));
        } else if (ts.isCallExpression(node)) {
          const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
          const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
          if (isDynamicImport || isRequire) found.push(specifier(node.arguments[0]));
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    };
    assert.deepEqual(importsOf("doubleSelection.ts"), ["./env"]);
    assert.deepEqual(importsOf("env.ts"), ["@workspace/app-environment", "@workspace/app-environment"]);
    assert.deepEqual(importsOf("../../../../lib/app-environment/src/index.mjs"), []);
    assert.deepEqual(importsOf("roleChecks.ts"), ["./processRole"]);
    assert.deepEqual(importsOf("processRole.ts"), ["./doubleSelection", "./env"]);
  });

  it("selects the fake Stripe only when named, and refuses it beside any real Stripe credential", () => {
    for (const value of [undefined, "", "stripe"]) {
      assert.equal(selectedBackend("STRIPE_BACKEND", { ...DEV, STRIPE_BACKEND: value }), "stripe");
    }
    assert.equal(selectedBackend("STRIPE_BACKEND", { ...DEV, STRIPE_BACKEND: "fake-double" }), "fake-double");
    for (const name of [
      "STRIPE_SECRET_KEY_TEST",
      "STRIPE_SECRET_KEY_LIVE",
      "STRIPE_PUBLISHABLE_KEY_TEST",
      "STRIPE_PUBLISHABLE_KEY_LIVE",
      "STRIPE_WEBHOOK_SECRET_TEST",
      "STRIPE_WEBHOOK_SECRET_LIVE",
    ]) {
      const env = { ...DEV, STRIPE_BACKEND: "fake-double", [name]: "present" };
      assert.match(doubleSelectionRefusals(env).join(), new RegExp(`${name} is set`), name);
      assert.throws(() => selectedBackend("STRIPE_BACKEND", env), new RegExp(name));
      // The real backend is untouched by credentials, as before.
      assert.deepEqual(doubleSelectionRefusals({ ...DEV, [name]: "present" }), []);
    }
  });

  it("refuses the filesystem root as the storage double's directory", () => {
    for (const dir of ["/", "//", " / "]) {
      assert.match(
        doubleSelectionRefusals({ ...DEV, STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: dir }).join(),
        /must not be the filesystem root/,
        JSON.stringify(dir),
      );
    }
    assert.deepEqual(doubleSelectionRefusals({ ...DEV, ...DOUBLE }), []);
  });

  it("selects the AI double only when named, and needs no credential for it", () => {
    for (const value of [undefined, "", "vendors"]) {
      assert.equal(selectedBackend("AI_BACKEND", { ...DEV, AI_BACKEND: value }), "vendors");
    }
    assert.equal(selectedBackend("AI_BACKEND", { ...DEV, AI_BACKEND: "recorded-double" }), "recorded-double");
    assert.deepEqual(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorded-double" }), []);
    assert.match(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorded" }).join(), /not recognised/);
  });

  it("refuses the recorder without both vendor keys", () => {
    const keys = { FAL_AI_API_KEY: "k", OPENAI_API_KEY: "k" };
    assert.deepEqual(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorder", ...keys }), []);
    assert.deepEqual(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorder", FAL_KEY: "k", OPENAI_API_KEY: "k" }), []);
    assert.match(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorder", OPENAI_API_KEY: "k" }).join(), /FAL_AI_API_KEY/);
    assert.match(doubleSelectionRefusals({ ...DEV, AI_BACKEND: "recorder", FAL_AI_API_KEY: "k" }).join(), /OPENAI_API_KEY/);
  });

  it("allows the real backend in production", () => {
    assert.deepEqual(doubleSelectionRefusals({ NODE_ENV: "production", REPLIT_DEPLOYMENT: "1" }), []);
    assert.deepEqual(doubleSelectionRefusals({ APP_ENVIRONMENT: "production", STORAGE_BACKEND: "replit" }), []);
  });
});

/** Boot the real entrypoint and report how it ended and whether the port ever opened. */
async function boot(env: NodeJS.ProcessEnv): Promise<{ code: number | null; stderr: string; listened: boolean }> {
  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const port = await portForChildProcess();
  const child = spawn(process.execPath, ["--import", "tsx/esm", "src/index.ts"], {
    cwd: apiRoot,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: process.env.DATABASE_URL, PORT: String(port), ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  let listened = false;
  const probe = setInterval(() => {
    const socket = net.connect(port, "127.0.0.1", () => {
      listened = true;
      socket.destroy();
    });
    socket.on("error", () => socket.destroy());
  }, 100);
  const code = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, 45_000);
    child.on("exit", (c) => {
      clearTimeout(timer);
      resolve(c);
    });
  });
  clearInterval(probe);
  return { code, stderr, listened };
}

describe("the server's boot refuses a bad selection before listening", () => {
  const PROD_BOOT = {
    APP_ENVIRONMENT: "production",
    NODE_ENV: "production",
    IP_HASH_SALT: "boot-refusal-test-salt-0123456789abcdef",
    CRON_SECRET: "boot-refusal-test",
  };

  it("exits on a production boot naming the storage double", async () => {
    const result = await boot({ ...PROD_BOOT, ...DOUBLE });
    assert.notEqual(result.code, 0, "the process must exit non-zero, not keep running");
    assert.match(result.stderr, /\[doubles\] refusing to start/);
    assert.match(result.stderr, /STORAGE_BACKEND=local-double names a test double/);
    assert.equal(result.listened, false, "the port must never open");
  });

  it("exits on a production boot naming the fake Stripe", async () => {
    const result = await boot({ ...PROD_BOOT, STRIPE_BACKEND: "fake-double" });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /STRIPE_BACKEND=fake-double names a test double/);
    assert.equal(result.listened, false, "the port must never open");
  });

  it("exits when the fake Stripe is named beside a real Stripe credential", async () => {
    const result = await boot({ NODE_ENV: "development", STRIPE_BACKEND: "fake-double", STRIPE_SECRET_KEY_TEST: "sk_test_leaked" });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /STRIPE_SECRET_KEY_TEST is set, and the fake Stripe driver refuses/);
    assert.equal(result.listened, false, "the port must never open");
  });

  it("exits on a production boot naming the AI double", async () => {
    const result = await boot({ ...PROD_BOOT, AI_BACKEND: "recorded-double" });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /AI_BACKEND=recorded-double names a test double/);
    assert.equal(result.listened, false);
  });

  it("exits on an unrecognised value outside production", async () => {
    const result = await boot({ NODE_ENV: "development", STORAGE_BACKEND: "locl-double" });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /not recognised/);
    assert.equal(result.listened, false);
  });
});
