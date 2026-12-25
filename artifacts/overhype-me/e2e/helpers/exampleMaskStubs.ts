/**
 * The public answers the face cut-out's browser tests and captures stub
 * (Issue #1733): four facts, the first with the member's own picture, the
 * second with a placed gag example, and a plain picture standing in for a
 * render (on a white ground, for a black label, when asked: Issue #1780).
 */
import type { Page } from "@playwright/test";
import { factDetail, json } from "./apiStubs";

export const OWN = 9300;
export const EXAMPLE = 9301;
export const FACTS = [OWN, EXAMPLE, 9302, 9303].map((id, i) =>
  factDetail({ id, text: `{NAME} cut-out fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

export const PLACEMENT = {
  oval: { x: 0.38, y: 0.12, w: 0.24, h: 0.24 },
  label: { x: 0.3, y: 0.62, w: 0.4, h: 0.08 },
  bend: null,
  rotation: 12,
  tip: null,
};

/** A plain picture of the given size, standing in for a render. */
function picture(w: number, h: number, ground = "#3a6"): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${ground}"/><circle cx="${w / 2}" cy="${h / 4}" r="${Math.min(w, h) / 8}" fill="#fc9"/></svg>`;
}

export async function stubPictures(page: Page, shape: "portrait" | "landscape", { ground, placement = PLACEMENT }: { ground?: string; placement?: typeof PLACEMENT & { labelColor?: string } } = {}) {
  await page.route(/\/api\/facts\/hero-pictures\?/, (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    return json(route, { pictures: ids.map((factId) => (
      factId === OWN ? { factId, imageUrl: "/api/overhypes/ai-user/image?storagePath=%2Fobjects%2Fmine.png", source: "own", shape: "portrait", faceMask: PLACEMENT }
        : factId === EXAMPLE ? { factId, imageUrl: "/api/member-pictures/examples/1/image", source: "example", shape, faceMask: placement }
          : { factId, imageUrl: null, source: null, shape: null, faceMask: null })) });
  });
  const [w, h] = shape === "landscape" ? [1200, 700] : [800, 1200];
  await page.route(/\/api\/(overhypes\/ai-user\/image|member-pictures\/examples\/\d+\/image)/, (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(w, h, ground) }));
}
