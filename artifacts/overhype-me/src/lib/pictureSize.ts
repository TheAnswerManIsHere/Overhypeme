/**
 * @purpose The one helper that builds a picture's display URL for a named size (plan PLAN_SCREEN_SIZE_COPIES.md, *Client*; Issue #2017), so every surface that draws a member picture small asks for a screen-size copy instead of the stored file. A URL is sized only where it is drawn: every Download, full-screen open and value stored or posted keeps the canonical URL it was given.
 * @subsystem media
 */

/** The closed set of named sizes the server serves (`api-server/src/lib/pictureCopies/sizes.ts`). */
export type PictureSize = "avatar" | "thumb" | "tile" | "screen" | "og";

/**
 * The routes that take `size` in this release: a stored object (member uploads; a kind the server makes no
 * copy of is answered with the stored file, as today) and the admin console's member-content image. Memes
 * and Overhypes join in Phase 2.
 */
const SIZED_ROUTES = [/^\/api\/storage\/objects\//, /^\/api\/admin\/users\/[^/]+\/content\/image$/];

/**
 * `url` for drawing at `size`, or `url` unchanged when its route takes no size (an outside picture, a data or
 * blob URL, a meme). Relative or same-origin absolute URLs are both handled; the result keeps the URL's form.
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
  if (!SIZED_ROUTES.some((r) => r.test(parsed.pathname))) return url;
  parsed.searchParams.set("size", size);
  return (relative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString()) as T;
}
