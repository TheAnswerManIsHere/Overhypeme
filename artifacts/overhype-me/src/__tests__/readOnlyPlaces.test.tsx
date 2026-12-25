/**
 * @purpose Each place that would save something is grayed out while the site is read-only (#1109, plan PLAN_READ_ONLY_DISABLED_ACTIONS.md), on the real page or card with the real treatment: a fact page's making buttons, reactions and comment; the making pages' button; the Library's Submit a fact and a picture's Delete; Profile's first and last name, its password form opened before the pause, and its photo, picture and all. What saves nothing stays usable, a name and pronouns still save, and an edit the pause holds back stays typed and saves once the pause ends (D5). What the treatment itself does is `components/PausedWhenReadOnly.test.tsx`'s, and which requests the server refuses is api-server's `phase16.readOnlyMode.test.ts`'s.
 * @subsystem operations
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { ReactNode } from "react";
import { getGetMyProfileQueryKey, type FactSummary, type UserProfile } from "@workspace/api-client-react";
import { FactExpansionProvider } from "@/contexts/fact-expansion-context";
import { __resetReadOnlyNoticeForTests, setReadOnlyNow } from "@/lib/readOnlyNotice";

const h = vi.hoisted(() => ({ profile: {} as Record<string, unknown>, sent: [] as unknown[], saved: () => {} }));
const user = { id: "u1", displayName: "Me", eligibility: "eligible" };
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, user, accountId: "u1", role: "registered", entitlements: {}, can: () => true, refreshUser: async () => true }),
}));
const factOf = (id: number) => ({ id, text: `Fact ${id}`, hashtags: [], commentCount: 0, canOverhype: true, reactionCounts: {}, viewerReactions: [] }) as unknown as FactSummary;
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<object>()),
  useGetFact: (id: number) => ({ data: factOf(id), isLoading: false, error: null }),
  useListRelatedFacts: () => ({ data: undefined }),
  useListComments: () => ({ data: { comments: [] }, isLoading: false }),
  useGetMyProfile: () => ({ data: { likedFacts: [], searchHistory: [] }, isLoading: false }),
  useUpdateMyProfile: () => ({ mutateAsync: async ({ data }: { data: object }) => { h.sent.push(data); Object.assign(h.profile, data); h.saved(); } }),
}));
vi.mock("@/hooks/use-identity-gate", () => ({
  useIdentityGate: () => ({ builderReady: true, builderSeed: {}, contentReady: true }),
  useRenderIdentity: () => ({ name: "Me", pronouns: "they/them" }),
  useAskBefore: () => (run: () => void) => run(),
  useAskBeforeSignedIn: () => (_: string, run: () => void) => run(),
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@/components/AdSlot", () => ({ AdSlot: () => null }));
vi.mock("@/components/library/SubmissionsPanel", () => ({
  SubmissionsPanel: () => null, submissionTotal: () => null, useSubmissionCounts: () => ({ data: undefined }),
}));

import { MakeBar } from "@/components/making/MakingShell";
import { IdentityCard } from "@/components/profile/IdentityCard";
import { ProfilePhotoCard, type ProfilePhoto } from "@/components/profile/ProfilePhotoCard";
import { SignInCard } from "@/components/profile/SignInCard";
import { ImageCard } from "@/components/ui/ImageCard";
import FactDetail from "@/pages/FactDetail";
import Library from "@/pages/Library";

let client: QueryClient;
/** Shows `ui` at `path`, inside what every page has around it. */
function show(ui: ReactNode, path = "/") {
  const at = memoryLocation({ path });
  render(<QueryClientProvider client={client}><FactExpansionProvider><Router hook={at.hook} searchHook={at.searchHook}>{ui}</Router></FactExpansionProvider></QueryClientProvider>);
}
/** Whether a control is inside the grayed-out treatment. */
const paused = (el: Element) => !!el.closest('[data-testid="read-only-paused"]');
const pause = (on: boolean) => act(() => setReadOnlyNow(on));

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  h.sent = [];
  h.profile = { displayName: "Alice", pronouns: "they/them", firstName: "Al", lastName: "Ice", hasPassword: true, linkedProviders: [] };
  h.saved = () => client.setQueryData(getGetMyProfileQueryKey(), { ...h.profile });
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ memes: [], images: [], uploads: [], nextCursor: null }))));
});
afterEach(() => { cleanup(); __resetReadOnlyNoticeForTests(); vi.unstubAllGlobals(); });

