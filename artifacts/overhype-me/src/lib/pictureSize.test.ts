import { describe, expect, it } from "vitest";
import { sizedPictureUrl } from "./pictureSize";

describe("sizedPictureUrl (Issue #2017)", () => {
  it("sizes a stored object and the admin member-content image, keeping the URL's form", () => {
    expect(sizedPictureUrl("/api/storage/objects/uploads/a.jpg", "avatar")).toBe("/api/storage/objects/uploads/a.jpg?size=avatar");
    expect(sizedPictureUrl("/api/admin/users/u1/content/image?kind=photo&key=%2Fobjects%2Fuploads%2Fa.jpg", "thumb"))
      .toBe("/api/admin/users/u1/content/image?kind=photo&key=%2Fobjects%2Fuploads%2Fa.jpg&size=thumb");
    expect(sizedPictureUrl(`${window.location.origin}/api/storage/objects/uploads/a.jpg`, "tile"))
      .toBe(`${window.location.origin}/api/storage/objects/uploads/a.jpg?size=tile`);
  });

  it("replaces an existing size rather than adding a second", () => {
    expect(sizedPictureUrl("/api/storage/objects/uploads/a.jpg?size=thumb", "tile")).toBe("/api/storage/objects/uploads/a.jpg?size=tile");
  });

  it("sizes an Overhype's and an AI Image's picture and a member's AI picture by path (Phase 2), never their full files", () => {
    expect(sizedPictureUrl("/api/overhypes/abc/image", "tile")).toBe("/api/overhypes/abc/image?size=tile");
    expect(sizedPictureUrl("/api/overhypes/abc/image?rv=3", "screen")).toBe("/api/overhypes/abc/image?rv=3&size=screen");
    expect(sizedPictureUrl("/api/ai-images/xyz/image", "thumb")).toBe("/api/ai-images/xyz/image?size=thumb");
    expect(sizedPictureUrl("/api/overhypes/ai-user/image?storagePath=x", "tile")).toBe("/api/overhypes/ai-user/image?storagePath=x&size=tile");
    for (const u of ["/api/overhypes/abc/full", "/api/ai-images/xyz/full", "/api/overhypes/ai-picture/7/original?factId=1"]) {
      expect(sizedPictureUrl(u, "tile")).toBe(u);
    }
  });

  it("leaves an Overhype the server marked as having no file yet at its own address (review round 3)", () => {
    expect(sizedPictureUrl("/api/overhypes/abc/image#unsized", "tile")).toBe("/api/overhypes/abc/image#unsized");
    expect(sizedPictureUrl("/api/overhypes/abc/image#other", "tile")).toBe("/api/overhypes/abc/image?size=tile#other");
  });

  it("leaves every other URL as it is: full files, outside pictures, data and blob URLs, nothing", () => {
    for (const u of [
      "https://lh3.googleusercontent.com/a/photo.jpg",
      "https://elsewhere.example/api/storage/objects/uploads/a.jpg",
      "data:image/png;base64,AAAA",
      "blob:http://localhost/123",
    ]) expect(sizedPictureUrl(u, "avatar")).toBe(u);
    expect(sizedPictureUrl(null, "avatar")).toBeNull();
    expect(sizedPictureUrl(undefined, "avatar")).toBeUndefined();
    expect(sizedPictureUrl("", "avatar")).toBe("");
  });
});
