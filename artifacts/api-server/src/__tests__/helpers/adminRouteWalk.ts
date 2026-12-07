/**
 * Lists every route the mounted application serves under `/api/admin`, by
 * walking its router stack (PLAN_PHASE13_ADMIN_CONSOLE.md, increment 6,
 * "Explicit bounds on every admin input": the inventory is the walk, not a
 * grep and not one module).
 *
 * Express 5 keeps no mount path on a layer, so a mount is read by matching:
 * a layer mounted with no path consumes nothing, and the only other mount the
 * walk accepts is one that consumes exactly `/api`. Any other mount throws,
 * so a router mounted somewhere new fails the walk instead of being skipped.
 */
import type { Express } from "express";

export interface WalkedRoute {
  method: string;
  /** Full path as Express sees it, `/api` included, e.g. `/api/admin/facts/:id`. */
  path: string;
  /** The route's own handlers, in the order Express runs them. */
  handlers: Array<(...a: unknown[]) => unknown>;
}

interface Layer {
  slash?: boolean;
  path?: string;
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: Array<{ method?: string; handle: (...a: unknown[]) => unknown }> };
  handle: { stack?: Layer[] } & ((...a: unknown[]) => unknown);
  match(path: string): boolean;
}

const PROBE = "/api/__route_walk_probe__";

function mountPrefix(layer: Layer): string {
  if (layer.slash) return "";
  if (layer.match(PROBE) && layer.path === "/api") return "/api";
  throw new Error("adminRouteWalk: a router is mounted at a path other than / or /api; extend the walk to read it");
}

function walk(stack: Layer[], prefix: string, out: WalkedRoute[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        if (typeof p !== "string") throw new Error(`adminRouteWalk: a non-string route path ${String(p)}; extend the walk`);
        for (const [m, on] of Object.entries(layer.route.methods)) {
          if (!on) continue;
          const handlers = layer.route.stack.filter((l) => !l.method || l.method === m).map((l) => l.handle);
          out.push({ method: m === "_all" ? "ALL" : m.toUpperCase(), path: prefix + p, handlers });
        }
      }
    } else if (Array.isArray(layer.handle?.stack)) {
      walk(layer.handle.stack, prefix + mountPrefix(layer), out);
    }
  }
}

/** Every route under `/api/admin`, deduplicated, in stack order. */
export function adminRoutes(app: Express): WalkedRoute[] {
  const root = (app as unknown as { router: { stack: Layer[] } }).router;
  const out: WalkedRoute[] = [];
  walk(root.stack, "", out);
  const seen = new Set<string>();
  return out.filter((r) => {
    if (!/^\/api\/admin(\/|$)/.test(r.path)) return false;
    const k = `${r.method} ${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
