/**
 * @purpose The member help side panel (launch Phase 13, increment 5): the help for the page on screen, opened by the page's help control or a tip's "Read more", never blocking the page under it. Loaded only when help is first opened.
 * @subsystem public-site
 */
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { MemberHelpView } from "./MemberHelpView";
import type { MemberHelpTarget } from "./MemberHelpContext";

export default function MemberHelpPanel({
  open,
  onOpenChange,
  target,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: MemberHelpTarget;
  onNavigate: (target: MemberHelpTarget) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto" data-testid="member-help-panel">
        <SheetHeader>
          <SheetTitle>Help</SheetTitle>
          <SheetDescription className="sr-only">Help for the page you are on.</SheetDescription>
        </SheetHeader>
        <div className="mt-4">
          <MemberHelpView
            surface="panel"
            page={target.page}
            section={target.section}
            onHelpNavigate={(page, section) => onNavigate({ page, section })}
            onLeave={() => onOpenChange(false)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
