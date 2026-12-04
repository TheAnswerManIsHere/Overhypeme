import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * An in-progress status message with its spinner: "Uploading…", "Checking
 * your photo…", a button's "Saving…". Every status that reports work in
 * flight shows a spinner beside its text (docs/ai-context/async-ui-status.md);
 * scripts/check-async-status-spinner.mjs fails CI on one that does not.
 * The icon is decorative — the text already says what is happening.
 */
export function BusyLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
      <span>{children}</span>
    </span>
  );
}
