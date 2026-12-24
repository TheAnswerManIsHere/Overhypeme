/**
 * @purpose Shared vitest setup: lets the timers a test file's last clean-up started run before the file's jsdom window is torn down, so none fires into a window that is gone and fails the whole run.
 * @subsystem frontend-shell
 *
 * When a dialog closes, Radix's focus scope sends its last event from a
 * zero-delay timer. Testing Library closes whatever is still open after each
 * test, so a file whose last test leaves a dialog open starts that timer just
 * before the window goes. Fired afterwards, it throws outside any test, and
 * vitest fails the run with every test passing (Issue #2201).
 */
import { afterAll } from "vitest";

// Kept from before any test: a file may end with fake timers still on, and a
// fake timer would never fire.
const realSetTimeout = globalThis.setTimeout;

/** Resolves after every zero-delay timer already started: Node runs timers of one delay in the order they were set. */
export function settleTimers(): Promise<void> {
  return new Promise((resolve) => {
    realSetTimeout(resolve, 0);
  });
}

// Registered before a file's own hooks, so it runs after them.
afterAll(settleTimers);
