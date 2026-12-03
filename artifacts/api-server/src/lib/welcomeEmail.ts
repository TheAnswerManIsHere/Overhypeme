/**
 * @purpose The welcome email (launch Phase 12, increment 3; plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Welcome email*, wording agreed as drafted, Q5): sent once to every new member as account mail when onboarding completes, queued in the completion transaction only when that transaction completed onboarding, so there is exactly one per account and none if completion rolls back.
 * @subsystem accounts-auth
 */
import { eq } from "drizzle-orm";
import { creditLedgerTable } from "@workspace/db/schema";
import { BRAND_ORANGE } from "@workspace/api-zod";
import { buildEmailShell, ctaButton, sendEmail, type EmailPayload } from "./email";
import { escapeHtml } from "./htmlEscape";
import { getSiteBaseUrl } from "./siteUrl";
import { openLots } from "./credits/ledger";
import type { db } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Whether the member's next picture is free: the oldest lot they hold open is
 * the free credit (granted by a trigger when the account is first verified,
 * migration 0173, so before onboarding), the same question the picture flow
 * asks (routes/memberPictures.ts, `nextPictureIsFree`). The welcome says
 * "your first one is free" only then, so the sentence is true of the person
 * reading it (the plan: "included only once Phase 7's free picture is live").
 */
export async function holdsFreePicture(tx: Tx, userId: string): Promise<boolean> {
  const [oldest] = await openLots(userId, tx);
  if (!oldest) return false;
  const [lot] = await tx.select({ kind: creditLedgerTable.kind }).from(creditLedgerTable).where(eq(creditLedgerTable.id, oldest.lotId)).limit(1);
  return lot?.kind === "free_grant";
}

/** The welcome email, in the member's name (Q5's draft). The name is escaped in the HTML and kept to one line in the subject. */
export function buildWelcomeEmail(
  name: string,
  opts: { freePicture: boolean; siteBaseUrl?: string },
): Pick<EmailPayload, "subject" | "text" | "html"> {
  const site = (opts.siteBaseUrl ?? getSiteBaseUrl()).replace(/\/+$/, "");
  const findUrl = `${site}/`;
  const preferencesUrl = `${site}/profile#email`;
  const oneLine = name.replace(/\s+/g, " ").trim();
  const safe = escapeHtml(oneLine);

  const subject = `You're in, ${oneLine}. Here's what you can do.`;
  const pictureText = opts.freePicture ? "Make a picture — your first one is free." : "Make a picture.";

  const text = [
    `${oneLine}, welcome to Overhype.me.`,
    "",
    "Every fact here can star anyone. Three things to try:",
    "",
    "1. Put a friend's name on a fact and send it to them. That's the whole idea.",
    `2. ${pictureText}`,
    "3. Write your own fact and see if it makes the cut.",
    "",
    `Find a fact: ${findUrl}`,
    "",
    "You're getting this because you just created an Overhype.me account.",
    `Choose which emails you get: ${preferencesUrl}`,
  ].join("\n");

  const item = (n: number, bold: string, rest: string) =>
    `<tr><td valign="top" style="padding:0 12px 14px 0;font-family:'Oswald','Arial Narrow',Arial,sans-serif;font-size:18px;font-weight:700;color:${BRAND_ORANGE};">${n}.</td>` +
    `<td valign="top" style="padding:0 0 14px;font-size:15px;color:#dddddd;line-height:1.6;font-family:'Inter',-apple-system,sans-serif;"><strong style="color:#ffffff;">${bold}</strong>${rest}</td></tr>`;

  const body = `
<h1 style="margin:0 0 18px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">${safe}, welcome to Overhype.me.</h1>
<p style="margin:0 0 20px;font-size:15px;color:#aaaaaa;line-height:1.6;font-family:'Inter',-apple-system,sans-serif;">Every fact here can star anyone. Three things to try:</p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;">
${item(1, "Put a friend's name on a fact", " and send it to them. That's the whole idea.")}
${item(2, "Make a picture", opts.freePicture ? " — your first one is free." : ".")}
${item(3, "Write your own fact", " and see if it makes the cut.")}
</table>
${ctaButton(findUrl, "Find a fact")}`;

  const footerNote = `You&#39;re getting this because you just created an Overhype.me account.<br />
Choose which emails you get: <a href="${preferencesUrl}" style="color:${BRAND_ORANGE};text-decoration:none;">Email&nbsp;preferences</a>`;

  return { subject, text, html: buildEmailShell(body, footerNote) };
}

/**
 * Queue the welcome inside the onboarding-completion transaction. The caller
 * calls this only when that transaction's guarded update completed onboarding,
 * so a second attempt, or a completion that rolls back, sends none. Account
 * mail: sent whatever the marketing answer (Q4: 1); a suspended recipient is
 * held back at delivery by the existing rule.
 */
export async function queueWelcomeEmail(tx: Tx, member: { id: string; email: string | null; displayName: string }): Promise<boolean> {
  if (!member.email) return false;
  const message = buildWelcomeEmail(member.displayName, { freePicture: await holdsFreePicture(tx, member.id) });
  await sendEmail({ to: member.email, kind: "welcome", ...message }, tx, { insertUnderTestKey: testSeams.insertUnderTestKey });
  await testSeams.afterQueued?.();
  return true;
}

// ── Tests only ───────────────────────────────────────────────────────────────
const testSeams: { insertUnderTestKey: boolean; afterQueued: (() => Promise<void>) | null } = { insertUnderTestKey: false, afterQueued: null };

/**
 * Tests only: write the welcome's queue row under the test key, so it can be
 * counted, and run `afterQueued` inside the completion transaction once it is
 * queued (a throw there rolls the completion back). Returns the restore.
 */
export function __setWelcomeTestSeams(seams: { insertUnderTestKey?: boolean; afterQueued?: (() => Promise<void>) | null }): () => void {
  const prior = { ...testSeams };
  Object.assign(testSeams, seams);
  return () => { Object.assign(testSeams, prior); };
}
