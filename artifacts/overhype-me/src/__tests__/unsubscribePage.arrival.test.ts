/**
 * @purpose The /unsubscribe page (public/unsubscribe.html), run from its own file: arriving only reads the member's choices, even from an email's link that names a list, and only a tap unsubscribes; every row, Unsubscribe from all and its Oops say and send what they did; an answer that never came is not shown as success, and Try again repeats the same request; a link that speaks for no one shows no address; focus goes to the result only when the pressed button has gone; and the page loads nothing but its token endpoint, without the reader's cookies (#1471). Mail security scanners open the link in a browser that runs the page's script, so an arrival that unsubscribed let a scanner unsubscribe a member who never chose to (2026-12-14).
 * @subsystem accounts-auth
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Parsed, not pattern-matched: the page is read the way a browser reads it.
const PAGE = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../public/unsubscribe.html"), "utf8"), "text/html");
const SCRIPT = PAGE.querySelector("script")!.textContent!;
const LOADED = [...PAGE.querySelectorAll("[src], link, iframe, object, form")].map((el) => el.outerHTML);
PAGE.querySelectorAll("script").forEach((s) => s.remove());
const BODY = PAGE.body.innerHTML;

const TOKEN = "T".repeat(32);
const ADDRESS = "m@example.test";
type Choices = { fact_of_the_day: boolean; product_news: boolean };
type Sent = { token: string; topic?: keyof Choices; subscribed?: boolean; choices?: Partial<Choices> };

type Fault = "fail" | "lose" | "invalid";

/**
 * Loads the page with a fake endpoint holding one member's choices, and runs
 * its script. `faults` answer the requests in turn: `fail` applies nothing and
 * answers 500, `lose` applies the change and drops its answer, `invalid` is a
 * link that speaks for no one.
 */
function open(hash: string, start: Choices = { fact_of_the_day: true, product_news: true }) {
  const sent: Sent[] = [];
  const inits: RequestInit[] = [];
  const choices = { ...start };
  const faults: Fault[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit & { body: string }) => {
    expect(url).toBe("/api/email/unsubscribe");
    const body = JSON.parse(init.body) as Sent;
    sent.push(body);
    inits.push(init);
    const fault = faults.shift();
    if (fault === "fail") return { status: 500, ok: false, json: async () => ({ error: "try_again" }) };
    if (fault === "invalid") return { status: 404, ok: false, json: async () => ({ error: "invalid_link" }) };
    const previous = { ...choices };
    if (body.topic && typeof body.subscribed === "boolean") choices[body.topic] = body.subscribed;
    if (body.choices) Object.assign(choices, body.choices);
    if (fault === "lose") throw new TypeError("network");
    const answer = { choices: { ...choices }, address: ADDRESS, ...(body.choices ? { previous } : {}) };
    return { status: 200, ok: true, json: async () => answer };
  }));
  window.history.replaceState(null, "", "/unsubscribe" + hash);
  document.body.innerHTML = BODY;
  return { sent, inits, choices, faults, run: async () => { new Function(SCRIPT)(); await settle(); } };
}

/** As a member arriving from a Fact of the Day email. */
async function arrive(hash = `#t=${TOKEN}&topic=fact_of_the_day`, start?: Choices) {
  const page = open(hash, start);
  await page.run();
  return page;
}

async function press(id: string) {
  $(id).focus();
  $(id).click();
  await settle();
}

/** A list's row: its pill's words, and its one button. */
function row(topic: keyof Choices) {
  const r = document.querySelector(`.list[data-topic="${topic}"]`)!;
  return { pill: r.querySelector(".pill")!.textContent, button: r.querySelector<HTMLButtonElement>("button")! };
}

