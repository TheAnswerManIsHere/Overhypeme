/**
 * @purpose The two emails of sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, "Member-facing copy"): the request, naming who asked and linking to a page whose Allow button grants 24 hours of look-only access; and the confirmation, with a Stop access link. Account mail a suspended member still receives; plain words, no internal terms.
 * @subsystem accounts-auth
 */
import { buildEmailShell, ctaButton, divider, linkFallback, type EmailPayload } from "./email";
import { escapeHtml } from "./htmlEscape";

const H1 = "margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';";
const P = "margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;";
const SMALL = "margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;";

function when(d: Date): string {
  return d.toLocaleString("en-US", { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
}

/** Who asked, in the member's words: the admin's name when there is one. */
function asker(adminName: string | null): string {
  return adminName ? `${adminName}, from the Overhype.me team,` : "Someone from the Overhype.me team";
}

export function buildSupportAccessRequestEmail(allowUrl: string, adminName: string | null, requestExpiresAt: Date): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Can we look at your Overhype.me account? — Overhype.me";
  const who = asker(adminName);
  const what = `${who} would like to see your account the way you see it, to help with a question or problem.`;
  const how = "If you allow it, they can look for the next 24 hours: your pages, your Overhypes and pictures, your Hypium and your membership. They can't change anything, post, buy, or see your password.";
  const answer = `Nothing happens unless you choose Allow on the page this link opens. This request ends on ${when(requestExpiresAt)}.`;
  const text = [
    "CAN WE LOOK AT YOUR ACCOUNT?",
    "",
    what,
    "",
    how,
    "",
    answer,
    allowUrl,
    "",
    "Didn't expect this? Ignore it. Nobody can look unless you allow it.",
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="${H1}">Can We Look At<br/>Your Account?</h1>
<p style="${P}">${escapeHtml(what)}</p>
<p style="${P}">${escapeHtml(how)}</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">${escapeHtml(answer)}</p>
${ctaButton(allowUrl, "See The Request")}
${linkFallback(allowUrl)}
${divider()}
<p style="${SMALL}">Didn't expect this? Ignore it. Nobody can look unless you allow&nbsp;it.</p>`;
  const html = buildEmailShell(body, "You&#39;re receiving this because the Overhype.me team asked to look at your account.");
  return { subject, text, html };
}

export function buildSupportAccessApprovedEmail(stopUrl: string, accessExpiresAt: Date): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "You allowed the Overhype.me team to look at your account";
  const what = `The Overhype.me team can look at your account, without changing anything, until ${when(accessExpiresAt)}.`;
  const stop = "Changed your mind? Stop it now. Anyone looking is taken out at once.";
  const text = [
    "YOU ALLOWED US TO LOOK AT YOUR ACCOUNT.",
    "",
    what,
    "",
    stop,
    stopUrl,
    "",
    "Didn't do this? Stop it now with the link above, then change your password.",
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="${H1}">You Allowed Us To<br/>Look At Your Account</h1>
<p style="${P}">${escapeHtml(what)}</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">${escapeHtml(stop)}</p>
${ctaButton(stopUrl, "Stop Access")}
${linkFallback(stopUrl)}
${divider()}
<p style="${SMALL}">Didn't do this? Stop it now with the button above, then change your&nbsp;password.</p>`;
  const html = buildEmailShell(body, "You&#39;re receiving this because you allowed the Overhype.me team to look at your account.");
  return { subject, text, html };
}