describe("while the site is read-only", () => {
  it("a fact page grays out making, reacting and commenting, and gives them back; sharing stays", async () => {
    show(<Route path="/facts/:id" component={FactDetail} />, "/facts/1");
    // The comments are drawn a moment after the fact, with the rest of what is below the fold.
    const saving = async () => [
      await screen.findByTestId("fact-overhype-me"), screen.getByTestId("fact-make-meme"),
      screen.getAllByRole("group", { name: "Reactions", hidden: true })[0]!, await screen.findByText("POST COMMENT"),
    ];
    expect((await saving()).map(paused)).toEqual([false, false, false, false]);
    pause(true);
    expect((await saving()).map(paused)).toEqual([true, true, true, true]);
    const share = screen.getAllByTitle("Share")[0] as HTMLButtonElement;
    expect([paused(share), share.disabled]).toEqual([false, false]);
    pause(false);
    expect((await saving()).map(paused)).toEqual([false, false, false, false]);
  });

  it("a making page's button is grayed out", () => {
    pause(true);
    show(<MakeBar label="Make my meme" onPress={() => {}} reason={null} />);
    expect(paused(screen.getByText("Make my meme"))).toBe(true);
  });

  it("the Library's Submit a fact is grayed out", async () => {
    pause(true);
    show(<Library />, "/library");
    expect(paused(await screen.findByText(/submit a fact/i))).toBe(true);
  });

  it.each([["wide", false], ["phone", true]])("a picture's menu grays out Delete and not Download, on a %s screen", (_name, phone) => {
    vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }));
    pause(true);
    show(<ImageCard src="/x.png" alt="Meme" onDownload={() => {}} onDelete={() => {}} deleteKind="meme" />);
    fireEvent.click(screen.getByTestId("tile-menu"));
    // Only the phone's sheet has a Cancel of its own.
    expect(screen.queryByRole("menuitem", { name: /cancel/i }) !== null).toBe(phone);
    expect(paused(screen.getByTestId("tile-menu-delete"))).toBe(true);
    expect(paused(screen.getByTestId("tile-menu-download"))).toBe(false);
  });

  it("a password form opened before the pause has its Save grayed out", () => {
    show(<SignInCard profile={h.profile as unknown as UserProfile} linkSuccess="" linkError="" />);
    fireEvent.click(screen.getByRole("button", { name: /change password/i }));
    pause(true);
    expect(paused(screen.getByText("Save Password"))).toBe(true);
  });

  it("the profile photo is grayed out with its upload button, so what explains itself is the size of the photo", () => {
    pause(true);
    const photo = { choose: () => {}, uploading: false, busyLabel: "", error: "", refused: new Set(), uploadFailure: null, inputs: <></>, pick: async () => {}, remove: async () => {}, waiting: null, reopen: () => {} } as unknown as ProfilePhoto;
    show(<ProfilePhotoCard photo={photo} imageUrl={null} name="Alice" />);
    const upload = screen.getByTitle("Upload profile photo");
    expect(paused(upload)).toBe(true);
    expect(upload.closest('[data-testid="read-only-paused"]')!.querySelector('[data-testid^="profile-picture"]')).not.toBeNull();
  });

  it("Profile saves a name, keeps a first name typed before the pause and says so, and saves it once the pause ends (D5)", async () => {
    h.saved();
    const Card = () => <IdentityCard profile={client.getQueryData(getGetMyProfileQueryKey()) as UserProfile} />;
    show(<Card />);
    const first = () => screen.getByLabelText("First name") as HTMLInputElement;
    fireEvent.change(first(), { target: { value: "Pedicured" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Toes" } });
    pause(true);
    expect([first(), screen.getByLabelText("Last name"), screen.getByLabelText("Display name")].map(paused)).toEqual([true, true, false]);
    expect((screen.getByLabelText("Display name") as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("profile-identity-save"));
    await waitFor(() => expect(screen.getByTestId("profile-identity-status").textContent).toContain("Your name and pronouns are saved."));
    expect(h.sent).toEqual([{ displayName: "Toes" }]);
    expect((screen.getByLabelText("Display name") as HTMLInputElement).disabled, "a name can be typed again").toBe(false);
    expect(first().value).toBe("Pedicured");
    pause(false);
    expect(first().value).toBe("Pedicured");
    fireEvent.click(screen.getByTestId("profile-identity-save"));
    await waitFor(() => expect(h.sent).toEqual([{ displayName: "Toes" }, { firstName: "Pedicured" }]));
  });
});
