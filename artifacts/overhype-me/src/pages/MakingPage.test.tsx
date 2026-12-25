/**
 * @purpose Proves how a finished drawing reaches the caption step (docs/plans/PLAN_ONE_BUILDER.md, PI-1): the page opens the builder on the picture its address names only once the server's owner read says it can be used, offers a failed read again without redrawing or opening other work, sends one that cannot be used to its own page, and keeps the picture in the address, so a reload or a purchase comes back to it. And how the picture's two sources lead to each other (PI-5): choosing the other replaces the page, and a fact AI cannot draw starts on the member's own photo.
 * @subsystem studio
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import MakingPage from "./MakingPage";

let signedIn: boolean | null = true;
let sub = "overhype";
let canDrawAiImage = true;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", displayName: "Alex" }, role: "registered", entitlements: {} }) }));
vi.mock("@/hooks/use-make", () => ({ useSignedIn: () => signedIn }));
vi.mock("@/hooks/use-writer", () => ({ useWriter: () => "u1" }));
vi.mock("@/hooks/use-identity-gate", () => ({
  useIdentityGate: () => ({ builderReady: true, builderSeed: { name: "Alex", pronouns: "they/them" } }),
  useRenderIdentity: () => ({ pronouns: "they/them" }),
  useDeadEndScreen: () => undefined,
}));
vi.mock("@/hooks/use-fact-address", () => ({
  useFactAddress: () => ({ sub, addressOk: true, factId: 42, fact: { id: 42, text: "{NAME} waits.", canDrawAiImage }, factLoading: false, factError: null, refetchFact: vi.fn() }),
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
type Props = { picture?: object; onDraw: () => void; drawable: boolean; onPictureGone?: () => void; onAiImage: (slug: string) => void; onSignedOut: () => void };
const { wizard } = vi.hoisted(() => ({ wizard: { props: null as unknown, mounts: 0 } }));
vi.mock("@/components/overhype-builder/wizard", async () => {
  const { useEffect } = await import("react");
  return { OverhypeBuilderWizard: (props: Props) => { wizard.props = props; useEffect(() => { wizard.mounts++; }, []); return <div data-testid="wizard" />; } };
});
vi.mock("@/components/ai-picture/AiPictureFlow", () => ({
  AiPictureFlow: ({ onFinished, onMakeOverhype }: { onFinished: (slug: string) => void; onMakeOverhype: () => void }) => <><button onClick={() => onFinished("rex01")}>finish</button><button onClick={onMakeOverhype}>own photo</button></>,
}));

const mine = { slug: "rex01", factId: 42, isOwner: true, aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", drawnAs: { name: "Rex", pronouns: "he/him" }, isPublic: false, factOff: null };
let answers: Array<() => Promise<Response>>;
const ok = (body: object, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const asked = vi.fn();
const props = () => wizard.props as Props;

function open(path: string) {
  const location = memoryLocation({ path, record: true });
  // A failed read is tried once more by the page itself, at once here.
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  render(<QueryClientProvider client={client}><Router hook={location.hook} searchHook={location.searchHook}><Route path="/facts/:id/:sub"><MakingPage /></Route></Router></QueryClientProvider>);
  return location;
}

beforeEach(() => {
  signedIn = true; sub = "overhype"; canDrawAiImage = true; wizard.props = null; wizard.mounts = 0; answers = [ok(mine)]; asked.mockClear();
  vi.stubGlobal("fetch", (url: string) => { asked(url); return (answers.length > 1 ? answers.shift()! : answers[0]!)(); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the caption step opened on an AI Image", () => {
  it("a finished drawing replaces its own page with the caption step on it, so Back never returns to a spent form", async () => {
    sub = "ai-image";
    const location = open("/facts/42/ai-image?gag=3");
    fireEvent.click(await screen.findByText("finish"));
    expect(location.history).toEqual(["/facts/42/overhype?picture=rex01"]);
  });

  it("opens on the owner read's picture, which stays in the address, and sends one that has since gone to its own page", async () => {
    const location = open("/facts/42/overhype?picture=rex01");
    await screen.findByTestId("wizard");
    expect(asked).toHaveBeenCalledWith("/api/ai-images/rex01");
    expect(props().picture).toEqual({ aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him" } });
    expect(location.history.at(-1)).toBe("/facts/42/overhype?picture=rex01");
    answers = [ok({}, 404)];
    act(() => props().onPictureGone!());
    await waitFor(() => expect(location.history).toEqual(["/i/rex01"]));
  });

  it("a read that fails offers it again, opening nothing else meanwhile", async () => {
    answers = [ok({}, 500), ok({}, 500), ok(mine)];
    const location = open("/facts/42/overhype?picture=rex01");
    fireEvent.click(await screen.findByTestId("missing-retry"));
    await screen.findByTestId("wizard");
    expect(wizard.mounts).toBe(1);
    expect(location.history).toEqual(["/facts/42/overhype?picture=rex01"]);
  });

  it.each([
    ["someone else's", { ...mine, isOwner: false }, 200],
    ["one of another fact", { ...mine, factId: 9 }, 200],
    ["one whose fact is off the site", { ...mine, factOff: { reason: "removed" } }, 200],
    ["one private to another member", { private: true }, 403],
    ["one that is gone", {}, 404],
  ])("%s goes to its own page, which says why", async (_what, body, status) => {
    answers = [ok(body, status)];
    const location = open("/facts/42/overhype?picture=rex01");
    await waitFor(() => expect(location.history).toEqual(["/i/rex01"]));
    expect(wizard.mounts).toBe(0);
  });

  it("signed out, on arrival or mid-way, the way back still names the picture", async () => {
    const back = `/signup?from=${encodeURIComponent("/facts/42/overhype?picture=rex01")}`;
    const midway = open("/facts/42/overhype?picture=rex01");
    await screen.findByTestId("wizard");
    act(() => props().onSignedOut());
    expect(midway.history.at(-1)).toBe(back);
    cleanup();
    signedIn = false; asked.mockClear();
    const arriving = open("/facts/42/overhype?picture=rex01");
    await waitFor(() => expect(arriving.history).toEqual([back]));
    expect(asked).not.toHaveBeenCalled();
  });

  it("with no picture named, reads none and opens on the member's own photo", async () => {
    open("/facts/42/overhype");
    await screen.findByTestId("wizard");
    expect(props().picture).toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("the picture's two sources", () => {
  it("choosing the other one replaces the page, so Back leaves the builder", async () => {
    sub = "ai-image";
    const drawing = open("/facts/42/ai-image");
    fireEvent.click(await screen.findByText("own photo"));
    expect(drawing.history).toEqual(["/facts/42/overhype"]);
    cleanup();
    sub = "overhype";
    const photo = open("/facts/42/overhype");
    await screen.findByTestId("wizard");
    expect(props().drawable).toBe(true);
    act(() => props().onDraw());
    expect(photo.history).toEqual(["/facts/42/ai-image"]);
    act(() => props().onAiImage("rex01"));
    expect(photo.history).toEqual(["/facts/42/overhype?picture=rex01"]);
  });

  it("a member starts on their own photo when AI has nothing to draw", async () => {
    sub = "ai-image"; canDrawAiImage = false;
    const location = open("/facts/42/ai-image?gag=3");
    await waitFor(() => expect(location.history).toEqual(["/facts/42/overhype"]));
    expect(screen.queryByText("finish")).toBeNull();
  });

  it.each([
    ["a drawing already made is still followed", true, "/facts/42/ai-image?attempt=5"],
    ["signed out, the page says why instead", false, "/facts/42/ai-image"],
  ])("with nothing to draw, %s", async (_what, member, path) => {
    sub = "ai-image"; canDrawAiImage = false; signedIn = member;
    const location = open(path);
    await screen.findByText("finish");
    expect(location.history).toEqual([path]);
  });
});
