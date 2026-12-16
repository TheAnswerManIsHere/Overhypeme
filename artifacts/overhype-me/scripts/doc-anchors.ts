/**
 * Anchored names: every name help tells a reader to find on a screen is checked
 * against the control that renders it there, so a rename fails its pull request
 * (#1933, Phase 1b; docs/plans/PLAN_DOCS_STAY_CURRENT.md, *Anchors* and *How a
 * name is checked*).
 *
 * `docs/doc-coverage/anchors.json` holds one entry per INSTRUCTION — a bold (or a
 * classified plain-text name) at a given document, `##` section and occurrence —
 * never per wording alone: two **Top** controls on one page are two entries.
 * Each entry is one of:
 *
 *   name        { screen, render, channel, count, testid?, prop? }
 *               `screen` is an address the app router answers (`/facts/:id`
 *               names a `:id` route parameter); `render` is the shipped source
 *               file holding the control on that screen; `channel` is the part
 *               of the control the reader sees the wording in:
 *                 text         a JSX element's children (innermost match);
 *                 placeholder  the `placeholder` attribute;
 *                 label        the `aria-label` or `title` attribute;
 *                 prop         a caller-supplied value: the attribute `prop.name`
 *                              on `<prop.component>` at this call site.
 *               Each use's COMPLETE resolved wording is compared, after case
 *               and whitespace normalisation, with the instruction's words; a
 *               match in another channel never counts. `count` is the number of
 *               matching uses in the file; a change fails. With `testid`, a use
 *               must sit inside the element carrying that `data-testid`. With
 *               `parts`, a value the control receives as a prop is resolved at
 *               the call site each part names (`Filter ${listName}` reads
 *               "Filter these facts" through the Facts page's `listName`).
 *   asserted    { screen, test }
 *               a control whose wording static inspection cannot reach (an
 *               icon-only button). `test` is a focused test that renders the
 *               control through the screen's route component and names the
 *               wording; the check verifies both.
 *   path        { steps }
 *               a route through the console written as one bold, "Admin →
 *               Billing → Check against Stripe": its steps, joined by " → ",
 *               are its words, and each step is a name checked as above, or
 *               words naming no single control, with a one-word reason.
 *   not-a-name  { reason }  emphasis, a term or structure; one word.
 *
 * Wording is resolved with the repository's own TypeScript compiler: literals,
 * templates, concatenation, conditionals (each branch a possible wording),
 * `&&`, identifiers through imports and re-exports to their definitions, object
 * properties, and — where nothing else reaches — a string-literal type, which
 * covers `as const` lists mapped into JSX. No React is evaluated: wording the
 * compiler cannot pin is unresolvable, and the instruction needs an `asserted`
 * entry.
 *
 * Reachability from the screen's route component to `render` follows static and
 * dynamic imports and re-exports. It is supporting evidence that the file belongs
 * to that screen; the binding is the wording in the declared channel.
 */

import ts from "typescript";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { toString as mdastToString } from "mdast-util-to-string";
import { parseMarkdown } from "./help-markdown";

// ── The manifest ─────────────────────────────────────────────────────────────

export type Channel = "text" | "placeholder" | "label" | "prop";

interface EntryKey { doc: string; section: string; text: string; occurrence?: number; plain?: boolean }
export interface NameSpec { screen: string; render: string; channel: Channel; count: number; testid?: string; prop?: { component: string; name: string }; parts?: Part[] }
/** One step of a path: a name checked like any other, or words that name no single control (`Admin`), with a one-word reason. */
export type Step = { text: string } & (NameSpec | { reason: string });
export type Entry = EntryKey & (
  | ({ kind: "name" } & NameSpec)
  | { kind: "asserted"; screen: string; test: string }
  | { kind: "path"; steps: Step[] }
  | { kind: "not-a-name"; reason: string }
);
/** A caller-supplied value: the prop `prop` of `<component>` as the call site in `render` passes it. */
export interface Part { render: string; component: string; prop: string }
export interface Manifest { entries: Entry[] }

// ── Instructions in the documents ────────────────────────────────────────────

export interface Instruction { doc: string; section: string; text: string; occurrence: number; line: number; plain: boolean }

/** Stands for a number-typed value (a count) inside resolved wording. */
export const COUNT = "\u0000";

/**
 * Case, whitespace and quote styles never distinguish a name, nor do quotation
 * marks around it or a full stop or colon ending it; neither does a count
 * shown beside it: "Community 12" and "Liked Facts (3)" are the controls
 * help calls **Community** and **Liked Facts**. Only a number-typed value is a
 * count; any other unresolved part still makes the wording unresolvable.
 */
export const normalise = (s: string) =>
  s.replace(/\(\s*\u0000\s*\)|[·•]\s*\u0000|\u0000/g, " ").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ").trim()
    // A name quoted, or run into its sentence ("2. **Triage.** The cheap first pass"), is still the name.
    .replace(/^"(.*)"$/, "$1").replace(/[.:]$/, "").trim().toLowerCase();

