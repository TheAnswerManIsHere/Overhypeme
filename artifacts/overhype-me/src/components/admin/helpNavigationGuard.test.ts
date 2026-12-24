import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(__dirname, "..", "..");
const HELP_PAGE = join(SRC, "pages", "admin", "help.tsx");

/**
 * A guard, because a promise failed three times.
 *
 * Every in-app help navigation must go through `navigateToHelp`. That was
 * established once and then missed on three separate call sites in succession
 * — search results, then ChapterNav, then NotFound — each caught by review
 * rather than by anything mechanical. Per this repo's rule that a discipline
 * broken twice becomes a check rather than another undertaking, this is the
 * check.
 *
 * A second navigation path fails SILENTLY: the address bar updates while the
 * page does not move, because wouter neither re-renders on a hash-only change
 * nor emits a native `hashchange`. Nothing throws, no test fails, and the
 * chapter simply sits there.
 *
 * WHY THE AST AND NOT A REGEX. The first version of this guard counted
 * `setLocation(` occurrences and asserted the count was 1. That is defeated by
 * renaming — `const [, navigate] = useLocation()` introduces a second, fully
 * functional navigation path that the counter cannot see, and the guard then
 * certifies the exact regression it exists to prevent. Worse, its
 * guards-the-guard assertion passed on the mere PRESENCE of the token, so it
 * stayed green either way. The setter is found here by following the
 * `useLocation()` destructuring to whatever name it actually binds, so the
 * check holds under any spelling.
 */

const source = readFileSync(HELP_PAGE, "utf8");
const NAVIGATOR = "navigateToHelp";

/** `history.pushState` / `history.replaceState`, however the object is reached. */
function isHistoryMutation(n: ts.Node): n is ts.CallExpression {
  return (
    ts.isCallExpression(n) &&
    ts.isPropertyAccessExpression(n.expression) &&
    (n.expression.name.text === "pushState" || n.expression.name.text === "replaceState")
  );
}

/**
 * Everything the guard knows about a version of the help page. The page itself
 * and the broken copies below go through this one function, so a hole opened in
 * it turns the broken copies' tests red. (They used to run a second copy of the
 * analysis, which stayed green whatever happened to the real one.)
 */
function analyse(text: string) {
  const sf = ts.createSourceFile(HELP_PAGE, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const nodes: ts.Node[] = [];
  (function walk(node: ts.Node) {
    nodes.push(node);
    node.forEachChild(walk);
  })(sf);
  const where = (n: ts.Node) =>
    `line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.getText(sf).slice(0, 90)}`;

  // The declaration of `navigateToHelp`, whose span is the sanctioned region.
  const navigator = nodes.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === NAVIGATOR);
  if (!navigator) throw new Error(`${NAVIGATOR} not found in help.tsx`);
  const inNavigator = (n: ts.Node) => n.getStart(sf) >= navigator.getStart(sf) && n.getEnd() <= navigator.getEnd();

  // Local names for wouter's `useLocation`, resolved through the IMPORT.
  // Matching the literal callee name was the same mistake one level up from the
  // rename hole: `import { useLocation as useHelpLocation } from "wouter"` gives
  // a fully functional hook the analysis cannot see, while the unaliased binding
  // elsewhere keeps the setter list non-empty and every assertion green.
  const hooks: string[] = [];
  for (const n of nodes) {
    if (!ts.isImportDeclaration(n)) continue;
    if (!ts.isStringLiteral(n.moduleSpecifier) || n.moduleSpecifier.text !== "wouter") continue;
    const bindings = n.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const spec of bindings.elements) {
      // `propertyName` is set only when aliased: `{ useLocation as x }` gives
      // propertyName=useLocation, name=x. Unaliased, the name IS the export.
      if ((spec.propertyName ?? spec.name).text === "useLocation") hooks.push(spec.name.text);
    }
  }

  // Names bound to wouter's navigate function, however they are spelled.
  // `const [location, setLocation] = useLocation()` binds at index 1; so does
  // `const [, navigate] = useLocation()`.
  const setters: string[] = [];
  for (const n of nodes) {
    if (!ts.isVariableDeclaration(n) || !n.initializer || !ts.isCallExpression(n.initializer)) continue;
    const callee = n.initializer.expression;
    if (!ts.isIdentifier(callee) || !hooks.includes(callee.text)) continue;
    // A non-destructuring binding (`const loc = useLocation()`) would hide the
    // setter behind `loc[1]`, so it is rejected outright.
    if (!ts.isArrayBindingPattern(n.name)) {
      throw new Error(`wouter's useLocation() must be array-destructured so its setter is named — got: ${where(n)}`);
    }
    const el = n.name.elements[1];
    if (el && ts.isBindingElement(el) && ts.isIdentifier(el.name)) setters.push(el.name.text);
  }

  const isSetterCall = (n: ts.Node) =>
    ts.isCallExpression(n) && ts.isIdentifier(n.expression) && setters.includes(n.expression.text);

  /** A reference to the setter that could let something else navigate. */
  function isEscape(n: ts.Node): boolean {
    if (!ts.isIdentifier(n) || !setters.includes(n.text)) return false;
    const parent = n.parent;
    if (ts.isBindingElement(parent)) return false; // the binding itself
    // A hook dependency array names the value; it cannot call it. Narrowed
    // to the dependency position of a React hook rather than "any array",
    // so `const handlers = [setLocation]` is still an escape.
    if (
      ts.isArrayLiteralExpression(parent) &&
      ts.isCallExpression(parent.parent) &&
      ts.isIdentifier(parent.parent.expression) &&
      /^use(Callback|Effect|Memo|LayoutEffect)$/.test(parent.parent.expression.text) &&
      parent.parent.arguments[parent.parent.arguments.length - 1] === parent
    ) {
      return false;
    }
    // The one legitimate reference outside the function is passing it IN.
    return !(
      ts.isCallExpression(parent) &&
      ts.isIdentifier(parent.expression) &&
      parent.expression.text === NAVIGATOR &&
      parent.arguments.includes(n)
    );
  }

  // `<Link>` and `<Redirect>` navigate without ever touching the setter.
  const banned = new Set(["Link", "Redirect"]);
  const isWouterComponent = (n: ts.Node) =>
    ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName) && banned.has(n.tagName.text)) ||
    (ts.isImportSpecifier(n) && banned.has(n.name.text));

  const outside = nodes.filter((n) => !inNavigator(n));
  const inside = nodes.filter(inNavigator);
  return {
    hooks,
    setters: [...new Set(setters)],
    strayCalls: outside.filter(isSetterCall).map(where),
    escapes: outside.filter(isEscape).map(where),
    strayHistory: outside.filter(isHistoryMutation).map(where),
    components: nodes.filter(isWouterComponent).map(where),
    navigatorCalls: inside.filter(isSetterCall).length,
    navigatorHistory: inside.filter(isHistoryMutation).length,
  };
}

