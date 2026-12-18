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

  it("leaves every other URL as it is: memes, outside pictures, data and blob URLs, nothing", () => {
    for (const u of [
      "/api/memes/abc/image",
      "/api/memes/ai-user/image?storagePath=x",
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
