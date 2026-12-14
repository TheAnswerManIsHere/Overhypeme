/**
 * @purpose Regression test for the /unsubscribe page (public/unsubscribe.html): arriving only reads the member's choices, even from an email's link that names a list, and only a tap unsubscribes. Mail security scanners open the link in a browser that runs the page's script, so an arrival that unsubscribed let a scanner unsubscribe a member who never chose to (2026-12-14).
 * @subsystem accounts-auth
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Parsed, not pattern-matched: the page is read the way a browser reads it.
const PAGE = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../public/unsubscribe.html"), "utf8"), "text/html");
const SCRIPT = PAGE.querySelector("script")!.textContent!;
PAGE.querySelectorAll("script").forEach((s) => s.remove());
const BODY = PAGE.body.innerHTML;

const TOKEN = "T".repeat(32);
type Choices = { fact_of_the_day: boolean; product_news: boolean };
type Sent = { token: string; topic?: keyof Choices; subscribed?: boolean; choices?: Partial<Choices> };

/** Loads the page with a fake endpoint holding one member's choices, and runs its script. */
function open(hash: string, start: Choices = { fact_of_the_day: true, product_news: true }) {
  const sent: Sent[] = [];
  const choices = { ...start };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Sent;
    sent.push(body);
    if (body.topic && typeof body.subscribed === "boolean") choices[body.topic] = body.subscribed;
    if (body.choices) Object.assign(choices, body.choices);
    return { status: 200, ok: true, json: async () => ({ choices: { ...choices }, address: "m@example.test" }) };
  }));
  window.history.replaceState(null, "", "/unsubscribe" + hash);
  document.body.innerHTML = BODY;
  new Function(SCRIPT)();
  return { sent, choices };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const $ = (id: string) => document.getElementById(id)!;

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

describe("the unsubscribe page", () => {
  it("arriving from an email's link reads the choices and unsubscribes from nothing", async () => {
    const page = open(`#t=${TOKEN}&topic=fact_of_the_day`);
    await settle();
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect(page.choices).toEqual({ fact_of_the_day: true, product_news: true });
    expect($("done-title").textContent).toBe("Unsubscribe from Fact of the Day?");
    expect($("confirm").hidden).toBe(false);
    expect($("confirm").textContent).toBe("Unsubscribe from Fact of the Day");
    expect($("oops").hidden).toBe(true);
  });

  it("a tap on the email's own list unsubscribes from it, and Oops turns it back on", async () => {
    const page = open(`#t=${TOKEN}&topic=product_news`);
    await settle();
    $("confirm").click();
    await settle();
    expect(page.sent[1]).toEqual({ token: TOKEN, topic: "product_news", subscribed: false });
    expect(page.choices).toEqual({ fact_of_the_day: true, product_news: false });
    expect($("done-title").textContent).toBe("You're unsubscribed from Product news");
    expect($("confirm").hidden).toBe(true);
    $("oops").click();
    await settle();
    expect(page.sent[2]).toEqual({ token: TOKEN, topic: "product_news", subscribed: true });
    expect($("done-title").textContent).toBe("You're still subscribed to Product news");
  });

  it("a list already off is said so, with nothing to tap for it and nothing written", async () => {
    const page = open(`#t=${TOKEN}&topic=fact_of_the_day`, { fact_of_the_day: false, product_news: true });
    await settle();
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect($("done-title").textContent).toBe("You're not subscribed to Fact of the Day");
    expect($("confirm").hidden).toBe(true);
  });

  it("a link naming no list reads the choices", async () => {
    const page = open(`#t=${TOKEN}`);
    await settle();
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect($("done-title").textContent).toBe("Your email lists");
    expect($("confirm").hidden).toBe(true);
  });

  it("a link with no token sends nothing", async () => {
    const page = open("");
    await settle();
    expect(page.sent).toEqual([]);
    expect($("invalid").hidden).toBe(false);
  });
});
