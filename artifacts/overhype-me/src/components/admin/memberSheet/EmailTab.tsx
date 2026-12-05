/**
 * @purpose The member sheet's Email and support tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 3): each email list's choice, with a switch that turns it off and saves at once (never on: an opt-in is the member's own act); every change to their choices, paged; whether their address is blocked and why (shown, not lifted: account mail still reaches a blocked address); and their contact requests, by the account and from their address while signed out, paged.
 * @subsystem accounts-auth
 */
import { useCallback } from "react";
import { EMAIL_LISTS, emailListCopy } from "@/lib/emailLists";
import { InstantSwitch, PagedList, Section, TabRead, useTabRead, type TabProps } from "./sheetParts";
import { loadEmail, memberAction, when, type MemberToolResult, type ContactRequest, type EmailChoiceChange } from "./memberSheetView";

/** Where a choice came from, in words. */
const CHOICE_SOURCE_WORDS: Record<string, string> = {
  signup: "at sign-up",
  profile: "on their Profile",
  unsubscribe_link: "by the email's unsubscribe link",
  mail_client_one_click: "by their mail app's unsubscribe button",
  complaint: "by a spam report",
  hard_bounce: "by a bounce",
  admin: "by an admin",
};

/** Each reason, and what it withholds: list email only for a bounce or a spam report (lib/emailChoices.ts, LIST_BLOCKING_REASONS). */
const BLOCK_WORDS: Record<string, string> = {
  hard_bounce: "Mail to it bounced: their mail provider says the address does not exist. List email (Fact of the Day, Product news) is not sent to it.",
  complaint: "They reported one of our emails as spam. List email (Fact of the Day, Product news) is not sent to it.",
  invite_block: "Someone at this address asked never to be sent an invite. Only invites are withheld; their list email is unaffected.",
};

const CATEGORY_WORDS: Record<string, string> = { account: "Account", billing: "Billing", bug: "Something broke", content: "Content", other: "Other" };

export function EmailTab({ member, onMember }: TabProps) {
  const read = useCallback((signal: AbortSignal) => loadEmail(member.id, signal), [member.id]);
  const email = useTabRead(read, "Couldn't load email and support.");

  return (
    <div className="space-y-3">
      <Section title="Email lists" testId="member-email-choices">
        <TabRead state={email} loading="Loading their email choices">
          {(e) => (
            <div className="space-y-2">
              {EMAIL_LISTS.map((list) => {
                const choice = e.choices.find((c) => c.topic === list.topic);
                const on = choice?.subscribed ?? false;
                const said = choice?.source ? `${on ? "On" : "Off"} ${CHOICE_SOURCE_WORDS[choice.source] ?? choice.source}${choice.changedAt ? `, ${when(choice.changedAt)}` : ""}.` : "Off: never chosen.";
                return (
                  <InstantSwitch
                    key={list.topic}
                    id={`member-choice-${list.topic}`}
                    label={list.name}
                    note={on ? `${said} You can switch it off; only they can switch it on.` : `${said} Only they can switch it on.`}
                    checked={on}
                    disabled={!on}
                    save={async (next) => {
                      if (next) throw new Error("Only they can switch it on.");
                      const { user } = await memberAction<MemberToolResult>(member.id, `email-choices/${list.topic}/off`);
                      onMember(user);
                      email.reload();
                    }}
                    testId={`member-choice-${list.topic}`}
                  />
                );
              })}
            </div>
          )}
        </TabRead>
      </Section>

      <Section title="Changes to their choices" testId="member-email-history">
        <TabRead state={email} loading="Loading the changes">
          {(e) => (
            <PagedList<EmailChoiceChange>
              memberId={member.id}
              list="choice-history"
              first={e.history}
              empty="No choice recorded yet."
              testId="member-choice-history"
              render={(h) => (
                <li key={h.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
                  <span className="text-muted-foreground font-mono">{when(h.createdAt)}</span>
                  <span className="font-semibold">{emailListCopy(h.topic)?.name ?? h.topic}</span>
                  <span>{h.subscribed ? "on" : "off"} {CHOICE_SOURCE_WORDS[h.source] ?? h.source}</span>
                </li>
              )}
            />
          )}
        </TabRead>
      </Section>

      <Section title="Is their address blocked?" testId="member-email-blocks">
        <TabRead state={email} loading="Checking their address">
          {(e) => (e.blocks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No. Our emails can reach {member.email ?? "them"}.</p>
          ) : (
            <div className="space-y-1">
              <ul className="text-sm space-y-1">
                {e.blocks.map((b) => (
                  <li key={b.reason} className="text-amber-600">{BLOCK_WORDS[b.reason] ?? b.reason} <span className="text-muted-foreground">Since {when(b.createdAt)}.</span></li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">Sign-in, verification and reset emails still reach a blocked address. A block is shown here, not lifted.</p>
            </div>
          ))}
        </TabRead>
      </Section>

      <Section title="Contact requests" testId="member-contact-requests">
        <TabRead state={email} loading="Loading their contact requests">
          {(e) => (
            <PagedList<ContactRequest>
              memberId={member.id}
              list="contact-requests"
              first={e.contactRequests}
              empty="No contact requests."
              testId="member-contact-list"
              render={(r) => (
                <li key={r.id} className="px-2 py-2 space-y-1">
                  <div className="flex flex-wrap gap-x-3">
                    <span className="text-muted-foreground font-mono">{when(r.createdAt)}</span>
                    <span className="font-semibold">{CATEGORY_WORDS[r.category] ?? r.category}</span>
                    {r.sameAddress && <span className="text-amber-600">same address, sent signed out</span>}
                  </div>
                  <p className="text-foreground whitespace-pre-wrap break-words">{r.message}</p>
                </li>
              )}
            />
          )}
        </TabRead>
        <p className="text-xs text-muted-foreground">Replies go from the support mailbox.</p>
      </Section>
    </div>
  );
}
