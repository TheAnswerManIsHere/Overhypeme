/**
 * Guard: every field that asks a person for a password has an eye button that
 * shows what they are typing (David, 2026-12-22; docs/ai-context/decisions.md).
 *
 * @purpose Fails when a password field in the app's source has no show/hide control of its own: the field's type must switch on a flag, and the same flag must drive a "Show password" button in that file. New fields get both by using `<PasswordInput>`.
 * @subsystem accounts-auth
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Vitest runs with the package root as cwd.
const SRC = join(process.cwd(), "src");

/** The password fields in a source text with no eye of their own, as `line: type attribute`. */
function fieldsWithoutEye(source: string): string[] {
  const missing: string[] = [];
  for (const match of source.matchAll(/\btype=(?:"password"|'password'|\{[^{}]*["'`]password["'`][^{}]*\})/g)) {
    const flag = match[0].match(/^type=\{\s*(\w+)\s*\?\s*"text"\s*:\s*"password"\s*\}$/)?.[1];
    const eye = flag && new RegExp(`aria-label=\\{\\s*${flag}\\s*\\?\\s*"Hide password"\\s*:\\s*"Show password"\\s*\\}`);
    if (!eye || !eye.test(source)) missing.push(`${source.slice(0, match.index).split("\n").length}: ${match[0]}`);
  }
  return missing;
}

describe("every password field has an eye button", () => {
  it("in every screen and component", () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
    const sources = files.map((f) => ({ file: relative(process.cwd(), join(SRC, f)), source: readFileSync(join(SRC, f), "utf8") }));
    // The scan still sees the fields it exists for.
    expect(sources.some(({ source }) => /type=\{\w+ \? "text" : "password"\}/.test(source))).toBe(true);
    const missing = sources.flatMap(({ file, source }) => fieldsWithoutEye(source).map((f) => `${file}:${f}`));
    expect(missing, "Use <PasswordInput> from components/ui/PasswordInput").toEqual([]);
  });

  it("catches a field with no eye, and one whose eye belongs to another field", () => {
    const eye = (flag: string) => `<button aria-label={${flag} ? "Hide password" : "Show password"} />`;
    const field = (flag: string) => `<input type={${flag} ? "text" : "password"} />`;
    expect(fieldsWithoutEye(`<Input type="password" />`)).toHaveLength(1);
    expect(fieldsWithoutEye(`<Input type={"password"} />`)).toHaveLength(1);
    expect(fieldsWithoutEye(field("a"))).toHaveLength(1);
    expect(fieldsWithoutEye(field("a") + eye("a") + field("b"))).toHaveLength(1);
    expect(fieldsWithoutEye(field("a") + eye("a"))).toEqual([]);
  });
});
