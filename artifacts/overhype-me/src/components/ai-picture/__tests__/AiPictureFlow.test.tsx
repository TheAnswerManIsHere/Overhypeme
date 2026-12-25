// AI Images (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §6): the AI Image page.
// The subject comes from the photo's STORED check, read and never re-run
// (only Check again asks for one); a pet photo says so and asks the pet's
// name; the interpretations show each gag's male example and are hidden for
// one gag; Who are we Overhyping? asks Someone Else's name and pronouns, takes
// a new friend's photo and the confirmation that matches it (plan
// PLAN_OVERHYPE_WHO.md); the drawing screen counts from the attempt; the
// request says nothing about visibility; a lost response is retried as the same
// request; a finished picture is handed on.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { hypiumArrived, hypiumArriving } from "@/lib/hypiumArrival";
import { pictureKeys } from "../pictureApi";
import { AiPictureFlow, type AiPictureFlowProps } from "../AiPictureFlow";
import { NOTHING_CHOSEN, type AiImageDraft } from "../aiImageDraft";
import { leaveWithWork } from "@/lib/leavingWork";
import { openDraft, saveDraft } from "@/lib/makingDrafts";
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", membershipTier: "registered" }, isAuthenticated: true, isLoading: false }) }));
// jsdom decodes no image: every picked photo here reads as one that meets the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md).
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
  assertPhotoMeetsMinimum: vi.fn(async () => ({ width: 1200, height: 900 })),
}));


/** The tick the server serves (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5): the page shows it as served and sends its version back. */
const TICK = { version: "2026-12-03", person: "I know them personally, I have their permission, and they're 18 or older.", pet: "I have permission from their owner to use this photo." };

const uploadUserImage = vi.fn(async () => ({ objectPath: "/objects/uploads/friend.jpg", width: 800, height: 800, isLowRes: false, fileSizeBytes: 1 }));
vi.mock("@/lib/image-upload", async (orig) => ({ ...(await orig<object>()), uploadUserImage: (...a: unknown[]) => (uploadUserImage as (...b: unknown[]) => unknown)(...a) }));
if (!URL.createObjectURL) URL.createObjectURL = () => "blob:friend";
if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;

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
  gagId: 10 + i, slot: i + 1, description: opts.description ?? null,
  examples: { male: `/ex/${i}/m`, female: `/ex/${i}/f`, pet: `/ex/${i}/p` },
});
let gags = [gag(0, { description: "{NAME} lifts {POSS} own car." })];
const options = (extra: Record<string, unknown> = {}) => ({
  gags, choice: gags.length > 1, credits: 2, nextIsFree: false,
  someoneElse: { available: true, reason: null, message: null, tick: TICK }, ...extra,
});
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
  const onMakeOverhype = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  render(
    <QueryClientProvider client={client}>
      <AiPictureFlow factId="3" factText="{NAME} lifts cars." memberName="Alex" memberPronouns="she/her" signedIn verified
        initialGagId={null} drawable onMakeOverhype={onMakeOverhype} onBack={onBack} onFinished={onFinished} {...props} />
    </QueryClientProvider>,
  );
  return { onBack, onFinished, onMakeOverhype, client };
}

const confirm = () => screen.getByTestId("ai-picture-confirm");
/** Someone Else's upload tab, then a new friend's photo (plan PLAN_OVERHYPE_WHO_2.md: the stored photos come first). */
function uploadFriendPhoto() {
  fireEvent.click(screen.getByText("Upload new"));
  fireEvent.change(screen.getByTestId("ai-picture-friend-input"), { target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] } });
}
const sent = () => calls.filter((c) => c.url === "/api/facts/3/member-pictures").map((c) => c.body!);
const ready = () => waitFor(() => expect(confirm().hasAttribute("disabled")).toBe(false), S);
function tile(name: string) {
  const img = document.querySelector(`img[src*="${name}"]`);
  if (!img?.closest("button")) throw new Error(`no tile ${name}`);
  return img.closest("button")!;
}

beforeEach(() => {
  // jsdom draws no canvas; the show's animation then simply does not draw.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  Element.prototype.scrollIntoView = () => undefined; // Nor does it scroll.
  window.sessionStorage.clear();
  window.localStorage.clear();
  checks = {};
  gags = [gag(0, { description: "{NAME} lifts {POSS} own car." })];
});
afterEach(() => vi.unstubAllGlobals());

