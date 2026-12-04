import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { scrubObject, scrubUrl, SENSITIVE_KEY_PATTERNS } from "../index.js";

describe("SENSITIVE_KEY_PATTERNS", () => {
  it("exports an array of RegExp", () => {
    assert.ok(Array.isArray(SENSITIVE_KEY_PATTERNS));
    assert.ok(SENSITIVE_KEY_PATTERNS.every((p) => p instanceof RegExp));
  });
});

describe("personal text in a page address", () => {
  it("filters a share link's name and pronouns and a search's words, keeping the rest", () => {
    const out = new URL(scrubUrl("https://overhype.me/facts/12?displayName=Raena&pronouns=she%2Fher&ref=x"));
    assert.equal(out.searchParams.get("displayName"), "[Filtered]");
    assert.equal(out.searchParams.get("pronouns"), "[Filtered]");
    assert.equal(out.searchParams.get("ref"), "x");
    assert.equal(scrubUrl("/search?q=Raena", "https://overhype.me"), "/search?q=%5BFiltered%5D");
  });

  it("filters the same keys in a logged object", () => {
    const result = scrubObject({ displayName: "Raena", pronouns: "she/her", q: "Raena", name: "kept" }) as Record<string, unknown>;
    assert.equal(result.displayName, "[Filtered]");
    assert.equal(result.pronouns, "[Filtered]");
    assert.equal(result.q, "[Filtered]");
    assert.equal(result.name, "kept");
  });
});

describe("scrubObject", () => {
  it("redacts password fields", () => {
    const result = scrubObject({ password: "s3cr3t", name: "raena" }) as Record<string, unknown>;
    assert.equal(result.password, "[Filtered]");
    assert.equal(result.name, "raena");
  });

  it("redacts token fields", () => {
    const result = scrubObject({ accessToken: "abc123", id: 1 }) as Record<string, unknown>;
    assert.equal(result.accessToken, "[Filtered]");
    assert.equal(result.id, 1);
  });

  it("redacts sid fields", () => {
    const result = scrubObject({ sid: "session-value", id: 1 }) as Record<string, unknown>;
    assert.equal(result.sid, "[Filtered]");
    assert.equal(result.id, 1);
  });

  it("redacts email fields", () => {
    const result = scrubObject({ userEmail: "raena@example.com" }) as Record<string, unknown>;
    assert.equal(result.userEmail, "[Filtered]");
  });

  it("redacts nested sensitive keys", () => {
    const result = scrubObject({
      user: { password: "hunter2", role: "admin" },
    }) as { user: Record<string, unknown> };
    assert.equal(result.user.password, "[Filtered]");
    assert.equal(result.user.role, "admin");
  });

  it("passes through non-sensitive keys unchanged", () => {
    const result = scrubObject({ username: "david", score: 42 }) as Record<string, unknown>;
    assert.equal(result.username, "david");
    assert.equal(result.score, 42);
  });

  it("handles arrays at top level", () => {
    const result = scrubObject([{ token: "t" }, { name: "x" }]) as Array<Record<string, unknown>>;
    assert.equal(result[0].token, "[Filtered]");
    assert.equal(result[1].name, "x");
  });

  it("handles null and primitives gracefully", () => {
    assert.equal(scrubObject(null), null);
    assert.equal(scrubObject(42), 42);
    assert.equal(scrubObject("hello"), "hello");
  });

  it("stops recursing beyond depth 6", () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: { secret: "x" } } } } } } } };
    const result = scrubObject(deep) as Record<string, unknown>;
    assert.ok(result.a !== null);
  });
});

describe("scrubUrl", () => {
  it("drops the fragment, where a link may carry a credential (a Seed invite's #t=)", () => {
    const token = "a".repeat(64);
    assert.equal(scrubUrl(`https://overhype.me/invite#t=${token}`), "https://overhype.me/invite");
    assert.equal(scrubUrl(`/invite#t=${token}`, "https://overhype.me"), "/invite");
    assert.equal(scrubUrl(`/search?q=Raena#t=${token}`, "https://overhype.me"), "/search?q=%5BFiltered%5D");
    assert.equal(scrubUrl("/facts/12#comments", "https://overhype.me"), "/facts/12");
    assert.equal(scrubUrl("/facts/12", "https://overhype.me"), "/facts/12", "a URL with nothing to drop is returned as it was");
  });

  it("redacts sensitive query params in absolute URLs", () => {
    const result = scrubUrl("https://example.com/path?token=abc&name=david");
    assert.ok(result.includes("token=%5BFiltered%5D"));
    assert.ok(result.includes("name=david"));
  });

  it("redacts sensitive query params in relative URLs", () => {
    const result = scrubUrl("/api/login?password=hunter2&redirect=/home");
    assert.ok(result.startsWith("/api/login"));
    assert.ok(result.includes("password=%5BFiltered%5D"));
    assert.ok(result.includes("redirect=%2Fhome"));
  });

  it("returns the original URL unchanged when no sensitive params", () => {
    const url = "https://example.com/search?sort=new&page=2";
    assert.equal(scrubUrl(url), url);
  });

  it("returns the original string if the URL cannot be parsed", () => {
    const bad = "not a valid url ://";
    assert.equal(scrubUrl(bad), bad);
  });

  it("accepts a custom base for relative URLs", () => {
    const result = scrubUrl("/path?apiKey=secret", "https://myapp.example.com");
    assert.ok(result.includes("apiKey=%5BFiltered%5D"));
  });
});
