/**
 * @purpose The browser's side of handles and creator pages (launch Phase 6, increment 5): the creator page's header and its three lists, the handle check and suggestion the onboarding and profile fields call as a member types, and a member's own handle with its changes left.
 * @subsystem accounts-auth
 */
import type { FactSummary, ReactionCounts } from "@workspace/api-client-react";
import { FailedRequest, failureOf, throwFailure } from "@/lib/failure-copy";

export interface Creator {
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  pronouns: string | null;
  memberSince: string;
  counts: { overhypes: number; "ai-images": number; facts: number };
  reactionsReceived: number;
  /** The Legendary mark beside the name (Phase 17, increment 5); absent from an older server's answer. */
  legendary?: boolean;
  isYou: boolean;
}

/** A creator page answer: the creator, a redirect from an old handle, or nothing. */
export type CreatorAnswer = { kind: "creator"; creator: Creator } | { kind: "redirect"; handle: string } | { kind: "not_found" };

export async function fetchCreator(handle: string): Promise<CreatorAnswer> {
  const res = await fetch(`/api/creators/${encodeURIComponent(handle)}`, { credentials: "include" });
  if (res.status === 404) return { kind: "not_found" };
  if (!res.ok) throw new Error("We couldn't load this page.");
  const body = (await res.json()) as { creator?: Creator; redirectTo?: string };
  if (body.redirectTo) return { kind: "redirect", handle: body.redirectTo };
  return body.creator ? { kind: "creator", creator: body.creator } : { kind: "not_found" };
}

export type CreatorListKind = "overhypes" | "ai-images" | "facts";

export interface CreatorOverhype { id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; madeWithAi?: boolean }
export interface CreatorAiImage { id: number; slug: string; imageUrl: string; factId: number; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; maxed?: boolean }

/** With a filter, a first page also says how many items match (`matches`); null without one or on a later page. */
export type CreatorPage = { matches?: number | null } & (
  | { kind: "overhypes"; items: CreatorOverhype[]; next: string | null }
  | { kind: "ai-images"; items: CreatorAiImage[]; next: string | null }
  | { kind: "facts"; items: FactSummary[]; next: string | null }
);

export async function fetchCreatorItems(handle: string, kind: CreatorListKind, before: string | null, filter = ""): Promise<CreatorPage> {
  const p = new URLSearchParams();
  if (before) p.set("before", before);
  if (filter.trim()) p.set("q", filter);
  const qs = p.toString();
  const res = await fetch(`/api/creators/${encodeURIComponent(handle)}/${kind}${qs ? `?${qs}` : ""}`, { credentials: "include" });
  if (!res.ok) throw new Error("We couldn't load these.");
  const body = (await res.json()) as Partial<CreatorPage> & { redirectTo?: string };
  // The server serves a list under an old handle; any other shape is not list data.
  if (!Array.isArray(body.items)) throw new Error("We couldn't load these.");
  return body as CreatorPage;
}

export type HandleCheck =
  | { available: true; handle: string }
  | { available: false; reason: "format" | "reserved" | "denied" | "taken"; message: string };

export async function checkHandleAvailability(handle: string, signal?: AbortSignal): Promise<HandleCheck> {
  const res = await fetch(`/api/handles/check?handle=${encodeURIComponent(handle)}`, { credentials: "include", signal });
  if (!res.ok) await throwFailure(res);
  return (await res.json()) as HandleCheck;
}

export async function suggestHandleFor(name: string, signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(`/api/handles/suggest?name=${encodeURIComponent(name)}`, { credentials: "include", signal });
  if (!res.ok) return null;
  return ((await res.json()) as { handle: string }).handle;
}

export interface MyHandle { handle: string | null; changesLeft: number; nextChangeAt: string | null }

export async function fetchMyHandle(): Promise<MyHandle> {
  const res = await fetch("/api/users/me/handle", { credentials: "include" });
  if (!res.ok) throw new Error("We couldn't load your handle.");
  return (await res.json()) as MyHandle;
}

/** A refused handle change: recognised for failureCopy, never carrying the server's own error text (Phase 17, increment 1). */
export class HandleChangeError extends FailedRequest {}

/** The words for a refused handle change; a refusal's reason arrives as the member-facing text. */
export const HANDLE_CHANGE_FAILED = { fallback: "We couldn't change your handle. Try again." };

export async function changeMyHandle(handle: string): Promise<MyHandle> {
  const res = await fetch("/api/users/me/handle", {
    method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handle }),
  });
  const body = (await res.json().catch(() => null)) as MyHandle | null;
  if (!res.ok) throw new HandleChangeError(failureOf(res.status, body));
  return body!;
}

export const creatorKeys = {
  creator: (handle: string) => ["creator", handle] as const,
  items: (handle: string, kind: CreatorListKind, filter = "") => ["creator", handle, kind, filter] as const,
  myHandle: ["my-handle"] as const,
};
