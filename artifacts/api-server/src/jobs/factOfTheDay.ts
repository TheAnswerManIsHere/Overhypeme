import { BRAND_ORANGE, renderTemplateSegments, resolveIdentityForms } from "@workspace/api-zod";
import { factPublicRaw } from "../lib/reports/restrictions";
import { db } from "@workspace/db";
import { emailListChoicesTable, factOfTheDaySendsTable, usersTable } from "@workspace/db/schema";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { logger } from "../lib/logger";
import { sendEmail, buildEmailShell, ctaButton, divider, EMAIL_COLORS } from "../lib/email";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { renderCanonical, renderPersonalized } from "../lib/renderCanonical";
import { escapeHtml } from "../lib/htmlEscape";
import { ADVISORY_LOCK_KEYS } from "../lib/advisoryLockKeys";
import { lastTaskCompletion, RETRY_AFTER_FAILURE_MS, writeTaskCompletion } from "../lib/recurringTasks";
import type { TaskStep } from "../lib/taskScheduler";
import { backfillListChoices, issueMemberListToken } from "../lib/emailChoices";
import { listUnsubscribeParts } from "../lib/emailLinks";
import { factOfTheDayPictureUrl, publicOwnPictureSlugs } from "../lib/factOfTheDayPicture";

/** The links a Fact of the Day email's footer carries (launch Phase 12): why it came, preferences, unsubscribe. */
export interface ListFooterLinks {
  preferencesUrl: string;
  unsubscribeUrl: string;
}

/** The fact page's two ways in that the email's buttons open (launch Phase 12, increment 2). */
export function factOfTheDayLinks(siteBaseUrl: string, factId: number): { sendToFriendUrl: string; makeAboutSomeoneUrl: string } {
  const origin = siteBaseUrl.replace(/\/+$/, "");
  return {
    // The fact page, opening its share dialog: who is it for, then send it.
    sendToFriendUrl: `${origin}/facts/${factId}?share=1`,
    // The Overhype page, starting on "Someone else".
    makeAboutSomeoneUrl: `${origin}/facts/${factId}/overhype?who=someone`,
  };
}

/** The outlined second button, beside the primary orange one. */
function secondaryButton(href: string, label: string): string {
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 28px;">
  <tr>
    <td align="center">
      <a href="${href}" target="_blank" style="display:block;width:100%;max-width:440px;border:2px solid ${EMAIL_COLORS.primary};border-radius:12px;padding:14px 28px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#ffffff;text-decoration:none;text-align:center;box-sizing:border-box;mso-font-alt:'Arial Narrow';">${label}</a>
    </td>
  </tr>
</table>`;
}

/** One run of a rendered fact; `isName` marks the member's name, drawn in the brand colour as the site does. */
export type FactRun = { text: string; isName: boolean };

/** The site's fact card (`HeroFactCard`, its full-width layout), in email-safe inline styles: the site's card and secondary colours, its orange border at 30%. */
const CARD_BG = "#1d1b1e"; // --card: hsl(280 5% 11%)
const CARD_BORDER = "rgba(255,102,0,0.3)"; // border-primary/30
const PICTURE_BG = "#242428"; // --secondary: hsl(240 5% 15%)
const FACT_FOREGROUND = "#fafafa"; // --foreground: hsl(0 0% 98%)

/**
 * The fact and the day's picture as one card, the fact above (Issue #1833;
 * David, 2026-12-11): the fact set as the site sets it, Oswald bold, upper
 * case, tight, in straight quotes, the member's name in orange; the picture
 * below at the card's full width, opening the fact's page (Issue #1817). The
 * plain-text part carries no picture.
 */
function factCard(runs: readonly FactRun[], pictureUrl: string, factPageUrl: string): string {
  const plain = runs.map((r) => r.text).join("");
  const fact = runs
    .map((r) => (r.isName ? `<span style="color:${BRAND_ORANGE};">${escapeHtml(r.text)}</span>` : escapeHtml(r.text)))
    .join("");
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 32px;background:${CARD_BG};border:1px solid ${CARD_BORDER};border-radius:20px;border-collapse:separate;">
  <tr>
    <td style="padding:14px 14px 16px;">
      <h2 style="margin:0;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:22px;font-weight:700;line-height:1.05;letter-spacing:-0.5px;text-transform:uppercase;color:${FACT_FOREGROUND};mso-font-alt:'Arial Narrow';mso-line-height-rule:exactly;">&quot;${fact}&quot;</h2>
    </td>
  </tr>
  <tr>
    <td align="center" style="padding:0;background:${PICTURE_BG};border-radius:0 0 19px 19px;">
      <a href="${factPageUrl}" target="_blank" style="display:block;text-decoration:none;"><img src="${escapeHtml(pictureUrl)}" width="520" alt="${escapeHtml(plain)}" style="display:block;width:100%;max-width:520px;height:auto;border:0;border-radius:0 0 19px 19px;background:${PICTURE_BG};color:#888888;font-family:'Inter',-apple-system,sans-serif;font-size:13px;" /></a>
    </td>
  </tr>
</table>`;
}