describe("the AI Image page", () => {
  it("is titled Overhype Me, with X to the fact and no way back to an Overhype", async () => {
    stub();
    const { onBack } = renderFlow();
    expect(screen.getByRole("heading", { name: "Overhype Me" })).toBeTruthy();
    expect(screen.queryByText(/back to your (meme|overhype)/i)).toBeNull();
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
    const checking = await screen.findByText("Checking your photo shows a person or a pet we can draw…", { selector: "[data-testid=ai-picture-photo-check] p span" }, S);
    // The status shows a spinner beside it, not words alone (async-ui-status.md).
    expect(checking.closest("p")?.querySelector("svg.animate-spin")).not.toBeNull();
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

  it("a photo the check could not open says to choose a different photo, still offering to check it again (#1204)", async () => {
    checks = { "/objects/uploads/me.jpg": { state: "failed", lasting: true } };
    stub();
    renderFlow();
    await screen.findByText(/We couldn't open this photo to check it\. Choose a different photo, or/, { selector: "[data-testid=ai-picture-photo-check] p" }, S);
    expect((await screen.findByTestId("ai-picture-check-again", {}, S)).textContent).toBe("check it again");
    expect(screen.queryByText(/We couldn't check this photo\./, { selector: "[data-testid=ai-picture-photo-check] p" })).toBeNull();
    expect(confirm().hasAttribute("disabled")).toBe(true);
  });

  it("#1393: starting a new upload of your photo clears the old photo's unusable message at once", async () => {
    checks = { "/objects/uploads/me.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub();
    const answered = globalThis.fetch;
    // The new photo's upload never answers, so the test sees the screen while it is in flight.
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (url === "/api/storage/upload-overhype" ? new Promise(() => undefined) : answered(url, init))));
    renderFlow();
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    fireEvent.click(screen.getByText("Upload new"));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["x"], "new.jpg", { type: "image/jpeg" })] } });
    await screen.findByText("Uploading…", {}, S);
    expect(screen.queryAllByText("This photo cannot be used: no face."), "the old photo's verdict is gone while the new one uploads").toHaveLength(0);
    expect(screen.getByTestId("ai-picture-photo-check").textContent).toBe("");
  });

  it("#1393: once the new photo has uploaded, its own stored check decides what shows", async () => {
    checks = {
      "/objects/uploads/me.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." },
      "/objects/uploads/new.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: too dark." },
    };
    stub();
    const answered = globalThis.fetch;
    // The upload's body is the photo's bytes, which the JSON stub cannot read, so it is answered here.
    const stored = { objectPath: "/objects/uploads/new.jpg", width: 800, height: 800, isLowRes: false, fileSizeBytes: 1 };
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (url === "/api/storage/upload-overhype" ? Promise.resolve(new Response(JSON.stringify(stored))) : answered(url, init))));
    renderFlow();
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    fireEvent.click(screen.getByText("Upload new"));
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [new File(["x"], "new.jpg", { type: "image/jpeg" })] } });
    await screen.findAllByText("This photo cannot be used: too dark.", {}, S);
    expect(screen.queryAllByText("This photo cannot be used: no face.")).toHaveLength(0);
    expect(calls.some((c) => c.method === "GET" && c.url.includes(encodeURIComponent("/objects/uploads/new.jpg")))).toBe(true);
  });

  it("the free way takes a friend's new photo along, and waits for one still uploading instead of leaving it behind", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ credits: 0 }) : undefined));
    const { onMakeOverhype } = renderFlow();
    await screen.findByTestId("own-photo-start", undefined, S);
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    let arrive = (_: { objectPath: string }) => {};
    uploadUserImage.mockImplementationOnce(() => new Promise((done) => { arrive = done as typeof arrive; }));
    uploadFriendPhoto();
    const start = () => screen.getByTestId("own-photo-start");
    await waitFor(() => expect(start().hasAttribute("disabled")).toBe(true), S);
    arrive({ objectPath: "/objects/uploads/friend.jpg" });
    await waitFor(() => expect(start().hasAttribute("disabled")).toBe(false), S);
    fireEvent.click(start());
    expect(onMakeOverhype).toHaveBeenCalledWith(expect.objectContaining({
      source: { kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/friend.jpg" } }, photoTab: "upload", captionWho: "someone", friendName: "Mary Jane",
    }));
  });

  it("#1393: starting a new upload of their photo clears the previous photo's unusable message at once", async () => {
    checks = { "/objects/uploads/friend.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub();
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    uploadFriendPhoto();
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    uploadUserImage.mockImplementationOnce(() => new Promise(() => undefined));
    fireEvent.change(screen.getByTestId("ai-picture-friend-input"), { target: { files: [new File(["y"], "g.jpg", { type: "image/jpeg" })] } });
    await waitFor(() => expect(screen.getByTestId("ai-picture-friend-upload").textContent).toBe("Uploading…"), S);
    expect(screen.queryAllByText("This photo cannot be used: no face."), "the old photo's verdict is gone while the new one uploads").toHaveLength(0);
  });

  it("#1428: tapping Upload new clears your previous photo's unusable message before any file is chosen", async () => {
    checks = { "/objects/uploads/me.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub();
    renderFlow();
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    fireEvent.click(screen.getByText("Upload new"));
    expect(screen.queryAllByText("This photo cannot be used: no face."), "the old photo's verdict is gone at the tap").toHaveLength(0);
    expect(screen.getByTestId("ai-picture-photo-check").textContent).toBe("");
    expect(screen.getByTestId("ai-picture-blocker").textContent).toContain("until you choose a photo");
    // Back on My photos, the refused photo is not offered and the first that can be used is chosen (walk item W13).
    fireEvent.click(screen.getByText("My photos"));
    await waitFor(() => tile("pet.jpg"), S);
    await ready();
    expect(document.querySelector('img[src*="me.jpg"]')).toBeNull();
    expect(screen.queryAllByText("This photo cannot be used: no face.")).toHaveLength(0);
  });

  it("#1428: tapping Upload new under Someone Else clears a stored photo's unusable message before any file is chosen", async () => {
    checks = { "/objects/uploads/pet.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub();
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    await waitFor(() => tile("pet.jpg"), S);
    fireEvent.click(tile("pet.jpg"));
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    fireEvent.click(screen.getByText("Upload new"));
    expect(screen.queryAllByText("This photo cannot be used: no face."), "the stored photo's verdict is gone at the tap").toHaveLength(0);
    expect(screen.getByTestId("ai-picture-blocker").textContent).toContain("Make it is disabled until you upload a photo of them.");
  });

  it("#717: their uploaded photo's thumbnail shows the stored image, never the original file", async () => {
    stub();
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    uploadFriendPhoto();
    const preview = (await screen.findByTestId("ai-picture-friend-preview", {}, S)) as HTMLImageElement;
    expect(preview.getAttribute("src")).toBe("/api/storage/objects/uploads/friend.jpg");
  });

  it("#1428: their uploaded photo stays chosen, with its own message, across a trip to My photos and back", async () => {
    checks = { "/objects/uploads/friend.jpg": { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face." } };
    stub();
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    uploadFriendPhoto();
    await screen.findAllByText("This photo cannot be used: no face.", {}, S);
    fireEvent.click(screen.getByText("My photos"));
    fireEvent.click(screen.getByText("Upload new"));
    expect(screen.getByTestId("ai-picture-friend-preview")).toBeTruthy();
    expect(screen.queryAllByText("This photo cannot be used: no face.").length).toBeGreaterThan(0);
  });

  it("Fact Visualizations: every gag is a card with its male example only, a fact's only one picked already", async () => {
    stub();
    renderFlow();
    await ready();
    expect(screen.getByText("Fact Visualizations")).toBeTruthy();
    const only = screen.getByRole("button", { name: "Visualization 1" });
    expect(only.querySelector('img[src="/ex/0/m"]')).toBeTruthy();
    expect(only.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByTestId("ai-picture-gag")).toHaveLength(1);
    cleanup();

    gags = [gag(0), gag(1)];
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    const second = renderFlow();
    void second;
    await screen.findAllByText("Fact Visualizations", {}, S);
    expect(document.querySelector('img[src="/ex/1/m"]')).toBeTruthy();
    expect(document.querySelector('img[src="/ex/1/f"]')).toBeNull();
    expect(document.querySelector('img[src="/ex/1/p"]')).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Visualization 2" }).at(-1)!);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Visualization 2" }).at(-1)!.getAttribute("aria-current")).toBe("true");
    await waitFor(() => expect(screen.getAllByTestId("ai-picture-confirm").at(-1)!.hasAttribute("disabled")).toBe(false), S);
    fireEvent.click(screen.getAllByTestId("ai-picture-confirm").at(-1)!);
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!.gagId).toBe(11);
  });

  it("Me is the default, with no \"A photo of you or your pet\" line, and asks no name for a gag that names the subject", async () => {
    gags = [gag(0, { named: true })];
    stub();
    renderFlow();
    await ready();
    expect(screen.getByTestId("ai-picture-who-me").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(/A photo of you or your pet/)).toBeNull();
    expect(screen.queryByText("Name in the image")).toBeNull();
  });

  it("Someone Else asks their name and pronouns, takes a new friend's photo, and needs the confirmation that matches the photo", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    expect(screen.getByText("What name and pronoun should we use?")).toBeTruthy();
    expect(screen.getByTestId("ai-picture-blocker").textContent).toContain("until you give their name");
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    fireEvent.change(screen.getByTestId("ai-picture-someone-pronouns"), { target: { value: "she/her" } });
    expect(screen.getByTestId("ai-picture-fact").textContent).toBe("Mary Jane lifts cars.");
    uploadFriendPhoto();
    await waitFor(() => expect(uploadUserImage).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ kind: "overhype", purpose: "friend" })), S);
    const box = await screen.findByTestId("ai-picture-consent-box", {}, S);
    expect(screen.getByTestId("ai-picture-consent").textContent).toBe(TICK.person);
    expect(confirm().hasAttribute("disabled")).toBe(true);
    fireEvent.click(box);
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ uploadKey: "/objects/uploads/friend.jpg", subject: { kind: "someone", name: "Mary Jane", pronouns: "she/her", consent: "person", consentVersion: TICK.version } });
  });

  it("a new tick wording under a ticked box clears it: the member confirms the words they read (Codex review, PR #1546)", async () => {
    let tick = TICK;
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ someoneElse: { available: true, reason: null, message: null, tick } }) : undefined));
    const { client } = renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    uploadFriendPhoto();
    const box = await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    // A deployment changes the words; the page reads the new options.
    tick = { ...TICK, version: "2099-01-01", person: "New words." };
    await client.invalidateQueries();
    await waitFor(() => expect(screen.getByTestId("ai-picture-consent").textContent).toBe("New words."), S);
    expect((screen.getByTestId("ai-picture-consent-box") as HTMLInputElement).checked).toBe(false);
    expect(confirm().hasAttribute("disabled")).toBe(true);
    expect(sent()).toHaveLength(0);
  });

  it("a friend's pet asks the owner's permission, and switching back to Me clears the photo and the confirmation", async () => {
    checks = { "/objects/uploads/friend.jpg": { state: "checked", subject: "pet" } };
    stub();
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Biscuit" } });
    uploadFriendPhoto();
    expect((await screen.findByTestId("ai-picture-consent", {}, S)).textContent).toContain("I have permission from their owner to use this photo.");
    expect(screen.queryByTestId("ai-picture-pet-detected")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-consent-box"));
    fireEvent.click(screen.getByTestId("ai-picture-who-me"));
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    expect(screen.queryByTestId("ai-picture-consent-box"), "no photo, so nothing to confirm").toBeNull();
  });

  it("Someone Else offers the stored photos without the profile photo, picks none, and draws from the one chosen (PLAN_OVERHYPE_WHO_2.md)", async () => {
    stub((url) => {
      if (url === "/api/facts/3/member-pictures") return [202, { picture: picture("queued"), credits: 1 }];
      if (url.startsWith("/api/users/me/uploads") && !url.includes("subject-check")) {
        return { uploads: [{ ...upload("/objects/uploads/profile.jpg"), isProfile: true }, upload("/objects/uploads/mary.jpg")], nextCursor: null };
      }
      return undefined;
    });
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    await waitFor(() => expect(document.querySelector('img[src*="mary.jpg"]')).toBeTruthy(), S);
    expect(document.querySelector('img[src*="profile.jpg"]'), "the profile photo is left out").toBeNull();
    expect(screen.queryByTestId("ai-picture-consent-box"), "nothing picked by default").toBeNull();
    fireEvent.click(tile("mary.jpg"));
    fireEvent.click(await screen.findByTestId("ai-picture-consent-box", {}, S));
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ uploadKey: "/objects/uploads/mary.jpg", subject: { kind: "someone", name: "Mary Jane", consent: "person", consentVersion: TICK.version } });
  });

  it("the watermark's lock offers Overhypes without it, never Overhypes (Phase 17, increment 5)", async () => {
    stub(() => undefined);
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("watermark-upgrade"));
    await screen.findByTestId("unified-upgrade-modal");
    expect(screen.getByRole("heading").textContent).toMatch(/AI Images without the watermark/);
  });

  it("the watermark box is ticked and locked without the entitlement; with it, unticking sends watermark: false", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await ready();
    const locked = screen.getByTestId("watermark-checkbox-input") as HTMLInputElement;
    expect(locked.checked && locked.disabled).toBe(true);
    expect(screen.getByTestId("watermark-lock")).toBeTruthy();
    expect(screen.getByTestId("watermark-checkbox").getAttribute("title")).toContain("Legendary");
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]!["watermark"]).toBeUndefined();
  });

  it("paid AI paused: the 503 says so, nothing started, and the next try is a new request (Phase 11, increment 4)", async () => {
    const message = "AI pictures are paused for a moment. Nothing was taken from your Hypium. Please try again later.";
    stub((url) => (url === "/api/facts/3/member-pictures" ? [503, { error: "ai_paused", message, memberMessage: message }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(confirm());
    expect((await screen.findByRole("alert", {}, S)).textContent).toBe(message);
    expect(screen.queryByText(/couldn't tell whether/i)).toBeNull();
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(2), S);
    expect(sent()[1]!["requestId"], "a refusal is final: a new request").not.toBe(sent()[0]!["requestId"]);
  });

  it("this account's own stop: the 503 is final, in its own words (Issue #2071)", async () => {
    const message = "Your account has used an unusual amount of AI today, so new AI work is paused until tomorrow. Your Hypium is untouched.";
    stub((url) => (url === "/api/facts/3/member-pictures" ? [503, { error: "ai_account_stopped", message, memberMessage: message }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(confirm());
    expect((await screen.findByRole("alert", {}, S)).textContent).toBe(message);
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(2), S);
    expect(sent()[1]!["requestId"], "a refusal is final: a new request").not.toBe(sent()[0]!["requestId"]);
  });

  it("a photo whose check waits for the account's stop to lift says so: no spinner, no Check again, no polling (Issue #2070)", async () => {
    let reads = 0;
    stub((url) => {
      if (!url.startsWith("/api/users/me/uploads/subject-check")) return undefined;
      reads += 1;
      return { subjectCheck: { state: "pending", waitingUntil: new Date(Date.now() + 6 * 60 * 60_000).toISOString() } };
    });
    renderFlow();
    expect((await screen.findByTestId("ai-picture-photo-waiting", {}, S)).textContent).toContain("We'll check this photo when AI work resumes for your account.");
    expect(screen.queryByText(/Checking your photo/)).toBeNull();
    expect(screen.queryByTestId("ai-picture-check-again")).toBeNull();
    await new Promise((r) => setTimeout(r, 3_300));
    expect(reads).toBe(1);
  });

  it("a photo whose size can't be read: the 503 shows the size line against the photo, never the unsure line, and the next try is a new request (PR #2025, round 1)", async () => {
    const message = "We couldn't read this photo's size. Try again.";
    stub((url) => (url === "/api/facts/3/member-pictures" ? [503, { error: "photo_size_unreadable", message, memberMessage: message }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(confirm());
    expect((await screen.findByTestId("ai-picture-size-refusal", {}, S)).textContent).toBe(message);
    expect(screen.queryByText(/couldn't tell whether/i)).toBeNull();
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(2), S);
    expect(sent()[1]!["requestId"], "a size refusal is final: a new request").not.toBe(sent()[0]!["requestId"]);
  });

  it("a started AI Image refreshes the shared credits read, so the header chip shows the spend now (#1502)", async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await ready();
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["my-credits"] });
    fireEvent.click(confirm());
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["my-credits"] }), S);
    invalidate.mockRestore();
  });

  it("a member who may remove it can untick it, and the request says so", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow({ canRemoveWatermark: true });
    await ready();
    fireEvent.click(screen.getByTestId("watermark-checkbox-input"));
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ watermark: false });
  });

  it("a new AI Image needs a new tick: Make another after a failed draw, or a changed name, clears it (PR #1363, round 1)", async () => {
    let drawn = false;
    stub((url) => {
      if (url === "/api/facts/3/member-pictures") { drawn = true; return [202, { picture: picture("queued"), credits: 1 }]; }
      if (url === "/api/member-pictures/5") return { picture: picture(drawn ? "failed" : "queued", { reason: "It didn't work." }), credits: 1 };
      return undefined;
    });
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary Jane" } });
    uploadFriendPhoto();
    const box = () => screen.getByTestId("ai-picture-consent-box") as HTMLInputElement;
    await screen.findByTestId("ai-picture-consent-box", {}, S);
    fireEvent.click(box());
    fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value: "Mary" } });
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    await ready();
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByTestId("ai-picture-make-another", {}, S));
    expect((await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement).checked).toBe(false);
    expect(confirm().hasAttribute("disabled")).toBe(true);
  });

  it("the drawing screen shows Queued → Drawing → Ready, the measured typical time, a dealt animation and phrase, and no clock or example (plan PLAN_DRAWING_SHOW.md)", async () => {
    gags = [gag(0), gag(1)];
    const serverNow = "2026-11-27T00:00:20Z";
    const state = picture("drawing", { gagId: 11, serverNow, pacing: { medianMs: 40_000, p90Ms: 70_000 }, showOrdinal: 0, showSeed: 7, figure: "human" });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [state], credits: 1 } : url === "/api/member-pictures/5" ? { picture: state, credits: 1 } : undefined));
    renderFlow();
    const screenEl = await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    expect(screen.getByTestId("ai-picture-stage-drawing").getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("ai-picture-typical").textContent).toBe("Usually takes about 40 seconds.");
    expect(screen.queryByTestId("ai-picture-drawing-example")).toBeNull();
    expect(screen.queryByTestId("ai-picture-elapsed")).toBeNull();
    expect(screen.queryByTestId("ai-picture-long-wait")).toBeNull();
    expect(screenEl.getAttribute("data-animation")).toBeTruthy();
    expect(screen.getByTestId("ai-picture-phrase").textContent).toMatch(/…$/);
    // 20 s of a 40 s typical time: the bar is at 40%, counted on the server's clock.
    const width = parseFloat((screen.getByTestId("ai-picture-bar") as HTMLElement).style.width);
    expect(width).toBeGreaterThan(39);
    expect(width).toBeLessThan(46);
  });

  it("another AI Image's row spins while it draws and stops once it finishes, keeping its outcome (async-ui-status.md; PR #1570 round 1)", async () => {
    const followed = picture("drawing", { serverNow: "2026-11-27T00:00:02Z" });
    let other = picture("drawing", { attemptId: 6 });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [followed, other], credits: 1 } : url === "/api/member-pictures/5" ? { picture: followed, credits: 1 } : undefined));
    const { client } = renderFlow();
    const row = await screen.findByTestId("ai-picture-other-drawing", {}, S);
    expect(row.textContent).toContain("Drawing your AI Image…");
    expect(row.querySelector("svg.animate-spin")).not.toBeNull();
    for (const status of ["done", "failed"] as const) {
      other = picture(status, { attemptId: 6 });
      await client.refetchQueries({ queryKey: ["member-pictures", "list"] });
      await waitFor(() => expect(screen.getByTestId("ai-picture-other-drawing").textContent).not.toContain("Drawing"), S);
      expect(screen.getByTestId("ai-picture-other-drawing").querySelector("svg.animate-spin")).toBeNull();
    }
    expect(screen.getByTestId("ai-picture-other-drawing").textContent).toContain("This AI Image couldn't be made.");
  });

  it("elapsed time is the server's, never the device's: a device clock far ahead claims no long wait", async () => {
    const state = picture("drawing", { createdAt: "2020-01-01T00:00:00Z", serverNow: "2020-01-01T00:00:05Z", pacing: { medianMs: 40_000, p90Ms: 70_000 }, showOrdinal: 0, showSeed: 1 });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [state], credits: 1 } : url === "/api/member-pictures/5" ? { picture: state, credits: 1 } : undefined));
    renderFlow();
    await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    expect(parseFloat((screen.getByTestId("ai-picture-bar") as HTMLElement).style.width)).toBeLessThan(20);
    expect(screen.queryByTestId("ai-picture-long-wait")).toBeNull();
  });

  it("past the stored 90th percentile it says longer than usual; with no measured time it shows no number and never says it (David, Q7: 2)", async () => {
    const slow = picture("drawing", { serverNow: "2026-11-27T00:01:20Z", pacing: { medianMs: 40_000, p90Ms: 70_000 }, showOrdinal: 0, showSeed: 1 });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [slow], credits: 1 } : url === "/api/member-pictures/5" ? { picture: slow, credits: 1 } : undefined));
    renderFlow();
    await screen.findByTestId("ai-picture-long-wait", {}, S);
    expect(screen.getByTestId("ai-picture-phrase").textContent).toMatch(/Perfection takes a moment|Still adding awesome|One more pass/);
  });

  it("with no measured time: no typical line and no long-wait line, however long it runs", async () => {
    const unmeasured = picture("drawing", { serverNow: "2026-11-27T00:10:00Z", pacing: null, showOrdinal: null, showSeed: 1 });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [unmeasured], credits: 1 } : url === "/api/member-pictures/5" ? { picture: unmeasured, credits: 1 } : undefined));
    renderFlow();
    await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    expect(screen.queryByTestId("ai-picture-typical")).toBeNull();
    expect(screen.queryByTestId("ai-picture-long-wait")).toBeNull();
  });

  it("a picture watched while drawing plays its reveal and holds there; Continue, counting down from 10, opens its page (#1394)", async () => {
    let status = "drawing";
    const state = () => picture(status, { serverNow: "2026-11-27T00:00:30Z", pacing: { medianMs: 40_000, p90Ms: 70_000 }, showOrdinal: 2, showSeed: 3,
      ...(status === "done" ? { aiImageId: 70, imageUrl: "/img/70", slug: "abc123" } : {}) });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [state()], credits: 1 } : url === "/api/member-pictures/5" ? { picture: state(), credits: 1 } : undefined));
    const { onFinished } = renderFlow();
    await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    status = "done";
    await screen.findByText("AI Image complete!", {}, { timeout: 6000 });
    const button = await screen.findByTestId("ai-picture-continue", {}, { timeout: 6000 });
    expect(button.textContent).toBe("Continue (10)");
    await waitFor(() => expect(screen.getByTestId("ai-picture-continue").textContent).toBe("Continue (9)"), { timeout: 3000 });
    expect(onFinished).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("ai-picture-continue"));
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith("abc123"), S);
  }, 20000);

  it("a picture that fails while watched plays no reveal: its reason, the Hy returned and Make another show as before", async () => {
    let status = "drawing";
    const state = () => picture(status, { serverNow: "2026-11-27T00:00:30Z", pacing: null, showOrdinal: 0, showSeed: 3,
      ...(status === "failed" ? { reason: "This picture took too long to draw, so it was stopped.", creditReturned: true } : {}) });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [state()], credits: 1 } : url === "/api/member-pictures/5" ? { picture: state(), credits: 1 } : undefined));
    const { onFinished } = renderFlow();
    await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    status = "failed";
    const done = await screen.findByTestId("ai-picture-status", {}, { timeout: 6000 });
    expect(done.textContent).toContain("This picture took too long to draw, so it was stopped. Your Hypium was returned.");
    expect(screen.getByTestId("ai-picture-make-another")).toBeTruthy();
    expect(screen.queryByTestId("ai-picture-drawing-progress")).toBeNull();
    expect(screen.queryByText("AI Image complete!")).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();
  }, 15000);

  it("the same picture shows the same animation and phrase set when the member comes back", async () => {
    const state = picture("drawing", { serverNow: "2026-11-27T00:00:10Z", pacing: null, showOrdinal: 5, showSeed: 99 });
    stub((url) => (url === "/api/member-pictures" ? { pictures: [state], credits: 1 } : url === "/api/member-pictures/5" ? { picture: state, credits: 1 } : undefined));
    renderFlow();
    const first = await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    const seen = [first.getAttribute("data-animation"), first.getAttribute("data-phrase-set")];
    cleanup();
    renderFlow();
    const again = await screen.findByTestId("ai-picture-drawing-progress", {}, S);
    expect([again.getAttribute("data-animation"), again.getAttribute("data-phrase-set")]).toEqual(seen);
  });

  it("asks nothing about who can see it, on the page or in the request: a new AI Image is its maker's alone (Q6: 1)", async () => {
    stub((url) => (url === "/api/facts/3/member-pictures" ? [202, { picture: picture("queued"), credits: 1 }] : undefined));
    renderFlow();
    await ready();
    expect(screen.queryByTestId("overhype-visibility")).toBeNull();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).not.toHaveProperty("isPublic");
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

  it("a finished picture is handed on, with its own address", async () => {
    stub((url) => {
      if (url === "/api/facts/3/member-pictures") return [202, { picture: picture("queued"), credits: 1 }];
      if (url === "/api/member-pictures/5") return { picture: picture("done", { aiImageId: 70, imageUrl: "/img/70", slug: "abc123" }), credits: 1 };
      return undefined;
    });
    const { onFinished } = renderFlow();
    await ready();
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByTestId("ai-picture-continue", {}, { timeout: 8000 }));
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith("abc123"), S);
  }, 15000);

  it("an unverified member sees the verify line and nothing to press; a signed-out visitor is asked for no balance", () => {
    stub();
    renderFlow({ verified: false });
    expect(screen.getByText(/Verify your email to make Overhypes/)).toBeTruthy();
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    cleanup();
    renderFlow({ signedIn: false, drawable: false });
    expect(screen.getByTestId("ai-picture-not-ready")).toBeTruthy();
    expect(screen.queryByTestId("nav-credits-chip")).toBeNull();
  });

  // PI-7, MNC-3: while an Overhype is followed there is nothing to make, its first read included.
  it("following an Overhype: it says it is checking, then trying again, and never offers a new one; one that is gone says so", async () => {
    let answer: Reply = [500, {}];
    stub((url) => (url === "/api/member-pictures/5" ? answer : undefined));
    const { onBack } = renderFlow({ initialAttemptId: 5 });
    expect(screen.getByTestId("ai-picture-following").textContent).toMatch(/checking on this AI Image/i);
    await waitFor(() => expect(screen.getByTestId("ai-picture-following").textContent).toMatch(/trying again/i), S);
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    expect(screen.queryByTestId("ai-picture-who")).toBeNull();
    answer = [404, {}];
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/can't find this AI Image/i), { timeout: 8000 });
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-back"));
    expect(onBack).toHaveBeenCalled();
  }, 15_000);
});

