/**
 * @purpose Proves what the welcome panel shows for each state of its facts and its picture (Issue #1731): loading, none, failed, kept through a failed refresh, fewer than three; and a picture missing, failed, mislabelled or replaced; with the name box the same element throughout.
 * @subsystem public-site
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const FACTS = [
  { id: 1, text: "{NAME} taught {POSS} shadow to fetch." },
  { id: 2, text: "{NAME} can hear sign language." },
  { id: 3, text: "Clocks ask {NAME} what time it is." },
];
const refetch = vi.fn();
let facts: Record<string, unknown>;
let picture: Record<string, unknown> | null;
vi.mock("@workspace/api-client-react", () => ({ useListFacts: () => facts, getListFactsQueryKey: () => ["facts"] }));
vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map(picture ? [[1, picture]] : []) }));

import { useIdentityDraft } from "./identityDraft";
import { FRONT_DOOR_IDS, WelcomePanel } from "./WelcomePanel";

function Panel() {
  const draft = useIdentityDraft({ name: null, pronouns: null });
  return <WelcomePanel ids={FRONT_DOOR_IDS} draft={draft} onSave={() => {}} onSkip={() => {}} signInHref="/login" />;
}
const answered = (list = FACTS, total = 412) => ({ data: { facts: list, total }, isPending: false, isError: false, isFetching: false, isFetched: true, refetch });
const arrangement = () => screen.getByTestId("welcome-hero").getAttribute("data-arrangement");
const img = () => screen.getByTestId("welcome-hero").querySelector("img");
function loads(w: number, h: number) {
  const el = img()!;
  Object.defineProperty(el, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(el, "naturalHeight", { value: h, configurable: true });
  fireEvent.load(el);
}

beforeEach(() => {
  refetch.mockReset();
  facts = answered();
  picture = null;
});

describe("the welcome panel's facts", () => {
  it("says nothing is wrong while they load", () => {
    facts = { data: undefined, isPending: true, isError: false, isFetching: true, isFetched: false, refetch };
    render(<Panel />);
    expect(screen.queryByTestId("welcome-no-facts")).toBeNull();
  });

  // With no data ever returned, a retry is pending again and drops its error, as
  // the first load was; only isFetched tells the two apart.
  it.each([
    ["a failed load", () => ({ data: undefined, isPending: false, isError: true, isFetching: false, isFetched: true, refetch }), { isPending: true, isError: false, isFetching: true }],
    ["an empty list", () => answered([], 0), { isFetching: true }],
  ])("after %s, says so once and tries again when asked, showing that it is trying", (_, state, retrying) => {
    facts = state();
    const { rerender } = render(<Panel />);
    expect(screen.getAllByText("The facts didn't load.")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    facts = { ...facts, ...retrying };
    rerender(<Panel />);
    expect(screen.getAllByText("The facts didn't load.")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Trying again…" })).toHaveProperty("disabled", true);
  });

  it("keeps the facts it holds when a refresh fails", () => {
    facts = { ...answered(), isError: true };
    render(<Panel />);
    expect(screen.getByTestId("welcome-hero-fact").textContent).toContain("Your Name taught his shadow");
    expect(screen.queryByTestId("welcome-no-facts")).toBeNull();
  });

  it("with fewer than three, shows those, with no empty rows and no count", () => {
    facts = answered(FACTS.slice(0, 2), 2);
    render(<Panel />);
    expect(screen.getByTestId("welcome-more-facts").children).toHaveLength(1);
    expect(screen.queryByTestId("welcome-count")).toBeNull();
  });
});

describe("the welcome panel's picture", () => {
  const tall = { factId: 1, imageUrl: "/tall.jpg", source: "own", shape: "portrait" };

  it("keeps the same name box, and what is typed, through every arrangement", () => {
    const { rerender } = render(<Panel />);
    const box = screen.getByTestId("welcome-name-input") as HTMLInputElement;
    const same = (expected: string) => {
      expect(arrangement()).toBe(expected);
      expect(screen.getByTestId("welcome-name-input")).toBe(box);
      expect(box.value).toBe("Andr");
    };
    fireEvent.change(box, { target: { value: "Andr" } });
    same("none");
    picture = tall;
    rerender(<Panel />);
    same("beside");
    loads(1600, 900);
    same("wide");
    fireEvent.error(img()!);
    same("none");
    expect(img()).toBeNull();
    facts = answered([], 0);
    rerender(<Panel />);
    same("none");
  });

  it("draws none for a missing one, and shows a different one after a failure", () => {
    picture = { ...tall, imageUrl: null, source: null, shape: null };
    const { rerender } = render(<Panel />);
    expect(arrangement()).toBe("none");
    picture = tall;
    rerender(<Panel />);
    fireEvent.error(img()!);
    expect(arrangement()).toBe("none");
    picture = { ...tall, imageUrl: "/another.jpg", shape: "landscape" };
    rerender(<Panel />);
    expect(arrangement()).toBe("wide");
  });
});
