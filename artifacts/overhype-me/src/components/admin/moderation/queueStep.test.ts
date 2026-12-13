import { describe, expect, it } from "vitest";
import { stepFrom } from "./queueStep";

const page = [{ id: 1 }, { id: 2 }, { id: 3 }];

describe("stepFrom: one step through the queue's current page", () => {
  it("moves one fact either way from the middle", () => {
    expect(stepFrom(page, 2, "next")?.id).toBe(3);
    expect(stepFrom(page, 2, "previous")?.id).toBe(1);
  });

  it("does not move past either end, and never wraps", () => {
    expect(stepFrom(page, 1, "previous")).toBeNull();
    expect(stepFrom(page, 3, "next")).toBeNull();
    expect(stepFrom(page, 1, "next")?.id).toBe(2);
    expect(stepFrom(page, 3, "previous")?.id).toBe(2);
  });

  it("with none open, Next opens the first and Previous the last", () => {
    expect(stepFrom(page, null, "next")?.id).toBe(1);
    expect(stepFrom(page, null, "previous")?.id).toBe(3);
  });

  it("with the open fact no longer on the page, Next opens the first and Previous the last", () => {
    expect(stepFrom(page, 99, "next")?.id).toBe(1);
    expect(stepFrom(page, 99, "previous")?.id).toBe(3);
  });

  it("moves nowhere on an empty page, or a page holding only the open fact", () => {
    expect(stepFrom([], null, "next")).toBeNull();
    expect(stepFrom([], 4, "previous")).toBeNull();
    expect(stepFrom([{ id: 4 }], 4, "next")).toBeNull();
    expect(stepFrom([{ id: 4 }], 4, "previous")).toBeNull();
    expect(stepFrom([{ id: 4 }], 9, "next")?.id).toBe(4);
  });
});
