import { describe, expect, it } from "vitest";
import { fileNameFor } from "@/lib/download";

describe("a saved picture's name", () => {
  it("ends as what is served", () => {
    expect(fileNameFor("ai-image-abc", "image/jpeg")).toBe("ai-image-abc.jpg");
    expect(fileNameFor("ai-image-abc", "image/jpeg; charset=x")).toBe("ai-image-abc.jpg");
    expect(fileNameFor("ai-image-abc", "image/png")).toBe("ai-image-abc.png");
    expect(fileNameFor("ai-image-abc", "")).toBe("ai-image-abc");
  });
});
