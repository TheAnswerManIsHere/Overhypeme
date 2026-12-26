// The caption step on an AI Image (docs/plans/PLAN_ONE_BUILDER.md, PI-1, PI-17
// and PI-19): the picture and its shape are always its own, and what the member
// chose on it is kept under that picture, apart from the photo work of the same
// fact. A caption kept before 2026-12-25, among the photo work, is found from
// its own picture alone, moved there, and never opens the photo builder.
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { draftIds, saveDraft } from "@/lib/makingDrafts";
import { useWizardState } from "../state/useWizardState";
import type { OverhypeDraft, OpeningPicture } from "../state/wizardStorage";

const FACT = "fact-9";
const photo: OverhypeDraft = {
  source: { kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/1.jpg" } },
  aspectRatio: "landscape",
  framingOffset: { x: 0.2, y: -0.1 },
  captionWho: "someone",
  friendName: "Alex",
  friendPronouns: "she/her",
  textOptions: { fontFamily: "comic" } as OverhypeDraft["textOptions"],
  isPublic: false,
  splitIndex: 3,
};
const rex: OpeningPicture = { aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him" }, boxes: null };
/** As the caption step kept one before each picture had its own place. */
const before = (aiImageId: number, splitIndex: number): OverhypeDraft => ({ source: { kind: "ai-picture", aiImageId, imageUrl: `/pic/${aiImageId}` }, aspectRatio: "square", captionWho: "someone", friendName: "Samantha", isPublic: false, includeWatermark: false, splitIndex });
/** Kept by a page that is gone, as after a real reload: this page has never seen it. */
const keptEarlier = (draft: OverhypeDraft) => {
  const key = `overhype.making.draft.overhype.u1.${FACT}.${saveDraft("overhype", "u1", FACT, null, draft)}`;
  window.localStorage.setItem(key, JSON.stringify({ ...JSON.parse(window.localStorage.getItem(key)!), mark: "an earlier page's" }));
  window.sessionStorage.clear();
};
const inPlace = (place: string) => draftIds("overhype", "u1", place);

const open = (picture?: OpeningPicture) =>
  renderHook(() => useWizardState({ factId: FACT, userId: "u1", initialName: "Seed", initialPronouns: "they/them", picture }));

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });
afterEach(() => vi.restoreAllMocks());

describe("a builder opened on an AI Image", () => {
  it("starts fresh on it, in its shape, over the photo work of the fact, and each comes back to its own", () => {
    saveDraft("overhype", "u1", FACT, null, photo);
    const { result, unmount } = open(rex);
    expect(result.current.state).toMatchObject({ source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" }, aspectRatio: "portrait" });
    expect(result.current.state.framingOffset).not.toEqual(photo.framingOffset);
    expect(result.current.state.splitIndex).not.toBe(3);
    act(() => result.current.dispatch({ type: "set", choices: { splitIndex: 2 } }));
    unmount();
    expect(open(rex).result.current.state).toMatchObject({ splitIndex: 2, aspectRatio: "portrait" });
    expect(open().result.current.state).toMatchObject({ source: photo.source, friendName: "Alex", splitIndex: 3 });
    expect(open({ ...rex, aiImageId: 8 }).result.current.state.splitIndex).not.toBe(2);
  });

  it("opens on it even when this browser keeps nothing", () => {
    saveDraft("overhype", "u1", FACT, null, photo);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(open(rex).result.current.state).toMatchObject({ source: { kind: "ai-picture", aiImageId: 7 }, aspectRatio: "portrait" });
  });

  it("finds a caption kept on it among the photo work, in the picture's own shape, and moves it to its place", () => {
    keptEarlier(before(7, 2));
    window.sessionStorage.clear();
    keptEarlier(before(8, 4));
    const { result } = open(rex);
    expect(result.current.state).toMatchObject({ splitIndex: 2, isPublic: false, includeWatermark: false, aspectRatio: "portrait", source: { aiImageId: 7 } });
    expect(inPlace(`${FACT}@7`)).toHaveLength(1);
    expect(inPlace(FACT), "another picture's stays where it is").toHaveLength(1);
    expect(open({ ...rex, aiImageId: 8 }).result.current.state).toMatchObject({ splitIndex: 4 });
  });

  it("once it is made, an earlier caption that could not be moved does not come back", () => {
    keptEarlier(before(7, 2));
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const { result } = open(rex);
    act(() => result.current.sending()());
    full.mockRestore();
    expect(inPlace(FACT)).toHaveLength(0);
  });

  it("leaves an earlier caption where it was when it cannot be moved", () => {
    keptEarlier(before(7, 2));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(open(rex).result.current.state).toMatchObject({ splitIndex: 2 });
    expect(inPlace(FACT)).toHaveLength(1);
  });

  it("never opens the photo builder on one, and opens the photo work kept beside it", () => {
    saveDraft("overhype", "u1", FACT, null, photo);
    window.sessionStorage.clear();
    keptEarlier(before(7, 2));
    expect(open().result.current.state).toMatchObject({ source: photo.source, friendName: "Alex", splitIndex: 3, framingOffset: photo.framingOffset });
    window.localStorage.clear(); window.sessionStorage.clear();
    keptEarlier(before(7, 2));
    const alone = open().result.current;
    expect(alone.state.source).toBeUndefined();
    expect(alone.state.splitIndex).not.toBe(2);
  });
});
