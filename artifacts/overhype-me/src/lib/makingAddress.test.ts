/**
 * @purpose Proves where a make button leads for every combination of what is made, whether the visitor is signed in and whether the fact can be drawn, unknowns included (docs/plans/PLAN_MAKING_PAGES.md, PI-10, MNC-4).
 */
import { describe, expect, it } from "vitest";
import { makingHref } from "./makingAddress";

const page = (kind: string) => `/facts/7/${kind}`;
const signUp = (kind: string) => `/signup?from=${encodeURIComponent(page(kind))}`;

describe("makingHref", () => {
  it("leads to the making page itself unless the visitor is known to be signed out", () => {
    for (const signedIn of [true, null]) for (const kind of ["meme", "overhype"] as const) for (const drawable of [true, false, null]) {
      expect(makingHref({ kind, factId: 7, signedIn, drawable })).toBe(page(kind));
    }
  });
  it("signed out, a meme never waits to know whether the fact can be drawn", () => {
    for (const drawable of [true, false, null]) expect(makingHref({ kind: "meme", factId: 7, signedIn: false, drawable })).toBe(signUp("meme"));
  });
  it("signed out, an Overhype goes to sign-up, stays with a fact that has nothing to draw, and has no answer until that is known", () => {
    const to = (drawable: boolean | null) => makingHref({ kind: "overhype", factId: 7, signedIn: false, drawable });
    expect([to(true), to(false), to(null)]).toEqual([signUp("overhype"), page("overhype"), null]);
  });
});
