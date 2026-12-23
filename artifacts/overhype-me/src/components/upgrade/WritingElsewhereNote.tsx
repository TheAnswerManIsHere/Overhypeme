/**
 * @purpose Said on a form that a purchase brought this tab to, when the words being written are in the tab they were started in: private writing never leaves its tab (docs/plans/PLAN_UPGRADE_RETURN.md, Q1: 1).
 * @subsystem membership
 */
import { useState } from "react";
import { writingIsElsewhere } from "@/lib/writing";

/** `ifClosed`: what to do if that tab is gone, where the page can say. */
export function WritingElsewhereNote({ ifClosed }: { ifClosed?: string }) {
  const [elsewhere] = useState(writingIsElsewhere);
  if (!elsewhere) return null;
  return (
    <p role="status" className="rounded-sm border border-primary/40 bg-primary/10 px-3 py-2 text-sm" data-testid="writing-elsewhere">
      What you were writing is in the tab you started in.{ifClosed ? ` ${ifClosed}` : ""}
    </p>
  );
}
