// A photo today's limit refused, waiting when the member comes back (docs/plans/PLAN_UPGRADE_RETURN.md, PI-2 and PI-11), in a browser that cannot show it: nothing is asked or sent by coming back, on Profile or in set-up; one press makes it ready to frame (Issue #2189).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProfilePhotoCard, useProfilePhoto } from "./ProfilePhotoCard";
import Onboard from "@/pages/Onboard";

const PHOTO = new File(["heic"], "me.heic", { type: "image/heic" });
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", eligibility: "eligible", is18Plus: true }, isAuthenticated: true, isLoading: false, refreshUser: vi.fn(async () => true) }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/onboard", vi.fn()], Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/hooks/use-person-name", () => ({ usePersonName: () => ({ name: "Raena", pronouns: "they/them", pronounsSupplied: false }) }));
vi.mock("@/lib/refusedPhotos", () => ({ readRefusedPhoto: vi.fn(async () => ({ file: PHOTO, framing: null })), keepRefusedPhoto: vi.fn(async () => true), forgetRefusedPhoto: vi.fn(async () => undefined) }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const { ask } = vi.hoisted(() => ({ ask: vi.fn(async () => null as string | null) }));
vi.mock("@/components/PhotoConfirmationProvider", () => ({ usePhotoConfirmation: () => ask }));
/** A browser that cannot decode the photo. */
vi.mock("@/lib/photo-crop", async (orig) => ({ ...(await orig<object>()), decodeForCrop: vi.fn(async () => { throw new Error("cannot decode"); }) }));
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

function Card() { const photo = useProfilePhoto(); return <ProfilePhotoCard photo={photo} imageUrl={null} name="Alex" />; }

beforeEach(() => {
  ask.mockClear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("api/auth/onboarding") ? { completed: true, emailVerified: true } : { uploads: [], nextCursor: null }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("a waiting photo this browser cannot show", () => {
  it.each(["Profile", "set-up"])("on %s waits for a press", async (where) => {
    if (where === "Profile") {
      window.history.replaceState(null, "", "/profile");
      sessionStorage.setItem("overhype.leftBy", JSON.stringify({ path: "/profile", spot: "photo" }));
      render(<QueryClientProvider client={new QueryClient()}><Card /></QueryClientProvider>);
    } else {
      window.history.replaceState(null, "", "/onboard?photo=waiting");
      render(<QueryClientProvider client={new QueryClient()}><Onboard /></QueryClientProvider>);
    }
    await screen.findByRole("button", { name: "Upload it now" }, { timeout: 4000 });
    await new Promise((done) => setTimeout(done, 100));
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Upload it now" }));
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
  });
});
