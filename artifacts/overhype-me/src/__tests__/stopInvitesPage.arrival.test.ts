/**
 * @purpose Regression test for the /stop-invites page (public/stop-invites.html): arriving on the page only reads whether invites are blocked, and only a tap on its button blocks them. Mail security scanners open the link in a browser that runs the page's script, so an arrival that blocked let a scanner block an address nobody chose to (2026-12-14).
 * @subsystem accounts-auth
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Parsed, not pattern-matched: the page is read the way a browser reads it.
const PAGE = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../public/stop-invites.html"), "utf8"), "text/html");
const SCRIPT = PAGE.querySelector("script")!.textContent!;
PAGE.querySelectorAll("script").forEach((s) => s.remove());
const BODY = PAGE.body.innerHTML;

type Sent = { token: string; blocked?: boolean };

/** Loads the page into the test document with a fake endpoint holding one address's block state, and runs its script. */
function open(initiallyBlocked: boolean, hash = "#t=" + "T".repeat(32)) {
  const sent: Sent[] = [];
  let blocked = initiallyBlocked;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Sent;
    sent.push(body);
    if (typeof body.blocked === "boolean") blocked = body.blocked;
    return { status: 200, ok: true, json: async () => ({ address: "someone@example.com", blocked }) };
  }));
  window.history.replaceState(null, "", "/stop-invites" + hash);
  document.body.innerHTML = BODY;
  new Function(SCRIPT)();
  return { sent, isBlocked: () => blocked };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const $ = (id: string) => document.getElementById(id)!;

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

describe("the stop-invites page", () => {
  it("arriving reads the state and blocks nothing", async () => {
    const page = open(false);
    await settle();
    expect(page.sent).toEqual([{ token: "T".repeat(32) }]);
    expect(page.isBlocked()).toBe(false);
    expect($("done").hidden).toBe(false);
    expect($("done-title").textContent).toBe("Stop invites from Overhype.me?");
    expect($("toggle").textContent).toBe("Stop invites to this address");
  });

  it("a tap on the button blocks, and Oops unblocks", async () => {
    const page = open(false);
    await settle();
    $("toggle").click();
    await settle();
    expect(page.sent[1]).toEqual({ token: "T".repeat(32), blocked: true });
    expect(page.isBlocked()).toBe(true);
    expect($("done-title").textContent).toBe("We won't send you any more invites");
    $("toggle").click();
    await settle();
    expect(page.sent[2]).toEqual({ token: "T".repeat(32), blocked: false });
    expect($("done-title").textContent).toBe("Invites are back on");
  });

  it("an address already blocked is shown blocked, with Oops, and nothing is written", async () => {
    const page = open(true);
    await settle();
    expect(page.sent).toEqual([{ token: "T".repeat(32) }]);
    expect($("done-title").textContent).toBe("We won't send you any more invites");
    expect($("toggle").textContent).toBe("Oops, I still want invites");
  });

  it("a link with no token sends nothing", async () => {
    const page = open(false, "");
    await settle();
    expect(page.sent).toEqual([]);
    expect($("invalid").hidden).toBe(false);
  });
});
