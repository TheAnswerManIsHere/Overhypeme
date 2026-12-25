import { beforeEach, describe, expect, it } from "vitest";
import { broughtAlong, photoStart, sameStart, spendPhotoStart, takingAlong } from "./photoStart";

const PHOTO = { kind: "library" as const, objectPath: "/objects/uploads/a.jpg" };
const mine = photoStart({ photo: PHOTO, photoGone: false, about: null, shape: "square" });

describe("what the drawing form hands the photo builder", () => {
  beforeEach(() => window.history.replaceState(null, ""));

  it("carries the photo, the person and the shape, and picks no photo for somebody whose own has gone", () => {
    expect(mine).toEqual({ source: { kind: "self-upload", image: PHOTO }, aspectRatio: "square", captionWho: "me" });
    expect(photoStart({ photo: null, photoGone: true, about: { name: "Robin", pronouns: "she/her" }, shape: "portrait" }))
      .toEqual({ sourceGone: true, aspectRatio: "portrait", captionWho: "someone", friendName: "Robin", friendPronouns: "she/her" });
  });

  it("opens on Upload new for a new photo of a friend, which is in no list of the member's", () => {
    const photo = { kind: "fresh" as const, objectPath: "/objects/uploads/robin.jpg" };
    expect(photoStart({ photo, photoGone: true, about: { name: "Robin", pronouns: "she/her" }, shape: "square" }))
      .toEqual({ source: { kind: "self-upload", image: photo }, photoTab: "upload", aspectRatio: "square", captionWho: "someone", friendName: "Robin", friendPronouns: "she/her" });
  });

  it("reaches only the account and fact it was for, and once", () => {
    window.history.replaceState({ ...takingAlong("u1", "3", mine), kept: 1 }, "");
    expect(broughtAlong("u2", "3")).toBeNull();
    expect(broughtAlong("u1", "4")).toBeNull();
    expect(broughtAlong(null, "3")).toBeNull();
    expect(broughtAlong("u1", "3")).toEqual(mine);
    spendPhotoStart();
    expect(broughtAlong("u1", "3")).toBeNull();
    expect(window.history.state).toEqual({ kept: 1 });
  });

  it("knows an unfinished Overhype with the same choices, however the rest of it was left", () => {
    expect(sameStart(mine, { ...mine, includeWatermark: false })).toBe(true);
    expect(sameStart(mine, { ...mine, friendName: "typed, then set aside" })).toBe(true);
    expect(sameStart(mine, { ...mine, aspectRatio: "landscape" })).toBe(false);
    expect(sameStart(mine, { ...mine, captionWho: "someone", friendName: "Robin" })).toBe(false);
  });
});
