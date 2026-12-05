/**
 * @purpose The member sheet's History tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 3): every admin change to this member, newest first, paged — who, when and what changed — merged by the server from the audit trail and the domain histories that already record an admin's change with its actor. History starts when each increment shipped; nothing earlier is invented.
 * @subsystem accounts-auth
 */
import { useCallback } from "react";
import { PagedList, Section, TabRead, useTabRead, type TabProps } from "./sheetParts";
import { loadListPage, when, type MemberHistoryEntry } from "./memberSheetView";
import { changeLines, describeMemberHistory } from "./memberHistoryWords";

export function HistoryTab({ member }: TabProps) {
  // Read afresh each time the tab opens, so a change made on another tab is here.
  const read = useCallback((signal: AbortSignal) => loadListPage<MemberHistoryEntry>(member.id, "history", 0, signal), [member.id]);
  const history = useTabRead(read, "Couldn't load the history.");
  return (
    <Section title="Admin changes" testId="member-history">
      <TabRead state={history} loading="Loading the history">
        {(first) => (
          <PagedList<MemberHistoryEntry>
            memberId={member.id}
            list="history"
            first={first}
            empty="No admin has changed anything for this member since History began."
            testId="member-history-list"
            render={(e) => {
              const said = describeMemberHistory(e);
              const lines = changeLines(e.detail);
              return (
                <li key={e.id} className="px-2 py-2 space-y-0.5" data-testid="member-history-entry">
                  <div className="flex flex-wrap gap-x-3">
                    <span className="text-muted-foreground font-mono">{when(e.createdAt)}</span>
                    <span className="font-semibold">{said.title}</span>
                    <span className="text-muted-foreground">by {e.actorName ?? "an admin no longer here"}</span>
                  </div>
                  {/* An edit's detail is its field names; the lines below say them in full. */}
                  {said.detail && !(e.action === "member_edit" && lines.length > 0) && <p className="text-foreground">{said.detail}</p>}
                  {lines.length > 0 && (
                    <ul className="text-muted-foreground">
                      {lines.map((l) => <li key={l}>{l}</li>)}
                    </ul>
                  )}
                </li>
              );
            }}
          />
        )}
      </TabRead>
      <p className="text-xs text-muted-foreground">History began on 5 December 2026. Earlier admin changes appear only where they were already recorded: Legendary for Life grants, credit adjustments and handle replacements.</p>
    </Section>
  );
}