/**
 * The Fact of the Day email. `factText` is the fact already rendered with the
 * member's name and pronouns: plain text, or the runs `factRunsFor` gives so
 * the name is drawn in orange. It is escaped here before it goes into the HTML
 * (fact text is community-written). `pictureUrl` is the day's
 * picture address for this member (lib/factOfTheDayPicture.ts).
 */
export function buildFactOfTheDayEmail(
  factTextOrRuns: string | readonly FactRun[],
  factId: number,
  links: ListFooterLinks,
  pictureUrl: string,
): { subject: string; text: string; html: string } {
  const runs: readonly FactRun[] = typeof factTextOrRuns === "string" ? [{ text: factTextOrRuns, isName: false }] : factTextOrRuns;
  const factText = runs.map((r) => r.text).join("");
  const { sendToFriendUrl, makeAboutSomeoneUrl } = factOfTheDayLinks(getSiteBaseUrl(), factId);

  const subject = "⚡ Your Daily Overhype.me Fact";

  const text = [
    "TODAY'S FACT.",
    "",
    `"${factText}"`,
    "",
    `Send this to a friend: ${sendToFriendUrl}`,
    `Overhype It: ${makeAboutSomeoneUrl}`,
    "",
    "— The Overhype.me Team",
    "",
    "You're getting this because you chose to receive Fact of the Day emails.",
    `Email preferences: ${links.preferencesUrl}`,
    `Unsubscribe from Fact of the Day: ${links.unsubscribeUrl}`,
  ].join("\n");

  const body = `
<h1 style="margin:0 0 6px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Today's Fact.</h1>
<p style="margin:0 0 28px;font-size:13px;color:#888888;text-transform:uppercase;letter-spacing:2px;font-family:'Inter',-apple-system,sans-serif;">Hand-picked from the database of greatness</p>
${factCard(runs, pictureUrl, `${getSiteBaseUrl().replace(/\/+$/, "")}/facts/${factId}`)}
${ctaButton(sendToFriendUrl, "Send this to a friend")}
${secondaryButton(makeAboutSomeoneUrl, "Overhype It")}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Keep&nbsp;submitting. Every legend needs&nbsp;material.</p>`;

  const footerNote = `You&#39;re getting this because you chose to receive Fact of the Day emails.<br />
<a href="${links.preferencesUrl}" style="color:${BRAND_ORANGE};text-decoration:none;">Email&nbsp;preferences</a>&nbsp;&middot;&nbsp;<a href="${links.unsubscribeUrl}" style="color:${BRAND_ORANGE};text-decoration:none;">Unsubscribe</a>`;

  const html = buildEmailShell(body, footerNote);

  return { subject, text, html };
}

