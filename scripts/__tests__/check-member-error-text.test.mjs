import test from "node:test";
import assert from "node:assert/strict";

import { scanSource, isExcluded, EXCLUDED, ALLOWLIST } from "../check-member-error-text.mjs";

const MEMBER = "artifacts/overhype-me/src/pages/Example.tsx";
const lines = (src) => scanSource(MEMBER, src).map((v) => v.line);

test("a body's error or message read for display is refused, in every habitual spelling", () => {
  assert.deepEqual(lines('setError(data.error ?? "x");'), [1]);
  assert.deepEqual(lines('setError(body?.message);'), [1]);
  assert.deepEqual(lines('return e?.data?.error ?? "x";'), [1]);
  assert.deepEqual(lines('toast({ description: err.error });'), [1]);
  assert.deepEqual(lines('setMsg(json.detail);'), [1]);
  assert.deepEqual(lines('const { message, error } = body as { message?: unknown };'), [1]);
  assert.deepEqual(lines('const { error } = await data;'), [1]);
});

test("an exception's message is refused, cast or not", () => {
  assert.deepEqual(lines('setError(err instanceof Error ? err.message : "x");'), [1]);
  assert.deepEqual(lines('toast({ title: (err as Error).message });'), [1]);
  assert.deepEqual(lines('setError(error.message);'), [1]);
});

test("a stringified exception is refused", () => {
  assert.deepEqual(lines("setError(String(err));"), [1]);
  assert.deepEqual(lines("setError(`Failed: ${e}`);"), [1]);
});

test("native alert, confirm and prompt boxes are refused; a function named confirm is not", () => {
  assert.deepEqual(lines('alert("x");\nif (!window.confirm("y")) return;\nprompt("z");'), [1, 2, 3]);
  assert.deepEqual(lines("async function confirm() {}\nconst c = dialog.confirm;"), []);
});

test("the failure-copy path and unrelated reads pass", () => {
  assert.deepEqual(lines('setError(failureCopy(err, { fallback: "That didn\'t save. Try again." }));'), []);
  assert.deepEqual(lines("const text = status.message;\nconst n = entry.message;"), []);
});

test("a shape named in a comment is not a violation, and line numbers hold", () => {
  assert.deepEqual(lines('// never setError(data.error)\n/* nor err.message */\nsetError(data.error);'), [3]);
});

test("admin paths and the admin-only files are excluded, each with its reason", () => {
  assert.ok(isExcluded("artifacts/overhype-me/src/pages/admin/users.tsx"));
  assert.ok(isExcluded("artifacts/overhype-me/src/components/admin/memberSheet/AccountTab.tsx"));
  assert.ok(isExcluded("artifacts/overhype-me/src/lib/failure-copy.ts"));
  assert.ok(!isExcluded("artifacts/overhype-me/src/pages/Profile.tsx"));
  for (const x of EXCLUDED) assert.ok(x.reason.length > 0, x.path);
  assert.deepEqual(scanSource("artifacts/overhype-me/src/pages/admin/x.tsx", "alert(data.error);"), []);
});

test("an allowlist entry suppresses only its own line, never its whole file", () => {
  const file = "artifacts/overhype-me/src/components/ui/form.tsx";
  assert.ok(ALLOWLIST.some((a) => a.file === file));
  const src = 'const body = error ? String(error?.message ?? "") : children\nsetError(data.error);';
  assert.deepEqual(scanSource(file, src).map((v) => v.line), [2]);
});
