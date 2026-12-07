/**
 * Explicit bounds on every admin input (PLAN_PHASE13_ADMIN_CONSOLE.md,
 * increment 6, "Explicit bounds on every admin input").
 *
 * Every route under `/api/admin` carries `bounded({ params, query, body })`
 * directly after `requireAdmin`, so a request whose path parameters, query or
 * body is out of bounds is refused with 400 before the handler runs: no write,
 * no job enqueued, no paid call. The middleware only validates; the handler
 * still reads `req` exactly as before, so a valid request behaves as it did.
 *
 * What "bounded" means, checked by `unboundedLeaves` (and so by the router-walk
 * test, `adminInputBounds.test.ts`, for every route the mounted app serves):
 *  - every string has a maximum length;
 *  - every number has a minimum and a maximum;
 *  - every list has a maximum size, and its elements are bounded;
 *  - every object is strict, so an unexpected key is refused, not ignored;
 *  - no `any`, `unknown` or open record.
 *
 * A part left out of the spec accepts nothing: no path parameters, no query
 * keys, and an absent or empty body.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";

export interface BoundsSpec {
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
}

export type BoundedHandler = RequestHandler & { readonly boundsSpec: Required<Pick<BoundsSpec, "params" | "query">> & Pick<BoundsSpec, "body"> };

/** The `code` only this middleware sends; the walk test reads it as proof the handler never ran. */
export const OUT_OF_BOUNDS = "admin_input_out_of_bounds";

const NOTHING = z.strictObject({});

function isEmptyBody(body: unknown): boolean {
  if (body === undefined || body === null) return true;
  return typeof body === "object" && !Array.isArray(body) && Object.keys(body as object).length === 0;
}

export function bounded(spec: BoundsSpec = {}): BoundedHandler {
  const params = spec.params ?? NOTHING;
  const query = spec.query ?? NOTHING;
  const body = spec.body;
  const handler = function boundedAdminInput(req: Request, res: Response, next: NextFunction): void {
    const where: string[] = [];
    if (!params.safeParse(req.params ?? {}).success) where.push("params");
    if (!query.safeParse(req.query ?? {}).success) where.push("query");
    if (body ? !body.safeParse(req.body ?? {}).success : !isEmptyBody(req.body)) where.push("body");
    if (where.length > 0) {
      // `error` is what the console shows; `code` and `where` are for callers and tests.
      res.status(400).json({
        error: "Something in this request is too long, too large, or not something this action accepts.",
        code: OUT_OF_BOUNDS,
        where,
      });
      return;
    }
    next();
  };
  return Object.assign(handler, { boundsSpec: { params, query, body } });
}

// ── Shared bounded shapes ────────────────────────────────────────────────────

const PG_INT_MAX = 2_147_483_647;

/** A positive Postgres integer id, as a path or query string. */
export const intId = z.coerce.number().int().min(1).max(PG_INT_MAX);
/** A text id (user ids, slugs, uuids, Stripe ids). */
export const textId = z.string().min(1).max(128);
/** A whole number from a query string, between `min` and `max`. */
export const qInt = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
/** A whole number in a JSON body, between `min` and `max`. */
export const int = (min: number, max: number) => z.number().int().min(min).max(max);
/** A string up to `max` characters. */
export const text = (max: number) => z.string().max(max);
/** A query-string boolean as the console sends it. */
export const qBool = z.enum(["true", "false", "1", "0"]);
/** A page offset for list reads. */
export const qOffset = qInt(0, 1_000_000);
/** Free-text search in a list read. */
export const qSearch = text(200);
/** An ISO date or timestamp string. */
export const isoDate = text(40);
/** `offset` and `limit` as `pageParams` reads them; `max` is the cap passed to it (default 100). */
export const pageQuery = (max = 100) => ({ offset: qOffset.optional(), limit: qInt(1, max).optional() });

// ── The audit the walk test runs ─────────────────────────────────────────────

type Def = { type: string; [k: string]: unknown };
const defOf = (s: unknown): Def => (s as { _zod: { def: Def } })._zod.def;
const checksOf = (d: Def): Array<{ check?: string; maximum?: number }> =>
  ((d.checks as Array<{ _zod: { def: { check?: string; maximum?: number } } }> | undefined) ?? []).map((c) => c._zod.def);

/**
 * The paths inside `schema` that are not bounded, each with the reason.
 * An empty list means every leaf the schema accepts has explicit bounds.
 */
export function unboundedLeaves(schema: z.ZodType, at = "$"): string[] {
  const d = defOf(schema);
  const s = schema as unknown as { maxLength?: number | null; minValue?: number | null; maxValue?: number | null };
  switch (d.type) {
    case "string":
      return s.maxLength != null && Number.isFinite(s.maxLength) ? [] : [`${at}: string without a maximum length`];
    case "number":
      return s.minValue != null && s.maxValue != null && Number.isFinite(s.minValue) && Number.isFinite(s.maxValue)
        ? [] : [`${at}: number without a minimum and a maximum`];
    case "array": {
      const max = checksOf(d).some((c) => c.check === "max_length" && typeof c.maximum === "number");
      return [...(max ? [] : [`${at}: list without a maximum size`]), ...unboundedLeaves(d.element as z.ZodType, `${at}[]`)];
    }
    case "object": {
      const catchall = d.catchall ? defOf(d.catchall).type : undefined;
      const out = catchall === "never" ? [] : [`${at}: object is not strict`];
      for (const [k, v] of Object.entries(d.shape as Record<string, z.ZodType>)) out.push(...unboundedLeaves(v, `${at}.${k}`));
      return out;
    }
    case "optional": case "nullable": case "default": case "prefault": case "readonly": case "nonoptional": case "catch":
      return unboundedLeaves(d.innerType as z.ZodType, at);
    case "pipe":
      return unboundedLeaves(d.in as z.ZodType, at);
    case "union":
      return (d.options as z.ZodType[]).flatMap((o, i) => unboundedLeaves(o, `${at}|${i}`));
    case "intersection":
      return [...unboundedLeaves(d.left as z.ZodType, at), ...unboundedLeaves(d.right as z.ZodType, at)];
    case "enum": case "literal": case "boolean": case "null": case "undefined": case "never":
      return [];
    default:
      return [`${at}: ${d.type} is not a bounded shape`];
  }
}