// jsdom lays nothing out, so an element has an offsetParent here unless it, or something around it, is hidden.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
    return this.closest("[hidden]") ? null : document.body;
  });
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const $ = (id: string) => document.getElementById(id)!;

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("the unsubscribe page", () => {
  it("arriving from an email's link reads the choices and unsubscribes from nothing", async () => {
    const page = await arrive(`#t=${TOKEN}&topic=fact_of_the_day`);
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect(page.choices).toEqual({ fact_of_the_day: true, product_news: true });
    expect($("done-title").textContent).toBe("Unsubscribe from Fact of the Day?");
    expect($("confirm").hidden).toBe(false);
    expect($("confirm").textContent).toBe("Unsubscribe from Fact of the Day");
    expect($("oops").hidden).toBe(true);
  });

  it.each([
    ["product_news", "Product news", { fact_of_the_day: true, product_news: false }],
    ["fact_of_the_day", "Fact of the Day", { fact_of_the_day: false, product_news: true }],
  ] as const)("a tap on the email's own list unsubscribes from it, and Oops turns it back on: %s", async (topic, name, off) => {
    const page = await arrive(`#t=${TOKEN}&topic=${topic}`);
    await press("confirm");
    expect(page.sent[1]).toEqual({ token: TOKEN, topic, subscribed: false });
    expect(page.choices).toEqual(off);
    expect($("done-title").textContent).toBe(`You're unsubscribed from ${name}`);
    expect($("confirm").hidden).toBe(true);
    await press("oops");
    expect(page.sent[2]).toEqual({ token: TOKEN, topic, subscribed: true });
    expect($("done-title").textContent).toBe(`You're still subscribed to ${name}`);
    expect($("oops").hidden).toBe(true);
  });

  it("a list already off is said so, with nothing to tap for it and nothing written", async () => {
    const page = await arrive(`#t=${TOKEN}&topic=fact_of_the_day`, { fact_of_the_day: false, product_news: true });
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect($("done-title").textContent).toBe("You're not subscribed to Fact of the Day");
    expect($("confirm").hidden).toBe(true);
  });

  it("a link naming no list reads the choices", async () => {
    const page = await arrive(`#t=${TOKEN}`);
    expect(page.sent).toEqual([{ token: TOKEN }]);
    expect($("done-title").textContent).toBe("Your email lists");
    expect($("confirm").hidden).toBe(true);
  });

  it("a link with no token sends nothing", async () => {
    const page = await arrive("");
    expect(page.sent).toEqual([]);
    expect($("invalid").hidden).toBe(false);
  });

  it("says who it wrote to, in the result and above it, and names each row's button for its list", async () => {
    await arrive();
    await press("confirm");
    expect($("done-text").textContent).toBe(`We won't send any more Fact of the Day emails to ${ADDRESS}. That's done — there's nothing else you need to do.`);
    expect($("for").hidden).toBe(false);
    expect($("for").textContent).toBe(`Email preferences for ${ADDRESS}`);
    expect(row("fact_of_the_day").pill).toBe("Unsubscribed");
    expect(row("fact_of_the_day").button.getAttribute("aria-label")).toBe("Subscribe to Fact of the Day");
    expect(row("product_news").pill).toBe("Subscribed");
    expect(row("product_news").button.getAttribute("aria-label")).toBe("Unsubscribe from Product news");
  });

  it("puts focus on the result when the pressed button has gone, and leaves it on a row's button, which stays", async () => {
    await arrive();
    await press("confirm");
    expect(document.activeElement).toBe($("done-title"));
    const button = row("fact_of_the_day").button;
    button.focus();
    button.click();
    await settle();
    expect(document.activeElement).toBe(button);
  });

  it("a row's action rewrites the result, whatever came before it, and takes Oops away", async () => {
    const page = await arrive();
    await press("confirm");
    row("fact_of_the_day").button.click();
    await settle();
    expect($("done-title").textContent).toBe("You're subscribed to Fact of the Day");
    expect(row("fact_of_the_day").pill).toBe("Subscribed");
    expect($("oops").hidden).toBe(true);
    row("product_news").button.click();
    await settle();
    expect($("done-title").textContent).toBe("You're unsubscribed from Product news");
    expect(page.choices).toEqual({ fact_of_the_day: true, product_news: false });
  });

  it("Unsubscribe from all is one request with no question first, and its Oops restores what the server had, not what this page last saw", async () => {
    const asked = vi.fn(() => true);
    vi.stubGlobal("confirm", asked);
    const page = await arrive(`#t=${TOKEN}`);
    page.choices.product_news = false; // turned off in another tab, behind this page
    await press("all");
    expect(asked).not.toHaveBeenCalled();
    expect(page.sent.slice(1)).toEqual([{ token: TOKEN, choices: { fact_of_the_day: false, product_news: false } }]);
    expect($("done-title").textContent).toBe("You have been unsubscribed from all mailing lists");
    expect(row("fact_of_the_day").pill).toBe("Unsubscribed");
    expect($("all-block").hidden).toBe(true);
    await press("oops");
    expect($("done-title").textContent).toBe("Your email lists are back as they were");
    expect(page.choices).toEqual({ fact_of_the_day: true, product_news: false });
  });

  it.each([
    ["the change was made and its answer lost", "lose", { fact_of_the_day: false, product_news: false }],
    ["nothing was changed", "fail", { fact_of_the_day: false, product_news: true }],
  ] as const)("a request that failed is not shown as done, and Try again repeats it: %s", async (_what, fault, held) => {
    const page = await arrive();
    await press("confirm");
    page.faults.push(fault);
    await press("all");
    expect($("note-text").textContent).toBe("We couldn't confirm that change. Try again.");
    expect($("retry-action").hidden).toBe(false);
    expect($("done-title").textContent).toBe("You're unsubscribed from Fact of the Day");
    expect(row("product_news").pill).toBe("Subscribed"); // last confirmed, not guessed
    expect(page.choices).toEqual(held);
    await press("retry-action");
    expect(page.sent.at(-1)).toEqual(page.sent.at(-2));
    expect($("done-title").textContent).toBe("You have been unsubscribed from all mailing lists");
    expect($("note-text").textContent).toBe("");
    // Oops goes back to before the first press, whichever press the server made the change on.
    await press("oops");
    expect(page.choices).toEqual({ fact_of_the_day: false, product_news: true });
  });

  it("a link that speaks for no one says so, with no address and no way to sign in offered as a button or link", async () => {
    const page = open(`#t=${TOKEN}&topic=fact_of_the_day`);
    page.faults.push("invalid");
    await page.run();
    expect($("invalid").hidden).toBe(false);
    expect($("done").hidden).toBe(true);
    expect($("for").hidden).toBe(true);
    expect([...$("invalid").querySelectorAll("a, button")].map((a) => a.getAttribute("href"))).toEqual(["mailto:support@overhype.me"]);
  });

  it("a failure on arrival offers a retry, which reads again", async () => {
    const page = open(`#t=${TOKEN}&topic=product_news`);
    page.faults.push("fail");
    await page.run();
    expect($("failed").hidden).toBe(false);
    await press("retry");
    expect(page.sent).toEqual([{ token: TOKEN }, { token: TOKEN }]);
    expect($("done-title").textContent).toBe("Unsubscribe from Product news?");
  });

  it("sends no cookie, and loads nothing from anywhere: the page must work where the rest of the site is closed", async () => {
    const page = await arrive();
    await press("confirm");
    expect(page.inits.map((i) => i.credentials)).toEqual(["omit", "omit"]);
    expect(LOADED).toEqual([]);
    expect(PAGE.querySelector("style")!.textContent).not.toMatch(/@import|url\(/);
  });
});
