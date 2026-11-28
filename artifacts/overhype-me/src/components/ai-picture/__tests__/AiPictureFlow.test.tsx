// Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §6): the Overhype page.
// The subject comes from the photo's STORED check, read and never re-run
// (only Check again asks for one); a pet photo says so and asks the pet's
// name; the interpretations show each gag's male example and are hidden for
// one gag; the name in the image is asked only where the gag shows one; the
// Overhype has a visibility; a lost response is retried as the same request;
// a finished Overhype opens its own page.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiPictureFlow, type AiPictureFlowProps } from "../AiPictureFlow";

type Reply = unknown | [number, unknown] | Error;
type Handler = (url: string, body: Record<string, unknown> | undefined, method: string) => Reply | undefined;

const S = { timeout: 4000 };
let calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];

function stub(handler: Handler = () => undefined) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    const method = init?.method ?? "GET";
    calls.push({ url, method, body });
    const out = handler(url, body, method) ?? base(url, body, method);
    if (out instanceof Error) throw out;
    const [status, json] = Array.isArray(out) && typeof out[0] === "number" ? out as [number, unknown] : [200, out];
    return new Response(JSON.stringify(json), { status });
  }));
}

const upload = (objectPath: string) => ({ objectPath, width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z", transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false });
const gag = (i: number, opts: { description?: string | null; named?: boolean } = {}) => ({
  gagId: 10 + i, slot: i + 1, description: opts.description ?? null, namedInImage: opts.named ?? false,
  examples: { male: `/ex/${i}/m`, female: `/ex/${i}/f`, pet: `/ex/${i}/p` },
});
let gags = [gag(0, { description: "{NAME} lifts {POSS} own car." })];
const options = (extra: Record<string, unknown> = {}) => ({ gags, choice: gags.length > 1, credits: 2, nextIsFree: false, ...extra });
const picture = (status: string, extra: Record<string, unknown> = {}) => ({ attemptId: 5, factId: 3, status, reason: null, creditReturned: false, aiImageId: null, imageUrl: null, aspectRatio: "landscape", caption: null, drawnAs: null, slug: null, createdAt: "2026-11-27T00:00:00Z", ...extra });

/** Each photo's stored check, by path. */
let checks: Record<string, unknown> = {};
function base(url: string, _body: Record<string, unknown> | undefined, method: string): Reply {
  if (url.startsWith("/api/users/me/uploads/subject-check")) {
    const path = method === "GET" ? new URL(url, "http://x").searchParams.get("path")! : String(_body?.path);
    return { path, subjectCheck: checks[path] ?? { state: "checked", subject: "person" } };
  }
  if (url.startsWith("/api/users/me/uploads")) return { uploads: [upload("/objects/uploads/me.jpg"), upload("/objects/uploads/pet.jpg")], nextCursor: null };
  if (url === "/api/member-pictures") return { pictures: [], credits: 2 };
  if (url === "/api/look-styles") return [{ id: "comic", label: "Comic", description: "Bold lines", previewImagePath: "/samples/comic.png" }];
  if (url === "/api/facts/3/picture-options") return options();
  return [404, {}];
}

function renderFlow(props: Partial<AiPictureFlowProps> = {}) {
  const onBack = vi.fn();
  const onFinished = vi.fn();
  const onMakeMeme = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  render(
    <QueryClientProvider client={client}>
      <AiPictureFlow factId="3" factText="{NAME} lifts cars." memberName="Alex" memberPronouns="she/her" signedIn verified
        initialGagId={null} canSetPrivate={false} drawable onMakeMeme={onMakeMeme} onBack={onBack} onFinished={onFinished} {...props} />
    </QueryClientProvider>,
  );
  return { onBack, onFinished, onMakeMeme, client };
}

const confirm = () => screen.getByTestId("ai-picture-confirm");
const sent = () => calls.filter((c) => c.url === "/api/facts/3/member-pictures").map((c) => c.body!);
const ready = () => waitFor(() => expect(confirm().hasAttribute("disabled")).toBe(false), S);
function tile(name: string) {
  const img = document.querySelector(`img[src*="${name}"]`);
  if (!img?.closest("button")) throw new Error(`no tile ${name}`);
  return img.closest("button")!;
}

beforeEach(() => {
  window.sessionStorage.clear();
  checks = {};
  gags = [gag(0, { description: "{NAME} lifts {POSS} own car." })];
});
afterEach(() => vi.unstubAllGlobals());

describe("the Overhype page", () => {
  it("is titled Overhype Me, with Back to the fact and no way back to a meme", async () => {
    stub();
    const { onBack } = renderFlow();
    expect(screen.getByRole("heading", { name: "Overhype Me" })).toBeTruthy();
    expect(screen.queryByText(/back to your meme/i)).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-back"));
    expect(onBack).toHaveBeenCalled();
  });

  it("reads the photo's stored check and never runs one: choosing a photo calls no check", async () => {
    stub();
    renderFlow();
    await ready();
    expect(calls.some((c) => c.url === "/api/member-pictures/photo-check")).toBe(false);
    expect(calls.some((c) => c.url.startsWith("/api/users/me/uploads/subject-check") && c.method === "POST")).toBe(false);
    expect(calls.some((c) => c.url.startsWith("/api/users/me/uploads/subject-check?") && c.method === "GET")).toBe(true);
  });

  it("a pet photo says so, asks only the pet's name, reads the fact as \"Your pet\" until named, and draws with the name", async () => {
    checks = { "/objects/uploads/pet.jpg": { state: "checked", subject: "pet" } };
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(tile("pet.jpg"));
    await screen.findByText("Pet detected! So cute - Now tell us their name so we can Overhype them.", {}, S);
    expect(screen.queryByText(/who's in the picture/i)).toBeNull();
    expect(screen.getByTestId("ai-picture-fact").textContent).toBe("Your pet lifts cars.");
    expect(screen.getByTestId("ai-picture-blocker").textContent).toContain("pet's name");
    expect(screen.queryByTestId("ai-picture-image-name")).toBeNull();
    fireEvent.change(screen.getByTestId("ai-picture-pet-name"), { target: { value: "Rex" } });
    expect(screen.getByTestId("ai-picture-fact").textContent).toBe("Rex lifts cars.");
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ subject: { kind: "pet", name: "Rex", pronouns: "they/them" } });
    expect(sent()[0]!.caption).toBeUndefined();
  });

  it("a photo still checking says so and updates when its check lands", async () => {
    let state: unknown = { state: "pending" };
    checks = {};
    stub((url, _b, method) => (url.startsWith("/api/users/me/uploads/subject-check") && method === "GET" ? { subjectCheck: state } : undefined));
    renderFlow();
    await screen.findByText("Checking your photo…", { selector: "[data-testid=ai-picture-photo-check] p" }, S);
    state = { state: "checked", subject: "pet" };
    await screen.findByTestId("ai-picture-pet-detected", {}, { timeout: 8000 });
  }, 12000);

  it("a photo that couldn't be checked offers Check again, which asks once; an unusable one says why", async () => {
    checks = { "/objects/uploads/me.jpg": { state: "failed" }, "/objects/uploads/pet.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub((url, _b, method) => (url.startsWith("/api/users/me/uploads/subject-check") && method === "POST" ? { subjectCheck: { state: "pending" } } : undefined));
    renderFlow();
    fireEvent.click(await screen.findByTestId("ai-picture-check-again", {}, S));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.url === "/api/users/me/uploads/subject-check")).toHaveLength(1), S);
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ path: "/objects/uploads/me.jpg" });
    fireEvent.click(tile("pet.jpg"));
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    expect(confirm().hasAttribute("disabled")).toBe(true);
  });

  it("one gag: no interpretations to choose from; several: Fact Visual Interpretations, each with its male example only", async () => {
    stub();
    renderFlow();
    await ready();
    expect(screen.queryByText("Fact Visual Interpretations")).toBeNull();

    gags = [gag(0), gag(1)];
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    const second = renderFlow();
    void second;
    await screen.findAllByText("Fact Visual Interpretations", {}, S);
    expect(document.querySelector('img[src="/ex/1/m"]')).toBeTruthy();
    expect(document.querySelector('img[src="/ex/1/f"]')).toBeNull();
    expect(document.querySelector('img[src="/ex/1/p"]')).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Interpretation 2: view larger" }).at(-1)!);
    fireEvent.click(await screen.findByText("Select this visual interpretation", {}, S));
    await waitFor(() => expect(screen.getAllByTestId("ai-picture-confirm").at(-1)!.hasAttribute("disabled")).toBe(false), S);
    fireEvent.click(screen.getAllByTestId("ai-picture-confirm").at(-1)!);
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.gagId).toBe(11);
  });

  it("the name in the image is asked only for a gag that shows it, defaults to the member's, is sent only when changed, and survives a switch away", async () => {
    gags = [gag(0, { named: true }), gag(1)];
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    const input = await screen.findByTestId("ai-picture-image-name-input", {}, S) as HTMLInputElement;
    expect(screen.getByText("Name in the image")).toBeTruthy();
    expect(screen.queryByText(/name on the meme/i)).toBeNull();
    expect(input.value).toBe("Alex");
    fireEvent.change(input, { target: { value: "Sam" } });

    // Away to the gag without a name in it: hidden, and not sent.
    fireEvent.click(screen.getByRole("button", { name: "Interpretation 2: view larger" }));
    fireEvent.click(await screen.findByText("Select this visual interpretation", {}, S));
    await waitFor(() => expect(screen.queryByTestId("ai-picture-image-name")).toBeNull(), S);
    // And back: what was typed is there again.
    fireEvent.click(screen.getByRole("button", { name: "Interpretation 1: view larger" }));
    fireEvent.click(await screen.findByText("Select this visual interpretation", {}, S));
    expect(((await screen.findByTestId("ai-picture-image-name-input", {}, S)) as HTMLInputElement).value).toBe("Sam");
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.imageName).toEqual({ name: "Sam", pronouns: "she/her" });
  });

  it("an unchanged name in the image is not sent, so the account's own is drawn", async () => {
    gags = [gag(0, { named: true })];
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await screen.findByTestId("ai-picture-image-name-input", {}, S);
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.imageName).toBeUndefined();
  });

  it("is public by default; private needs the entitlement", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow({ canSetPrivate: true });
    await ready();
    expect(screen.getByRole("group", { name: "Who can see this Overhype" })).toBeTruthy();
    fireEvent.click(screen.getByText("Private"));
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.isPublic).toBe(false);
  });

  it("without the entitlement the request is public", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow({ canSetPrivate: false });
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.isPublic).toBe(true);
  });

  it("a lost response is retried with the same request id, so it cannot spend twice", async () => {
    let first = true;
    stub((url) => {
      if (url !== "/api/facts/3/member-pictures") return undefined;
      if (first) { first = false; return new Error("network"); }
      return [200, { picture: picture("queued"), credits: 1 }];
    });
    renderFlow();
    await ready();
    fireEvent.click(confirm());
    await screen.findByText(/won't be charged twice/, {}, S);
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(2), S);
    expect(sent()[0]!.requestId).toBe(sent()[1]!.requestId);
  });

  it("#1315: a failed load retries once, then Try again keeps the choices and reaches a working Make it", async () => {
    let fails = 2;
    stub((url) => (url === "/api/facts/3/picture-options" && fails-- > 0 ? [500, {}] : undefined));
    renderFlow();
    fireEvent.click(await screen.findByTestId("ai-picture-retry", {}, S));
    await ready();
    expect(sent()).toHaveLength(0);
  });

  it("a finished Overhype opens its own page", async () => {
    stub((url) => {
      if (url === "/api/facts/3/member-pictures") return [202, { picture: picture("queued"), credits: 1 }];
      if (url === "/api/member-pictures/5") return { picture: picture("done", { aiImageId: 70, imageUrl: "/img/70", slug: "abc123" }), credits: 1 };
      return undefined;
    });
    const { onFinished } = renderFlow();
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith("abc123"), { timeout: 8000 });
  }, 12000);

  it("a signed-out visitor sees the sign-up panel and an unverified one the verify line", () => {
    stub();
    renderFlow({ signedIn: false });
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    renderFlow({ verified: false });
    expect(screen.getByText(/Verify your email to make Overhypes/)).toBeTruthy();
  });
});

describe("a fact with nothing drawable yet (Q26: 1, #1350)", () => {
  it("says its visuals aren't ready and offers Make a meme, even signed out, and draws nothing", async () => {
    stub();
    const { onMakeMeme } = renderFlow({ drawable: false, signedIn: false });
    expect(screen.getByTestId("ai-picture-not-ready").textContent).toContain("visuals aren't ready yet");
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-not-ready-make-meme"));
    expect(onMakeMeme).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(0);
  });

  it("gives the same answer when the options come back with no gags", async () => {
    gags = [];
    stub();
    const { onMakeMeme } = renderFlow();
    await screen.findByTestId("ai-picture-not-ready", undefined, S);
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-not-ready-make-meme"));
    expect(onMakeMeme).toHaveBeenCalledTimes(1);
  });

  it("a drawable fact shows the form, not the not-ready answer", async () => {
    stub();
    renderFlow();
    await ready();
    expect(screen.queryByTestId("ai-picture-not-ready")).toBeNull();
  });
});
