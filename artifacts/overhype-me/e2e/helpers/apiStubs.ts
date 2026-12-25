/**
 * Browser-level stubs for the read endpoints a public screen needs, for the
 * described-screen checks in `publicScreens.spec.ts` (#631, increment 8).
 *
 * Why stubs and not rows: the dev stack CI boots has an empty database and no
 * AI doubles, and an active fact can only be created through the moderation
 * pipeline, which needs them. These checks are about what a SCREEN shows for a
 * given API answer; whether the API gives that answer is asserted separately,
 * in the API suite each UAT step's other clauses cite. Every other request
 * (session, config, route stats) still reaches the real dev server.
 *
 * The bodies are typed against the generated API client, so a renamed or
 * retyped field is a type error when these files are type-checked. Nothing in
 * CI type-checks e2e/ today (the package's tsconfig includes only src/), so
 * that is a check a contributor runs, not a gate.
 */
import type { Page, Route } from "@playwright/test";
import type { FactDetail, FactSummary } from "@workspace/api-client-react";

/** The AI Overhype background sets a fact carries, as GET /api/facts/:id returns them. */
export interface LegacyAiImages {
  male: string[];
  female: string[];
  neutral: string[];
}

/** GET /api/facts/:id as the server sends it: the typed detail plus the image fields it adds. */
export type FactDetailBody = FactDetail & {
  rank?: number;
  legacyAiImages?: LegacyAiImages | null;
};

/** One row of GET /api/facts/:id/overhypes, field for field as `routes/overhypes.ts` serializes it. */
export interface OverhypeListItem {
  id: number;
  factId: number;
  templateId: string;
  imageUrl: string;
  permalinkSlug: string;
  isPublic: boolean;
  createdById: string | null;
  createdAt: string;
  aspectRatio: string;
  originalWidth: number | null;
  originalHeight: number | null;
  uploadFileSizeBytes: number | null;
  reactionCounts: { like: number; fire: number; laugh: number; love: number; mindblown: number };
  reactionTotal: number;
  viewerReactions: string[];
}

/** GET /api/overhypes/:slug, field for field as `routes/overhypes.ts` serializes it. */
export interface OverhypeDetailBody extends Omit<OverhypeListItem, "aspectRatio"> {
  permalinkUrl: string;
  factText: string;
  createdByName: string | null;
  isNsfw: boolean;
  imageTransform: string | null;
  imageSource: { type?: string } | null;
  /** "Max it" for Overhypes (PLAN_PHASE17_MEME_MAXIT.md D8, D9): the larger file is published, where it is served, and the viewer's answer. */
  maxed?: boolean;
  fullImageUrl?: string;
  maxIt?: Record<string, unknown>;
}

const CREATED = "2026-10-01T12:00:00.000Z";

/** The reaction fields every fact, Overhype, AI Image and comment response carries (launch Phase 6, increment 4), none yet. */
export const NO_REACTIONS = {
  reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 },
  reactionTotal: 0,
  viewerReactions: [],
} as const;

export function factSummary(overrides: Partial<FactSummary> & Pick<FactSummary, "id" | "text">): FactSummary {
  return {
    reactionCounts: { like: 12, fire: 0, laugh: 0, love: 0, mindblown: 0 },
    reactionTotal: 12,
    viewerReactions: [],
    commentCount: 0,
    shareCount: 0,
    hashtags: ["legend"],
    submittedBy: null,
    submittedByImage: null,
    createdAt: CREATED,
    ...overrides,
  };
}

export function factDetail(overrides: Partial<FactDetailBody> & Pick<FactDetailBody, "id" | "text">): FactDetailBody {
  return {
    ...factSummary(overrides),
    rank: 1,
    links: [],
    legacyAiImages: null,
    ...overrides,
  };
}

export function overhypeItem(overrides: Partial<OverhypeListItem> & Pick<OverhypeListItem, "id" | "factId" | "permalinkSlug">): OverhypeListItem {
  return {
    templateId: "classic",
    imageUrl: `/api/overhypes/${overrides.permalinkSlug}/image`,
    isPublic: true,
    createdById: null,
    createdAt: CREATED,
    aspectRatio: "landscape",
    originalWidth: 1200,
    originalHeight: 630,
    uploadFileSizeBytes: null,
    reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 },
    reactionTotal: 0,
    viewerReactions: [],
    ...overrides,
  };
}