const keyOf = (k: { doc: string; section: string; text: string; occurrence?: number; plain?: boolean }) =>
  `${k.doc} § ${k.section} § ${k.plain ? "plain:" : ""}${normalise(k.text)} § ${k.occurrence ?? 1}`;

/** The generator-owned chapter footer, exempt by its exact form. */
const isChapterFooter = (text: string) => text === "Next:";

/**
 * Every bold in one document, with its `##` section (`_intro` before the first)
 * and its occurrence among same-worded bolds in that section. Parsed with the
 * help generators' own markdown stack, so a bold spanning lines counts.
 * Plain-text names the manifest classifies are located too, by occurrence of
 * their exact words anywhere in the section's text — inside a bold too, so a
 * control quoted within a bolded statement ("Send by email" sends a link …)
 * is checked while the statement itself is not a name.
 */
export function instructionsOf(doc: string, src: string, plainNames: string[] = []): Instruction[] {
  const tree = parseMarkdown(src) as { children: unknown[] };
  const out: Instruction[] = [];
  const seen = new Map<string, number>();
  let section = "_intro";
  let sectionPlain = "";
  const flushPlain = () => {
    for (const name of plainNames) {
      let at = 0, n = 0;
      const hay = normalise(sectionPlain), needle = normalise(name);
      while ((at = hay.indexOf(needle, at)) !== -1) { n++; at += needle.length; }
      for (let i = 1; i <= n; i++) out.push({ doc, section, text: name, occurrence: i, line: 0, plain: true });
    }
    sectionPlain = "";
  };
  const walk = (node: any, inStrong: boolean) => {
    if (node.type === "heading" && node.depth === 2) { flushPlain(); section = mdastToString(node); seen.clear(); return; }
    if (node.type === "strong") {
      const text = mdastToString(node).replace(/\s+/g, " ").trim();
      sectionPlain += ` ${text}`;
      if (!isChapterFooter(text)) {
        const k = normalise(text);
        const occurrence = (seen.get(k) ?? 0) + 1;
        seen.set(k, occurrence);
        out.push({ doc, section, text, occurrence, line: node.position?.start?.line ?? 0, plain: false });
      }
      return;
    }
    if (node.type === "text" || node.type === "inlineCode") sectionPlain += ` ${node.value}`;
    for (const c of node.children ?? []) walk(c, inStrong);
  };
  for (const c of tree.children) walk(c, false);
  flushPlain();
  return out;
}

// ── The app: routes and the import graph ─────────────────────────────────────

export interface AppLayout {
  /** The directory `@/` resolves to: the app's shipped source. */
  srcDir: string;
  /** The router module. */
  appFile: string;
  /** Compiler options; a fixture passes none and gets the defaults below. */
  tsconfig?: string;
}

interface RouteDef { matches: (path: string) => boolean; component: string | null; pattern: string }

export class AppModel {
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  private readonly files: string[];
  private routesCache?: RouteDef[];
  private importsCache = new Map<string, string[]>();
  /** Props resolved at a named call site while one entry is checked. */
  bindings: { file: string; component: string; prop: string }[] = [];

  constructor(readonly layout: AppLayout) {
    this.files = listSource(layout.srcDir);
    let options: ts.CompilerOptions = {
      jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
      moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, noEmit: true,
      resolveJsonModule: true, skipLibCheck: true, baseUrl: dirname(layout.srcDir), paths: { "@/*": [`${relative(dirname(layout.srcDir), layout.srcDir)}/*`] },
    };
    if (layout.tsconfig) {
      const parsed = ts.getParsedCommandLineOfConfigFile(layout.tsconfig, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
      if (parsed) options = { ...parsed.options, noEmit: true, skipLibCheck: true };
    }
    // Project references are left out on purpose: workspace packages then resolve
    // through their package.json exports to their source, where the literals live.
    this.program = ts.createProgram({ rootNames: this.files, options });
    this.checker = this.program.getTypeChecker();
  }

  sourceFile(file: string): ts.SourceFile | undefined {
    return this.program.getSourceFile(file);
  }

  /** The `<Route>`s of the router, in `<Switch>` order. */
  routes(): RouteDef[] {
    if (this.routesCache) return this.routesCache;
    const sf = this.sourceFile(this.layout.appFile);
    if (!sf) throw new Error(`router ${this.layout.appFile} is not in the program`);
    const out: RouteDef[] = [];
    const visit = (n: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(sf) === "Route") {
        let path: ts.Expression | undefined, comp: ts.Expression | undefined;
        for (const a of n.attributes.properties) {
          if (!ts.isJsxAttribute(a) || !a.initializer) continue;
          const v = ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer;
          if (a.name.getText(sf) === "path") path = v;
          if (a.name.getText(sf) === "component") comp = v;
        }
        const component = comp && ts.isIdentifier(comp) ? this.moduleOfComponent(comp) : null;
        if (!path) out.push({ matches: () => true, component, pattern: "(fallback)" });
        else if (ts.isStringLiteral(path)) out.push({ matches: pathMatcher(path.text), component, pattern: path.text });
        else if (ts.isRegularExpressionLiteral(path)) {
          const m = /^\/(.*)\/([a-z]*)$/s.exec(path.text)!;
          const re = new RegExp(m[1], m[2]);
          out.push({ matches: (p) => re.test(p), component, pattern: path.text });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return (this.routesCache = out);
  }

  /** The route an address resolves to, first match wins as in `<Switch>`. */
  routeFor(screen: string): RouteDef | undefined {
    return this.routes().find((r) => r.matches(screen));
  }

  /** The module file a route's component identifier comes from: a static import or `lazy(() => import(...))`. */
  private moduleOfComponent(id: ts.Identifier): string | null {
    let sym = this.checker.getSymbolAtLocation(id);
    if (!sym) return null;
    const decl = sym.declarations?.[0];
    if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
      let found: string | null = null;
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
          found = this.resolveModule(n.arguments[0].text, decl.getSourceFile().fileName);
        }
        if (!found) ts.forEachChild(n, visit);
      };
      visit(decl.initializer);
      if (found) return found;
    }
    if (sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
    const target = sym.declarations?.[0];
    return target ? target.getSourceFile().fileName : null;
  }

  /** Resolve a module specifier from a file to a file under the app's source, or null for a package. */
  resolveModule(spec: string, from: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = join(this.layout.srcDir, spec.slice(2));
    else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
    else return null;
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
      if (existsSync(cand) && statSync(cand).isFile()) return cand;
    }
    return null;
  }

