// The counter-notice link's token held through a sign-in (docs/plans/PLAN_UPGRADE_RETURN.md, MNC-7): the one this sign-in left with opens, and an older one it replaced is gone for good.
import { expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { noteSignInLeadsTo, writingAdapter } from "@/lib/writing";
import { useHeldLinkToken } from "./use-held-link-token";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "a" }, isLoading: false }) }));

it("opens the newer, and keeps no older one", async () => {
  window.history.replaceState(null, "", "/counter-notice");
  const held = (userId: string | null) => writingAdapter<string>({ form: "link.notice", userId, store: "tab" });
  void held("a").save("older");
  void held(null).save("newer");
  noteSignInLeadsTo("/counter-notice");
  const page = renderHook(() => useHeldLinkToken("notice", null));
  await waitFor(() => expect(page.result.current).toBe("newer"));
  page.unmount();
  expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/older|newer/);
});
