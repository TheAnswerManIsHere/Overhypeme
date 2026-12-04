import { describe, expect, it } from "vitest";
import { changed, movedOffSent, settle, shown, typed, type Drafts } from "./fieldDrafts";

type K = "displayName" | "firstName" | "pronouns";
const trim = (k: K, v: string) => (k === "pronouns" ? v : v.trim());
const saved: Record<K, string> = { displayName: "Ann", firstName: "Annie", pronouns: "she/her" };

describe("field drafts", () => {
  it("a field with no draft shows its saved value, and a re-read's new value with it", () => {
    expect(shown({}, saved, "displayName")).toBe("Ann");
    expect(shown({}, { ...saved, displayName: "Anne" }, "displayName")).toBe("Anne");
  });

  it("a re-read never overwrites a typed field (the refetch invariant)", () => {
    const d = typed({}, saved, "displayName", "Annabel");
    // A photo save re-reads the profile, and another tab changed the name meanwhile.
    expect(shown(d, { ...saved, displayName: "Anne" }, "displayName")).toBe("Annabel");
  });

  it("Save is enabled exactly when a field differs from saved; typing the saved value back disables it", () => {
    let d: Drafts<K> = {};
    expect(changed(d, saved, trim)).toEqual([]);
    d = typed(d, saved, "firstName", "Ann-Marie");
    expect(changed(d, saved, trim)).toEqual(["firstName"]);
    d = typed(d, saved, "firstName", "Annie");
    expect(changed(d, saved, trim)).toEqual([]);
    expect(d).toEqual({});
  });

  it("only surrounding spaces differing is not a change to a name", () => {
    const d = typed({}, saved, "displayName", "Ann ");
    expect(changed(d, saved, trim)).toEqual([]);
  });

  it("a confirmed save drops exactly the drafts it saved", () => {
    let d = typed({}, saved, "displayName", "Annabel");
    d = typed(d, saved, "pronouns", "they/them");
    const sent = { displayName: "Annabel" };
    const after = settle(d, sent, { ...saved, displayName: "Annabel" }, trim);
    expect(after).toEqual({ pronouns: "they/them" });
  });

  it("typing after the request began stays as typed and unsaved", () => {
    const d = typed({}, saved, "displayName", "Annabel");
    const sent = { ...d };
    const typedMore = typed(d, saved, "displayName", "Annabelle");
    const after = settle(typedMore, sent, { ...saved, displayName: "Annabel" }, trim);
    expect(shown(after, { ...saved, displayName: "Annabel" }, "displayName")).toBe("Annabelle");
    expect(changed(after, { ...saved, displayName: "Annabel" }, trim)).toEqual(["displayName"]);
  });

  it("a field the save held back, or a re-read that did not land, keeps its draft", () => {
    let d = typed({}, saved, "displayName", "Annabel");
    d = typed(d, saved, "firstName", "Annabella");
    // Read-only: only the display name was sent; the re-read did not land either.
    const after = settle(d, { displayName: "Annabel" }, saved, trim);
    expect(after).toEqual({ displayName: "Annabel", firstName: "Annabella" });
  });

  it("a trimmed name confirms its draft", () => {
    const d = typed({}, saved, "displayName", " Annabel ");
    expect(settle(d, { ...d }, { ...saved, displayName: "Annabel" }, trim)).toEqual({});
  });

  describe("typing back the old value while the field's own save is in flight (PR #1584 round 1)", () => {
    it("the save lands: the typed-back value stays, unsaved", () => {
      let d = typed({}, saved, "displayName", "Annabel");
      const sent = { ...d };
      d = typed(d, saved, "displayName", "Ann", true); // pending: saved is still "Ann"
      expect(d).toEqual({ displayName: "Ann" });
      const landed = { ...saved, displayName: "Annabel" };
      const after = settle(d, sent, landed, trim);
      expect(shown(after, landed, "displayName")).toBe("Ann");
      expect(changed(after, landed, trim)).toEqual(["displayName"]);
    });

    it("the same for pronouns, one tap back to the old set", () => {
      let d = typed({}, saved, "pronouns", "they/them");
      const sent = { ...d };
      d = typed(d, saved, "pronouns", "she/her", true);
      const landed = { ...saved, pronouns: "they/them" };
      const after = settle(d, sent, landed, trim);
      expect(shown(after, landed, "pronouns")).toBe("she/her");
      expect(changed(after, landed, trim)).toEqual(["pronouns"]);
    });

    it("the save fails: the field is clean and holds no draft, so a later re-read shows the newest value", () => {
      let d = typed({}, saved, "displayName", "Annabel");
      const sent = { ...d };
      d = typed(d, saved, "displayName", "Ann", true);
      const after = settle(d, sent, saved, trim); // nothing changed on the server
      expect(after).toEqual({});
      expect(changed(after, saved, trim)).toEqual([]);
      expect(shown(after, { ...saved, displayName: "Anne" }, "displayName")).toBe("Anne");
    });

    it("the save fails with the sent value still typed: it stays as typed, unsaved", () => {
      const d = typed({}, saved, "displayName", "Annabel");
      const after = settle(d, { ...d }, saved, trim);
      expect(after).toEqual({ displayName: "Annabel" });
    });

    it("a field the save did not send keeps today's rule", () => {
      const d = typed({}, saved, "firstName", "Annie", true);
      expect(settle(d, { displayName: "Annabel" }, saved, trim)).toEqual({ firstName: "Annie" });
      expect(typed({}, saved, "firstName", "Annie")).toEqual({});
    });
  });
});

describe("movedOffSent", () => {
  it("names a sent field typed back to the old value while its save runs (PR #1584 round 4)", () => {
    const saved = { first: "Ann", last: "" };
    const sent = { first: "Annabel" };
    const drafts = typed({ first: "Annabel" }, saved, "first", "Ann", true);
    expect(changed(drafts, saved)).toEqual([]);
    expect(movedOffSent(drafts, sent)).toEqual(["first"]);
  });
  it("names nothing while the fields still hold what was sent, or for fields the save did not send", () => {
    expect(movedOffSent({ first: "Annabel", last: "Smith" }, { first: "Annabel" })).toEqual([]);
    expect(movedOffSent({}, { first: "Annabel" })).toEqual([]);
  });
});