const page = analyse(source);

describe("help navigation stays consolidated", () => {
  it("binds wouter's navigate function under a name the guard can follow", () => {
    // Guards everything below: with no setter found, every assertion that
    // follows would pass vacuously.
    expect(page.setters.length, "no useLocation() setter binding found in help.tsx").toBeGreaterThan(0);
  });

  it("calls the router's navigate function only inside navigateToHelp", () => {
    expect(page.strayCalls, `navigation outside ${NAVIGATOR} skips the fragment handling that hash-only changes require`).toEqual([]);
  });

  it("never lets the navigate function escape to another caller", () => {
    // A call is not the only way to navigate: handing the setter to a helper
    // moves the navigation there, where none of the fragment handling applies.
    expect(page.escapes, `router setter referenced outside ${NAVIGATOR}`).toEqual([]);
  });

  it("mutates history only inside navigateToHelp", () => {
    // pushState/replaceState decide whether Back returns the reader to the
    // previous section or drops them out of Help entirely — a distinction one
    // stray call elsewhere silently reverses.
    expect(page.strayHistory, `history mutation outside ${NAVIGATOR}`).toEqual([]);
  });

  it("renders no wouter navigation component", () => {
    expect(page.components, `wouter navigation component bypasses ${NAVIGATOR}`).toEqual([]);
  });

  it("actually finds the calls it is guarding (guards the assertions above)", () => {
    expect(page.navigatorCalls, `${NAVIGATOR} should call the router setter`).toBeGreaterThan(0);
    expect(page.navigatorHistory, `${NAVIGATOR} should manage history directly`).toBeGreaterThan(0);
  });
});

/**
 * PROVES THE GUARD FIRES. Emptiness assertions are exactly the kind that rot
 * into vacuous truth, and an earlier version of this guard did: it went green
 * while a rename walked straight past it. So break each invariant on a COPY of
 * the source and require the analysis to object.
 */
describe("the navigation guard detects a bypass", () => {
  const ANCHOR = "const bodyRef = useRef<HTMLDivElement>(null);";
  /** The page with replacements made, each of which must apply. */
  function broken(...edits: [string, string][]) {
    return edits.reduce((text, [from, to]) => {
      expect(text, `not in help.tsx, so this fixture is stale: ${from}`).toContain(from);
      return text.replace(from, to);
    }, source);
  }
  const adding = (line: string): [string, string] => [ANCHOR, `${ANCHOR}\n  ${line}`];

  it("sees a stray call through the setter's real name", () => {
    const a = analyse(broken(adding("const bypass = () => setLocation('/admin/help/3-moderation');")));
    expect(a.strayCalls).toHaveLength(1);
  });

  it("sees a stray call when the setter is RENAMED — the hole in the old guard", () => {
    const a = analyse(broken(
      ["const [, setLocation] = useLocation();", "const [, navigate] = useLocation();"],
      adding("const bypass = () => navigate('/admin/help/3-moderation');"),
    ));
    expect(a.setters, "the guard must follow the binding, not the spelling").toContain("navigate");
    expect(a.strayCalls).toHaveLength(1);
  });

  it("sees a stray call through an ALIASED hook import — the hole one level up", () => {
    const a = analyse(broken(
      ['import { useLocation, useRoute } from "wouter";', 'import { useLocation, useLocation as useHelpLocation, useRoute } from "wouter";'],
      adding("const [, jump] = useHelpLocation();\n  const bypass = () => jump('/admin/help/3-moderation');"),
    ));
    expect(a.hooks, "the guard must resolve the hook through its import").toContain("useHelpLocation");
    expect(a.strayCalls).toHaveLength(1);
  });

  it("sees the setter handed to something else", () => {
    expect(analyse(broken(adding("const handlers = [setLocation];"))).escapes).toHaveLength(1);
  });

  it("sees a stray history mutation", () => {
    const a = analyse(broken(adding("const bypass = () => window.history.pushState({}, '', '/x');")));
    expect(a.strayHistory).toHaveLength(1);
  });

  it("sees a wouter link", () => {
    expect(analyse(broken(adding("const bypass = <Link href='/x' />;"))).components).toHaveLength(1);
  });

  it("refuses a setter it cannot name", () => {
    expect(() => analyse(broken(adding("const loc = useLocation();")))).toThrow(/array-destructured/);
  });
});
