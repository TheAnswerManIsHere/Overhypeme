import { describe, expect, it } from "vitest";
import { changed, settle, shown, typed, type Drafts } from "./fieldDrafts";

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
});
