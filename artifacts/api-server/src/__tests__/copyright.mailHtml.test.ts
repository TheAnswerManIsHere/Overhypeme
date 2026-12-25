/**
 * @purpose Launch Phase 9, increment 3, round 2 (Codex 4792920744, PR #1556): a mail whose sender wrote no HTML is queued with its text escaped as its HTML body, so what one party typed into a copyright notice or counter-notice reaches the other party as words, never markup; its paragraphs are kept, its plain text and counter-notice link are unchanged, and a mail with its own HTML is untouched.
 * @subsystem community
 */
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import { asyncJobsTable } from "@workspace/db/schema";
import { isEnabled, sendEmail, type EmailJobPayload } from "../lib/email.js";
import { counterForwardMail, removalMail } from "../lib/reports/copyrightMail.js";

const DOMAIN = `cr-html-${randomUUID().slice(0, 6)}.test`;
const TYPED = `<a href="https://evil.example">click</a> <b unclosed <!-- hide & seek, Name <name@example.com>`;

async function queued(to: string): Promise<EmailJobPayload> {
  const [row] = await db.select().from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' = ${to}`))
    .orderBy(sql`${asyncJobsTable.id} DESC`).limit(1);
  assert.ok(row, "the mail was queued");
  return row!.payload as unknown as EmailJobPayload;
}

function assertLiteral(html: string): void {
  assert.ok(!html.includes("<a href"), "no live link from typed text");
  assert.ok(!html.includes("<b "), "no live tag from typed text");
  assert.ok(!html.includes("<!--"), "no comment opener");
  assert.ok(html.includes("&lt;a href=&quot;https://evil.example&quot;&gt;click&lt;/a&gt;"), "the typed tag shows literally");
  assert.ok(html.includes("Name &lt;name@example.com&gt;"), "an honest Name <address> survives as words");
  assert.ok(html.includes("hide &amp; seek"), "an ampersand is escaped");
  assert.match(html, /white-space:pre-wrap/, "paragraph breaks are kept and long lines wrap");
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("copyright.mailHtml", () => {
after(async () => {
  await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), like(sql`${asyncJobsTable.payload}->>'to'`, `%@${DOMAIN}`)));
});

describe("copyright mail bodies (Codex 4792920744)", () => {
  it("a Resend client exists, so mail is queued", () => assert.equal(isEnabled(), true));

  it("the removal mail shows the complainant's typed work literally, with the counter-notice link whole", async () => {
    const link = "https://overhype.me/copyright/counter-notice#t=abc123";
    const m = removalMail("overhype", "R-9", TYPED, link, true);
    const to = `poster@${DOMAIN}`;
    await sendEmail({ to, kind: "report_owner_notice", subject: m.subject, text: m.text }, db);
    const p = await queued(to);
    const html = p.delivery!.message!.html;
    assertLiteral(html);
    assert.ok(p.delivery!.message!.text.includes(TYPED), "the plain text keeps the typed words as typed");
    assert.match(html, /copyright\/counter-notice[^"<\s]*#t=abc123/, "the link survives in the HTML");
    assert.match(p.delivery!.message!.text, /copyright\/counter-notice[^\s]*#t=abc123/, "and in the text");
  });

  it("the forwarded counter-notice shows every field the poster typed literally", async () => {
    const f = counterForwardMail("R-9", { name: TYPED, address: TYPED, phone: TYPED, email: "e@x", signature: TYPED, material: TYPED },
      new Date("2026-12-03T20:00:00Z"), new Date("2026-12-18T05:00:00Z"), new Date("2026-12-24T05:00:00Z"));
    const to = `complainant@${DOMAIN}`;
    await sendEmail({ to, kind: "report_outcome", subject: f.subject, text: f.text }, db);
    const html = (await queued(to)).delivery!.message!.html;
    assertLiteral(html);
    assert.match(html, /between Friday, December 18, 2026 and Wednesday, December 23, 2026/);
  });

  it("a mail that brings its own HTML is sent with it unchanged", async () => {
    const to = `branded@${DOMAIN}`;
    const own = `<p>Hello <strong>there</strong></p>`;
    await sendEmail({ to, kind: "report_outcome", subject: "s", text: "Hello there", html: own }, db);
    assert.equal((await queued(to)).delivery!.message!.html, own);
  });
});
});
