/**
 * @purpose The copyright mails (launch Phase 9, increment 3): the poster's removal notice with the strike and the counter-notice link, the counter-notice forwarded to the complainant, the poster told it was accepted (with the restoration window) or not, a court action reported, and both told of the restoration. Builders only: the senders in lib/reports/copyright.ts queue them through the durable email queue as `report_owner_notice` (poster) or `report_outcome` (complainant), the two kinds delivered to a suspended account too.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Copyright* and *Mail*;
 * the wording follows the published Copyright policy.
 */
import type { ReportTargetKind } from "@workspace/db/schema";
import { NOUN } from "./mail";

export interface Mail { subject: string; text: string }

const DATE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** A date as the mails say it: "Friday, December 18, 2026". */
function mailDate(d: Date): string {
  return DATE.format(d);
}

/** The last day of the window: `restoreBy` is midnight after it, so the day before. */
function lastDay(restoreBy: Date): string {
  return mailDate(new Date(restoreBy.getTime() - 3_600_000));
}

export function removalMail(kind: ReportTargetKind, reference: string, work: string | null, counterUrl: string, struck: boolean): Mail {
  const noun = NOUN[kind];
  return {
    subject: `Your ${noun} was removed after a copyright notice`,
    text: [
      `We received a copyright notice (${reference}) about one of your ${noun}s on Overhype.me, and we have removed it.${work ? ` The notice says it copies: ${work}` : ""}`,
      struck
        ? `This counts as a copyright strike on your account. Three strikes in any twelve months can end an account. A strike is removed if the ${noun} is restored after a counter-notice.`
        : null,
      `If you believe it was removed by mistake or misidentification, you can send a counter-notice here, signed in or not:\n${counterUrl}`,
      `If we accept your counter-notice we send it to the person who sent the notice, and restore your ${noun} between 10 and 14 business days after we received it, unless they tell us they have filed a court action. Only send one if you mean it: it is made under penalty of perjury.`,
    ].filter(Boolean).join("\n\n"),
  };
}

interface CounterContent {
  name: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  signature: string | null;
  material: string | null;
}

export function counterForwardMail(reference: string, c: CounterContent, receivedAt: Date, restoreAfter: Date, restoreBy: Date): Mail {
  return {
    subject: `A counter-notice to your copyright notice ${reference}`,
    text: [
      `The member whose material you asked us to remove under your copyright notice ${reference} has sent a counter-notice. We received it on ${mailDate(receivedAt)}. Here is what it says:`,
      [
        `Material: ${c.material ?? "(as identified in your notice)"}`,
        `Statement, under penalty of perjury: they have a good-faith belief that the material was removed as a result of mistake or misidentification.`,
        `Consent: they consent to the jurisdiction of the federal district court for their address (or, outside the United States, any district in which Overhype.me may be found), and will accept service of process from you or your agent.`,
        `Name: ${c.name ?? ""}`,
        `Address: ${c.address ?? ""}`,
        `Telephone: ${c.phone ?? ""}`,
        `Email: ${c.email ?? ""}`,
        `Signature: ${c.signature ?? ""}`,
      ].join("\n"),
      `Unless you tell us, by replying to this email, that you have filed a court action seeking to restrain the member from infringing, we will restore the material between ${mailDate(restoreAfter)} and ${lastDay(restoreBy)}.`,
    ].join("\n\n"),
  };
}

export function counterAcceptedMail(kind: ReportTargetKind, reference: string, restoreAfter: Date, restoreBy: Date, forwarded: boolean): Mail {
  return {
    subject: `Your counter-notice about copyright notice ${reference}`,
    text: [
      `We accepted your counter-notice about your ${NOUN[kind]} removed under copyright notice ${reference}.`,
      forwarded
        ? `We have sent it to the person who sent the notice.`
        : `We are sending it to the person who sent the notice by post.`,
      `Unless they tell us they have filed a court action, we will restore your ${NOUN[kind]} between ${mailDate(restoreAfter)} and ${lastDay(restoreBy)}, and remove the strike.`,
    ].join("\n\n"),
  };
}

export function counterRejectedMail(reference: string, note: string | null): Mail {
  return {
    subject: `Your counter-notice about copyright notice ${reference}`,
    text: [
      `We could not accept your counter-notice about copyright notice ${reference}.${note ? ` ${note}` : ""}`,
      `You can send another through the same link, with everything the form asks for.`,
    ].join("\n\n"),
  };
}

export function courtActionMail(reference: string): Mail {
  return {
    subject: `Copyright notice ${reference}: the restoration is cancelled`,
    text: `The person who sent copyright notice ${reference} has told us they filed a court action about the material, so we will not restore it.`,
  };
}

/**
 * `lifted`: the copyright removal is lifted (whether the item then shows is
 * for its own state to say: a rejected comment or a deactivated fact stays
 * off the site, so the mail never claims it is visible); `gone`: deleted
 * meanwhile; `still_hidden`: another report keeps it hidden.
 */
export type RestoredState = "lifted" | "gone" | "still_hidden";

export function restoredOwnerMail(kind: ReportTargetKind, reference: string, state: RestoredState): Mail {
  const noun = NOUN[kind];
  const text = {
    lifted: `Your counter-notice about copyright notice ${reference} ran its course: we have lifted the copyright removal from your ${noun} and removed the strike. Anything separate about the ${noun}, such as another decision we made about it, still applies.`,
    gone: `Your counter-notice about copyright notice ${reference} ran its course and the strike is removed. The ${noun} itself was deleted before it could be restored, so there is nothing to bring back.`,
    still_hidden: `Your counter-notice about copyright notice ${reference} ran its course and the strike is removed. The ${noun} stays hidden for now because of a separate report about it.`,
  }[state];
  return { subject: state === "lifted" ? `Copyright notice ${reference}: the removal is lifted` : `Copyright notice ${reference}: the strike is removed`, text };
}

export function restoredComplainantMail(reference: string): Mail {
  return {
    subject: `Copyright notice ${reference}: the removal has ended`,
    text: `No court action was reported to us within the counter-notice period, so the removal your copyright notice ${reference} asked for has ended.`,
  };
}
