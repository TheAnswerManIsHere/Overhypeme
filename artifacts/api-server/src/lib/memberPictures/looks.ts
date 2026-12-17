/**
 * @purpose Members-only looks (launch Phase 17, plan 3, increment 2; PLAN_PHASE17_LOOKS_MAXIT.md, L1-L4; Q80: 3): which looks are members-only, the one predicate that says whether a member may pick a look now, and the refusal. The picker's answer (L4), the command's early check (L2) and the spend's decision (L1) all read these, so they cannot disagree.
 * @subsystem membership
 *
 * A look is members-only when its `look_styles` row says so (migration 0237);
 * photoreal (no look, or `none`) never is. A member may pick a members-only
 * look when they hold `styled_looks` (Legendary and admin), or when the
 * picture is the one their free Hy pays for: the spend draws their
 * `free_grant` lot (`credits/ledger.ts`, `nextPictureIsFree`). The early
 * checks ask "is the next picture free"; the spend itself is decided on the
 * lot it actually drew (`imagePromptAttempts.ts`), so two requests cannot both
 * ride one free Hy.
 */
import { and, asc, eq, ne } from "drizzle-orm";
import { db, lookStylesTable } from "@workspace/db";
import type { Executor } from "../visualConceptOwner";
import { normalizeStyleId } from "../imagePrompt/styleResolution";

/** The refusal's words: the look comes with Legendary. */
export const STYLED_LOOK_REFUSED_MESSAGE = "That look comes with Legendary. Pick No style, or go Legendary for every look.";

/** A members-only look asked for by a member who may not pick it now (L1, L2). */
export class StyledLookRefusedError extends Error {
  readonly code = "look_members_only";
  constructor(readonly lookStyleId: string) {
    super(STYLED_LOOK_REFUSED_MESSAGE);
    this.name = "StyledLookRefusedError";
  }
}

/**
 * Whether a look is members-only. Photoreal (null, "" or `none`) is not. A
 * look whose row is missing reads as members-only: the check fails closed,
 * and style resolution refuses such a look anyway.
 */
export async function lookIsMembersOnly(lookStyleId: string | null, executor: Executor = db): Promise<boolean> {
  const id = normalizeStyleId(lookStyleId);
  if (id == null) return false;
  const [row] = await executor.select({ membersOnly: lookStylesTable.membersOnly })
    .from(lookStylesTable).where(eq(lookStylesTable.id, id)).limit(1);
  return row?.membersOnly ?? true;
}

/**
 * The active members-only looks, in the catalogue's order: the picker's answer (L4) and the samples check (L7) read
 * this one list. Photoreal (`none`) is never one, whatever its row says, as `lookIsMembersOnly` reads it.
 */
export async function activeMembersOnlyLooks(executor: Executor = db) {
  return executor.select({ id: lookStylesTable.id, label: lookStylesTable.label, previewImagePath: lookStylesTable.previewImagePath })
    .from(lookStylesTable)
    .where(and(eq(lookStylesTable.isActive, true), eq(lookStylesTable.membersOnly, true), ne(lookStylesTable.id, "none")))
    .orderBy(asc(lookStylesTable.sortOrder), asc(lookStylesTable.id));
}

/**
 * The one predicate (L2, L4): may this member pick a members-only look for their next picture? It is the
 * same for every members-only look, so the lock is all or nothing. `styledLooks` is the member's
 * `styled_looks` entitlement, read once at admission (L3); `nextIsFree` is whether their next picture draws
 * the free Hy. The spend re-decides on the lot it draws (L1).
 */
export function mayPickMembersOnlyLook(member: { styledLooks: boolean; nextIsFree: boolean }): boolean {
  return member.styledLooks || member.nextIsFree;
}

/** The picker's answer (L4): which looks this member may not pick now, and whether the free picture opens them. */
export interface LookAccess {
  /** Look ids locked for this member's next picture. Empty while the next picture is free, and for Legendary. */
  locked: string[];
  /** The next picture is the free one and it opens looks a member otherwise lacks: the picker says so. */
  freePictureOpensLooks: boolean;
}

export function lookAccessFor(membersOnlyIds: readonly string[], member: { styledLooks: boolean; nextIsFree: boolean }): LookAccess {
  return {
    locked: mayPickMembersOnlyLook(member) ? [] : [...membersOnlyIds],
    freePictureOpensLooks: !member.styledLooks && member.nextIsFree && membersOnlyIds.length > 0,
  };
}
