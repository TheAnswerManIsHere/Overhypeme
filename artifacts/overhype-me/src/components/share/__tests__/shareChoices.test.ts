import { describe, expect, it } from "vitest";
import { shareChoices } from "../shareChoices";

describe("what Share offers", () => {
  it.each([
    ["a meme on a phone with a sheet", true, true, true, ["link", "picture", "copy", "email"]],
    ["a fact on a phone with a sheet", true, true, false, ["sheet", "copy", "networks", "email"]],
    ["a meme on a phone with no sheet", true, false, true, ["copy", "networks", "email"]],
    ["a meme on a computer with a sheet", false, true, true, ["sheet", "copy", "networks", "email"]],
    ["a meme on a computer with no sheet", false, false, true, ["copy", "networks", "email"]],
  ])("%s", (_what, handheld, sheet, hasPicture, offered) => {
    expect(shareChoices({ handheld, sheet }, hasPicture)).toEqual(offered);
  });
});
