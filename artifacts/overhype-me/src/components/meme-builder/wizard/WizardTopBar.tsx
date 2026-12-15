/**
 * @purpose The meme builder's top bar: "Report a Bug" and Close.
 * @subsystem public-site
 */
import { X } from "lucide-react";
import { ReportBugButton } from "@/components/feedback/ReportBugButton";

interface Props {
  onClose: () => void;
}

export function WizardTopBar({ onClose }: Props) {
  return (
    <div className="fixed inset-x-0 top-[var(--read-only-notice-h,0px)] z-10 bg-[#111]">
      <div className="flex items-center justify-end gap-1 h-12 px-3 pt-[env(safe-area-inset-top)]">
        {/* "Report a Bug" lives up here while the builder is open, so Sentry's
            floating button never sits over the action bar at the bottom
            (launch Phase 17, increment 7). */}
        <ReportBugButton
          className="flex items-center justify-center w-10 h-10 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition-colors"
          testId="wizard-report-bug"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close meme builder"
          className="flex items-center justify-center w-10 h-10 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}
