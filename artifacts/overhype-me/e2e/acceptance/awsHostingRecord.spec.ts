/**
 * Acceptance tests for docs/plans/PLAN_AWS_HOSTING.md (Issue #2386): what the
 * repository says about its own hosting is true. They read files and start
 * nothing. LOCKED once merged: each test maps to one plan item in
 * .agents/acceptance/aws-hosting.json.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, obligation, test } from "./fixture";
import { REPO } from "./awsHostingKit";

const tracked = (...paths: string[]) => execFileSync("git", ["ls-files", "-z", ...paths], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter((f) => f && fs.existsSync(path.join(REPO, f)));
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

test("the Manual's architecture page lists every kind of thing the infrastructure declares, and no other", async () => {
  await obligation("PI-4", async () => {
    const files = tracked("infra").filter((f) => f.endsWith(".tf"));
    expect(files, "the infrastructure is declared").not.toHaveLength(0);
    const code = files.map((f) => read(f).replace(/^\s*(#|\/\/).*$/gm, "")).join("\n");
    const declared = sorted(all(code, /^\s*resource\s+"([a-z0-9_]+)"/gm));
    expect(declared, "it declares something").not.toHaveLength(0);
    // Someone else's module declares things no file here shows.
    const modules = all(code, /^\s*module\s+"[^"]+"\s*\{[^}]*?\bsource\s*=\s*"([^"]+)"/gm);
    expect(modules.filter((m) => !/^\.\.?\//.test(m)), "every module is this repository's own").toEqual([]);

    const page = "docs/manual/13-hosting-architecture.md";
    expect(tracked(page), "the Manual has its page").toEqual([page]);
    const makers = sorted([...declared.map((t) => t.split("_")[0]!), "aws", "cloudflare", "github"]);
    expect(sorted(all(read(page), new RegExp(`\`((?:${makers.join("|")})_[a-z0-9_]+)\``, "g"))), "the page lists exactly those").toEqual(declared);
  });
});

test("every setting the app reads is declared, and nothing is left of Replit's names", async () => {
  await obligation("PI-3", async () => {
    const list = "infra/settings.json";
    expect(tracked(list), "there is a list of settings").toEqual([list]);
    const declared = new Set(Object.keys(JSON.parse(read(list)) as Record<string, unknown>));
    const app = tracked("artifacts/api-server/src", "artifacts/overhype-me/server", "lib").filter((f) => /\.(ts|mts|mjs|js)$/.test(f) && !/(__tests__|\/testing\/|\.test\.)/.test(f));
    const reads = sorted(app.flatMap((f) => all(read(f), /\benv(?:\?)?(?:\.|\[["'])([A-Z][A-Z0-9_]+)\b/g)));
    expect(reads, "the search finds what the app reads").toEqual(expect.arrayContaining(["DATABASE_URL", "SITE_BASE_URL"]));
    expect(reads.filter((s) => !declared.has(s)), "read and not declared").toEqual([]);

    // Its settings, hosts, packages, files and storage address. Prose about the past, applied migrations and locked tests, these included, may name it.
    const names = /REPLIT_|\bREPL_(ID|SLUG|OWNER|IDENTITY|LANGUAGE)|\breplit\.(app|dev|com|nix)\b|@replit\/|replit-auth|127\.0\.0\.1:1106/;
    const searched = tracked().filter((f) => !/^(docs|\.agents|\.claude|lib\/db\/migrations)\/|\.md$|^artifacts\/overhype-me\/e2e\/acceptance\//.test(f) && /\.(ts|tsx|mts|mjs|cjs|js|jsx|json|ya?ml|toml|sh|html|css|nix|tf|sql)$|(^|\/)(\.replit|Dockerfile|\.npmrc|\.env\.example)$/.test(f));
    expect(searched.length, "the search reads the repository").toBeGreaterThan(500);
    expect(searched.filter((f) => names.test(read(f)) || /(^|\/)(\.replit|replit\.nix)$/.test(f)), "files that still use one of Replit's names").toEqual([]);
  });
});
