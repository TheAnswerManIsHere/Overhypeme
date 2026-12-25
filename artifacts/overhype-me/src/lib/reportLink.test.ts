import { describe, expect, it } from "vitest";
import { parseReportLink, reportDetailsLimit, reportPath } from "./reportLink";

describe("parseReportLink (launch Phase 9, increment 2)", () => {
  it("names an Overhype, an AI Image, a fact, a comment and a stored photo", () => {
    expect(parseReportLink("https://overhype.me/o/AbC123xyz")).toEqual({ kind: "overhype", key: "AbC123xyz" });
    expect(parseReportLink("/i/Zz99yy88")).toEqual({ kind: "ai_image", key: "Zz99yy88" });
    expect(parseReportLink("https://www.overhype.me/facts/42")).toEqual({ kind: "fact", key: "42" });
    expect(parseReportLink(`${window.location.origin}/facts/42`)).toEqual({ kind: "fact", key: "42" });
    expect(parseReportLink("https://overhype.me/facts/42/overhypes")).toEqual({ kind: "fact", key: "42" });
    expect(parseReportLink("https://overhype.me/facts/42#comment-7")).toEqual({ kind: "comment", key: "7" });
    expect(parseReportLink("https://overhype.me/api/storage/objects/uploads/a%20b.jpg")).toEqual({ kind: "photo", key: "/objects/uploads/a b.jpg" });
  });

  it("refuses anything else", () => {
    expect(parseReportLink("")).toBeNull();
    expect(parseReportLink("https://overhype.me/library")).toBeNull();
    expect(parseReportLink("not a link at all ::::")).toBeNull();
    expect(parseReportLink("https://overhype.me/o/../../admin")).toBeNull();
    // A malformed escape reads as no link, never a crash (Codex, PR #1517 round 2).
    expect(parseReportLink("https://overhype.me/api/storage/objects/uploads/%E0%A4%A")).toBeNull();
    expect(parseReportLink("https://overhype.me/api/storage/objects/uploads/%ZZ")).toBeNull();
    // Another site's link names nothing here, whatever its path (Codex, PR #1517 round 9).
    expect(parseReportLink("https://example.org/facts/42")).toBeNull();
    expect(parseReportLink("//example.org/o/AbC123xyz")).toBeNull();
    expect(parseReportLink("http://overhype.me/facts/42")).toBeNull();
  });
});

describe("reportDetailsLimit", () => {
  it("matches the server's limit for each category (Codex, PR #1517 round 8)", () => {
    expect(reportDetailsLimit("copyright")).toBe(4000);
    expect(reportDetailsLimit("about_me")).toBe(2000);
    expect(reportDetailsLimit("minor")).toBe(2000);
    for (const c of ["spam", "harassment", "sexual_violent", "other", null]) expect(reportDetailsLimit(c)).toBe(1000);
  });
});

describe("reportPath (Issue #1634)", () => {
  it("is read back by parseReportLink as the same item, for each kind the Report control is on", () => {
    expect(parseReportLink(reportPath({ kind: "overhype", key: "AbC123xyz" }))).toEqual({ kind: "overhype", key: "AbC123xyz" });
    expect(parseReportLink(reportPath({ kind: "ai_image", key: "Zz99yy88" }))).toEqual({ kind: "ai_image", key: "Zz99yy88" });
    expect(parseReportLink(reportPath({ kind: "fact", key: "42" }))).toEqual({ kind: "fact", key: "42" });
    expect(parseReportLink(reportPath({ kind: "comment", key: "7", factId: 42 }))).toEqual({ kind: "comment", key: "7" });
  });
});