type Recipient = { id: string; email: string; displayName: string | null; pronouns: string | null };
type Fact = { id: number; text: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How long a sent fact stays out of the picker: no fact repeats within this many New York days. */
export const NO_REPEAT_DAYS = 30;

/**
 * The day's fact (plan *Fact of the Day*): every active fact, best score first,
 * leaving out each fact sent on any of the previous 30 New York days. When
 * every active fact was sent in that window (likely early, with few facts),
 * the least recently sent goes again (Q7: 1), so the email still arrives.
 * Read in the batch's transaction, under its lock, so two days' picks never
 * race. Null only when there is no active fact at all.
 */
export async function pickFact(
  tx: Tx,
  sendDay: string,
  /** Tests only: pick among these facts, so a test never has to touch every other fact in a shared database. */
  opts: { among?: readonly number[] } = {},
): Promise<Fact | null> {
  const among = opts.among ? sql`AND f.id = ANY(${`{${opts.among.map(Number).join(",")}}`}::int[])` : sql``;
  const result = await tx.execute(sql`
    SELECT f.id, f.text
      FROM facts f
      LEFT JOIN (
        SELECT fact_id, max(send_day) AS last_sent
          FROM fact_of_the_day_sends
         WHERE fact_id IS NOT NULL
         GROUP BY fact_id
      ) s ON s.fact_id = f.id
     WHERE ${factPublicRaw("f")} ${among}
     -- One key: a fact last sent before the window (or never) sorts at the
     -- window's edge, so all of them tie and go best score first; a fact sent
     -- inside it sorts at its last send, after all of those and least recent
     -- first, which is the fallback when every fact was sent (Q7: 1).
     ORDER BY GREATEST(COALESCE(s.last_sent, '-infinity'::date), ${sendDay}::date - ${NO_REPEAT_DAYS}::int) ASC,
              f.score DESC,
              f.id ASC
     LIMIT 1`);
  const row = result.rows[0] as { id: number; text: string } | undefined;
  return row ? { id: Number(row.id), text: row.text } : null;
}

/** `factFor`'s reading in runs, the member's name marked so the email draws it in orange as the site does; a member with no name gets the canonical reading, unmarked. */
export function factRunsFor(fact: Fact, member: Pick<Recipient, "displayName" | "pronouns">, canonical = renderCanonical(fact.text)): FactRun[] {
  return member.displayName
    ? renderTemplateSegments(fact.text, resolveIdentityForms(member.displayName, member.pronouns ?? null))
    : [{ text: canonical, isName: false }];
}

/** The fact as one member reads it: their name and pronouns, or the canonical reading for a member with no name. */
export function factFor(fact: Fact, member: Pick<Recipient, "displayName" | "pronouns">, canonical = renderCanonical(fact.text)): string {
  return member.displayName
    ? renderPersonalized(fact.text, member.displayName, member.pronouns ?? null)
    : canonical;
}

/**
 * Queue one Fact of the Day email per recipient inside `tx`. Any insert that
 * fails throws, so the caller's transaction rolls back whole: a committed
 * batch is always complete, never missing a member who could then only be
 * reached by sending everyone again. Exported for the counts test, which
 * needs the rows the producer really writes (phase12.emailCounts.test.ts).
 */
export async function queueFactOfTheDay(
  tx: Tx,
  fact: Fact,
  recipients: Recipient[],
  opts: { insertUnderTestKey?: boolean },
): Promise<{ sent: number; skipped: number }> {
  logger.info({ count: recipients.length, factId: fact.id }, "Queueing Fact of the Day");
  let sent = 0;
  let skipped = 0;
  const site = getSiteBaseUrl();
  const canonical = renderCanonical(fact.text);
  // Each recipient's own public picture of the fact, read once for the batch (Issue #1817).
  const ownSlugs = await publicOwnPictureSlugs(tx, fact.id, recipients.map((r) => r.id));
  for (const user of recipients) {
    if (!user.email) { skipped++; continue; }
    // The member's unsubscribe credential for this address, and the links and
    // headers built from it, frozen with the message (launch Phase 12).
    const token = await issueMemberListToken(tx, user.id, user.email);
    // The member's address changed since the recipients were read: this
    // email would go to an address they have left, so it is not queued.
    if (!token) { skipped++; continue; }
    const unsub = listUnsubscribeParts(site, token, "fact_of_the_day");
    const { subject, text, html } = buildFactOfTheDayEmail(factRunsFor(fact, user, canonical), fact.id, {
      preferencesUrl: unsub.preferencesUrl,
      unsubscribeUrl: unsub.pageUrl,
    }, factOfTheDayPictureUrl(site, fact.id, ownSlugs.get(user.id) ?? null));
    await sendEmail(
      { to: user.email, kind: "fact_of_the_day", memberId: user.id, headers: unsub.headers, subject, text, html },
      tx,
      { insertUnderTestKey: opts.insertUnderTestKey ?? false },
    );
    sent++;
  }
  return { sent, skipped };
}

/**
 * The recipients (plan *Fact of the Day*): every active, onboarded member
 * whose Fact of the Day choice is on, whatever their tier. The choice backfill
 * runs first, in the batch's transaction, so a member an older release
 * onboarded is not missed for want of rows. The delivery gate checks the
 * choice, the address and suspension again at send.
 */
export async function choiceOnRecipients(tx: Tx): Promise<Recipient[]> {
  await backfillListChoices(tx);
  const rows = await tx
    .select({ id: usersTable.id, email: usersTable.email, displayName: usersTable.displayName, pronouns: usersTable.pronouns })
    .from(usersTable)
    .innerJoin(emailListChoicesTable, and(
      eq(emailListChoicesTable.userId, usersTable.id),
      eq(emailListChoicesTable.topic, "fact_of_the_day"),
      eq(emailListChoicesTable.subscribed, true),
    ))
    .where(and(
      eq(usersTable.isActive, true),
      isNotNull(usersTable.onboardingCompletedAt),
      isNotNull(usersTable.email),
    ))
    .orderBy(usersTable.id);
  return rows as Recipient[];
}

// ── The send time: 08:00 America/New_York, all year (Q6: 1) ─────────────────
// The send period runs from one New York 08:00 to the next, so it is 23 hours
// long on the spring-forward day and 25 on the fall-back day, and each New
// York calendar day has exactly one. 08:00 is never inside a DST change
// (those happen at 02:00), so the local hour always exists exactly once.

export const SEND_TIME_ZONE = "America/New_York";
export const SEND_HOUR_LOCAL = 8;

const NY_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: SEND_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** New York's wall-clock reading of an instant. */
function nyWall(at: Date): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const p = Object.fromEntries(NY_PARTS.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** The instant New York's clock reads y-m-d at `hour`:00 (m is 1-based; an overflowing d rolls the month). */
function nyInstant(y: number, m: number, d: number, hour: number): Date {
  const wanted = Date.UTC(y, m - 1, d, hour);
  let at = wanted;
  // Two corrections settle it: the offset at the guess, then at the answer.
  for (let i = 0; i < 2; i++) {
    const w = nyWall(new Date(at));
    const readAsUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
    at += wanted - readAsUtc;
  }
  return new Date(at);
}

/** The start of the send period `now` falls in: the most recent New York 08:00 at or before `now`. */
export function currentSendMark(now: Date): Date {
  const w = nyWall(now);
  const today = nyInstant(w.y, w.m, w.d, SEND_HOUR_LOCAL);
  return today.getTime() <= now.getTime() ? today : nyInstant(w.y, w.m, w.d - 1, SEND_HOUR_LOCAL);
}

/** The New York calendar day (YYYY-MM-DD) a send period belongs to. */
export function sendDayOf(mark: Date): string {
  const w = nyWall(mark);
  return `${w.y}-${String(w.m).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
}

/** Milliseconds from `now` to the next New York 08:00. */
export function msUntilNextSend(now = new Date()): number {
  const w = nyWall(currentSendMark(now));
  return nyInstant(w.y, w.m, w.d + 1, SEND_HOUR_LOCAL).getTime() - now.getTime();
}

export type DailySendOutcome =
  | { outcome: "sent"; sent: number; skipped: number }
  | { outcome: "already-sent" }
  | { outcome: "another-instance-is-sending" };

export interface DailySendDeps {
  now?: Date;
  /** Tests only: the day's fact, in place of the picker. */
  fact?: () => Promise<Fact | null>;
  recipients?: () => Promise<Recipient[]>;
  /** Tests only: write queue rows under the test key so they can be counted. */
  insertUnderTestKey?: boolean;
  /** Tests only: called inside the transaction after the emails are queued, before the mark. */
  beforeMark?: () => Promise<void>;
}

/**
 * Fact of the Day, at most once per send period (one New York 08:00 to the
 * next, so once per New York calendar day), for every instance, every entry
 * point and every retry (Issue #1092).
 *
 * One transaction holds the whole decision: a transaction-scoped advisory
 * lock (one sender at a time across the fleet), the period's mark read, the
 * fact picked against the send record, every email queued, the day's send
 * record and the mark written. Either all of it commits or none of it does,
 * so a period with any email queued can never read as unsent, and a period
 * that failed part-way has queued nothing and is safe to try again — whether
 * that is the scheduler's retry, the catch-up after a start, or the jobs
 * route. The mark is the task's completion row, written exactly (it throws,
 * and skips the recorder's throttle), so the health check sees the send in the
 * same commit; the send record's primary key (the New York day) refuses a
 * second batch for the same day even if the mark were missing.
 *
 * Throws when it did not finish; nothing was queued, and the caller tries
 * again soon. "another-instance-is-sending" is not done either: the caller
 * looks again shortly, until it reads the mark itself.
 */
export async function runDailyFactOfTheDay(deps: DailySendDeps = {}): Promise<DailySendOutcome> {
  const now = deps.now ?? new Date();
  const markAt = currentSendMark(now);
  const mark = markAt.getTime();
  const sendDay = sendDayOf(markAt);
  return db.transaction(async (tx) => {
    const got = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_KEYS.factOfTheDay}) AS ok`);
    if (!(got.rows[0] as { ok?: boolean } | undefined)?.ok) return { outcome: "another-instance-is-sending" } as const;
    const last = await lastTaskCompletion("fact_of_the_day", tx);
    if (last && last.getTime() >= mark) return { outcome: "already-sent" } as const;
    const [recorded] = await tx
      .select({ sendDay: factOfTheDaySendsTable.sendDay })
      .from(factOfTheDaySendsTable)
      .where(eq(factOfTheDaySendsTable.sendDay, sendDay));
    if (recorded) return { outcome: "already-sent" } as const;

    const fact = deps.fact ? await deps.fact() : await pickFact(tx, sendDay);
    let result = { sent: 0, skipped: 0 };
    if (!fact) {
      logger.warn("No facts found for Fact of the Day");
    } else {
      let recipients: Recipient[];
      try {
        recipients = await (deps.recipients ?? (() => choiceOnRecipients(tx)))();
      } catch (err) {
        // A failed run, not an empty one: nothing is queued, and it is tried again soon.
        logger.error({ err }, "Failed to fetch Fact of the Day recipients");
        throw err;
      }
      result = await queueFactOfTheDay(tx, fact, recipients, { insertUnderTestKey: deps.insertUnderTestKey });
      // The day's record, which the next 30 days' picks read. The fact id is
      // looked up, not trusted, so a fact deleted since the pick records null.
      await tx.execute(sql`
        INSERT INTO fact_of_the_day_sends (send_day, fact_id, queued, skipped)
        VALUES (${sendDay}::date, (SELECT id FROM facts WHERE id = ${fact.id}), ${result.sent}, ${result.skipped})`);
    }
    await deps.beforeMark?.();
    await writeTaskCompletion("fact_of_the_day", now, tx);
    logger.info({ ...result, sendDay, factId: fact?.id ?? null }, "Fact of the Day queued");
    return { outcome: "sent", ...result } as const;
  });
}

/**
 * The scheduler's step (index.ts). It records nothing itself beyond what the
 * transaction does; a busy lock is not done, so it asks to look again shortly
 * until this instance reads the day's mark itself.
 */
export function factOfTheDayStep(deps: DailySendDeps = {}): TaskStep {
  return {
    id: "fact_of_the_day",
    recordsItself: true,
    run: async () => {
      const result = await runDailyFactOfTheDay(deps);
      if (result.outcome === "another-instance-is-sending") return { followUpMs: RETRY_AFTER_FAILURE_MS };
      if (result.outcome === "already-sent") logger.info(result, "Fact of the Day already sent this period");
      return undefined;
    },
    failureMessage: "Fact of the Day job failed",
  };
}
