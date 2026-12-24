/**
 * Launch Phase 12, increment 2 — Fact of the Day for everyone (plan
 * docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Fact of the Day*; Issue #1466):
 * the picker's 30-day rule and its exhausted-pool fallback (Q7: 1), the email
 * body (the member's name and pronouns, HTML-escaped, the two buttons), and
 * the day's send record. Recipients by choice, the New York schedule and the
 * once-a-day guard are in phase12.emailChoices.test.ts and
 * factOfTheDay.daily.test.ts.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { factOfTheDaySendsTable, factsTable } from "@workspace/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import {
  buildFactOfTheDayEmail,
  factFor,
  factRunsFor,
  factOfTheDayLinks,
  NO_REPEAT_DAYS,
  pickFact,
} from "../jobs/factOfTheDay.js";

const P = `p12fotd_${randomUUID().slice(0, 8)}`;
const PICTURE = "https://overhype.me/api/facts/7/email-picture";
const LINKS = { preferencesUrl: "https://overhype.me/profile#email", unsubscribeUrl: "https://overhype.me/unsubscribe#t=T&topic=fact_of_the_day" };

/** Rolls back whatever `fn` did, so the picker sees a database the test shaped and nothing is left behind. */
class Rollback extends Error {}
async function inRolledBackTx(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>): Promise<void> {
  await assert.rejects(db.transaction(async (tx) => { await fn(tx); throw new Rollback(); }), Rollback);
}

/**
 * Three active facts of this test's own. The picker is asked to choose among
 * them only, so no other fact in the shared test database is read or locked:
 * a test file runs beside others, and locking every live fact here once held
 * another file up until the suite timed out.
 */
async function threeFacts(tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) {
  const rows = await tx.insert(factsTable).values([
    { text: `${P} A {NAME} wins.`, isActive: true, score: 3 },
    { text: `${P} B {NAME} wins.`, isActive: true, score: 2 },
    { text: `${P} C {NAME} wins.`, isActive: true, score: 1 },
  ]).returning({ id: factsTable.id });
  const [a, b, c] = rows.map((r) => r.id) as [number, number, number];
  return { a, b, c, among: [a, b, c] };
}

