/**
 * @purpose Whether Someone Else (an AI picture made from a friend's photo) is available to one request (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1, intent 1 and 2): one server decision from the administrator's switch and the request's country, read by every admission that starts Someone Else work and by the Overhype page, which never computes it. Also the switch itself, saved by an administrator on the Operations page.
 * @subsystem legal-safety
 *
 * The three admissions it guards, each before any outside call or credit: a
 * friend's photo upload (`?purpose=friend`), "Check again" on a friend's
 * photo, and the Someone Else command. A replay of a command already admitted
 * still answers, and an attempt already admitted finishes: the decision is
 * made at admission only.
 *
 * - **The switch** is one `admin_config` row, read fresh on every decision.
 *   A missing row, or a read that fails, is off: the feature is closed unless
 *   an administrator has opened it and the store says so.
 * - **The country** is Cloudflare's `CF-IPCountry` header (an ISO code), which
 *   the edge sets on the published app. Only "US" is admitted: the 50 states
 *   and DC, since the territories have their own codes (Q52: 1). A missing
 *   header is refused on the published app and admitted elsewhere, where no
 *   edge supplies one (development and tests). Deliberately going around the
 *   edge is accepted before Full US launch (decisions.md, 2026-11-19).
 */
import type { Request, Response } from "express";
import { eq, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminConfigTable } from "@workspace/db/schema";
import { getConfigStringStrict } from "../adminConfig";
import { isPublishedDeployment } from "../env";
import { logger } from "../logger";
import { SOMEONE_TICK } from "../photoConfirmationWording";

export const SOMEONE_ELSE_CONFIG_KEY = "someone_else_enabled";

/** The countries Someone Else is offered in: the country code US only (Q52: 1). */
export const SOMEONE_ELSE_COUNTRIES: ReadonlySet<string> = new Set(["US"]);

/** Why Someone Else is unavailable to a request. */
export type SomeoneElseRefusal = "off" | "location";

/** Each refusal's code and the message a member reads; every admission answers with one of these, status 403. */
export const SOMEONE_ELSE_REFUSALS = {
  off: { error: "someone_else_off", message: "Overhyping someone else isn't available right now." },
  location: { error: "someone_else_location", message: "Overhyping someone else is available in the United States only for now" },
} as const satisfies Record<SomeoneElseRefusal, { error: string; message: string }>;

/** Whether an administrator has turned Someone Else on. Read fresh, never cached; missing or unreadable is off. */
export async function isSomeoneElseOn(): Promise<boolean> {
  try {
    return (await getConfigStringStrict(SOMEONE_ELSE_CONFIG_KEY)) === "on";
  } catch (err) {
    logger.warn({ err }, "[someoneElse] the switch could not be read; treating Someone Else as off");
    return false;
  }
}

/** The request's country as the edge reported it, upper-case; null when absent. */
export function countryOf(req: Pick<Request, "get">): string | null {
  return req.get("cf-ipcountry")?.trim().toUpperCase() || null;
}

/** Whether a request from `country` may use Someone Else. Missing: refused on the published app only. */
export function locationAllows(country: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (country === null) return !isPublishedDeployment(env);
  return SOMEONE_ELSE_COUNTRIES.has(country);
}

/** Why Someone Else is unavailable to a request from `country`, or null when it is available. The switch is read first. */
export async function someoneElseRefusal(country: string | null): Promise<SomeoneElseRefusal | null> {
  if (!(await isSomeoneElseOn())) return "off";
  return locationAllows(country) ? null : "location";
}

/** A route's guard: answers 403 with the refusal and returns true when Someone Else is unavailable to `req`. */
export async function refuseSomeoneElse(req: Request, res: Response): Promise<boolean> {
  const reason = await someoneElseRefusal(countryOf(req));
  if (!reason) return false;
  res.status(403).json(SOMEONE_ELSE_REFUSALS[reason]);
  return true;
}

/** What the Overhype page reads: whether to offer Someone Else, and the reason to show when it is the location. */
export interface SomeoneElseAvailability {
  available: boolean;
  /** The tick's words and their version (plan intent 5): the page shows these and sends the version back. */
  tick: { version: string; person: string; pet: string };
  /** Null when available. "off" is never explained to a member; "location" is. */
  reason: SomeoneElseRefusal | null;
  message: string | null;
}

export async function someoneElseAvailability(req: Pick<Request, "get">): Promise<SomeoneElseAvailability> {
  const reason = await someoneElseRefusal(countryOf(req));
  return {
    available: reason === null, reason, message: reason === "location" ? SOMEONE_ELSE_REFUSALS.location.message : null,
    tick: { version: SOMEONE_TICK.version, person: SOMEONE_TICK.person, pet: SOMEONE_TICK.pet },
  };
}

/** The switch as the Operations page shows it: its state and its last change. */
export interface SomeoneElseSwitchState {
  on: boolean;
  savedAt: string | null;
  savedBy: string | null;
}

export async function someoneElseSwitchState(): Promise<SomeoneElseSwitchState> {
  const [row] = await db.select({
    value: adminConfigTable.value,
    updatedAt: adminConfigTable.updatedAt,
    displayName: usersTable.displayName,
    email: usersTable.email,
  }).from(adminConfigTable)
    .leftJoin(usersTable, eq(usersTable.id, adminConfigTable.updatedById))
    .where(eq(adminConfigTable.key, SOMEONE_ELSE_CONFIG_KEY)).limit(1);
  return {
    on: row?.value === "on",
    savedAt: row ? row.updatedAt.toISOString() : null,
    savedBy: row ? (row.displayName ?? row.email ?? null) : null,
  };
}

/**
 * Saves the switch and answers with when the store saved it. Every admission
 * reads it fresh, so the change applies to the next request on every server.
 */
export async function setSomeoneElse(on: boolean, adminId: string | null): Promise<{ savedAt: string }> {
  const value = on ? "on" : "off";
  const [row] = await db.insert(adminConfigTable).values({
    key: SOMEONE_ELSE_CONFIG_KEY,
    value,
    dataType: "boolean",
    label: "Someone Else",
    description: "While on, members in the United States can make an Overhype from a friend's photo. Off by default; set on the Operations page.",
    isPublic: false,
    updatedById: adminId,
  }).onConflictDoUpdate({
    target: adminConfigTable.key,
    set: { value, updatedAt: sql`now()`, updatedById: adminId },
  }).returning({ updatedAt: adminConfigTable.updatedAt });
  return { savedAt: row!.updatedAt.toISOString() };
}
