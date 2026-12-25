import { describe, expect, it } from "vitest";
import { shareChoices } from "../shareChoices";

const ALL = ["twitter", "whatsapp", "facebook", "linkedin", "telegram"];
const phone = { handheld: true, iPhone: false, sheet: true };
const computer = { handheld: false, iPhone: false, sheet: true };

describe("what Share offers", () => {
  it.each([
    ["an Overhype on a phone with a sheet", phone, true, ["link", "picture", "copy", "email"], []],
    ["a fact on a phone with a sheet", phone, false, ["link", "copy", "email"], []],
    ["an Overhype on a phone with no sheet", { ...phone, sheet: false }, true, ["copy", "networks", "email", "download"], ALL],
    ["a fact on an iPhone with no sheet", { ...phone, iPhone: true, sheet: false }, false, ["copy", "networks", "email"], ["twitter", "whatsapp", "linkedin", "telegram"]],
    ["an Overhype on a computer with a sheet", computer, true, ["copy", "networks", "email", "download", "more"], ALL],
    ["a fact on a computer with no sheet", { ...computer, sheet: false }, false, ["copy", "networks", "email"], ALL],
  ])("%s", (_what, device, hasPicture, order, networks) => {
    expect(shareChoices(device, hasPicture)).toEqual({ order, networks });
  });
});