async function sent(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], factId: number, day: string) {
  await tx.insert(factOfTheDaySendsTable).values({ sendDay: day, factId, queued: 1, skipped: 0 });
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("Fact of the Day", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase12.factOfTheDay", () => {
  describe("the day's fact: no repeat within 30 days", () => {
    const DAY = "2027-06-30";

    it("with nothing sent, the best-scored active fact", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a } = f;
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, a);
      });
    });

    it("a fact sent yesterday is left out; the next best goes", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a, b } = f;
        await sent(tx, a, "2027-06-29");
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, b);
      });
    });

    it(`a fact sent ${NO_REPEAT_DAYS - 1} days ago is still left out; one sent ${NO_REPEAT_DAYS} days ago is eligible again`, async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a, b } = f;
        await sent(tx, a, "2027-06-01"); // 29 days before
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, b);
      });
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a } = f;
        await sent(tx, a, "2027-05-31"); // 30 days before
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, a);
      });
    });

    it("an older send of a fact does not hide a recent one: the latest send decides", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a, b } = f;
        await sent(tx, a, "2027-01-01");
        await sent(tx, a, "2027-06-20");
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, b);
      });
    });

    it("when every active fact was sent in the window, the least recently sent goes again (Q7: 1)", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a, b, c } = f;
        await sent(tx, a, "2027-06-29");
        await sent(tx, b, "2027-06-10");
        await sent(tx, c, "2027-06-20");
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, b);
      });
    });

    it("an inactive fact is never picked, and no active fact at all is null", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a, b, c } = f;
        await tx.execute(sql`UPDATE facts SET is_active = false WHERE id IN (${a}, ${b})`);
        assert.equal((await pickFact(tx, DAY, { among: f.among }))?.id, c);
        await tx.execute(sql`UPDATE facts SET is_active = false WHERE id = ${c}`);
        assert.equal(await pickFact(tx, DAY, { among: f.among }), null);
      });
    });

    it("deleting a sent fact keeps the day recorded as sent", async () => {
      await inRolledBackTx(async (tx) => {
        const f = await threeFacts(tx); const { a } = f;
        await sent(tx, a, DAY);
        await tx.delete(factsTable).where(inArray(factsTable.id, [a]));
        const rows = await tx.select().from(factOfTheDaySendsTable).where(eq(factOfTheDaySendsTable.sendDay, DAY));
        assert.equal(rows.length, 1);
        assert.equal(rows[0]!.factId, null);
      });
    });
  });

  describe("the Fact of the Day email", () => {
    it("reads the fact in the member's name and pronouns; a member with no name gets the canonical reading, never a token", () => {
      const fact = { id: 1, text: "{NAME} once out-stared the sun. {Subj} {blinks|blink} for no one." };
      assert.equal(factFor(fact, { displayName: "Raena", pronouns: "she/her" }), "Raena once out-stared the sun. She blinks for no one.");
      const unnamed = factFor(fact, { displayName: null, pronouns: null });
      assert.ok(!/\{[A-Za-z_|]+\}/.test(unnamed), `no token left: ${unnamed}`);
    });

    it("sets the fact as the site's fact card does, above the picture: Oswald, bold, upper case, straight quotes, the member's name in orange (Issue #1833)", () => {
      const fact = { id: 1, text: "{NAME_POSSESSIVE} stare once out-stared the sun. {Subj} {blinks|blink} for no one." };
      const runs = factRunsFor(fact, { displayName: "Raena", pronouns: "she/her" });
      assert.equal(runs.map((r) => r.text).join(""), factFor(fact, { displayName: "Raena", pronouns: "she/her" }), "the runs read exactly as the plain reading");
      assert.deepEqual(runs.filter((r) => r.isName).map((r) => r.text), ["Raena's"], "the possessive name is one orange run");
      const { html, text } = buildFactOfTheDayEmail(runs, 7, LINKS, PICTURE);
      const heading = html.match(/<h2 style="([^"]*)">([\s\S]*?)<\/h2>/);
      assert.ok(heading, "the fact is a heading");
      for (const rule of ["font-family:'Oswald'", "font-weight:700", "text-transform:uppercase", "line-height:1.05"]) assert.ok(heading[1]!.includes(rule), rule);
      assert.ok(!heading[1]!.includes("italic"), "no longer the italic quote");
      assert.equal(heading[2], `&quot;<span style="color:#FF6600;">Raena&#39;s</span> stare once out-stared the sun. She blinks for no one.&quot;`);
      assert.ok(html.indexOf("<h2") < html.indexOf(`<img src="${PICTURE}"`), "the fact is above the picture");
      assert.ok(!html.includes("border-left:4px"), "the old quote box is gone");
      assert.ok(text.includes(`"Raena's stare once out-stared the sun. She blinks for no one."`), "the plain text reads the fact unmarked");
      const unnamed = factRunsFor(fact, { displayName: null, pronouns: null });
      assert.ok(unnamed.every((r) => !r.isName), "a member with no name gets the canonical reading, with no orange name");
    });

    it("escapes the fact text in the HTML, so a hostile fact cannot inject markup", () => {
      const hostile = `<script>alert(1)</script><img src=x onerror=alert(2)> & "quoted" 'single'`;
      const { html, text } = buildFactOfTheDayEmail(hostile, 7, LINKS, PICTURE);
      assert.ok(!html.includes("<script>alert(1)</script>"));
      assert.ok(!html.includes("<img src=x"));
      assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt; &amp; &quot;quoted&quot; &#39;single&#39;"));
      assert.ok(text.includes(hostile), "the plain text carries it as typed");
    });

    it("carries both buttons, landing on that fact's share dialog and its Overhype page on Someone Else, plus preferences and unsubscribe", () => {
      const { html, text } = buildFactOfTheDayEmail("Raena wins.", 7, LINKS, PICTURE);
      const links = factOfTheDayLinks("https://overhype.me", 7);
      assert.equal(links.sendToFriendUrl, "https://overhype.me/facts/7?share=1");
      assert.equal(links.makeAboutSomeoneUrl, "https://overhype.me/facts/7/overhype?who=someone");
      for (const body of [html, text]) {
        assert.ok(body.includes("/facts/7?share=1"));
        assert.ok(body.includes("/facts/7/overhype?who=someone"));
        assert.ok(body.includes(LINKS.preferencesUrl));
        assert.ok(body.includes(LINKS.unsubscribeUrl));
      }
      assert.ok(html.includes("Send this to a friend"));
      assert.ok(html.includes("Overhype It"));
      assert.ok(!/<img[^>]+\b(width|height)=["']?1(?![\d.%])/i.test(html), "no tracking pixel in our HTML");
    });
  });

  after(async () => {
    // Every row these tests wrote was rolled back; this is a backstop for a failure mid-test.
    await db.delete(factsTable).where(sql`${factsTable.text} LIKE ${P + "%"}`);
  });
  });
});
