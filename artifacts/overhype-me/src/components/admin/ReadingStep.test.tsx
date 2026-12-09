/**
 * ReadingStep — the Reading step's states (Issue #1018, increment 1.2c-ii):
 * no run → "Write the reading"; pending → live note; failed → why + "Try
 * again"; ok → the draft note, editable, approved as shown, with the research
 * beneath it. Polling never overwrites what the moderator is typing.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { FactReadingView, ReviewReadingView } from "@workspace/api-zod";
import { ReadingStep } from "./ReadingStep";

function run(overrides: Partial<FactReadingView> = {}): FactReadingView {
  return {
    id: 7,
    status: "ok",
    research: {
      references: [{
        phrase: "Shark Week",
        meaning: "A TV week of shark documentaries; here the sharks watch Alex.",
        pictureImplication: "Sharks watching Alex on TV, NOT Alex watching sharks.",
        sources: [{ title: "Shark Week", url: "https://example.com/shark-week" }],
      }],
    },
    draftNote: "Normally people watch sharks; here sharks hold a week for Alex.",
    error: null,
    createdAt: "2026-11-18T00:00:00.000Z",
    completedAt: "2026-11-18T00:01:00.000Z",
    ...overrides,
  };
}
const view = (latest: FactReadingView | null): ReviewReadingView => ({ latest, approved: null });

describe("ReadingStep", () => {
  it("no run: offers to write the reading", async () => {
    const onRetry = vi.fn(async () => {});
    render(<ReadingStep reading={view(null)} onApprove={async () => null} onRetry={onRetry} />);
    await act(async () => { fireEvent.click(screen.getByTestId("reading-start")); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("pending: says the fact is being read, live, with no approve", () => {
    render(<ReadingStep reading={view(run({ status: "pending", draftNote: null, research: null }))} onApprove={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-pending").textContent).toMatch(/Reading the fact/);
    expect(screen.queryByTestId("approve-reading")).toBeNull();
  });

  it("failed: says why and offers Try again", async () => {
    const onRetry = vi.fn(async () => {});
    render(<ReadingStep reading={view(run({ status: "failed", draftNote: null, research: null, error: "The reading could not be written: timeout" }))} onApprove={async () => null} onRetry={onRetry} />);
    expect(screen.getByTestId("reading-failed").textContent).toMatch(/timeout/);
    await act(async () => { fireEvent.click(screen.getByTestId("reading-retry")); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("ok: shows the draft and the research, and approves the note as edited", async () => {
    const onApprove = vi.fn(async () => null);
    render(<ReadingStep reading={view(run())} onApprove={onApprove} onRetry={async () => {}} />);
    expect((screen.getByTestId("reading-note") as HTMLTextAreaElement).value).toMatch(/sharks hold a week/);
    expect(screen.getByTestId("reading-research").textContent).toMatch(/Sharks watching Alex on TV/);
    fireEvent.change(screen.getByTestId("reading-note"), { target: { value: "  The sharks are the audience.  " } });
    await act(async () => { fireEvent.click(screen.getByTestId("approve-reading")); });
    expect(onApprove).toHaveBeenCalledWith("The sharks are the audience.", 7);
  });

  it("ok with no references: says so", () => {
    render(<ReadingStep reading={view(run({ research: { references: [] } }))} onApprove={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-no-references")).toBeTruthy();
  });

  it("an empty note cannot be approved", () => {
    render(<ReadingStep reading={view(run())} onApprove={async () => null} onRetry={async () => {}} />);
    fireEvent.change(screen.getByTestId("reading-note"), { target: { value: "   " } });
    expect((screen.getByTestId("approve-reading") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a refusal is shown on the step", async () => {
    render(<ReadingStep reading={view(run())} onApprove={async () => "A newer reading replaced the one on your screen."} onRetry={async () => {}} />);
    await act(async () => { fireEvent.click(screen.getByTestId("approve-reading")); });
    expect(screen.getByTestId("reading-approve-error").textContent).toMatch(/newer reading/);
  });

  it("polling the same run keeps the moderator's edit; a new run reseeds the editor", () => {
    const { rerender } = render(<ReadingStep reading={view(run())} onApprove={async () => null} onRetry={async () => {}} />);
    fireEvent.change(screen.getByTestId("reading-note"), { target: { value: "My correction." } });
    rerender(<ReadingStep reading={view(run())} onApprove={async () => null} onRetry={async () => {}} />);
    expect((screen.getByTestId("reading-note") as HTMLTextAreaElement).value).toBe("My correction.");
    rerender(<ReadingStep reading={view(run({ id: 8, draftNote: "A fresh draft." }))} onApprove={async () => null} onRetry={async () => {}} />);
    expect((screen.getByTestId("reading-note") as HTMLTextAreaElement).value).toBe("A fresh draft.");
  });
});

/** Past the first pass (Issue #1764): the review is at gags or test_renders. */
describe("ReadingStep past the first pass", () => {
  const approved = (readingId: number, text = "The sharks are the audience.") =>
    ({ text, readingId, approvedBy: "admin", approvedAt: "2026-11-18T00:02:00.000Z" });
  const revisit = (latest: FactReadingView | null, readingId: number, lastOk: FactReadingView | null = null): ReviewReadingView =>
    ({ latest, approved: approved(readingId), lastOk });

  it("shows the approved note and the AI's original draft of its own reading, read-only, with no Approve", () => {
    render(<ReadingStep reading={revisit(run(), 7)} firstPass={false} stage="test_renders"
      onApprove={async () => null} onUseNote={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-approved-note").textContent).toMatch(/The sharks are the audience/);
    // The approved text was edited from the draft; the draft is still shown.
    expect(screen.getByTestId("reading-original-draft").textContent).toMatch(/sharks hold a week/);
    expect(screen.getByTestId("reading-research").textContent).toMatch(/Sharks watching Alex on TV/);
    expect(screen.queryByTestId("approve-reading")).toBeNull();
    expect(screen.queryByTestId("use-reading-note")).toBeNull();
    expect(screen.getByTestId("reading-run-again")).toBeTruthy();
  });

  it("runs the reading again", async () => {
    const onRetry = vi.fn(async () => {});
    render(<ReadingStep reading={revisit(run(), 7)} firstPass={false} stage="gags"
      onApprove={async () => null} onUseNote={async () => null} onRetry={onRetry} />);
    await act(async () => { fireEvent.click(screen.getByTestId("reading-run-again")); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("a newer run pending: the approved note, the live line and the last finished reading stay shown", () => {
    render(<ReadingStep reading={revisit(run({ id: 8, status: "pending", draftNote: null, research: null }), 7, run())}
      firstPass={false} stage="test_renders" onApprove={async () => null} onUseNote={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-approved-note")).toBeTruthy();
    expect(screen.getByTestId("reading-pending")).toBeTruthy();
    expect(screen.getByTestId("reading-original-draft").textContent).toMatch(/sharks hold a week/);
    expect(screen.getByTestId("reading-research")).toBeTruthy();
    expect(screen.queryByTestId("reading-run-again")).toBeNull();
  });

  it("a newer run failed: says why, offers Try again, keeps the approved note and last research", () => {
    render(<ReadingStep reading={revisit(run({ id: 8, status: "failed", draftNote: null, research: null, error: "timeout" }), 7, run())}
      firstPass={false} stage="gags" onApprove={async () => null} onUseNote={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-failed").textContent).toMatch(/timeout/);
    expect(screen.getByTestId("reading-approved-note")).toBeTruthy();
    expect(screen.getByTestId("reading-research")).toBeTruthy();
  });

  it("a newer finished run: its draft is offered, and Use this note sends the text as edited and its reading id", async () => {
    const onUseNote = vi.fn(async () => null);
    const newer = run({ id: 8, draftNote: "Sharks schedule a week around Alex." });
    render(<ReadingStep reading={revisit(newer, 7)} firstPass={false} stage="test_renders"
      onApprove={async () => null} onUseNote={onUseNote} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-new-draft").textContent).toMatch(/Nothing changes until you use it/);
    expect(screen.getByTestId("reading-new-draft").textContent).toMatch(/Your gags and their renders stay as they are/);
    fireEvent.change(screen.getByTestId("reading-new-note"), { target: { value: "  Sharks plan around Alex.  " } });
    await act(async () => { fireEvent.click(screen.getByTestId("use-reading-note")); });
    expect(onUseNote).toHaveBeenCalledWith("Sharks plan around Alex.", 8);
  });

  it("at the gags stage, says untouched gags take the new ideas", () => {
    render(<ReadingStep reading={revisit(run({ id: 8 }), 7)} firstPass={false} stage="gags"
      onApprove={async () => null} onUseNote={async () => null} onRetry={async () => {}} />);
    expect(screen.getByTestId("reading-new-draft").textContent).toMatch(/gags you edited are kept/);
  });

  it("shows a refusal from Use this note", async () => {
    render(<ReadingStep reading={revisit(run({ id: 8 }), 7)} firstPass={false} stage="gags"
      onApprove={async () => null} onUseNote={async () => "A newer reading replaced the one on your screen."} onRetry={async () => {}} />);
    await act(async () => { fireEvent.click(screen.getByTestId("use-reading-note")); });
    expect(screen.getByTestId("reading-use-error").textContent).toMatch(/newer reading replaced/);
  });
});