describe("Someone Else only while the server offers it (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1)", () => {
  const unavailable = (reason: "off" | "location") => options({
    someoneElse: { available: false, reason, message: reason === "location" ? "Overhyping someone else is available in the United States only for now" : null },
  });

  it("switched off: Someone Else is not offered, nothing explains it, and Me works as before", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? unavailable("off") : undefined));
    renderFlow();
    await ready();
    expect(screen.getByTestId("ai-picture-who-me").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByTestId("ai-picture-who-someone")).toBeNull();
    expect(screen.queryByTestId("ai-picture-someone-unavailable")).toBeNull();
  });

  it("outside the United States: not offered, and the reason is shown", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? unavailable("location") : undefined));
    renderFlow();
    await ready();
    expect(screen.queryByTestId("ai-picture-who-someone")).toBeNull();
    expect(screen.getByTestId("ai-picture-someone-unavailable").textContent).toBe("Overhyping someone else is available in the United States only for now");
  });

  it("turned off on the account after an upheld report (increment 4): not offered, and the reason with how to reach us is shown", async () => {
    const msg = "Overhyping someone else is turned off on your account. If you think this is a mistake, write to support@overhype.me.";
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ someoneElse: { available: false, reason: "account", message: msg } }) : undefined));
    renderFlow();
    await ready();
    expect(screen.queryByTestId("ai-picture-who-someone")).toBeNull();
    expect(screen.getByTestId("ai-picture-someone-unavailable").textContent).toBe(msg);
  });

  // Issue #1533: Someone Else goes unavailable while the page is open, then the
  // member presses Check again on a friend's photo. The refusal's own sentence
  // shows, never "We couldn't check this photo", and the form returns to Me.
  it.each([
    ["someone_else_off", "Overhyping someone else isn't available right now."],
    ["someone_else_location", "Overhyping someone else is available in the United States only for now."],
    ["someone_else_account", "Overhyping someone else is turned off on your account. If you think this is a mistake, write to support@overhype.me."],
  ])("#1533: Check again on a friend's photo refused with %s shows its sentence and returns the form to Me", async (code, sentence) => {
    checks = { "/objects/uploads/friend.jpg": { state: "failed" } };
    let offered = true;
    stub((url, _b, method) => {
      if (url === "/api/users/me/uploads/subject-check" && method === "POST") return [403, { error: code, message: "server words" }];
      if (url === "/api/facts/3/picture-options" && !offered) return options({ someoneElse: { available: false, reason: "off", message: null, tick: TICK } });
      return undefined;
    });
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    uploadFriendPhoto();
    const again = await screen.findByTestId("ai-picture-check-again", {}, S);
    offered = false;
    fireEvent.click(again);
    expect((await screen.findByTestId("ai-picture-someone-refused", {}, S)).textContent).toBe(sentence);
    expect(screen.queryByText("server words")).toBeNull();
    expect(screen.getByTestId("ai-picture-who-me").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByTestId("ai-picture-someone")).toBeNull();
    expect(screen.queryByText(/We couldn't check this photo\./)).toBeNull();
    // The options are read again, so the page stops offering Someone Else.
    await waitFor(() => expect(screen.queryByTestId("ai-picture-who-someone")).toBeNull(), S);
  });

  it("#1533: any other Check again failure still reads the photo's state again and offers Check again", async () => {
    checks = { "/objects/uploads/friend.jpg": { state: "failed" } };
    stub((url, _b, method) => (url === "/api/users/me/uploads/subject-check" && method === "POST" ? [500, { error: "INTERNAL" }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(screen.getByTestId("ai-picture-who-someone"));
    uploadFriendPhoto();
    fireEvent.click(await screen.findByTestId("ai-picture-check-again", {}, S));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.url === "/api/users/me/uploads/subject-check")).toHaveLength(1), S);
    await screen.findByText(/We couldn't check this photo\./, { selector: "[data-testid=ai-picture-photo-check] p" }, S);
    expect(screen.getByTestId("ai-picture-who-someone").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByTestId("ai-picture-someone-refused")).toBeNull();
  });

  it("a link asking for Someone Else (Fact of the Day) lands on Me while it is unavailable, and on Someone Else while it is offered", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? unavailable("off") : undefined));
    renderFlow({ initialWho: "someone" });
    await ready();
    expect(screen.getByTestId("ai-picture-who-me").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByTestId("ai-picture-someone")).toBeNull();
    cleanup();
    stub();
    renderFlow({ initialWho: "someone" });
    await waitFor(() => expect(screen.getByTestId("ai-picture-who-someone").getAttribute("aria-checked")).toBe("true"), S);
  });

  it("an older server's options, without the decision, offer only Me", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? { gags, choice: false, credits: 2, nextIsFree: false } : undefined));
    renderFlow({ initialWho: "someone" });
    await ready();
    expect(screen.queryByTestId("ai-picture-who-someone")).toBeNull();
  });
});

