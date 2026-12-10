import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HeroFactCard } from "./HeroFactCard";

let short = false;
let mobile = true;
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Sam", pronouns: "she/her", isFallback: false }) }));
vi.mock("@/hooks/use-record-display", () => ({ useRecordDisplay: () => undefined }));
vi.mock("@/contexts/fact-expansion-context", () => ({ useFactExpansion: () => ({ isExpanded: () => false, toggle: () => undefined, collapse: () => undefined, getDraft: () => "", setDraft: () => undefined }) }));
vi.mock("../FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("../FactComments", () => ({ FactComments: () => null }));
vi.mock("../example-mask/MaskedExample", () => ({ MaskedExampleImage: () => <span data-testid="masked" /> }));
vi.mock("@/hooks/use-mobile", () => ({ useShortScreen: () => short, useIsMobile: () => mobile }));

const fact = { id: 42, text: "{NAME} wins.", hashtags: [], rank: 1, commentCount: 0 } as never;
const picture = (source: "own" | "example", shape: "portrait" | "landscape") =>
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

describe("a portrait picture's fit", () => {
  it.each([
    ["tablet and up: whole, the card's full height", false, "object-contain"],
    ["a phone: fills the column", true, "object-cover"],
  ])("%s", (_label, isMobile, fit) => {
    short = false;
    mobile = isMobile;
    render(<HeroFactCard fact={fact} showRank={false} picture={picture("own", "portrait")} />);
    expect(screen.getByTestId("hero-picture").querySelector("img")!.className).toContain(fit);
    mobile = true;
  });
});