  /** A file's imports, re-exports and dynamic imports within the app's source. */
  importsOf(file: string): string[] {
    const cached = this.importsCache.get(file);
    if (cached) return cached;
    const sf = this.sourceFile(file)
      ?? (existsSync(file) ? ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) : undefined);
    const out: string[] = [];
    if (sf) {
      const visit = (n: ts.Node) => {
        let spec: string | undefined;
        if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) spec = n.moduleSpecifier.text;
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) spec = n.arguments[0].text;
        if (spec) { const r = this.resolveModule(spec, file); if (r) out.push(r); }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    this.importsCache.set(file, out);
    return out;
  }

  /** Whether `to` is reachable from `from` through imports. */
  reaches(from: string, to: string): boolean {
    const seen = new Set<string>([from]);
    const queue = [from];
    while (queue.length) {
      const f = queue.shift()!;
      if (f === to) return true;
      for (const n of this.importsOf(f)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    return false;
  }

  // ── Wording resolution ─────────────────────────────────────────────────────

  /** Every wording an expression can produce, or null when the compiler cannot pin it. */
  resolve(expr: ts.Expression, depth = 0): string[] | null {
    if (depth > 24) return null;
    const r = (e: ts.Expression) => this.resolve(e, depth + 1);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
    if (ts.isNumericLiteral(expr)) return [expr.text];
    // React renders null and undefined as nothing: `heading: null` beside named headings.
    if (expr.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(expr) && expr.text === "undefined")) return [""];
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isNonNullExpression(expr) || ts.isTypeAssertionExpression(expr)) return r(expr.expression);
    if (ts.isTemplateExpression(expr)) {
      let acc: string[] | null = [expr.head.text];
      for (const span of expr.templateSpans) acc = product(acc, r(span.expression), [span.literal.text]);
      return acc;
    }
    if (ts.isBinaryExpression(expr)) {
      if (expr.operatorToken.kind === ts.SyntaxKind.PlusToken) return product(r(expr.left), r(expr.right));
      if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { const v = r(expr.right); return v && [...v, ""]; }
      if (expr.operatorToken.kind === ts.SyntaxKind.BarBarToken || expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return union(r(expr.left), r(expr.right));
    }
    if (ts.isConditionalExpression(expr)) return union(r(expr.whenTrue), r(expr.whenFalse));
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
      const viaDecl = this.resolveSymbol(expr, depth);
      if (viaDecl) return viaDecl;
    }
    // A call to a module function whose every return the compiler can pin: each return is a possible wording.
    if (ts.isCallExpression(expr) && (ts.isIdentifier(expr.expression) || ts.isPropertyAccessExpression(expr.expression))) {
      const fn = this.declarationOf(expr.expression);
      const returns = fn && functionReturns(fn);
      if (returns) {
        let acc: string[] | null = [];
        for (const ret of returns) acc = union(acc, r(ret));
        if (acc) return acc;
      }
    }
    return this.literalType(expr) ?? this.countType(expr);
  }

  /** A non-literal number (a count): resolvable only as the count marker. */
  private countType(expr: ts.Expression): string[] | null {
    const t = this.checker.getTypeAtLocation(expr);
    return t.flags & ts.TypeFlags.Number ? [COUNT] : null;
  }

  private resolveSymbol(expr: ts.Expression, depth: number): string[] | null {
    // A property is read structurally from the object(s) its receiver can be;
    // its symbol alone would name one array element's property for all of them.
    if (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
      // A key the compiler can only narrow to a set (`WORDS[action]`) reads every one of them.
      const names = this.propertyNames(expr, depth);
      const objs = names === null ? null : this.objectsOf(expr.expression, depth + 1);
      if (!objs) return null;
      let acc: string[] | null = [];
      for (const o of objs) for (const name of names!) acc = union(acc, this.propertyValue(o, name, depth + 1));
      return acc;
    }
    const decl = this.declarationOf(expr as ts.Identifier);
    if (!decl) return null;
    if (ts.isVariableDeclaration(decl) && decl.initializer && (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return this.resolve(decl.initializer, depth + 1);
    if (ts.isShorthandPropertyAssignment(decl) || ts.isPropertyAssignment(decl)) return null;
    if (ts.isEnumMember(decl) && decl.initializer) return this.resolve(decl.initializer, depth + 1);
    if (ts.isParameter(decl) && ts.isIdentifier(decl.name)) {
      const items = this.callbackItems(decl, depth + 1);
      if (!items) return null;
      let acc: string[] | null = [];
      for (const it of items) acc = union(acc, this.resolve(it, depth + 1));
      return acc;
    }
    const bound = this.boundProp(decl, depth);
    if (bound) return bound;
    if (ts.isBindingElement(decl) && ts.isArrayBindingPattern(decl.parent)) return this.tupleElement(decl, depth + 1);
    if (ts.isBindingElement(decl)) {
      const objs = this.objectsOfBindingParent(decl, depth + 1);
      const key = (decl.propertyName ?? decl.name).getText();
      if (!objs) return null;
      let acc: string[] | null = [];
      for (const o of objs) acc = union(acc, this.propertyValue(o, key, depth + 1));
      return acc;
    }
    return null;
  }

  /** A component's prop (destructured, or `props.x`) bound by the entry to its call site: every value passed there. */
  private boundProp(decl: ts.Declaration, depth: number): string[] | null {
    if (!ts.isBindingElement(decl) || !this.bindings.length) return null;
    const name = (decl.propertyName ?? decl.name).getText();
    const b = this.bindings.find((x) => x.prop === name);
    const sf = b && this.sourceFile(b.file);
    if (!b || !sf) return null;
    let acc: string[] | null = [];
    let found = false;
    const visit = (n: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(sf) === b.component) {
        for (const a of n.attributes.properties) {
          if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== b.prop || !a.initializer) continue;
          const v = ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer;
          found = true;
          acc = v ? union(acc, this.resolve(v as ts.Expression, depth + 1)) : null;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return found ? acc : null;
  }

  private declarationOf(id: ts.Node): ts.Declaration | undefined {
    let sym = this.checker.getSymbolAtLocation(id);
    for (let i = 0; sym && sym.flags & ts.SymbolFlags.Alias && i < 16; i++) sym = this.checker.getAliasedSymbol(sym);
    return sym?.valueDeclaration ?? sym?.declarations?.[0];
  }

  private propertyNames(expr: ts.PropertyAccessExpression | ts.ElementAccessExpression, depth: number): string[] | null {
    if (ts.isPropertyAccessExpression(expr)) return [expr.name.text];
    const k = this.resolve(expr.argumentExpression, depth + 1);
    return k && k.length ? k : null;
  }


  /** The value of one property across an object literal, or null when it is computed, spread or absent. */
  private propertyValue(o: ts.ObjectLiteralExpression, name: string, depth: number): string[] | null {
    for (const p of o.properties) {
      if (ts.isPropertyAssignment(p) && p.name.getText().replace(/^["']|["']$/g, "") === name) return this.resolve(p.initializer, depth + 1);
      if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return this.resolve(p.name, depth + 1);
    }
    return null;
  }

  /** Every object literal an expression can be: a const object, a property of one, or an element of a mapped array. */
  private objectsOf(e: ts.Expression, depth: number): ts.ObjectLiteralExpression[] | null {
    if (depth > 24) return null;
    e = strip(e);
    if (ts.isObjectLiteralExpression(e)) return [e];
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const names = this.propertyNames(e, depth);
      const outer = names === null ? null : this.objectsOf(e.expression, depth + 1);
      if (!outer) return null;
      const out: ts.ObjectLiteralExpression[] = [];
      for (const o of outer) for (const name of names!) {
        const p = o.properties.find((q) => ts.isPropertyAssignment(q) && q.name.getText().replace(/^["']|["']$/g, "") === name) as ts.PropertyAssignment | undefined;
        const inner = p && this.objectsOf(p.initializer, depth + 1);
        if (!inner) return null;
        out.push(...inner);
      }
      return out;
    }
    if (ts.isCallExpression(e)) {
      // `list.find(…)`: one of the list's elements.
      if (ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "find") {
        const items = this.arrayElements(e.expression.expression, depth + 1);
        if (!items) return null;
        const out: ts.ObjectLiteralExpression[] = [];
        for (const it of items) { const o = this.objectsOf(it, depth + 1); if (!o) return null; out.push(...o); }
        return out;
      }
      // A call to a module function whose every return is an object it can name.
      const fn = this.declarationOf(e.expression);
      const body = fn && functionReturns(fn);
      if (!body) return null;
      const out: ts.ObjectLiteralExpression[] = [];
      for (const r of body) { const o = this.objectsOf(r, depth + 1); if (!o) return null; out.push(...o); }
      return out;
    }
    if (!ts.isIdentifier(e)) return null;
    const decl = this.declarationOf(e);
    if (!decl) return null;
    if (ts.isVariableDeclaration(decl) && decl.initializer && (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return this.objectsOf(decl.initializer, depth + 1);
    if (ts.isParameter(decl)) return this.elementsOfCallbackArray(decl, depth + 1);
    return null;
  }

  /** `list.map(([key, label]) => …)` over a const list of array literals: the element at the binding's position in each. */
  private tupleElement(b: ts.BindingElement, depth: number): string[] | null {
    const pattern = b.parent as ts.ArrayBindingPattern;
    const index = pattern.elements.indexOf(b);
    if (!ts.isParameter(pattern.parent)) return null;
    const items = this.callbackItems(pattern.parent, depth);
    if (!items) return null;
    let acc: string[] | null = [];
    for (const it of items) {
      const t = strip(it);
      if (!ts.isArrayLiteralExpression(t) || t.elements.some(ts.isSpreadElement)) return null;
      const el = t.elements[index];
      if (!el) return null;
      acc = union(acc, this.resolve(el, depth + 1));
    }
    return acc;
  }

  private objectsOfBindingParent(b: ts.BindingElement, depth: number): ts.ObjectLiteralExpression[] | null {
    const pattern = b.parent;
    if (!ts.isObjectBindingPattern(pattern)) return null;
    const holder = pattern.parent;
    if (ts.isParameter(holder)) return this.elementsOfCallbackArray(holder, depth);
    if (ts.isVariableDeclaration(holder) && holder.initializer && (ts.getCombinedNodeFlags(holder) & ts.NodeFlags.Const)) return this.objectsOf(holder.initializer, depth);
    return null;
  }

  /** The first parameter of a callback given to `list.map(…)` (or a sibling iterator): the list's elements. */
  private callbackItems(param: ts.ParameterDeclaration, depth: number): ts.Expression[] | null {
    const fn = param.parent;
    if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || fn.parameters[0] !== param) return null;
    const call = fn.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== fn || !ts.isPropertyAccessExpression(call.expression)) return null;
    if (!["map", "flatMap", "forEach", "filter", "find", "some", "every"].includes(call.expression.name.text)) return null;
    return this.arrayElements(call.expression.expression, depth + 1);
  }

  private elementsOfCallbackArray(param: ts.ParameterDeclaration, depth: number): ts.ObjectLiteralExpression[] | null {
    const items = this.callbackItems(param, depth);
    if (!items) return null;
    const out: ts.ObjectLiteralExpression[] = [];
    for (const it of items) { const o = this.objectsOf(it, depth + 1); if (!o) return null; out.push(...o); }
    return out;
  }

  /** The elements of a const array literal, through `.filter(…)` and `.slice(…)` (a superset is still every possible wording). */
  private arrayElements(e: ts.Expression, depth: number): ts.Expression[] | null {
    if (depth > 24) return null;
    e = strip(e);
    if (ts.isArrayLiteralExpression(e)) return e.elements.some(ts.isSpreadElement) ? null : [...e.elements];
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && ["filter", "slice"].includes(e.expression.name.text)) return this.arrayElements(e.expression.expression, depth + 1);
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      if (ts.isPropertyAccessExpression(e)) {
        const objs = this.objectsOf(e.expression, depth + 1);
        if (!objs) return null;
        const out: ts.Expression[] = [];
        for (const o of objs) {
          const p = o.properties.find((q) => ts.isPropertyAssignment(q) && q.name.getText() === e.name.text) as ts.PropertyAssignment | undefined;
          const els = p && this.arrayElements(p.initializer, depth + 1);
          if (!els) return null;
          out.push(...els);
        }
        return out;
      }
      const decl = this.declarationOf(e);
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer && (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return this.arrayElements(decl.initializer, depth + 1);
    }
    return null;
  }

  /** A string- or number-literal type, or a union of them: what `as const` data mapped into JSX resolves to. */
  private literalType(expr: ts.Expression): string[] | null {
    const t = this.checker.getTypeAtLocation(expr);
    const parts = t.isUnion() ? t.types : [t];
    const out: string[] = [];
    for (const p of parts) {
      if (p.isStringLiteral()) out.push(p.value);
      else if (p.isNumberLiteral()) out.push(String(p.value));
      else return null;
    }
    return out.length ? out : null;
  }

  /** The text a JSX child list renders, as every possible wording; null when any part is unresolvable. */
  childrenText(children: ts.NodeArray<ts.JsxChild>): string[] | null {
    let acc: string[] | null = [""];
    for (const c of children) {
      let part: string[] | null;
      if (ts.isJsxText(c)) part = [jsxTextValue(c.text)];
      else if (ts.isJsxExpression(c)) part = c.expression ? this.resolveChild(c.expression) : [""];
      else if (ts.isJsxElement(c)) part = this.childrenText(c.children);
      else if (ts.isJsxFragment(c)) part = this.childrenText(c.children);
      else part = [""]; // a self-closing element (an icon) renders no words
      acc = product(acc, part);
      if (!acc) return null;
    }
    return acc;
  }

  /** A `{…}` child: JSX inside it contributes its text; anything else resolves as a value. */
  private resolveChild(e: ts.Expression): string[] | null {
    if (ts.isJsxElement(e) || ts.isJsxFragment(e)) return this.childrenText(e.children);
    if (ts.isJsxSelfClosingElement(e)) return [""];
    if (ts.isConditionalExpression(e)) return union(this.resolveChild(e.whenTrue), this.resolveChild(e.whenFalse));
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { const v = this.resolveChild(e.right); return v && [...v, ""]; }
    if (ts.isParenthesizedExpression(e)) return this.resolveChild(e.expression);
    // `const content = (<>…</>)` rendered as `{content}`: the JSX it holds.
    if (ts.isIdentifier(e)) {
      const init = this.constJsx(e);
      if (init) return this.resolveChild(init);
    }
    return this.resolve(e);
  }

  /** The JSX a `const` identifier holds, if that is what it holds. */
  constJsx(id: ts.Identifier): ts.JsxElement | ts.JsxFragment | ts.JsxSelfClosingElement | null {
    const decl = this.declarationOf(id);
    const init = decl && ts.isVariableDeclaration(decl) && (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) && decl.initializer ? strip(decl.initializer) : null;
    return init && (ts.isJsxElement(init) || ts.isJsxFragment(init) || ts.isJsxSelfClosingElement(init)) ? init : null;
  }
}

/** The expressions a function can return, when every path is a plain `return <expr>` (or an arrow's expression body). */
function functionReturns(decl: ts.Declaration): ts.Expression[] | null {
  let fn: ts.Node | undefined = decl;
  if (ts.isVariableDeclaration(decl)) fn = decl.initializer && strip(decl.initializer);
  if (!fn || !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || !fn.body) return null;
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: ts.Expression[] = [];
  let bad = false;
  const visit = (n: ts.Node) => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) { if (n.expression) out.push(n.expression); else bad = true; }
    ts.forEachChild(n, visit);
  };
  fn.body.statements.forEach(visit);
  return bad || !out.length ? null : out;
}

function strip(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
  return e;
}

/** JSX text as React renders it: lines trimmed, whitespace-only lines dropped, the rest joined by a space. */
function jsxTextValue(raw: string): string {
  if (!raw.includes("\n")) return raw;
  return raw.split("\n").map((l, i, a) => {
    let s = l.replace(/\t/g, " ");
    if (i > 0) s = s.replace(/^ +/, "");
    if (i < a.length - 1) s = s.replace(/ +$/, "");
    return s;
  }).filter((s) => s !== "").join(" ");
}

const LIMIT = 256;
function product(...parts: (string[] | null)[]): string[] | null {
  let acc = [""];
  for (const p of parts) {
    if (!p) return null;
    const next: string[] = [];
    for (const a of acc) for (const b of p) next.push(a + b);
    acc = [...new Set(next)];
    if (acc.length > LIMIT) return null;
  }
  return acc;
}
function union(a: string[] | null, b: string[] | null): string[] | null {
  return a && b ? [...new Set([...a, ...b])] : null;
}

/** wouter's path syntax: `:name` a segment, `:name?` an optional one. A `:x` in the screen matches any parameter. */
function pathMatcher(pattern: string): (p: string) => boolean {
  const body = pattern.split("/").filter(Boolean).map((seg) => {
    if (seg.startsWith(":")) return seg.endsWith("?") ? "(?:/[^/]+)?" : "/[^/]+";
    return `/${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
  }).join("");
  const re = new RegExp(`^${body || "/"}/?$`);
  return (p) => re.test(p);
}

function listSource(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) { if (name !== "node_modules" && name !== "generated") walk(p); }
      else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

export const isTestFile = (f: string) => /\.(test|spec)\.[jt]sx?$/.test(f) || /(^|\/)(__tests__|e2e)\//.test(f);

// ── Uses of a wording in a channel ───────────────────────────────────────────

export interface Use { line: number; values: string[] }

/**
 * The uses in a file whose complete resolved wording, in the given channel,
 * can equal `wording`; plus whether any candidate in the channel was
 * unresolvable (reported, so the author knows an `asserted` entry is the way).
 */
export function usesIn(model: AppModel, file: string, channel: Channel, wording: string, opts: { testid?: string; prop?: { component: string; name: string }; parts?: { file: string; component: string; prop: string }[] } = {}): { uses: Use[]; unresolved: number } {
  model.bindings = opts.parts ?? [];
  try { return usesInFile(model, file, channel, wording, opts); } finally { model.bindings = []; }
}

function usesInFile(model: AppModel, file: string, channel: Channel, wording: string, opts: { testid?: string; prop?: { component: string; name: string } }): { uses: Use[]; unresolved: number } {
  const sf = model.sourceFile(file);
  if (!sf) return { uses: [], unresolved: 0 };
  const want = normalise(wording);
  const uses: Use[] = [];
  let unresolved = 0;
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const hit = (vals: string[] | null) => !!vals && vals.some((v) => normalise(v) === want);

  /** The attribute's value expression, by name. */
  const attr = (el: ts.JsxOpeningLikeElement, name: string): ts.Expression | "missing" | undefined => {
    for (const a of el.attributes.properties) {
      if (ts.isJsxAttribute(a) && a.name.getText(sf) === name) {
        if (!a.initializer) return undefined;
        return ts.isJsxExpression(a.initializer) ? (a.initializer.expression ?? undefined) : a.initializer;
      }
    }
    return "missing";
  };
  const insideTestId = (n: ts.Node): boolean => {
    if (!opts.testid) return true;
    for (let p: ts.Node | undefined = n; p; p = p.parent) {
      const el = ts.isJsxElement(p) ? p.openingElement : ts.isJsxSelfClosingElement(p) ? p : undefined;
      if (!el) continue;
      const v = attr(el, "data-testid");
      if (v && v !== "missing" && model.resolve(v)?.includes(opts.testid)) return true;
    }
    return false;
  };

  const visit = (n: ts.Node) => {
    if (channel === "text" && ts.isJsxElement(n)) {
      const vals = model.childrenText(n.children);
      if (vals === null) {
        if (n.children.some((c) => ts.isJsxText(c) && normalise(c.text).length)) unresolved++;
      } else if (hit(vals)) {
        // Innermost only: a wrapper whose text is the same words is not a second use.
        const inner = n.children.some((c) => ts.isJsxElement(c) && hit(model.childrenText(c.children)))
          || n.children.some((c) => ts.isJsxExpression(c) && c.expression && containsMatchingElement(model, c.expression, hit));
        if (!inner && insideTestId(n)) uses.push({ line: line(n), values: vals });
      }
    }
    if ((channel === "placeholder" || channel === "label" || channel === "prop") && (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n))) {
      // `title` is the HTML attribute only on an HTML element; on a component it is a prop like any other.
      const intrinsic = /^[a-z]/.test(n.tagName.getText(sf));
      const names = channel === "placeholder" ? ["placeholder"] : channel === "label" ? (intrinsic ? ["aria-label", "title"] : ["aria-label"]) : [opts.prop?.name ?? ""];
      const tagOk = channel !== "prop" || n.tagName.getText(sf) === opts.prop?.component;
      if (tagOk) {
        for (const name of names) {
          const v = attr(n, name);
          if (v === "missing" || v === undefined) continue;
          const vals = model.resolve(v);
          if (vals === null) unresolved++;
          else if (hit(vals) && insideTestId(n)) uses.push({ line: line(n), values: vals });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { uses, unresolved };
}

function containsMatchingElement(model: AppModel, e: ts.Expression, hit: (v: string[] | null) => boolean): boolean {
  let found = false;
  const followed = new Set<ts.Node>();
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isJsxElement(n) && hit(model.childrenText(n.children))) { found = true; return; }
    // `{tagsButton}`: the element a const holds is inside this one, not a second use of its words.
    if (ts.isIdentifier(n)) {
      const init = model.constJsx(n);
      if (init && !followed.has(init)) { followed.add(init); visit(init); }
    }
    ts.forEachChild(n, visit);
  };
  visit(e);
  return found;
}

// ── The check ────────────────────────────────────────────────────────────────

export interface Problem { where: string; message: string }

export interface CheckInput {
  model: AppModel;
  /** Documents keyed by their path as entries name them, e.g. `help/facts.md`. */
  docs: Map<string, string>;
  manifest: Manifest;
  /** Resolves a repository-relative path named in an entry. */
  repoRoot: string;
}

const where = (e: { doc: string; section: string; text: string; occurrence?: number }) =>
  `${e.doc} § "${e.section}" — **${e.text}**${(e.occurrence ?? 1) > 1 ? ` (occurrence ${e.occurrence})` : ""}`;

export function checkAnchors({ model, docs, manifest, repoRoot }: CheckInput): Problem[] {
  const problems: Problem[] = [];
  const say = (e: Parameters<typeof where>[0], message: string) => problems.push({ where: where(e), message });

  const plainByDoc = new Map<string, string[]>();
  for (const e of manifest.entries) if (e.plain) plainByDoc.set(e.doc, [...new Set([...(plainByDoc.get(e.doc) ?? []), e.text])]);
  const instructions = [...docs].flatMap(([doc, src]) => instructionsOf(doc, src, plainByDoc.get(doc) ?? []));
  const byKey = new Map(instructions.map((i) => [keyOf(i), i]));
  const entries = new Map<string, Entry>();
  for (const e of manifest.entries) {
    const k = keyOf(e);
    if (entries.has(k)) say(e, "has two entries; an instruction has exactly one");
    entries.set(k, e);
  }

  for (const i of instructions) {
    if (!entries.has(keyOf(i))) problems.push({ where: `${where(i)} (line ${i.line})`, message: "has no entry in docs/doc-coverage/anchors.json: classify it as a name, an asserted control or not-a-name" });
  }

  for (const [k, e] of entries) {
    if (!docs.has(e.doc)) { say(e, `names a document that is not checked: ${e.doc}`); continue; }
    if (!byKey.has(k)) { say(e, "is no longer in its document: remove the entry, or move it with the instruction"); continue; }
    if (e.kind === "not-a-name") {
      if (!e.reason || /\s/.test(e.reason.trim())) say(e, "a not-a-name entry gives a one-word reason");
      continue;
    }
    if (e.kind === "asserted") {
      const route = model.routeFor(e.screen);
      if (!route || !route.component) { say(e, `screen ${e.screen} is not a page the app router renders`); continue; }
      const test = resolve(repoRoot, e.test);
      if (!existsSync(test)) { say(e, `asserted by ${e.test}, which does not exist`); continue; }
      if (!isTestFile(test)) { say(e, `asserted by ${e.test}, which is not a test file`); continue; }
      const body = readFileSync(test, "utf8");
      if (!normalise(body).includes(normalise(e.text))) say(e, `${e.test} no longer names "${e.text}"`);
      if (!model.reaches(test, route.component) && !importsReach(model, test, route.component)) {
        say(e, `${e.test} does not render the control through ${e.screen}'s page (${relative(repoRoot, route.component)}); an isolated component test cannot assert a screen`);
      }
      continue;
    }

    if (e.kind === "path") {
      if (!e.steps?.length || normalise(e.steps.map((st) => st.text).join(" → ")) !== normalise(e.text)) {
        say(e, "a path entry's steps, joined by \" → \", are its words");
        continue;
      }
      for (const st of e.steps) {
        if ("reason" in st) { if (!st.reason || /\s/.test(st.reason.trim())) say(e, `step "${st.text}" gives a one-word reason`); continue; }
        checkName(model, repoRoot, st.text, st, (m) => say(e, `step "${st.text}": ${m}`));
      }
      continue;
    }
    checkName(model, repoRoot, e.text, e, (m) => say(e, m));
  }
  return problems;
}

/** One name: its render file belongs to its screen, and the uses of its words in the declared channel are as many as recorded. */
function checkName(model: AppModel, repoRoot: string, words: string, e: NameSpec, say: (message: string) => void): void {
  const route = model.routeFor(e.screen);
  if (!route || !route.component) { say(`screen ${e.screen} is not a page the app router renders`); return; }
  const render = resolve(repoRoot, e.render);
  if (!existsSync(render)) { say(`render file ${e.render} does not exist`); return; }
  if (isTestFile(render)) { say(`render file ${e.render} is a test, not the shipped screen`); return; }
  if (!render.startsWith(model.layout.srcDir + "/")) { say(`render file ${e.render} is outside the app's shipped source`); return; }
  if (!model.reaches(route.component, render)) { say(`${e.render} is not reachable from ${e.screen}'s page (${relative(repoRoot, route.component)}): the screen no longer renders it`); return; }
  if (e.channel === "prop" && !e.prop) { say("a prop-channel entry names its component and prop"); return; }
  const parts: { file: string; component: string; prop: string }[] = [];
  for (const p of e.parts ?? []) {
    const f = resolve(repoRoot, p.render);
    if (!existsSync(f) || isTestFile(f) || !model.reaches(route.component, f)) { say(`part ${p.render} (${p.component}.${p.prop}) is missing, a test, or not reachable from ${e.screen}'s page`); return; }
    parts.push({ file: f, component: p.component, prop: p.prop });
  }
  const { uses, unresolved } = usesIn(model, render, e.channel, words, { testid: e.testid, prop: e.prop, parts });
  if (uses.length !== e.count) {
    const hint = uses.length === 0 && unresolved
      ? ` ${unresolved} candidate(s) in that channel could not be resolved statically: use an \`asserted\` entry`
      : "";
    say(`expected ${e.count} use(s) of "${words}" in ${e.render} (${e.channel}${e.testid ? `, inside data-testid="${e.testid}"` : ""}), found ${uses.length}${uses.length ? ` at line(s) ${uses.map((u) => u.line).join(", ")}` : ""}.${hint} Update help if the screen changed, or the entry after checking the screen`);
  }
}

/** A test may render the page through a helper; static imports of the test are followed like any module. */
function importsReach(model: AppModel, from: string, to: string): boolean {
  return model.importsOf(from).some((f) => model.reaches(f, to));
}

/** Every markdown document in a directory, keyed by `<prefix>/<name>`. */
export function readDocs(dir: string, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(dir).sort()) {
    if (name.endsWith(".md")) out.set(`${prefix}/${name}`, readFileSync(join(dir, name), "utf8"));
  }
  return out;
}