describe("a fact with nothing drawable yet (Q26: 1, #1350)", () => {
  it("says its visuals aren't ready and offers Make an Overhype, even signed out, and draws nothing", async () => {
    stub();
    const { onMakeOverhype } = renderFlow({ drawable: false, signedIn: false });
    expect(screen.getByTestId("ai-picture-not-ready").textContent).toContain("visuals aren't ready yet");
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-not-ready-make-overhype"));
    expect(onMakeOverhype).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(0);
  });

  it("gives the same answer when the options come back with no gags", async () => {
    gags = [];
    stub();
    const { onMakeOverhype } = renderFlow();
    await screen.findByTestId("ai-picture-not-ready", undefined, S);
    expect(screen.queryByTestId("ai-picture-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-picture-not-ready-make-overhype"));
    expect(onMakeOverhype).toHaveBeenCalledTimes(1);
  });

  it("a drawable fact shows the form, not the not-ready answer", async () => {
    stub();
    renderFlow();
    await ready();
    expect(screen.queryByTestId("ai-picture-not-ready")).toBeNull();
  });
});

describe("the AI Image page says what will happen (plan PLAN_OVERHYPE_GUIDANCE.md)", () => {
  const typicalUrl = (look: string | null) => `/api/member-pictures/typical-time${look ? `?look=${look}` : ""}`;
  const pacing = (medianMs: number) => ({ pacing: { medianMs, p90Ms: medianMs * 2 } });

  it("says at Make it what it costs and where it is kept", async () => {
    stub();
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("ai-picture-cost").textContent).toContain("1 Hy"), S);
    expect(screen.getByTestId("ai-picture-kept").textContent).toBe("Your AI Image is kept in your Library, private to you.");
  });

  it("says a free AI Image is free", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ nextIsFree: true }) : undefined));
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("ai-picture-cost").textContent).toContain("your free AI Image"), S);
  });

  it("out of Hypium with a new membership's still on its way: says so, sells nothing more, and is ready once it lands (PLAN_UPGRADE_RETURN.md)", async () => {
    let credits = 0;
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ credits }) : undefined));
    act(() => hypiumArriving({ userId: "u1", priceId: "price_y", attemptId: "a-1" }));
    const { client } = renderFlow();
    expect((await screen.findByTestId("hypium-arriving")).textContent).toBe("Your Hypium is on its way. This updates by itself.");
    await waitFor(() => expect(screen.getByTestId("ai-picture-blocker").textContent).toContain("until your Hypium arrives"), S);
    expect(screen.queryByTestId("out-of-credits-offer")).toBeNull();
    credits = 20;
    await act(async () => { await client.invalidateQueries({ queryKey: pictureKeys.everyOptions }); hypiumArrived(); });
    expect(screen.queryByTestId("hypium-arriving")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("ai-picture-cost").textContent).toContain("19 Hy left after"), S);
  });

  it("out of Hypium with nothing on its way still offers more", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ credits: 0 }) : undefined));
    renderFlow();
    expect(await screen.findByTestId("out-of-credits-offer", undefined, S)).toBeTruthy();
    expect(screen.queryByTestId("hypium-arriving")).toBeNull();
  });

  it("says how long it usually takes only when the chosen look's engine is measured, and never carries one look's time to another", async () => {
    let releaseComic!: () => void;
    const comicGate = new Promise<void>((r) => { releaseComic = r; });
    stub((url) => (url === typicalUrl(null) ? pacing(45_000) : url === typicalUrl("comic") ? pacing(30_000) : undefined));
    const stubbed = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === typicalUrl("comic")) await comicGate;
      return stubbed(url, init);
    });
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("ai-picture-time").textContent).toContain("about 45 seconds"), S);

    // A new look: no time until its own answer arrives; the previous look's is not shown meanwhile.
    fireEvent.change(await screen.findByTestId("ai-picture-style"), { target: { value: "comic" } });
    await waitFor(() => expect(screen.queryByTestId("ai-picture-time")).toBeNull(), S);
    expect(screen.getByTestId("ai-picture-cost").textContent).toContain("1 Hy");
    releaseComic();
    await waitFor(() => expect(screen.getByTestId("ai-picture-time").textContent).toContain("about 30 seconds"), S);
  });

  it("says nothing about time when the engine is unmeasured or the time can't be read", async () => {
    stub((url) => (url === typicalUrl(null) ? { pacing: null } : url === typicalUrl("comic") ? new Error("offline") : undefined));
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("ai-picture-cost").textContent).toContain("1 Hy"), S);
    fireEvent.change(await screen.findByTestId("ai-picture-style"), { target: { value: "comic" } });
    await waitFor(() => expect(calls.some((c) => c.url === typicalUrl("comic"))).toBe(true), S);
    expect(screen.queryByTestId("ai-picture-time")).toBeNull();
    expect(confirm()).toBeTruthy();
  });

  it("numbers the visible steps in order, a fact's only visualization without an example picture included", async () => {
    gags = [{ ...gag(0), examples: { male: null, female: null, pet: null } as never }];
    stub();
    renderFlow();
    await screen.findByTestId("ai-picture-style");
    const numbers = () => screen.getAllByTestId("ai-picture-step-number").map((n) => n.textContent);
    await waitFor(() => expect(numbers()).toEqual(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"]), S);
    expect(screen.getAllByTestId("ai-picture-gag")).toHaveLength(1);
    cleanup();

    gags = [gag(0), gag(1)];
    stub();
    renderFlow();
    await screen.findByTestId("ai-picture-style");
    await waitFor(() => expect(numbers()).toEqual(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"]), S);
    const gagStep = screen.getAllByTestId("ai-picture-step").find((h) => h.textContent?.includes("Fact Visualizations"))!;
    expect(gagStep.querySelector("[data-testid=ai-picture-step-number]")!.textContent).toBe("Step 2");
  });

  it("is gone once an AI Image is being drawn", async () => {
    stub((url) => {
      if (url === "/api/member-pictures") return { pictures: [picture("drawing")], credits: 1 };
      if (url === "/api/member-pictures/5") return { picture: picture("drawing"), credits: 1 };
      return undefined;
    });
    renderFlow();
    await screen.findByTestId("ai-picture-drawing-progress", undefined, S);
    expect(screen.queryByTestId("ai-picture-kept")).toBeNull();
    expect(screen.getByTestId("ai-picture-drawing-guide").textContent).toContain("waiting in your Library");
  });
});

describe("members-only looks (Phase 17 plan 3, L4, L5, L1)", () => {
  it("a look the server locks opens the offer naming it and is never sent; the request keeps No style", async () => {
    stub((url) => {
      if (url === "/api/facts/3/picture-options") return options({ looks: { locked: ["comic"], freePictureOpensLooks: false } });
      if (url === "/api/facts/3/member-pictures") return [202, { picture: picture("queued"), credits: 1 }];
      return undefined;
    });
    renderFlow();
    await ready();
    const select = screen.getByTestId("ai-picture-style");
    await waitFor(() => expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toContain("Comic (Legendary)"), S);
    fireEvent.change(select, { target: { value: "comic" } });
    expect((await screen.findByTestId("unified-upgrade-modal", {}, S)).textContent).toContain("Go Legendary to make AI Images in Comic.");
    fireEvent.click(screen.getByText("Not now"));
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ lookStyleId: null });
  });

  it("while the next AI Image is free, the picker says every look is open", async () => {
    stub((url) => (url === "/api/facts/3/picture-options" ? options({ nextIsFree: true, looks: { locked: [], freePictureOpensLooks: true } }) : undefined));
    renderFlow();
    expect((await screen.findByTestId("ai-picture-style-free-line", {}, S)).textContent)
      .toBe("Your free AI Image can use any look. After that, looks come with Legendary.");
  });

  it("a look refused by the server shows its words and opens the offer naming it", async () => {
    const words = "That look comes with Legendary. Pick No style, or go Legendary for every look.";
    stub((url) => {
      if (url === "/api/facts/3/picture-options") return options({ looks: { locked: [], freePictureOpensLooks: true } });
      if (url === "/api/facts/3/member-pictures") return [403, { error: "look_members_only", message: words, memberMessage: words }];
      return undefined;
    });
    renderFlow();
    await ready();
    fireEvent.change(screen.getByTestId("ai-picture-style"), { target: { value: "comic" } });
    fireEvent.click(confirm());
    // The open offer hides the page from the accessibility tree, so the alert is found by its words.
    expect((await screen.findByText(words, {}, S)).getAttribute("role")).toBe("alert");
    expect((await screen.findByTestId("unified-upgrade-modal", {}, S)).textContent).toContain("Go Legendary to make AI Images in Comic.");
  });
});

