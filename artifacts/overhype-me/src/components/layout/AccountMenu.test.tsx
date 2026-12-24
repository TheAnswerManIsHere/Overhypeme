/** The header's avatar is the member's photo, says where it goes, and goes there when pressed (Issue #1971). */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ role: "registered" }) }));

import { AccountMenuAvatarTrigger } from "./AccountMenu";

afterEach(cleanup);

it("shows the photo it is given and answers a press", () => {
  const onClick = vi.fn();
  render(<AccountMenuAvatarTrigger avatarUrl="/api/storage/objects/uploads/mine" fallbackInitial="A" onClick={onClick} />);
  const avatar = screen.getByRole("button", { name: "Open your profile" });
  expect(avatar.querySelector("img")!.getAttribute("src")).toMatch(/^\/api\/storage\/objects\/uploads\/mine(\?|$)/);
  fireEvent.click(avatar);
  expect(onClick).toHaveBeenCalledTimes(1);
});
