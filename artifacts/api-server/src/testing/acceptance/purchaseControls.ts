/**
 * What the purchase acceptance tests need from the acceptance server (plan
 * docs/plans/PLAN_UPGRADE_RETURN.md, *Testing Plan*; Issue #1566, W17): a buyer
 * who really pays. Installed only by the acceptance launcher, which refuses any
 * database not marked as a test one, any vendor credential and any production
 * boot.
 *
 * The server's own checkout, confirmation, webhook and grant code runs against
 * a fake Stripe account installed here. The browser's stand-in Stripe.js takes
 * the card; this takes the payment, and holds the events Stripe would send
 * until the spec releases them, so a membership's Hypium can arrive before,
 * after or long after the buyer is back.
 *
 * The channel is a local HTTP server on 127.0.0.1 at PORT + 1000, never a route
 * of the application:
 *  - `POST /pay {sessionId}`: the buyer pays an open session. Its events are held.
 *  - `POST /deliver {sessionId}`: the held events reach the real webhook, signed.
 *  - `POST /expire {sessionId}`: an open session times out.
 *  - `POST /quantity {sessionId, quantity}`: the buyer chooses how many packs.
 *  - `POST /processing {sessionId}`: the buyer submitted a payment the bank has not settled.
 *  - `POST /cancel {sessionId}`: the membership this session bought ends now, and the webhook hears of it.
 *  - `GET /charges?id=`: what Stripe has charged this session's customer, in all.
 *  - `GET /session?id=`: what the session was created with (its return address).
 * The fake Google and Apple (`../fakeOAuthIssuer.ts`) answer at PORT + 2000.
 * Mail is captured to `<dir>/mail`, one file a message, as the production-mode
 * launcher does.
 */
import { createServer } from "node:http";
import path from "node:path";
import type Stripe from "stripe";

import { installEmailTransportForTestHarness } from "../../lib/email";
import { FakeStripeAccount } from "../../lib/stripeFakeAccount";
import { FAKE_WEBHOOK_SECRET, __setFakeStripeAccountForTests } from "../../lib/stripeFakeDriver";
import { installFakeOAuthIssuer } from "../fakeOAuthIssuer";
import { createMailSink } from "../mailSink";

export const PURCHASE_CONTROL_PORT_OFFSET = 1000;

/**
 * What Pricing sells, copied from the fake account through the sync library's
 * own backfill, as a running app's start-up leaves it. Only once start-up has
 * set Stripe up: a sync asked for earlier caches a failed account write and
 * can never fill anything.
 */
export async function fillCatalogue(): Promise<void> {
  const { getStripeSync } = await import("../../lib/stripeClient");
  const { hasStripeInitializationCompleted } = await import("../../lib/stripeInit");
  for (let waited = 0; !hasStripeInitializationCompleted(false); waited += 1) {
    if (waited >= 120) throw new Error("[purchase controls] Stripe start-up did not finish within a minute");
    await new Promise((r) => setTimeout(r, 500));
  }
  const sync = await getStripeSync();
  await sync.syncBackfill({ object: "product" });
  await sync.syncBackfill({ object: "price" });
}

export function installPurchaseControls(dir: string, apiPort: number): void {
  installEmailTransportForTestHarness(createMailSink(path.join(dir, "mail")));
  installFakeOAuthIssuer(apiPort + 2 * PURCHASE_CONTROL_PORT_OFFSET);
  const account = new FakeStripeAccount();
  __setFakeStripeAccountForTests(account);
  const held = new Map<string, Stripe.Event[]>();

  async function deliver(sessionId: string): Promise<number[]> {
    const events = held.get(sessionId);
    if (!events) throw new Error(`no payment is held for ${sessionId}`);
    held.delete(sessionId);
    const statuses: number[] = [];
    for (const event of events) {
      const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
      const res = await fetch(`http://127.0.0.1:${apiPort}/api/stripe/webhook`, {
        method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": d.signature }, body: d.payload,
      });
      statuses.push(res.status);
    }
    if (statuses.some((s) => s !== 200)) throw new Error(`the webhook answered ${statuses.join(", ")}`);
    return statuses;
  }

  async function send(events: Stripe.Event[]): Promise<void> {
    const key = `sent-${events[0]?.id ?? ""}`;
    held.set(key, events);
    await deliver(key);
  }

  async function answer(method: string, url: URL, sessionId: string, quantity?: number): Promise<unknown> {
    if (method === "POST" && url.pathname === "/quantity") { account.setSessionQuantity(sessionId, quantity ?? 1); return { quantity }; }
    if (method === "POST" && url.pathname === "/processing") return { status: account.processSession(sessionId).status };
    if (method === "POST" && url.pathname === "/cancel") {
      const sub = account.sessions.get(sessionId)?.subscription;
      if (!sub) throw new Error(`${sessionId} bought no membership`);
      await send(account.cancel(typeof sub === "string" ? sub : sub.id));
      return { cancelled: true };
    }
    if (method === "POST" && url.pathname === "/pay") {
      const { events } = account.paySession(sessionId);
      held.set(sessionId, events);
      return { paid: sessionId, held: events.map((e) => e.type) };
    }
    if (method === "POST" && url.pathname === "/deliver") return { delivered: await deliver(sessionId) };
    if (method === "POST" && url.pathname === "/expire") return { status: account.expireSession(sessionId).status };
    if (method === "GET" && url.pathname === "/charges") {
      const customer = account.sessions.get(sessionId)?.customer;
      return { amounts: customer ? account.listCharges({ customer: typeof customer === "string" ? customer : customer.id }).map((c) => c.amount) : [] };
    }
    if (method === "GET" && url.pathname === "/session") return { params: account.sessionParams.get(sessionId) ?? null };
    return undefined;
  }

  createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        try {
          const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { sessionId?: string; quantity?: number }) : {};
          const out = await answer(req.method ?? "GET", url, body.sessionId ?? url.searchParams.get("id") ?? "", body.quantity);
          res.writeHead(out === undefined ? 404 : 200, { "Content-Type": "application/json" }).end(JSON.stringify(out ?? {}));
        } catch (err) {
          res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(err) }));
        }
      })();
    });
  }).listen(apiPort + PURCHASE_CONTROL_PORT_OFFSET, "127.0.0.1");
}
