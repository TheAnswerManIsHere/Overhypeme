/**
 * @purpose The one helper that builds a picture's display URL for a named size (plan PLAN_SCREEN_SIZE_COPIES.md, *Client*; Issue #2017), so every surface that draws a member picture small asks for a screen-size copy instead of the stored file. A URL is sized only where it is drawn: every Download, full-screen open and value stored or posted keeps the canonical URL it was given.
 * @subsystem media
 */

/** The closed set of named sizes the server serves (`api-server/src/lib/pictureCopies/sizes.ts`). */
export type PictureSize = "avatar" | "thumb" | "tile" | "screen" | "og";

/**
 * The routes that take `size`: a stored object (a kind the server makes no copy of is answered with the stored
 * file, as before), the admin console's member-content image, and, from Phase 2, an Overhype's and an AI Image's
 * picture and a member's own AI picture by path. An Overhype's and an AI Image's `/full` file never takes one.
 */
const SIZED_ROUTES = [
  /^\/api\/storage\/objects\//,
  /^\/api\/admin\/users\/[^/]+\/content\/image$/,
  /^\/api\/overhypes\/(?!ai-user\/|ai-picture\/)[^/]+\/image$/,
  /^\/api\/ai-images\/[^/]+\/image$/,
  /^\/api\/overhypes\/ai-user\/image$/,
];

/**
 * How the server marks an Overhype's address while the Overhype has no file yet (an older recipe waiting for its bake): it
 * is drawn live at full size, and asking for a size of it is a 404. The server's copy is `UNSIZED_MARK` in
 * `api-server/src/lib/pictureCopies/overhypeFile.ts`.
 */
export const UNSIZED_MARK = "#unsized";

/**
 * `url` for drawing at `size`, or `url` unchanged when its route takes no size (an outside picture, a data or
 * blob URL) or the server marked it `UNSIZED_MARK`. Relative or same-origin absolute URLs are both handled; the result keeps the URL's form.
 */
export function sizedPictureUrl<T extends string | null | undefined>(url: T, size: PictureSize): T {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url, "http://local.invalid");
  } catch {
    return url;
  }
  const relative = parsed.origin === "http://local.invalid";
  if (!relative && typeof window !== "undefined" && parsed.origin !== window.location.origin) return url;
  if (parsed.hash === UNSIZED_MARK) return url;
  if (!SIZED_ROUTES.some((r) => r.test(parsed.pathname))) return url;
  parsed.searchParams.set("size", size);
  return (relative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString()) as T;
}
