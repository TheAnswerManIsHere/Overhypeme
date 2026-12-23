// A fact thrown away while its preview is still being made (docs/plans/PLAN_UPGRADE_RETURN.md): the late answer brings nothing back, on the page or in the browser.
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SubmitFact from "./SubmitFact";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", captchaVerified: true }, isAuthenticated: true, isLoading: false, can: () => true }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/submit", vi.fn()], useSearch: () => "", Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: ({ onVerify }: { onVerify: (t: string) => void }) => <button onClick={() => onVerify("tok")}>pass</button> }));
vi.mock("@/hooks/use-duplicate-preview", () => ({ useDuplicatePreview: () => ({ duplicate: null, checking: false, clear: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

it("a preview answered after Discard changes nothing", async () => {
  let answer!: (r: Response) => void;
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", vi.fn((url: string) => (url.includes("tokenize") ? new Promise<Response>((done) => { answer = done; }) : Promise.resolve(new Response("{}")))));
  render(<QueryClientProvider client={new QueryClient()}><SubmitFact /></QueryClientProvider>);
  const box = () => screen.getAllByRole("textbox")[0] as HTMLTextAreaElement;
  await waitFor(() => expect(box()).toBeTruthy());
  fireEvent.change(box(), { target: { value: "Raena once out-ran the weekend." } });
  const pass = screen.queryByText("pass");
  if (pass) fireEvent.click(pass);
  fireEvent.click(screen.getByRole("button", { name: /Preview/ }));
  await waitFor(() => expect(answer).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /Discard and start over/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await act(async () => { answer(new Response(JSON.stringify({ template: "{NAME} once out-ran the weekend." }))); await Promise.resolve(); });
  await new Promise((done) => setTimeout(done, 700));
  expect(box().value).toBe("");
  expect(Object.keys(localStorage).filter((k) => k.includes(".draft."))).toEqual([]);
});
