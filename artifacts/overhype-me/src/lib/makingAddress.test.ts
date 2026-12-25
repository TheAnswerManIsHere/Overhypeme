/**
 * @purpose Proves where a make button leads for every combination of what is made, whether the visitor is signed in and whether the fact can be drawn, unknowns included (docs/plans/PLAN_MAKING_PAGES.md, PI-10, MNC-4).
 */
import { describe, expect, it } from "vitest";
import { makingHref } from "./makingAddress";

const page = (kind: string) => `/facts/7/${kind}`;
const signUp = (kind: string) => `/signup?from=${encodeURIComponent(page(kind))}`;

describe("makingHref", () => {
  it("leads to the making page itself unless the visitor is known to be signed out", () => {
    for (const signedIn of [true, null]) for (const kind of ["overhype", "ai-image"] as const) for (const drawable of [true, false, undefined]) {
      expect(makingHref({ kind, factId: 7, signedIn, drawable })).toBe(page(kind));
    }
  });
  it("signed out, an Overhype never waits to know whether the fact can be drawn", () => {
    for (const drawable of [true, false, undefined]) expect(makingHref({ kind: "overhype", factId: 7, signedIn: false, drawable })).toBe(signUp("overhype"));
  });
  it("signed out, an Overhype goes to sign-up, and stays with a fact that has nothing to draw", () => {
    const to = (drawable: boolean) => makingHref({ kind: "ai-image", factId: 7, signedIn: false, drawable });
    expect([to(true), to(false)]).toEqual([signUp("ai-image"), page("ai-image")]);
  });
});
