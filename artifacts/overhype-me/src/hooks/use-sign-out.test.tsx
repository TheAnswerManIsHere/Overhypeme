/**
 * @purpose Proves signing out makes analytics forget the member, before the session is ended and the page replaced.
 * @subsystem accounts-auth
 */
import { expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const order = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/analytics", async (original) => ({
  ...(await original<object>()),
  resetIdentity: () => { order.push("resetIdentity"); },
  forgetPersonalise: () => { order.push("forgetPersonalise"); },
}));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ logout: async () => { order.push("logout"); } }) }));
vi.mock("@/hooks/use-person-name", async (original) => ({ ...(await original<object>()), usePersonName: () => ({ reset: () => undefined }) }));

import { useSignOut } from "./use-sign-out";

it("analytics forgets the member, then the session ends", async () => {
  const { result } = renderHook(() => useSignOut());
  await result.current();
  expect(order).toEqual(["resetIdentity", "forgetPersonalise", "logout"]);
});
