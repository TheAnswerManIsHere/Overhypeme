import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";
import { sentryEsbuildPlugin } from "@sentry/esbuild-plugin";
import { rm, cp } from "node:fs/promises";
import { execFileSync } from "node:child_process";

// Plugins (e.g. 'esbuild-plugin-pino') may use `require` to resolve dependencies
globalThis.require = createRequire(import.meta.url);

const artifactDir = path.dirname(fileURLToPath(import.meta.url));

// The source commit the bundle is built from, its date and its subject (a
// squash merge's subject is the pull request's title), baked into the bundle
// for image provenance (src/lib/codeVersion.ts; plan PLAN_IMAGE_TRACING.md,
// Settled Decision 6). Read from git; where the build has no checkout, the
// platform's commit variable gives the commit alone. Empty means unversioned,
// which codeVersion() reports rather than guesses.
function sourceCommit() {
  try {
    const [commit, at, title] = execFileSync("git", ["log", "-1", "--format=%H%n%cI%n%s"], {
      cwd: artifactDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim().split("\n");
    if (/^[0-9a-f]{40}$/.test(commit ?? "")) return { commit, at: at ?? "", title: title ?? "" };
  } catch {
    // fall through
  }
  const env = process.env.REPLIT_GIT_COMMIT_SHA ?? "";
  return { commit: /^[0-9a-f]{40}$/.test(env) ? env : "", at: "", title: "" };
}

async function buildAll() {
  const distDir = path.resolve(artifactDir, "dist");
  await rm(distDir, { recursive: true, force: true });

  const source = sourceCommit();
  console.log(`[build] source commit: ${source.commit || "none (unversioned)"}`);
  await esbuild({
    entryPoints: [path.resolve(artifactDir, "src/index.ts")],
    define: {
      "process.env.OVERHYPE_SOURCE_COMMIT": JSON.stringify(source.commit),
      "process.env.OVERHYPE_SOURCE_COMMIT_AT": JSON.stringify(source.at),
      "process.env.OVERHYPE_SOURCE_COMMIT_TITLE": JSON.stringify(source.title),
    },
    platform: "node",
    bundle: true,
    format: "esm",
    outdir: distDir,
    outExtension: { ".js": ".mjs" },
    logLevel: "info",
    // Some packages may not be bundleable, so we externalize them, we can add more here as needed.
    // Some of the packages below may not be imported or installed, but we're adding them in case they are in the future.
    // Examples of unbundleable packages:
    // - uses native modules and loads them dynamically (e.g. sharp)
    // - use path traversal to read files (e.g. @google-cloud/secret-manager loads sibling .proto files)
    external: [
      // stripe-replit-sync uses __dirname to locate its own ./migrations folder at
      // runtime. If bundled, __dirname becomes dist/ and it finds the main DB
      // migrations instead. Keeping it external preserves the correct path.
      "stripe-replit-sync",
      "*.node",
      "sharp",
      "onnxruntime-node",
      "better-sqlite3",
      "sqlite3",
      "canvas",
      "@napi-rs/canvas",
      "@napi-rs/canvas-linux-x64-gnu",
      "bcrypt",
      "argon2",
      "fsevents",
      "re2",
      "farmhash",
      "xxhash-addon",
      "bufferutil",
      "utf-8-validate",
      "ssh2",
      "cpu-features",
      "dtrace-provider",
      "isolated-vm",
      "lightningcss",
      "pg-native",
      "oracledb",
      "mongodb-client-encryption",
      "nodemailer",
      "handlebars",
      "knex",
      "typeorm",
      "protobufjs",
      "onnxruntime-node",
      "@tensorflow/*",
      "@prisma/client",
      "@mikro-orm/*",
      "@grpc/*",
      "@swc/*",
      "@aws-sdk/*",
      "@azure/*",
      // Note: @opentelemetry/* is intentionally bundled (not externalized) because
      // @sentry/node depends on it transitively. With pnpm those packages live in
      // the virtual store and aren't reachable from dist/ at runtime — bundling
      // them inlines the JS so the binary is fully self-contained.
      "@google-cloud/*",
      "@google/*",
      "googleapis",
      "firebase-admin",
      "@parcel/watcher",
      "@sentry/profiling-node",
      "@tree-sitter/*",
      "aws-sdk",
      "classic-level",
      "dd-trace",
      "ffi-napi",
      "grpc",
      "hiredis",
      "kerberos",
      "leveldown",
      "miniflare",
      "mysql2",
      "newrelic",
      "odbc",
      "piscina",
      "realm",
      "ref-napi",
      "rocksdb",
      "sass-embedded",
      "sequelize",
      "serialport",
      "snappy",
      "tinypool",
      "usb",
      "workerd",
      "wrangler",
      "zeromq",
      "zeromq-prebuilt",
      "playwright",
      "puppeteer",
      "puppeteer-core",
      "electron",
    ],
    sourcemap: "linked",
    plugins: [
      // pino relies on workers to handle logging, instead of externalizing it we use a plugin to handle it
      esbuildPluginPino({ transports: ["pino-pretty"] }),
      // Upload source maps to Sentry on production builds. Skipped automatically
      // when SENTRY_AUTH_TOKEN is missing (e.g. in dev or contributor builds).
      ...(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT_BACKEND
        ? [sentryEsbuildPlugin({
            authToken: process.env.SENTRY_AUTH_TOKEN,
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT_BACKEND,
            release: {
              name: process.env.REPLIT_DEPLOYMENT_ID ?? process.env.REPLIT_GIT_COMMIT_SHA?.slice(0, 7) ?? (source.commit.slice(0, 7) || "dev"),
            },
            sourcemaps: {
              filesToDeleteAfterUpload: ["./dist/**/*.mjs.map"],
            },
            telemetry: false,
          })]
        : []),
    ],
    // Make sure packages that are cjs only (e.g. express) but are bundled continue to work in our esm output file
    banner: {
      js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';

globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
    `,
    },
  });
}

buildAll()
  .then(async () => {
    const srcAssets = path.resolve(artifactDir, "src/assets");
    const distAssets = path.resolve(artifactDir, "dist/assets");
    await cp(srcAssets, distAssets, { recursive: true });

    // The bundled server resolves asset paths as path.resolve(__dirname, "../assets/…")
    // where __dirname is dist/. That puts the lookup one level above dist/ at
    // artifacts/api-server/assets/ — not inside dist/assets/. Copy assets there
    // too so the bundle finds them at runtime in both dev-server and production.
    const rootAssets = path.resolve(artifactDir, "assets");
    await cp(srcAssets, rootAssets, { recursive: true });

    const dbMigrations = path.resolve(artifactDir, "../../lib/db/migrations");
    const distMigrations = path.resolve(artifactDir, "dist/migrations");
    await cp(dbMigrations, distMigrations, { recursive: true });
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
