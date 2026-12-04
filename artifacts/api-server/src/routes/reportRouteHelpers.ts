/**
 * @purpose What the admin report routes share (launch Phase 9): the acting admin's id, a numeric id from the path, an optional recorded note, and running a decision so a refusal answers with its status and reason.
 * @subsystem community
 */
import type { Request, Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middlewares/authMiddleware";
import { ReportActionError } from "../lib/reports/common";

export function adminId(req: Request): string {
  return (req as AuthenticatedRequest).user.id;
}

export function idParam(req: Request): number | null {
  const raw = String(req.params["id"] ?? "");
  return /^\d{1,16}$/.test(raw) ? Number(raw) : null;
}

export async function act(res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    const out = await fn();
    res.json({ ok: true, ...(out && typeof out === "object" ? out : {}) });
  } catch (err) {
    if (err instanceof ReportActionError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
}

export const Note = z.object({ note: z.string().trim().max(2000).optional() });

export const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
