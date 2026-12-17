/**
 * @purpose The one large view of a picture inside the site (Issue #1731, version 4; Phase 17, increment 4): a modal over the page, the whole picture, a large X and a Close button. A fact's hero picture and every content thumbnail whose tap opens it full size (My Photos, Recently deleted) use it; nothing opens a picture in a new tab.
 * @subsystem public-site
 */
import type { ReactNode } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";

// The dialog's own X, made big and plain to find (it is the content's last child).
const BIG_X = "[&>button:last-child]:flex [&>button:last-child]:items-center [&>button:last-child]:justify-center [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:right-3 [&>button:last-child]:top-3 [&>button:last-child]:bg-secondary [&>button:last-child]:text-foreground [&>button:last-child]:opacity-100 [&>button:last-child>svg]:h-6 [&>button:last-child>svg]:w-6";

export function PictureModal({ open, onOpenChange, title, description, src, alt = "", children, testId = "picture-modal" }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The heading over the picture, e.g. "Your photo". */
  title: string;
  /** Read to a screen reader: what the picture is. */
  description: string;
  /** The picture, drawn whole; or `children` for a picture drawn another way. */
  src?: string;
  alt?: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`w-[96vw] max-w-5xl p-3 pt-16 sm:p-5 sm:pt-16 gap-3 ${BIG_X}`} data-testid={testId}>
        <DialogTitle className="absolute left-4 top-5 font-display uppercase tracking-wide text-base">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <div className="w-full h-[min(72svh,900px)] rounded-xl overflow-hidden bg-black/40">
          {children ?? <img src={src} alt={alt} className="w-full h-full object-contain" />}
        </div>
        <DialogClose asChild>
          <Button variant="secondary" size="lg" className="w-full sm:w-auto sm:justify-self-end min-w-32" data-testid={`${testId}-close`}>Close</Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
