// One unsent comment per fact, whichever fact or card it is opened from (docs/plans/PLAN_UPGRADE_RETURN.md, PI-10): going straight between facts already loaded, and between a card and the fact's own page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { FactSummary } from "@workspace/api-client-react";
import { FactExpansionProvider, useFactExpansion } from "@/contexts/fact-expansion-context";
import { FactComments } from "@/components/facts/FactComments";
import { writingAdapter } from "@/lib/writing";

const post = vi.hoisted(() => vi.fn());
const user = { id: "u1", displayName: "Me", eligibility: "eligible" };
const auth = { isAuthenticated: true, isLoading: false, user, accountId: "u1", role: "legendary", entitlements: {}, can: () => true };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
const factOf = (id: number) => ({ id, text: `Fact ${id}`, hashtags: [], commentCount: 0, canDrawAiImage: true }) as unknown as FactSummary;
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<object>()),
  useGetFact: (id: number) => ({ data: factOf(id), isLoading: false, error: null }),
  useListRelatedFacts: () => ({ data: undefined }),
  useListComments: () => ({ data: { comments: [] }, isLoading: false }),
}));
vi.mock("@/hooks/use-mutations", () => ({ useAppMutations: () => ({ addComment: { mutate: post }, deleteComment: { mutate: vi.fn() } }) }));
vi.mock("@/hooks/use-identity-gate", () => ({
  useIdentityGate: () => ({ builderReady: true, builderSeed: {}, contentReady: true }),
  useRenderIdentity: () => ({ name: "Me", pronouns: "they/them" }),
  useAskBefore: () => (run: () => void) => run(),
  useAskBeforeSignedIn: () => (_: string, run: () => void) => run(),
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@/components/reports/ReportControl", () => ({ ReportControl: () => null }));
vi.mock("@/components/AdSlot", () => ({ AdSlot: () => null }));
vi.mock("@/hooks/use-record-display", () => ({ useRecordDisplay: () => undefined }));

import FactDetail from "./FactDetail";

function Card() {
  const { getDraft, setDraft, isExpanded, toggle } = useFactExpansion();
  return isExpanded(1) ? <FactComments fact={factOf(1)} variant="feed" draft={getDraft(1)} onDraftChange={(t) => setDraft(1, t)} /> : <button onClick={() => toggle(1)}>open card</button>;
}
function open(path: string) {
  const at = memoryLocation({ path });
  render(
    <QueryClientProvider client={new QueryClient()}><FactExpansionProvider><Router hook={at.hook} searchHook={at.searchHook}>
      <Switch><Route path="/facts/:id/:sub?" component={FactDetail} /><Route path="/"><Card /></Route></Switch>
    </Router></FactExpansionProvider></QueryClientProvider>,
  );
  return (to: string) => act(async () => { at.navigate(to); });
}
const own = async () => (await screen.findByPlaceholderText("Smack some knowledge on us...", {}, { timeout: 4000 })) as HTMLTextAreaElement;
const card = async () => (await screen.findByPlaceholderText("Add a comment…")) as HTMLTextAreaElement;
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const kept = (id: number) => (writingAdapter<{ text: string }>({ form: `comment.${id}`, userId: "u1", store: "browser" }).load() as { value: { text: string } } | null)?.value.text ?? null;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); post.mockReset(); vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overhypes: [] })))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("each fact keeps its own, straight from one to the other and back, the last key included", async () => {
  localStorage.setItem("overhype.writing.draft.u1.comment.2", JSON.stringify({ savedAt: Date.now(), page: "/facts/2", value: { text: "about two" } }));
  const go = open("/facts/1");
  type(await own(), "about one");
  await go("/facts/2");
  await waitFor(async () => expect((await own()).value).toBe("about two"));
  type(await own(), "about two, more");
  await go("/facts/1");
  await waitFor(async () => expect((await own()).value).toBe("about one"));
  expect([kept(1), kept(2)]).toEqual(["about one", "about two, more"]);
});

it("a card and the fact's page show the same words, in one box, and a posted one is not offered again", async () => {
  const go = open("/");
  fireEvent.click(screen.getByText("open card"));
  type(await card(), "abc");
  await go("/facts/1");
  expect((await own()).value).toBe("abc");
  expect(screen.queryByPlaceholderText("Add a comment…")).toBeNull();
  type(await own(), "abcdef");
  await go("/");
  expect((await card()).value).toBe("abcdef");
  expect(kept(1)).toBe("abcdef");
  await go("/facts/1");
  fireEvent.submit((await own()).closest("form")!);
  await act(async () => { (post.mock.calls[0]![1] as { onSuccess: (d: object) => void }).onSuccess({ status: "published" }); });
  await go("/");
  expect((await card()).value).toBe("");
  expect(kept(1)).toBeNull();
});