// An unfinished AI Image comes back as it was left (docs/plans/PLAN_UPGRADE_RETURN.md, increment 2). The whole journey is in e2e/acceptance.
describe("an unfinished AI Image", () => {
  const MAKE = "/api/facts/3/member-pictures";
  const FRIEND = { objectPath: "/objects/uploads/friend.jpg" };
  const keepDraft = (extra: Partial<AiImageDraft>) => saveDraft("ai-image", "u1", "3", null, { ...NOTHING_CHOSEN, ...extra });
  const kept = () => openDraft<AiImageDraft>("ai-image", "u1", "3")?.data ?? null;
  const REQUEST = { requestId: "r-1", body: { gagId: 10, uploadKey: FRIEND.objectPath } };
  const ofSam: Partial<AiImageDraft> = {
    who: "someone", friendName: "Sam", friendPhoto: { ...FRIEND, previewUrl: "/x" } as unknown as AiImageDraft["friendPhoto"],
    consent: { photo: FRIEND.objectPath, name: "Sam", kind: "person", version: TICK.version },
  };
  const posts = () => calls.filter((c) => c.url === MAKE && c.method === "POST");

  it("opening the page and choosing nothing keeps nothing, its own first photo included", async () => {
    stub();
    renderFlow();
    await waitFor(() => expect((screen.getByTestId("ai-picture-confirm") as HTMLButtonElement).disabled).toBe(false), S);
    expect(kept()).toBeNull();
    fireEvent.click(screen.getByTestId("aspect-square"));
    await waitFor(() => expect(kept()).toMatchObject({ shape: "square", photoPicked: false, photo: { objectPath: "/objects/uploads/me.jpg" } }), S);
  });

  it("the tick comes back with its photo, name, kind and wording, and not when any of them differs", async () => {
    for (const [change, held] of [[{}, true], [{ name: "Bo" }, false], [{ photo: "/objects/uploads/other.jpg" }, false], [{ kind: "pet" }, false], [{ version: "older" }, false]] as const) {
      localStorage.clear(); sessionStorage.clear();
      keepDraft({ ...ofSam, consent: { ...ofSam.consent!, ...change } });
      stub((url, _b, method) => (method === "HEAD" ? {} : undefined));
      renderFlow();
      const box = await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement;
      await waitFor(() => expect(box.checked, JSON.stringify(change)).toBe(held), S);
      cleanup();
    }
  });

  it("a friend's photo that has gone is asked for again, everything else kept; one with an unanswered request is not", async () => {
    keepDraft(ofSam);
    stub((_u, _b, method) => (method === "HEAD" ? [404, {}] : undefined));
    renderFlow();
    await waitFor(() => expect(kept()?.friendPhoto).toBeNull(), S);
    expect((screen.getByTestId("ai-picture-someone-name") as HTMLInputElement).value).toBe("Sam");
    cleanup(); localStorage.clear(); sessionStorage.clear();
    keepDraft({ ...ofSam, request: REQUEST });
    renderFlow();
    expect(await screen.findByRole("button", { name: "Try again" }, S)).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.method === "HEAD")).toBe(true), S);
    expect(kept()).toMatchObject({ friendPhoto: FRIEND, request: REQUEST });
  });

  it("an unanswered request comes back whole, is sent again as itself, and its success finishes the work", async () => {
    keepDraft({ ...ofSam, request: REQUEST });
    stub((url, _b, method) => (method === "POST" && url === MAKE ? { picture: picture("drawing") } : method === "HEAD" ? {} : undefined));
    renderFlow();
    expect(await screen.findByText(/you won't be charged twice/i, {}, S)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
    await waitFor(() => expect(posts()).toHaveLength(1), S);
    expect(posts()[0]!.body).toEqual({ requestId: "r-1", ...REQUEST.body });
    await waitFor(() => expect(kept()).toBeNull(), S);
  });

  it("a request sent from work brought back untouched is kept as it is sent", async () => {
    keepDraft(ofSam);
    stub((url, _b, method) => (method === "POST" && url === MAKE ? new Error("lost") : method === "HEAD" ? {} : undefined));
    renderFlow();
    await waitFor(() => expect((screen.getByTestId("ai-picture-confirm") as HTMLButtonElement).disabled).toBe(false), S);
    fireEvent.click(screen.getByTestId("ai-picture-confirm"));
    await waitFor(() => expect(kept()?.request?.requestId).toBeTruthy(), S);
  });

  it("another tab's unanswered request is left to it as soon as this one changes anything", async () => {
    const id = keepDraft({ ...ofSam, request: REQUEST });
    sessionStorage.clear(); // A tab that was never on it.
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    renderFlow();
    expect(await screen.findByRole("button", { name: "Try again" }, S)).toBeTruthy();
    fireEvent.change(await screen.findByTestId("ai-picture-someone-name", {}, S), { target: { value: "Bo" } });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(), S);
    expect(kept()).toMatchObject({ friendName: "Bo", request: null, consent: null });
    expect(JSON.parse(localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`)!).data).toMatchObject({ friendName: "Sam", request: REQUEST });
  });

  /** Options that answer only once the member's own photos have, and any photo has been checked. */
  const heldOptions = (more: Handler = () => undefined) => {
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    stub((url, b, method) => more(url, b, method) ?? (method === "HEAD" ? {} : undefined));
    const plain = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { if (url.endsWith("/picture-options")) await held; return plain(url, init); }));
    // Not inside act(), which would hold every render back until the options had answered too.
    return async () => { await new Promise((done) => setTimeout(done, 150)); await act(async () => release()); };
  };
  const STORED = "/objects/uploads/pet.jpg";
  const ofStored = (kind: "person" | "pet"): Partial<AiImageDraft> => ({
    who: "someone", friendName: "Rex", photoTab: "library", someoneStored: { kind: "library", objectPath: STORED }, consent: { photo: STORED, name: "Rex", kind, version: TICK.version },
  });

  it("a restored tick is judged by its own photo, however late the options answer", async () => {
    for (const [mine, theirs] of [["person", "pet"], ["pet", "person"]] as const) {
      localStorage.clear(); sessionStorage.clear();
      checks = { "/objects/uploads/me.jpg": { state: "checked", subject: mine }, [STORED]: { state: "checked", subject: theirs } };
      keepDraft(ofStored(theirs));
      const answer = heldOptions();
      renderFlow();
      await answer();
      const box = await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement;
      await waitFor(() => expect(box.checked, theirs).toBe(true), S);
      expect(kept()?.consent?.kind).toBe(theirs);
      cleanup();
    }
  });

  it("an unanswered request opened in a new tab is still sent as itself, however late the options answer", async () => {
    keepDraft({ ...ofStored("person"), request: REQUEST });
    sessionStorage.clear();
    const answer = heldOptions((url, _b, method) => (method === "POST" && url === MAKE ? { picture: picture("drawing") } : undefined));
    renderFlow();
    await answer();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
    await waitFor(() => expect(posts()).toHaveLength(1), S);
    expect(posts()[0]!.body).toEqual({ requestId: "r-1", ...REQUEST.body });
  });

  it("another tab's work, changed here, is another AI Image: it needs its own tick, and the first keeps all of its", async () => {
    const id = keepDraft(ofSam);
    const first = localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`);
    sessionStorage.clear();
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    // Opened, and opened again: still the other tab's.
    renderFlow();
    await screen.findByTestId("ai-picture-consent-box", {}, S);
    cleanup();
    renderFlow();
    const box = await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement;
    await waitFor(() => expect(box.checked).toBe(true), S);
    fireEvent.click(screen.getByTestId("aspect-square"));
    await waitFor(() => expect(kept()).toMatchObject({ shape: "square", friendName: "Sam", consent: null }), S);
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect(kept()?.consent).toMatchObject({ name: "Sam" }), S);
    expect(localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`)).toBe(first);
  });

  it("a tick taken off or given to another tab's work is not written into it", async () => {
    const id = keepDraft(ofSam);
    const first = localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`);
    sessionStorage.clear();
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    renderFlow();
    const box = await screen.findByTestId("ai-picture-consent-box", {}, S) as HTMLInputElement;
    await waitFor(() => expect(box.checked).toBe(true), S);
    fireEvent.click(box);
    await waitFor(() => expect(kept()?.consent).toBeNull(), S);
    fireEvent.click(box);
    await waitFor(() => expect(kept()?.consent).toMatchObject({ name: "Sam" }), S);
    expect(localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`)).toBe(first);
  });

  it("another tab's work finished there while it was open here is still kept as this one leaves", async () => {
    keepDraft(ofSam);
    sessionStorage.clear();
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    renderFlow();
    await screen.findByTestId("ai-picture-consent-box", {}, S);
    localStorage.clear();
    const go = vi.fn();
    leaveWithWork(go);
    expect(go).toHaveBeenCalledOnce();
    expect(kept()).toMatchObject({ friendName: "Sam" });
  });

  it("the member's own new photo is shown in Upload new when they come back, with Replace", async () => {
    keepDraft({ photo: { kind: "fresh", objectPath: "/objects/uploads/new.jpg" }, photoPicked: true, photoTab: "upload" });
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    renderFlow();
    expect((await screen.findByTestId("upload-zone-photo", {}, S)).getAttribute("src")).toContain("new.jpg");
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
    expect(screen.queryByText("Drop a photo of yourself")).toBeNull();
  });

  /** The answer to the next request, held until it is given. */
  const heldAnswer = () => {
    const answers: Array<(r: Response | Error) => void> = [];
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    const plain = fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (init?.method !== "POST" || url !== MAKE) return plain(url, init);
      calls.push({ url, method: "POST", body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return new Promise((done, fail) => answers.push((r) => (r instanceof Error ? fail(r) : done(r))));
    }));
    const made = () => new Response(JSON.stringify({ picture: picture("drawing") }));
    return { answer: (r: Response | Error = made()) => act(async () => { answers.shift()!(r); }) };
  };
  const make = async () => { await ready(); fireEvent.click(confirm()); await waitFor(() => expect(posts().length).toBeGreaterThan(0), S); };
  const name = (value: string) => fireEvent.change(screen.getByTestId("ai-picture-someone-name"), { target: { value } });
  const stored = (id: string) => JSON.parse(localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`) ?? "null")?.data as AiImageDraft | undefined;

  it("another tab's request answered after this one moved on: its own draft goes, the new work stays, and nothing is said against it", async () => {
    const limit = () => new Response(JSON.stringify({ error: "x", code: "some_limit" }), { status: 409 });
    for (const [what, reply] of [["made", undefined], ["lost", new Error("lost")], ["refused", limit()]] as const) {
      localStorage.clear(); sessionStorage.clear();
      const id = keepDraft({ ...ofSam, request: REQUEST })!;
      sessionStorage.clear();
      const { answer } = heldAnswer();
      renderFlow();
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
      await waitFor(() => expect(posts(), what).toHaveLength(1), S);
      name("Bo");
      await waitFor(() => expect(kept()?.friendName, what).toBe("Bo"), S);
      await answer(reply as Response | Error | undefined);
      await waitFor(() => expect(confirm().textContent, what).toMatch(/make it/i), S);
      expect((screen.getByTestId("ai-picture-someone-name") as HTMLInputElement).value, what).toBe("Bo");
      expect(screen.queryByText(/won't be charged twice/i), what).toBeNull();
      expect(screen.queryByRole("alert"), what).toBeNull();
      expect(kept(), what).toMatchObject({ friendName: "Bo", request: null });
      if (what === "made") expect(stored(id)).toBeUndefined(); else expect(stored(id)?.request, what).toEqual(REQUEST);
      cleanup();
    }
  });

  it("a request sent from another tab's work is this tab's own: a change after a lost answer still sends it again as it was, and its success finishes both", async () => {
    const id = keepDraft(ofSam)!;
    sessionStorage.clear();
    const { answer } = heldAnswer();
    renderFlow();
    await make();
    await answer(new Error("lost"));
    await screen.findByRole("button", { name: "Try again" }, S);
    expect(stored(id)).toMatchObject({ friendName: "Sam", request: null });
    cleanup();
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
    await waitFor(() => expect(posts()).toHaveLength(2), S);
    expect(posts()[1]!.body).toEqual(posts()[0]!.body);
    await answer();
    await waitFor(() => expect(Object.keys(localStorage).filter((k) => k.includes("draft"))).toEqual([]), S);
  });

  it("a lost answer, then a change: Try again sends the first request, and the change is kept once it is made", async () => {
    keepDraft(ofSam);
    sessionStorage.clear();
    const { answer } = heldAnswer();
    renderFlow();
    await make();
    await answer(new Error("lost"));
    await screen.findByRole("button", { name: "Try again" }, S);
    name("Bo");
    await waitFor(() => expect(kept()?.friendName).toBe("Bo"), S);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(posts()).toHaveLength(2), S);
    expect(posts()[1]!.body).toEqual(posts()[0]!.body);
    await answer();
    await waitFor(() => expect(kept()).toMatchObject({ friendName: "Bo", request: null, consent: null }), S);
  });

  it("refused because the site is in maintenance, nothing started: the next one is a new request, for the photo chosen then", async () => {
    const maintenance = () => new Response(JSON.stringify({ error: "x", code: "READ_ONLY_MODE" }), { status: 503 });
    const { answer } = heldAnswer();
    renderFlow();
    await make();
    await answer(maintenance());
    await ready();
    expect(confirm().textContent).toMatch(/make it/i);
    expect(screen.queryByText(/won't be charged twice/i)).toBeNull();
    cleanup();
    expect(kept()?.request ?? null).toBeNull();
    renderFlow();
    await waitFor(() => expect(tile("pet.jpg")).toBeTruthy(), S);
    fireEvent.click(tile("pet.jpg"));
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(posts()).toHaveLength(2), S);
    expect(posts()[1]!.body!["uploadKey"]).toBe("/objects/uploads/pet.jpg");
    expect(posts()[1]!.body!["requestId"]).not.toBe(posts()[0]!.body!["requestId"]);
  });

  it("the same refusal of a request sent before says nothing about the first time: it is still sent again as itself", async () => {
    const { answer } = heldAnswer();
    renderFlow();
    await make();
    await answer(new Error("lost"));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
    await waitFor(() => expect(posts()).toHaveLength(2), S);
    await answer(new Response(JSON.stringify({ error: "x", code: "READ_ONLY_MODE" }), { status: 503 }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S));
    await waitFor(() => expect(posts()).toHaveLength(3), S);
    expect(posts()[2]!.body).toEqual(posts()[0]!.body);
  });

  it("what a link names over another tab's work is kept as its own, with no tick or request; one that names what is there changes nothing", async () => {
    gags = [gag(0), gag(1)];
    for (const [link, differs] of [[{ initialGagId: 11 }, true], [{ initialGagId: 10 }, false], [{ initialWho: "someone" as const }, false]] as const) {
      localStorage.clear(); sessionStorage.clear();
      const id = keepDraft({ ...ofSam, gagId: 10, request: REQUEST })!;
      const first = localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`);
      sessionStorage.clear();
      stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
      renderFlow(link);
      await screen.findByTestId("ai-picture-consent-box", {}, S);
      leaveWithWork(() => undefined);
      cleanup();
      if (differs) expect(kept()).toMatchObject({ gagId: 11, friendName: "Sam", request: null, consent: null });
      else expect(kept()).toMatchObject({ gagId: 10, request: REQUEST, consent: ofSam.consent });
      expect(localStorage.getItem(`overhype.making.draft.ai-image.u1.3.${id}`)).toBe(first);
    }
  });

  // Issue #2281; docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md.
  it("the outfit step shows only when outfits are offered, its tiles follow the photo's kind, a photo of the other kind puts it back to the default, and leaving and returning keeps it", async () => {
    checks = { "/objects/uploads/pet.jpg": { state: "checked", subject: "pet" } };
    stub((_u, _b, method) => (method === "HEAD" ? {} : undefined));
    renderFlow();
    await ready();
    expect(screen.queryByTestId("ai-picture-outfits")).toBeNull();
    cleanup();

    const outfits = [
      { id: "gown", label: "Opera Gown", group: "Stage Stars", fits: "person", imagePath: "/images/outfits/gown.webp" },
      { id: "admiral", label: "Pet Admiral", group: "Little Legends", fits: "pet", imagePath: "/images/outfits/admiral.webp" },
    ];
    stub((url, _b, method) => (method === "HEAD" ? {} : url === "/api/facts/3/picture-options" ? options({ outfits }) : url === MAKE ? { picture: picture("drawing"), credits: 1 } : undefined));
    renderFlow();
    await ready();
    const unfold = async () => fireEvent.click(await screen.findByTestId("ai-picture-outfit-row", {}, S));
    const pick = (name: string) => screen.findByRole("radio", { name }, S);
    const picked = async (name: string) => (await pick(name)).getAttribute("aria-checked");
    expect(screen.queryByRole("radio", { name: "Opera Gown" }), "it opens folded").toBeNull();
    expect(screen.getByTestId("ai-picture-outfit-row").textContent).toContain("Whatever the scene calls for");
    expect(screen.getByTestId("ai-picture-outfit-row").textContent).toContain("Show outfits");
    await unfold();
    expect(await picked("Whatever the scene calls for")).toBe("true");
    expect(screen.queryByRole("radio", { name: "Pet Admiral" })).toBeNull();
    expect(screen.getAllByTestId("ai-picture-outfit-group").map((g) => g.querySelector("h3")?.textContent), "only this kind's types").toEqual(["Stage Stars"]);
    fireEvent.click(await pick("Opera Gown"));
    expect(screen.queryByTestId("ai-picture-outfit"), "a pick folds it away").toBeNull();
    leaveWithWork(() => undefined);
    cleanup();

    renderFlow();
    await waitFor(() => expect(screen.getByTestId("ai-picture-outfit-row").textContent).toContain("Opera Gown"), S);
    await unfold();
    await waitFor(async () => expect(await picked("Opera Gown")).toBe("true"), S);
    fireEvent.click(tile("pet.jpg"));
    await pick("Pet Admiral");
    await waitFor(async () => expect(await picked("Whatever the scene calls for")).toBe("true"), S);
    expect(screen.queryByRole("radio", { name: "Opera Gown" })).toBeNull();
    fireEvent.click(await tile("me.jpg"));
    await waitFor(async () => expect(await picked("Whatever the scene calls for")).toBe("true"), S);
    fireEvent.click(await pick("Opera Gown"));
    await ready();
    fireEvent.click(confirm());
    await waitFor(() => expect(sent()).toHaveLength(1), S);
    expect(sent()[0]).toMatchObject({ outfitId: "gown" });
  });

  it("an outfit refused by the server shows its words, opens the offer naming it, and stays chosen", async () => {
    const words = "Outfits come with Legendary.";
    const outfits = [{ id: "gown", label: "Opera Gown", group: "Stage Stars", fits: "person", imagePath: "/images/outfits/gown.webp" }];
    stub((url, _b, method) => (method === "HEAD" ? {} : url === "/api/facts/3/picture-options" ? options({ outfits, outfitAccess: { locked: false, freePictureOpensOutfits: true } })
      : url === MAKE ? [403, { error: "outfit_members_only", message: words, memberMessage: words }] : undefined));
    renderFlow();
    await ready();
    fireEvent.click(await screen.findByTestId("ai-picture-outfit-row", {}, S));
    // Without Legendary the outfits are apart from the default, so each has a Tab stop of its own.
    for (const name of ["Whatever the scene calls for", "Opera Gown"]) expect((await screen.findByRole("radio", { name }, S)).tabIndex, name).toBe(0);
    fireEvent.click(await screen.findByRole("radio", { name: "Opera Gown" }, S));
    fireEvent.click(confirm());
    expect((await screen.findByText(words, {}, S)).getAttribute("role")).toBe("alert");
    expect((await screen.findByTestId("unified-upgrade-modal", {}, S)).textContent).toContain("Opera Gown");
    fireEvent.click(screen.getByText("Not now"));
    expect(screen.getByTestId("ai-picture-outfit-row").textContent).toContain("Opera Gown");
  });

  it("the choices can't be loaded: the free way takes the friend a draft or a link asks for, never the member's own photo in their place", async () => {
    keepDraft({ ...ofSam, friendPronouns: "she/her", shape: "square" });
    stub((url, _b, method) => (url === "/api/facts/3/picture-options" ? [500, {}] : method === "HEAD" ? {} : undefined));
    const drafted = renderFlow();
    fireEvent.click(await screen.findByTestId("own-photo-start", undefined, S));
    expect(drafted.onMakeOverhype).toHaveBeenCalledWith(expect.objectContaining({
      source: { kind: "self-upload", image: { kind: "fresh", objectPath: FRIEND.objectPath } }, captionWho: "someone", friendName: "Sam", friendPronouns: "she/her", aspectRatio: "square",
    }));
    cleanup(); localStorage.clear(); sessionStorage.clear(); drafted.onMakeOverhype.mockClear();
    const linked = renderFlow({ initialWho: "someone" });
    fireEvent.click(await screen.findByTestId("own-photo-start", undefined, S));
    const start = linked.onMakeOverhype.mock.calls[0]![0];
    expect(start).toMatchObject({ captionWho: "someone", sourceGone: true });
    expect(start.source).toBeUndefined();
  });

  it("a chosen photo that has gone is asked for, on every visit, and none is picked for the member", async () => {
    keepDraft({ photo: { kind: "library", objectPath: "/objects/uploads/gone.jpg" }, photoPicked: true, shape: "square" });
    stub((_u, _b, method) => (method === "HEAD" ? [404, {}] : undefined));
    for (const visit of ["first", "second"]) {
      renderFlow();
      await waitFor(() => expect(tile("me.jpg")).toBeTruthy(), S);
      await waitFor(() => expect(kept(), visit).toMatchObject({ photo: null, shape: "square" }), S);
      await new Promise((done) => setTimeout(done, 100));
      expect(confirm().hasAttribute("disabled"), visit).toBe(true);
      expect(kept()?.photo, visit).toBeNull();
      if (visit === "first") cleanup();
    }
    fireEvent.click(tile("me.jpg"));
    await ready();
    expect(kept()?.photo).toMatchObject({ objectPath: "/objects/uploads/me.jpg" });
  });

  it("an AI Image admitted after the page was left finishes the work shown by the page opened since", async () => {
    let answer!: (r: unknown) => void;
    stub((url, _b, method) => (method === "HEAD" ? {} : undefined));
    const plain = fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (init?.method === "POST" && url === MAKE ? new Promise((done) => { answer = done as never; }) : plain(url, init))));
    renderFlow();
    await waitFor(() => expect((screen.getByTestId("ai-picture-confirm") as HTMLButtonElement).disabled).toBe(false), S);
    fireEvent.click(screen.getByTestId("ai-picture-confirm"));
    await waitFor(() => expect(kept()?.request).toBeTruthy(), S);
    cleanup();
    renderFlow();
    expect(await screen.findByRole("button", { name: "Try again" }, S)).toBeTruthy();
    await act(async () => answer(new Response(JSON.stringify({ picture: picture("drawing") }))));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(), S);
    expect(kept()).toBeNull();
  });
});
