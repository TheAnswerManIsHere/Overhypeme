/**
 * Stubs for the Overhype page, its own page and the builder (plan
 * docs/plans/PLAN_PHASE7_OVERHYPES.md §5–§8), shared by aiPictureFlow.spec.ts
 * and feedbackWidgetPlacement.spec.ts. The CI dev stack has no facts, gags or
 * AI doubles, so these typed answers stand in for the API.
 */
import type { Page, Route } from "@playwright/test";
import { NO_REACTIONS } from "./apiStubs";

export const FACT_ID = 1331;
export const FACT_TEXT = "{NAME} out-lifted the forklift.";
export const SLUG = "rexlift01";
export const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

export const upload = (objectPath: string) => ({
  objectPath, width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z",
  transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false,
});

/** The Overhype's state as the server returns it: its shape and drawn identity are the command's. */
export const picture = (status: "drawing" | "done", sent: Record<string, unknown>) => ({
  attemptId: 5, factId: FACT_ID, status, reason: null, creditReturned: false,
  aiImageId: status === "done" ? 77 : null,
  imageUrl: status === "done" ? "/api/memes/ai-user/image?storagePath=pic.png" : null,
  aspectRatio: sent["aspectRatio"], caption: null,
  drawnAs: { name: (sent["subject"] as { name?: string }).name ?? "Alex", pronouns: (sent["subject"] as { pronouns?: string }).pronouns ?? null },
  slug: status === "done" ? SLUG : null, createdAt: "2026-11-27T00:00:00Z",
});

/** The Overhype's own page, as its owner or a visitor reads it. */
export const overhypePage = (owner: boolean, aspectRatio: unknown = "landscape") => ({
  slug: SLUG, factId: FACT_ID, factText: "Rex out-lifted the forklift.", imageUrl: `/api/overhypes/${SLUG}/image`,
  aspectRatio, isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", isOwner: owner,
  id: 77, ...NO_REACTIONS,
  ...(owner ? { aiImageId: 77, drawnAs: { name: "Rex", pronouns: "he/him" }, canMakePrivate: false } : {}),
});

/** The server's answer when Someone Else is offered (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1). */
export const TICK = { version: "2026-12-03", person: "I know them personally, I have their permission, and they're 18 or older.", pet: "I have permission from their owner to use this photo." };
export const SOMEONE_ELSE_OFFERED = { available: true, reason: null, message: null, tick: TICK };

/** Stubs every route the Overhype page, its own page and the builder read; the Overhype draws until `finish()`. */
export async function stubOverhypes(page: Page, opts: { finished?: boolean; someoneElse?: unknown } = {}): Promise<{ commands: Array<Record<string, unknown>>; finish: () => void }> {
  const commands: Array<Record<string, unknown>> = [];
  let done = false;
  const state = () => picture(done ? "done" : "drawing", commands[0]!);
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/rex.jpg", subjectCheck: { state: "checked", subject: "pet" } }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [upload("/objects/uploads/rex.jpg")], nextCursor: null }));
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/memes\/ai-user\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, {
    images: opts.finished ? [{ id: 77, storagePath: "pic.png", permalinkSlug: SLUG }] : [], nextCursor: null,
  }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} lifts the forklift with one paw.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits: 3, nextIsFree: false, someoneElse: opts.someoneElse ?? SOMEONE_ELSE_OFFERED,
  }));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/member-pictures$`), (r) => {
    commands.push(r.request().postDataJSON() as Record<string, unknown>);
    return json(r, { picture: state(), credits: 2 }, 202);
  });
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: commands.length ? [state()] : [], credits: 2 }));
  await page.route(/\/api\/member-pictures\/5$/, (r) => json(r, { picture: state(), credits: 2 }));
  await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, overhypePage(true, commands[0]?.["aspectRatio"] ?? "landscape")));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));
  return { commands, finish: () => { done = true; } };
}
