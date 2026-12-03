/**
 * @purpose The handle rule shared by the browser and the server (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): a member's public handle, the address of their creator page `/@handle`, is 3–20 characters of lowercase letters, digits, `_` and `.`, not starting or ending with `_` or `.`; some words are reserved; and a suggestion is derived from a display name.
 * @subsystem accounts-auth
 *
 * The database holds the same format as a CHECK (migration 0203) and the
 * reserved words as a copy in that migration's backfill; the server adds the
 * admin's name denylist and availability (api-server lib/handles.ts).
 */

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;

/**
 * What can be a handle at all, looser than the format: the characters and
 * length, for reading an address before asking whether it names anyone.
 */
export const HANDLE_SHAPE = /^[a-z0-9_.]{1,20}$/;

/** The format, as the database's CHECK holds it (0203, users_handle_format_check). */
export const HANDLE_PATTERN = /^[a-z0-9][a-z0-9_.]{1,18}[a-z0-9]$/;

/**
 * Words no member may take: the product's own names and roles, and words a
 * reader would take for the site speaking. Exact matches only. Migration
 * 0203's backfill holds a copy; a test holds the two equal.
 */
export const RESERVED_HANDLES: readonly string[] = [
  "about", "account", "admin", "administrator", "api", "billing", "contact", "deleted", "everyone", "facts",
  "former", "help", "legal", "member", "members", "mod", "moderator", "moderators", "null", "official",
  "overhype", "overhypeme", "overhypes", "owner", "privacy", "root", "security", "settings", "staff", "support",
  "system", "team", "terms", "undefined", "anonymous", "someone", "nobody", "abuse", "safety", "trust",
];

const RESERVED = new Set(RESERVED_HANDLES);

/** Whether a handle is one of the reserved words (exact, after lowercasing). */
export function isReservedHandle(handle: string): boolean {
  return RESERVED.has(handle.toLowerCase());
}

/** A typed handle as stored: trimmed, a leading `@` dropped, lowercased. */
export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

export type HandleCheck =
  | { ok: true; handle: string }
  | { ok: false; reason: "format" | "reserved"; message: string };

/** The message for a handle that breaks the format rule. */
export const HANDLE_FORMAT_MESSAGE =
  "Use 3–20 lowercase letters, numbers, underscores or periods, starting and ending with a letter or number.";

/** The format and reserved-word half of the rule; availability and the denylist are the server's. */
export function checkHandle(raw: unknown): HandleCheck {
  if (typeof raw !== "string") return { ok: false, reason: "format", message: HANDLE_FORMAT_MESSAGE };
  const handle = normalizeHandle(raw);
  if (!HANDLE_PATTERN.test(handle)) return { ok: false, reason: "format", message: HANDLE_FORMAT_MESSAGE };
  if (isReservedHandle(handle)) return { ok: false, reason: "reserved", message: "That handle is reserved." };
  return { ok: true, handle };
}

/**
 * The base a suggestion starts from: the display name lowercased, accents
 * folded, everything but a-z and 0-9 dropped, cut to 20. Null when that
 * leaves fewer than 3 characters or a reserved word; the server then
 * generates one. Matches migration 0203's backfill for Latin names.
 */
export function handleBaseFromName(displayName: string | null | undefined): string | null {
  const base = (displayName ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[đ]/g, "d").replace(/[ı]/g, "i").replace(/[ł]/g, "l").replace(/[ø]/g, "o")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, HANDLE_MAX);
  if (base.length < HANDLE_MIN || isReservedHandle(base)) return null;
  return base;
}

/** The base with a numeric suffix, cut so the whole stays within 20. */
export function handleWithSuffix(base: string, n: number): string {
  const suffix = String(n);
  return base.slice(0, HANDLE_MAX - suffix.length) + suffix;
}
