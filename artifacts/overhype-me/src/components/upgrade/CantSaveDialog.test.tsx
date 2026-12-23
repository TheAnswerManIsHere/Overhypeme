// The question before leaving loses work this browser would not keep (docs/plans/PLAN_UPGRADE_RETURN.md, increment 2).
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { leaveWithWork, registerWork } from "@/lib/leavingWork";
import { CantSaveDialog } from "./CantSaveDialog";

afterEach(cleanup);

it("staying goes nowhere, and leaving anyway goes; work that was kept asks nothing", async () => {
  render(<CantSaveDialog />);
  const go = vi.fn();
  let keeps = false;
  const close = registerWork(() => keeps);
  act(() => leaveWithWork(go));
  fireEvent.click(await screen.findByRole("button", { name: "Stay here" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Stay here" })).toBeNull());
  expect(go).not.toHaveBeenCalled();
  act(() => leaveWithWork(go));
  fireEvent.click(await screen.findByRole("button", { name: "Leave anyway" }));
  expect(go).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Stay here" })).toBeNull());
  keeps = true;
  act(() => leaveWithWork(go));
  expect(go).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "Stay here" })).toBeNull();
  close();
});