export function overhypeDetail(overrides: Partial<OverhypeDetailBody> & Pick<OverhypeDetailBody, "id" | "factId" | "permalinkSlug" | "factText">): OverhypeDetailBody {
  const { aspectRatio: _aspectRatio, ...base } = overhypeItem(overrides);
  return {
    ...base,
    permalinkUrl: `/o/${overrides.permalinkSlug}`,
    createdByName: null,
    isNsfw: false,
    imageTransform: null,
    imageSource: null,
    ...overrides,
  };
}

/** A 1×1 PNG, served for any stubbed image URL so no <img> fails to load. */
export const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

export function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

export interface PublicFactStubs {
  facts: FactDetailBody[];
  /** Overhypes per fact id; split by the visibility query the fact page sends. */
  overhypes?: Record<number, OverhypeListItem[]>;
  overhypeDetails?: OverhypeDetailBody[];
  /** GET /api/facts/:id/related per fact id; empty when absent. */
  related?: Record<number, FactDetailBody[]>;
  /** Image URLs the page may load; each answers with a 1×1 PNG. */
  images?: string[];
}

/**
 * Answer the public fact, Overhype and list endpoints from `stubs`. Every URL the
 * stub answers is recorded in the returned array, so a test can also assert
 * what the page asked for.
 */
export async function stubPublicFacts(page: Page, stubs: PublicFactStubs): Promise<string[]> {
  const requested: string[] = [];
  const byId = new Map(stubs.facts.map((f) => [f.id, f]));
  const roots = stubs.facts;

  await page.route(/\/api\/facts(\?.*)?$/, (route) => {
    requested.push(route.request().url());
    // Hot Now and G.O.A.T carry each fact's rank (Issue #1616): here, its place in the stub.
    const ranked = ["top", "trending"].includes(new URL(route.request().url()).searchParams.get("sort") ?? "top");
    const summaries = roots.map((f, i) => ({ ...factSummary(f), ...(ranked ? { rank: i + 1 } : {}) }));
    return json(route, { facts: summaries, total: summaries.length });
  });
  // The bare Facts address opens G.O.A.T: the stub's facts carry no heat.
  await page.route(/\/api\/facts\/opening-tab(\?.*)?$/, (route) => {
    requested.push(route.request().url());
    return json(route, { tab: "goat", hotCount: 0 });
  });
  await page.route(/\/api\/facts\/(\d+)(\/[^?]*)?(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    requested.push(url.toString());
    const m = /\/api\/facts\/(\d+)(\/[^?]*)?$/.exec(url.pathname)!;
    const id = Number(m[1]);
    const sub = m[2] ?? "";
    const fact = byId.get(id);
    if (!fact) return json(route, { error: "Fact not found" }, 404);
    if (sub === "") return json(route, fact);
    if (sub === "/overhypes") {
      const visibility = url.searchParams.get("visibility");
      const all = stubs.overhypes?.[id] ?? [];
      // Logged out, the server returns only public Overhypes for "community" and nothing for the viewer's own lists.
      return json(route, { overhypes: visibility === "community" ? all.filter((mm) => mm.isPublic) : [] });
    }
    if (sub === "/related") return json(route, { facts: (stubs.related?.[id] ?? []).map((f) => factSummary(f)) });
    if (sub === "/comments") return json(route, { comments: [], total: 0 });
    return route.continue();
  });
  await page.route(/\/api\/overhypes\/([^/?]+)(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    requested.push(url.toString());
    const slug = decodeURIComponent(url.pathname.split("/").pop()!);
    const overhype = stubs.overhypeDetails?.find((mm) => mm.permalinkSlug === slug);
    return overhype ? json(route, overhype) : json(route, { error: "Overhype not found" }, 404);
  });
  for (const image of stubs.images ?? []) {
    await page.route((url) => url.pathname === image, (route) => {
      requested.push(route.request().url());
      return route.fulfill({ status: 200, contentType: "image/png", body: PIXEL });
    });
  }
  return requested;
}
