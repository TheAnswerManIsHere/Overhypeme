/**
 * The face cut-out where the public sees it (prototype, Issue #1733; plan PLAN_EXAMPLE_MASK.md, the ci lane): the switch changes every example on the page at once and is remembered; an example with no oval shows untouched and tagged; a member's own picture on the hero card is never covered.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MaskedExampleImage, MaskSwitch, setMaskMode } from "./MaskedExample";

vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Sam", pronouns: "she/her", isFallback: false }), useSuppliedName: () => "Sam" }));
vi.mock("@/hooks/use-record-display", () => ({ useRecordDisplay: () => undefined }));
vi.mock("@/contexts/fact-expansion-context", () => ({ useFactExpansion: () => ({ isExpanded: () => false, toggle: () => undefined, getDraft: () => "", setDraft: () => undefined }) }));
vi.mock("../FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("../FactComments", () => ({ FactComments: () => null }));

const mask = { oval: { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, label: null, bend: null };

afterEach(() => act(() => setMaskMode("cutout")));

describe("the public's cut-out", () => {
  it("flips every example on the page with one switch, and remembers it", () => {
    render(
      <>
        <MaskedExampleImage src="/a.png" faceMask={mask} suppliedName={null} alt="" />
        <MaskedExampleImage src="/b.png" faceMask={mask} suppliedName={null} alt="" />
        <MaskSwitch />
      </>,
    );
    // jsdom has no canvas, so drawing fails and the picture shows untouched; the state still says cut-out was asked for.
    const states = () => screen.getAllByTestId("masked-example").map((e) => e.getAttribute("data-mask-state"));
    expect(states().every((s) => s !== "untouched")).toBe(true);
    fireEvent.click(screen.getByTestId("mask-switch-untouched"));
    expect(states()).toEqual(["untouched", "untouched"]);
    expect(window.localStorage.getItem("overhype.prototype.exampleMask")).toBe("untouched");
    expect(screen.getByTestId("mask-switch-untouched").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows an example with no oval untouched, tagged, and drops the tag when switched to untouched", () => {
    render(<><MaskedExampleImage src="/c.png" faceMask={null} suppliedName={null} alt="" /><MaskSwitch /></>);
    expect(screen.getByTestId("masked-example").getAttribute("data-mask-state")).toBe("no-oval");
    expect(screen.getByTestId("masked-example").querySelector("img")!.getAttribute("src")).toBe("/c.png");
    expect(screen.getByTestId("no-oval-tag")).toBeTruthy();
    fireEvent.click(screen.getByTestId("mask-switch-untouched"));
    expect(screen.queryByTestId("no-oval-tag")).toBeNull();
  });

  it("never covers a member's own picture on the hero card", async () => {
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    const fact = { id: 5, text: "{NAME} wins.", hashtags: [], rank: 1 } as never;
    const { container } = render(<HeroFactCard fact={fact} showRank={false} picture={{ factId: 5, imageUrl: "/own.png", source: "own", shape: "portrait", faceMask: mask }} />);
    expect(container.querySelector("[data-testid=masked-example]")).toBeNull();
    expect(container.querySelector("img[src='/own.png']")).toBeTruthy();
  });
});
