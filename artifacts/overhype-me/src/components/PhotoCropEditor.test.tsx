/**
 * The crop screen's guidance tells the truth about what is saved (#1215): the
 * saved photo is the whole square on the stage, dimmed corners included, and the
 * circle only shows how it looks as a round picture — so the words must never
 * say that the circle alone is what is saved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const { ask, decode, encode } = vi.hoisted(() => ({ ask: vi.fn(), decode: vi.fn(), encode: vi.fn() }));
vi.mock("@/components/PhotoConfirmationProvider", () => ({ usePhotoConfirmation: () => ask }));
vi.mock("@/lib/photo-crop", async (orig) => ({ ...(await orig<object>()), decodeForCrop: decode, exportSquareJpeg: encode }));
import { confirmationHeaders } from "@/lib/prepareHeic";
import { PhotoCropEditor } from "./PhotoCropEditor";

// The zoom slider measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => { ask.mockReset().mockResolvedValue("v1"); decode.mockReset().mockRejectedValue(new Error("cannot decode")); encode.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderEditor() {
  render(
    <PhotoCropEditor
      file={new File(["x"], "photo.jpg", { type: "image/jpeg" })}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
      onDecodeError={vi.fn()}
      onPrepared={vi.fn()}
    />,
  );
}

describe("PhotoCropEditor guidance", () => {
  it("says the whole square is saved", () => {
    renderEditor();
    expect(screen.getByText(/the whole square is saved/i)).toBeTruthy();
  });

  it("names both uses of the square: AI Images and Overhypes (Issue #2002)", () => {
    renderEditor();
    expect(screen.getByText(/AI Images and Overhypes use the square/)).toBeTruthy();
  });

  it("never claims the circle alone is what is saved", () => {
    renderEditor();
    const text = screen.getByTestId("photo-crop-editor").textContent ?? "";
    expect(text).not.toMatch(/(in|inside) the circle is (your|what)/i);
    expect(text).not.toMatch(/square inside the circle/i);
  });
});

describe("PhotoCropEditor busy label (PLAN_PROFILE_PHOTO_CHECK.md)", () => {
  const props = { file: new File(["x"], "photo.jpg", { type: "image/jpeg" }), onConfirm: vi.fn(), onCancel: vi.fn(), onDecodeError: vi.fn(), onPrepared: vi.fn() };
  it("says Uploading… while busy by default", () => {
    render(<PhotoCropEditor {...props} busy />);
    expect(screen.getByTestId("photo-crop-editor").textContent).toContain("Uploading…");
  });
  it("says what the parent asks while the photo is checked", () => {
    render(<PhotoCropEditor {...props} busy busyLabel="Checking your photo…" />);
    expect(screen.getByTestId("photo-crop-editor").textContent).toContain("Checking your photo…");
  });
});

describe("PhotoCropEditor after the photo check refused the photo (#1836)", () => {
  const props = { file: new File(["x"], "photo.jpg", { type: "image/jpeg" }), onConfirm: vi.fn(), onCancel: vi.fn(), onDecodeError: vi.fn(), onPrepared: vi.fn() };

  it("offers a different photo instead of the same one, and hands back to the parent", () => {
    const onChooseAnother = vi.fn();
    const onConfirm = vi.fn();
    render(<PhotoCropEditor {...props} onConfirm={onConfirm} refused onChooseAnother={onChooseAnother} error="Sorry, we can't use this." />);
    const text = screen.getByTestId("photo-crop-editor").textContent ?? "";
    expect(text).toContain("Upload a different photo");
    expect(text).not.toContain("Use this photo");
    expect(screen.queryByTestId("photo-crop-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("photo-crop-choose-another"));
    expect(onChooseAnother).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("still offers Use this photo when nothing was refused", () => {
    render(<PhotoCropEditor {...props} error="The upload broke." onChooseAnother={vi.fn()} />);
    expect(screen.getByTestId("photo-crop-confirm").textContent).toContain("Use this photo");
    expect(screen.queryByTestId("photo-crop-choose-another")).toBeNull();
  });
});

describe("PhotoCropEditor and a HEIC (Issue #2189)", () => {
  const heic = () => new File(["heic"], "IMG_1.HEIC", { type: "" });
  const props = () => ({ file: heic(), onConfirm: vi.fn(), onCancel: vi.fn(), onDecodeError: vi.fn(), onPrepared: vi.fn() });
  const answers = (...responses: Response[]) => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => responses.shift()!);
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };
  const jpeg = () => new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } });
  const refusal = (status: number, code?: string) => new Response(JSON.stringify({ error: "x", code }), { status, headers: { "Content-Type": "application/json" } });

  it("one it cannot open is asked about once, sent with that answer, and handed back as a JPEG that carries it", async () => {
    const fetcher = answers(jpeg());
    const p = props();
    render(<PhotoCropEditor {...p} />);
    await waitFor(() => expect(p.onPrepared).toHaveBeenCalledOnce());
    const made = p.onPrepared.mock.calls[0]![0] as File;
    expect([made.name, made.type]).toEqual(["IMG_1.jpg", "image/jpeg"]);
    expect(ask).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]![1]!.headers).toEqual({ "Content-Type": "image/heic", "X-Photo-Confirmation": "v1" });
    expect(confirmationHeaders(made)).toEqual({ "X-Photo-Confirmation": "v1" });
    expect(confirmationHeaders(new File([made], made.name)), "the same photo read back later asks again").toEqual({});
    expect(p.onDecodeError).not.toHaveBeenCalled();
  });

  it("declined, or left while it is being made ready, sends or changes nothing more", async () => {
    ask.mockResolvedValue(null);
    const fetcher = answers();
    const declined = props();
    render(<PhotoCropEditor {...declined} />);
    await waitFor(() => expect(declined.onCancel).toHaveBeenCalledOnce());
    expect(fetcher).not.toHaveBeenCalled();
    cleanup();

    ask.mockResolvedValue("v1");
    let answer!: (r: Response) => void;
    const slow = vi.fn(() => new Promise<Response>((r) => { answer = r; }));
    vi.stubGlobal("fetch", slow);
    const left = props();
    const view = render(<PhotoCropEditor {...left} />);
    await waitFor(() => expect(slow).toHaveBeenCalledOnce());
    view.unmount();
    answer(jpeg());
    await new Promise((r) => setTimeout(r, 20));
    expect(left.onPrepared).not.toHaveBeenCalled();
  });

  it("a failure can be tried again without a second question; the day's limit cannot, and an outdated answer asks again", async () => {
    answers(refusal(500), refusal(409, "photo_confirmation_outdated"), refusal(429, "heic_prepare_limit_reached"));
    render(<PhotoCropEditor {...props()} />);
    await screen.findByText(/couldn't get that photo ready/);
    expect(ask).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/photo confirmation changed/);
    expect(ask).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/Try again tomorrow, or use a JPEG or PNG/);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("one the browser opened, whose square then fails to save, keeps its framing and is never sent to be converted", async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 800, height: 1000 });
    decode.mockResolvedValue({ snapshot: canvas, original: canvas, originalSize: { width: 800, height: 1000 } });
    encode.mockRejectedValue(new Error("encode failed"));
    const fetcher = answers();
    const p = props();
    render(<PhotoCropEditor {...p} />);
    await waitFor(() => expect((screen.getByTestId("photo-crop-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("photo-crop-confirm"));
    await screen.findByText(/That didn't work/);
    expect(screen.getByTestId("photo-crop-stage")).toBeTruthy();
    expect(p.onDecodeError).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("any other photo it cannot open is the parent's to refuse, and so is a HEIC the page opened by itself", async () => {
    const other = { ...props(), file: new File(["x"], "photo.jpg", { type: "image/jpeg" }) };
    render(<PhotoCropEditor {...other} />);
    await waitFor(() => expect(other.onDecodeError).toHaveBeenCalledOnce());
    const own = props();
    render(<PhotoCropEditor {...own} mayPrepare={false} />);
    await waitFor(() => expect(own.onDecodeError).toHaveBeenCalledOnce());
    expect(ask).not.toHaveBeenCalled();
  });
});
