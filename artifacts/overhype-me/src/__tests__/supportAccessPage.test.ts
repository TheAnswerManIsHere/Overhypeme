/**
 * @purpose The member's Allow and Stop pages of sign in as a member (public/support-access.html; plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 5), run from their own file: opening either only reads, so a mail scanner that follows the link allows and stops nothing; only the button acts, with the right word for its page, and focus goes to what it did; the page names who asked; an ended link offers nothing; a refused press says so and can be pressed again; and the token never leaves the request's body, sent without the reader's cookies to the page's own endpoint alone. What the server does with a token is api-server's supportViewing.test.ts.
 * @subsystem accounts-auth
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Parsed, not pattern-matched: the page is read the way a browser reads it.
const PAGE = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../public/support-access.html"), "utf8"), "text/html");
const SCRIPT = PAGE.querySelector("script")!.textContent!;
const LOADED = [...PAGE.querySelectorAll("[src], link, iframe, object, form")].map((el) => el.outerHTML);
PAGE.querySelectorAll("script").forEach((s) => s.remove());
const BODY = PAGE.body.innerHTML;

const settle = () => new Promise((r) => setTimeout(r, 0));
const $ = (id: string) => document.getElementById(id)!;
/** The sections on show: always one. */
const shown = () => [...document.querySelectorAll("section")].filter((s) => !s.hidden).map((s) => s.id);

/** Opens the page at its address with each answer the endpoint gives, in turn; a number is a refusal with that status. */
async function open(kind: "allow" | "stop", answers: Array<object | number>) {
  const requests: Array<{ url: string; credentials?: RequestCredentials; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit & { body: string }) => {
    requests.push({ url, credentials: init.credentials, body: JSON.parse(init.body) });
    const answer = answers.shift()!;
    return typeof answer === "number" ? { status: answer, ok: false, json: async () => ({}) } : { status: 200, ok: true, json: async () => answer };
  }));
  window.history.replaceState(null, "", `/support-access/${kind}#t=tok-1`);
  document.body.innerHTML = BODY;
  new Function(SCRIPT)();
  await settle();
  return requests;
}

async function press(id: string) {
  $(id).click();
  await settle();
}

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

const PENDING = { state: "pending", adminName: "Sam", requestExpiresAt: "2099-01-01T00:00:00Z" };
const ACTIVE = { state: "active", accessExpiresAt: "2099-01-02T00:00:00Z" };

describe("the Allow page", () => {
  it("opening it only reads, and names who asked", async () => {
    const requests = await open("allow", [PENDING]);
    expect(requests).toEqual([{ url: "/api/support-access/allow", credentials: "omit", body: { token: "tok-1" } }]);
    expect(shown()).toEqual(["ask"]);
    expect($("ask-who").textContent).toMatch(/^Sam, from the Overhype\.me team, would like to see your account/);
  });

  it("its button approves, and focus goes to what it did", async () => {
    const requests = await open("allow", [PENDING, { state: "allowed", accessExpiresAt: "2099-01-02T00:00:00Z" }]);
    await press("allow");
    expect(requests[1]).toEqual({ url: "/api/support-access/allow", credentials: "omit", body: { token: "tok-1", approve: true } });
    expect(shown()).toEqual(["done"]);
    expect($("done-title").textContent).toBe("You allowed it");
    expect(document.activeElement).toBe($("done-title"));
  });

  it("a press that failed says so, and can be pressed again", async () => {
    await open("allow", [PENDING, 500]);
    await press("allow");
    expect(shown()).toEqual(["ask"]);
    expect($("ask-note").textContent).toBe("That didn't work. Try again.");
    expect(($("allow") as HTMLButtonElement).disabled).toBe(false);
  });

  it("an ended link says so and offers nothing", async () => {
    await open("allow", [{ state: "unavailable" }]);
    expect(shown()).toEqual(["ended"]);
    expect($("ended-title").textContent).toBe("This link has ended");
  });
});

describe("the Stop page", () => {
  it("opening it only reads, and its button stops the access", async () => {
    const requests = await open("stop", [ACTIVE, { state: "stopped" }]);
    expect(requests.map((r) => [r.url, r.body])).toEqual([["/api/support-access/stop", { token: "tok-1" }]]);
    expect(shown()).toEqual(["stop"]);
    expect($("stop-until").textContent).toMatch(/without changing anything, until January [12]/);
    await press("stop-now");
    expect(requests[1]!.body).toEqual({ token: "tok-1", stop: true });
    expect($("done-title").textContent).toBe("Stopped");
  });
});

it("the page loads nothing from anywhere, and hides what is not on show", () => {
  expect(LOADED).toEqual([]);
  const style = PAGE.querySelector("style")!.textContent!;
  expect(style).not.toMatch(/@import|url\(/);
  expect(style).toMatch(/\[hidden\] \{ display: none/);
});
