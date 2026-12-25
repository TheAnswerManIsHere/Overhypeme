// "Overhype me" ends in the caption step on the picture just drawn, and an AI
// Image's own page opens it too (docs/plans/PLAN_ONE_BUILDER.md, PI-1): a FRESH
// builder with that picture as the background, in its shape, and the name and
// pronouns it was drawn with. Other unfinished work on the fact is neither
// opened in its place nor lost to it, and the address that names the picture
// goes only once a draft really holds it.
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { saveDraft } from "@/lib/makingDrafts";
import { useWizardState } from "../state/useWizardState";
import type { MemeDraft, OpeningPicture } from "../state/wizardStorage";

const FACT = "fact-9";
const draft: MemeDraft = {
  source: { kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/1.jpg" } },
  aspectRatio: "landscape",
  framingOffset: { x: 0.2, y: -0.1 },
  captionWho: "someone",
  friendName: "Alex",
  friendPronouns: "she/her",
  textOptions: { fontFamily: "comic" } as MemeDraft["textOptions"],
  isPublic: false,
  splitIndex: 3,
};
const rex: OpeningPicture = { aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him" } };

const kept = vi.fn();
const open = (picture?: OpeningPicture) =>
  renderHook(() => useWizardState({ factId: FACT, userId: "u1", initialName: "Seed", initialPronouns: "they/them", picture, onPictureKept: kept }));

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); kept.mockClear(); });
afterEach(() => vi.restoreAllMocks());

describe("a builder opened on an AI Image", () => {
  it("starts fresh on it, in its shape and drawn name, over any stored draft, and a reload finds it and the other work", () => {
    saveDraft("meme", "u1", FACT, null, draft);
    const { result, unmount } = open(rex);
    expect(result.current.state).toMatchObject({ source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" }, aspectRatio: "portrait", name: "Rex", pronouns: "he/him" });
    expect(result.current.state.framingOffset).not.toEqual(draft.framingOffset);
    expect(result.current.state.splitIndex).not.toBe(3);
    expect(kept).toHaveBeenCalledTimes(1);
    unmount();
    const reloaded = open();
    expect(reloaded.result.current.state).toMatchObject({ source: { kind: "ai-picture", aiImageId: 7 }, aspectRatio: "portrait" });
    // The other one under way is still there, as its own.
    expect(Object.values(window.localStorage).filter((v) => String(v).includes('"friendName":"Alex"'))).toHaveLength(1);
  });

  it("opens on it even when this browser keeps nothing, and then never says it was kept", () => {
    saveDraft("meme", "u1", FACT, null, draft);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const { result } = open(rex);
    expect(result.current.state).toMatchObject({ source: { kind: "ai-picture", aiImageId: 7 }, name: "Rex" });
    expect(kept).not.toHaveBeenCalled();
  });

  it("one with no recorded name keeps the builder's own", () => {
    const { result } = open({ ...rex, aspectRatio: "square", caption: null });
    expect(result.current.state).toMatchObject({ name: "Seed", pronouns: "they/them", aspectRatio: "square" });
  });

  it("with no picture named, the stored draft is restored as before", () => {
    saveDraft("meme", "u1", FACT, null, draft);
    const { result } = open();
    expect(result.current.state).toMatchObject({ friendName: "Alex", splitIndex: 3, framingOffset: draft.framingOffset });
  });
});
