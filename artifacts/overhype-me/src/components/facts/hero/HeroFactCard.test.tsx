import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HeroFactCard } from "./HeroFactCard";

let short = false;
let mobile = true;
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Sam", pronouns: "she/her", isFallback: false }) }));
vi.mock("@/hooks/use-record-display", () => ({ useRecordDisplay: () => undefined }));
vi.mock("@/contexts/fact-expansion-context", () => ({ useReopenLeftCard: () => undefined, useFactExpansion: () => ({ isExpanded: () => false, toggle: () => undefined, collapse: () => undefined, getDraft: () => "", setDraft: () => undefined }) }));
vi.mock("../FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("../FactComments", () => ({ FactComments: () => null }));
vi.mock("../example-mask/MaskedExample", () => ({ MaskedExampleImage: () => <span data-testid="masked" /> }));
vi.mock("@/hooks/use-mobile", () => ({ useShortScreen: () => short, useIsMobile: () => mobile }));

const fact = { id: 42, text: "{NAME} wins.", hashtags: [], rank: 1, commentCount: 0 } as never;
const picture = (source: "own" | "example", shape: "portrait" | "square" | "landscape") =>
  ({ factId: 42, imageUrl: "/p.png", source, shape, faceMask: null }) as never;

describe("the hero card's picture opens the fact's page", () => {
  const cases: [string, boolean, unknown][] = [
    ["portrait, own", false, picture("own", "portrait")],
    ["portrait, example", false, picture("example", "portrait")],
    ["landscape, own", false, picture("own", "landscape")],
    ["landscape, example", false, picture("example", "landscape")],
    ["placeholder", false, undefined],
    ["short screen, portrait", true, picture("own", "portrait")],
    ["short screen, landscape", true, picture("example", "landscape")],
    ["short screen, placeholder", true, undefined],
  ];
  it.each(cases)("%s", (_label, isShort, pic) => {
    short = isShort;
    render(<HeroFactCard fact={fact} showRank={false} picture={pic as never} />);
    const link = screen.getByTestId("hero-picture-link");
    expect(link.getAttribute("href")).toBe("/facts/42");
    expect(screen.getByTestId("hero-picture").contains(link)).toBe(true);
    // The text already carries this link by name: the picture's copy is not a second tab stop.
    expect(link.getAttribute("tabindex")).toBe("-1");
    expect(link.getAttribute("aria-hidden")).toBe("true");
    expect(link.querySelector("img, [data-testid='masked'], [data-testid='hero-placeholder']")).not.toBeNull();
    // The text comes before the picture in the page, as it does on screen, so Tab
    // order matches what the eye reads (the keyboard guard's reordered-container rule).
    const textLink = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/facts/42")!;
    expect(textLink.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector("[class*='row-reverse']")).toBeNull();
  });
});

describe("a portrait picture's column", () => {
  function loadAs(img: HTMLImageElement, w: number, h: number) {
    Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
    fireEvent.load(img);
  }
  it("tablet and up: as wide as the picture is at the card's height, uncropped and with no box behind it", () => {
    short = false;
    mobile = false;
    try {
      render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "portrait")} />);
      const col = screen.getByTestId("hero-picture");
      expect(col.className).toContain("w-[45%]"); // the phone's share until the picture's proportions are known
      loadAs(col.querySelector("img")!, 9, 16);
      expect(col.style.width).toBe("calc(max(300px, calc(var(--upright-h, 100svh) * 0.44)) * 0.5625)");
      expect(col.className).not.toContain("w-[45%]");
      expect(col.className).not.toContain("bg-secondary");
      expect(col.querySelector("img")!.className).toContain("object-cover");
    } finally { mobile = true; }
  });
  it("a phone: the column keeps its share, the picture filling it", () => {
    short = false;
    mobile = true;
    render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "portrait")} />);
    const col = screen.getByTestId("hero-picture");
    loadAs(col.querySelector("img")!, 9, 16);
    expect(col.className).toContain("w-[45%]");
    expect(col.style.width).toBe("");
  });
});

describe("a square picture sits under the fact, whole, as a landscape one does (David, 2026-12-17)", () => {
  it.each([["own", true], ["example", true], ["own", false], ["example", false]] as const)("%s, mobile %s", (source, isMobile) => {
    short = false;
    mobile = isMobile;
    try {
      render(<HeroFactCard fact={fact} showRank={false} picture={picture(source, "square")} />);
      expect(screen.getByTestId("hero-fact-card").getAttribute("data-picture-side")).toBe("bottom");
      expect(screen.queryByTestId("hero-body")).toBeNull();
      const box = screen.getByTestId("hero-picture");
      expect(box.className).toContain("aspect-square");
      if (source === "own") expect(box.querySelector("img")!.className).toContain("object-contain");
    } finally { mobile = true; }
  });
  it("a landscape picture keeps its 16:9 box", () => {
    short = false;
    render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "landscape")} />);
    expect(screen.getByTestId("hero-picture").className).toContain("aspect-[16/9]");
  });
  it("a portrait picture still runs down the right side", () => {
    short = false;
    render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "portrait")} />);
    expect(screen.getByTestId("hero-fact-card").getAttribute("data-picture-side")).toBe("right");
  });
  it("a short screen: a square picture beside the text, whole", () => {
    short = true;
    try {
      render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "square")} />);
      expect(screen.getByTestId("hero-picture").querySelector("img")!.className).toContain("object-contain");
    } finally { short = false; }
  });
});
