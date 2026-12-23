// The counter-notice link's token held through a journey (docs/plans/PLAN_UPGRADE_RETURN.md, MNC-7): kept on the way through Pricing or a sign-in, gone on any other page, and the one this sign-in left with is the one that opens.
import { beforeEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { endPassing, noteSignInLeadsTo, writingAdapter } from "@/lib/writing";
import { useHeldLinkToken } from "./use-held-link-token";
import { leaveWithWork, onCantSave, registerWork } from "@/lib/leavingWork";

let user: { id: string } | null = null;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user, isLoading: false }) }));
const PAGE = "/copyright/counter-notice";
/** As the app does: the address changes first, and the old page goes a moment later. */
const goTo = (path: string) => { window.history.replaceState(null, "", path); endPassing(path); };
const open = (link: string | null) => { goTo(PAGE); return renderHook(() => useHeldLinkToken("notice", link)); };
const held = () => /secret/.test(JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));
beforeEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); user = { id: "a" }; });

it("stays through Pricing and checkout, however slowly they open, and is there on coming back", async () => {
  const page = open("secret");
  leaveWithWork(() => goTo("/pricing"));
  goTo("/checkout");
  page.unmount();
  const back = open(null);
  await waitFor(() => expect(back.result.current).toBe("secret"));
});

it("is gone once Pricing is left for any other page, and after choosing to stay and leaving by a link", () => {
  const page = open("secret");
  leaveWithWork(() => goTo("/pricing"));
  page.unmount();
  expect(held()).toBe(true);
  goTo("/library");
  expect(held()).toBe(false);

  const again = open("secret");
  const refuse = registerWork(() => false);
  const done = onCantSave(() => undefined); // Stay here
  leaveWithWork(() => goTo("/pricing"));
  refuse(); done();
  goTo("/library");
  again.unmount();
  expect(held()).toBe(false);
});

it("goes with a signed-out writer through a sign-in, in place of an older one, which is gone for good", async () => {
  goTo(PAGE);
  void writingAdapter<string>({ form: "link.notice", userId: "a", store: "tab", passing: true }).save("older");
  user = null;
  const page = open("secret");
  goTo("/login");
  page.unmount();
  noteSignInLeadsTo(PAGE);
  user = { id: "a" };
  const back = open(null);
  await waitFor(() => expect(back.result.current).toBe("secret"));
  expect(JSON.stringify({ ...sessionStorage })).not.toContain("older");
});
