/**
 * Unit tests for the Arachnid Shield wrapper.
 *
 * The wrapper is a thin client over the documented Arachnid REST endpoint.
 * Tests inject a fake `fetch`-shaped function and a fake credentials object
 * to exercise the three branches the upload route depends on:
 *
 *   - clean (`is_match=false`)        → outcome `clean`, evidence preserved
 *   - hit   (`is_match=true`)         → outcome `match`,  evidence preserved
 *   - error (network / non-2xx / disabled) → outcome `error` or `disabled`
 *
 * Network is never hit in this file — the fake fetch is the only seam.
 */
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  scanMediaFromBytes,
  scanFaceSource,
  ARACHNID_BASE_URL,
} from "../lib/moderation/arachnid.js";

const FAKE_CREDS = { username: "u", password: "p" };

type FakeFetchInput = string | URL | { url: string };
function makeFakeFetch(responder: (req: { url: string; init: RequestInit }) => Response): typeof fetch {
  return (async (input: FakeFetchInput, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return responder({ url, init: init ?? {} });
  }) as unknown as typeof fetch;
}

describe("moderation/arachnid", () => {
  describe("scanMediaFromBytes", () => {
    it("hits the documented base URL and forwards mime type", async () => {
      let capturedUrl = "";
      let capturedInit: RequestInit = {};
      const fakeFetch = makeFakeFetch(({ url, init }) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response(
          JSON.stringify({
            sha1_base32: "AA",
            sha256_hex: "ab",
            classification: "no-known-match",
            match_type: null,
            size_bytes: 4,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });
      const r = await scanMediaFromBytes(Buffer.from([1, 2, 3, 4]), "image/jpeg", {
        fetchImpl: fakeFetch,
        credentials: FAKE_CREDS,
      });
      assert.equal(r.status, "ok");
      assert.equal(r.status === "ok" && r.data.is_match, false);
      assert.equal(capturedUrl, ARACHNID_BASE_URL);
      assert.equal(capturedInit.method, "POST");
      const headers = capturedInit.headers as Record<string, string>;
      assert.match(headers.Authorization, /^Basic /);
      assert.equal(headers["Content-Type"], "image/jpeg");
    });

    it("flags is_match for csam and harmful-abusive-material", async () => {
      for (const cls of ["csam", "harmful-abusive-material"]) {
        const fake = makeFakeFetch(() => new Response(
          JSON.stringify({ sha1_base32: "AA", sha256_hex: "ab", classification: cls, match_type: "exact" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ));
        const r = await scanMediaFromBytes(Buffer.from([0]), "image/jpeg", { fetchImpl: fake, credentials: FAKE_CREDS });
        assert.equal(r.status, "ok");
        assert.equal(r.status === "ok" && r.data.is_match, true, cls);
        assert.equal(r.status === "ok" && r.data.classification, cls);
      }
    });

    it("returns err on non-2xx HTTP", async () => {
      const fake = makeFakeFetch(() => new Response("nope", { status: 503 }));
      const r = await scanMediaFromBytes(Buffer.from([0]), "image/jpeg", { fetchImpl: fake, credentials: FAKE_CREDS });
      assert.equal(r.status, "err");
      assert.equal(r.status === "err" && /HTTP 503/.test(r.data), true);
    });

    it("returns err on network failure", async () => {
      const fake = makeFakeFetch(() => { throw new Error("boom"); });
      const r = await scanMediaFromBytes(Buffer.from([0]), "image/jpeg", { fetchImpl: fake, credentials: FAKE_CREDS });
      assert.equal(r.status, "err");
      assert.equal(r.status === "err" && r.data, "boom");
    });
  });

  describe("scanFaceSource (high-level)", () => {
    it("hands the route a match as a match and a clean picture as clean, each with what the scan said", async () => {
      const answer = (is_match: boolean) => makeFakeFetch(() => new Response(JSON.stringify({
        classification: is_match ? "csam" : "no-known-match", match_type: is_match ? "exact" : null, sha256_hex: "ab", sha1_base32: "cd", size_bytes: 1,
      }), { status: 200, headers: { "content-type": "application/json" } }));
      const scan = (is_match: boolean) => scanFaceSource({
        bytes: Buffer.from([1]), mimeType: "image/jpeg", scannerOverrides: { credentials: FAKE_CREDS, fetchImpl: answer(is_match) },
      });
      const match = await scan(true);
      assert.equal(match.outcome, "match");
      assert.equal(match.outcome === "match" && match.evidence.classification, "csam");
      const clean = await scan(false);
      assert.equal(clean.outcome, "clean");
      assert.equal(clean.outcome === "clean" && clean.evidence.is_match, false);
    });

    // Production refuses what it cannot scan; elsewhere the scan is skipped.
    // A published deployment is production whatever NODE_ENV says (#700).
    describe("when the scan cannot run", () => {
      const KEYS = ["APP_ENVIRONMENT", "NODE_ENV", "REPLIT_DEPLOYMENT", "ARACHNID_SHIELD_USERNAME", "ARACHNID_SHIELD_PASSWORD"] as const;
      const saved = new Map(KEYS.map((k) => [k, process.env[k]]));
      const setEnv = (key: (typeof KEYS)[number], value: string | undefined) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      };
      afterEach(() => { for (const k of KEYS) setEnv(k, saved.get(k)); });

      const unreachable = makeFakeFetch(() => { throw new Error("ECONNREFUSED"); });
      const scan = (credentials?: typeof FAKE_CREDS) => scanFaceSource({
        bytes: Buffer.from([1]),
        mimeType: "image/jpeg",
        scannerOverrides: { fetchImpl: unreachable, ...(credentials ? { credentials } : {}) },
      });

      for (const [deployment, nodeEnv, expected, environment] of [
        ["1", undefined, "error", undefined],
        ["1", "development", "error", undefined],
        [undefined, "production", "error", "production"],
        [undefined, "production", "disabled", "staging"],
        ["0", "development", "disabled", undefined],
        [undefined, "test", "disabled", undefined],
      ] as const) {
        const where = `REPLIT_DEPLOYMENT ${deployment ?? "unset"}, NODE_ENV ${nodeEnv ?? "unset"}, APP_ENVIRONMENT ${environment ?? "unset"}`;
        it(`is ${expected} with no credentials (${where})`, async () => {
          setEnv("REPLIT_DEPLOYMENT", deployment);
          setEnv("NODE_ENV", nodeEnv);
          setEnv("APP_ENVIRONMENT", environment);
          setEnv("ARACHNID_SHIELD_USERNAME", undefined);
          setEnv("ARACHNID_SHIELD_PASSWORD", undefined);
          assert.equal((await scan()).outcome, expected);
        });
        it(`is ${expected} when the service is unreachable (${where})`, async () => {
          setEnv("REPLIT_DEPLOYMENT", deployment);
          setEnv("NODE_ENV", nodeEnv);
          setEnv("APP_ENVIRONMENT", environment);
          assert.equal((await scan(FAKE_CREDS)).outcome, expected);
        });
      }
    });
  });
});
