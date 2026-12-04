/**
 * @purpose The accessibility guard's coverage construct (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 1): reads every route declaration out of App.tsx's router, plus every standalone page in public/, and says which ones no scan entry covers and which ones it cannot read at all. A route added without a scan entry, or declared in a shape this reader does not know, fails the guard, so coverage never depends on someone remembering a list.
 * @subsystem public-site
 */

/** A declaration this reader understood, by the key a scan entry names it with. */
export interface Declarations {
  /** Every key: a literal path, `pattern:<regex literal>`, a legal page's path, `fallback`, or `public/<file>.html`. */
  keys: string[];
  /** Each declaration the reader could not map to a key, with the text it saw. */
  unmappable: string[];
}

/** Read one JSX attribute value starting at `i` (just after `path=`): a quoted string or a balanced `{…}` expression. */
function readValue(src: string, i: number): { raw: string; end: number } | null {
  if (src[i] === '"') {
    const close = src.indexOf('"', i + 1);
    return close < 0 ? null : { raw: src.slice(i, close + 1), end: close + 1 };
  }
  if (src[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && --depth === 0) return { raw: src.slice(i, j + 1), end: j + 1 };
  }
  return null;
}

/**
 * Every `<Route>` inside the router's one `<Switch>`. A legal route is the
 * `LEGAL_SLUGS.map((slug) => <Route path={`/${slug}`}>…)` shape, expanded
 * over `legalSlugs`; a route with no `path` is the not-found fallback.
 * Anything else is unmappable, and the guard fails on it.
 */
export function routeDeclarations(appSource: string, legalSlugs: readonly string[]): Declarations {
  const keys: string[] = [];
  const unmappable: string[] = [];
  const open = appSource.indexOf("<Switch>");
  const close = appSource.indexOf("</Switch>");
  if (open < 0 || close < 0 || appSource.indexOf("<Switch>", open + 1) >= 0) {
    return { keys, unmappable: ["App.tsx: expected exactly one <Switch> … </Switch> router block"] };
  }
  const body = appSource.slice(open, close);
  const routeTag = /<Route(?=[\s/>])/g;
  for (let m = routeTag.exec(body); m; m = routeTag.exec(body)) {
    const start = m.index + m[0].length;
    // The tag's own attribute text, up to the first `>` outside a `{…}` expression.
    let i = start;
    let pathValue: string | null = null;
    let ended = false;
    while (i < body.length && !ended) {
      if (body.startsWith("path=", i)) {
        const v = readValue(body, i + 5);
        if (!v) { unmappable.push(body.slice(m.index, m.index + 80)); ended = true; pathValue = "\u0000"; break; }
        pathValue = v.raw;
        i = v.end;
        continue;
      }
      if (body[i] === "{") {
        const v = readValue(body, i);
        if (!v) break;
        i = v.end;
        continue;
      }
      if (body[i] === ">") ended = true;
      i++;
    }
    const tagText = body.slice(m.index, i);
    if (pathValue === "\u0000") continue;
    if (pathValue === null) { keys.push("fallback"); continue; }
    if (pathValue.startsWith('"')) { keys.push(pathValue.slice(1, -1)); continue; }
    const expr = pathValue.slice(1, -1).trim();
    const regex = /^\/(.+)\/([a-z]*)$/s.exec(expr);
    if (regex) { keys.push(`pattern:${expr}`); continue; }
    const before = body.slice(Math.max(0, m.index - 160), m.index);
    if (expr === "`/${slug}`" && /LEGAL_SLUGS\.map\(\(slug\)\s*=>\s*\(?\s*$/.test(before)) {
      for (const slug of legalSlugs) keys.push(`/${slug}`);
      continue;
    }
    unmappable.push(tagText.replace(/\s+/g, " ").slice(0, 120));
  }
  return { keys, unmappable };
}

/** The standalone pages served from public/, each by its `public/<file>` key. */
export function publicPageKeys(fileNames: readonly string[]): string[] {
  return fileNames.filter((f) => f.endsWith(".html")).map((f) => `public/${f}`).sort();
}

export interface CoverageReport {
  /** Declarations no scan entry names. */
  uncovered: string[];
  /** Scan entries that name a declaration the router no longer has. */
  orphaned: string[];
  unmappable: string[];
}

export function checkCoverage(declarations: Declarations, entryDeclarations: readonly string[]): CoverageReport {
  const declared = new Set(declarations.keys);
  const named = new Set(entryDeclarations);
  return {
    uncovered: [...declared].filter((k) => !named.has(k)).sort(),
    orphaned: [...named].filter((k) => !declared.has(k)).sort(),
    unmappable: declarations.unmappable,
  };
}
