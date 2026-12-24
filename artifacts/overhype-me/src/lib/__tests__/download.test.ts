import { describe, expect, it } from "vitest";
import { fileNameFor } from "@/lib/download";

describe("a saved picture's name", () => {
  it("ends as what is served", () => {
    expect(fileNameFor("overhype-abc", "image/jpeg")).toBe("overhype-abc.jpg");
    expect(fileNameFor("overhype-abc", "image/jpeg; charset=x")).toBe("overhype-abc.jpg");
    expect(fileNameFor("overhype-abc", "image/png")).toBe("overhype-abc.png");
    expect(fileNameFor("overhype-abc", "")).toBe("overhype-abc");
  });
});
