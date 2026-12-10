import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { MaskedExampleImage } from "../example-mask/MaskedExample";
import type { HeroPicture } from "./heroPictures";

// The dialog's own X, made big and plain to find (it is the content's last child).
const BIG_X = "[&>button:last-child]:flex [&>button:last-child]:items-center [&>button:last-child]:justify-center [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:right-3 [&>button:last-child]:top-3 [&>button:last-child]:bg-secondary [&>button:last-child]:text-foreground [&>button:last-child]:opacity-100 [&>button:last-child>svg]:h-6 [&>button:last-child>svg]:w-6";

/**
 * A fact's hero picture, large, in a modal over its page (Issue #1731,
 * version 4, David: "some type of large modal … easily closable with an
 * easy-to-find X or a Close button"). A gag example keeps its face cut-out
 * drawn on it: the picture is never shown without its oval.
 */
export function PictureLightbox({ picture, open, onOpenChange }: {
  picture: HeroPicture;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const src = picture.imageUrl;
  if (!src) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`w-[96vw] max-w-5xl p-3 pt-16 sm:p-5 sm:pt-16 gap-3 ${BIG_X}`} data-testid="picture-lightbox">
        <DialogTitle className="absolute left-4 top-5 font-display uppercase tracking-wide text-base">The picture</DialogTitle>
        <DialogDescription className="sr-only">The fact's picture, large.</DialogDescription>
        <div className="w-full h-[min(72svh,900px)] rounded-xl overflow-hidden bg-black/40">
          {picture.source === "example"
            ? <MaskedExampleImage src={src} faceMask={picture.faceMask} alt="" fit="contain" className="w-full h-full object-contain" wrapperClassName="w-full h-full" />
            : <img src={src} alt="" className="w-full h-full object-contain" />}
        </div>
        <DialogClose asChild>
          <Button variant="secondary" size="lg" className="w-full sm:w-auto sm:justify-self-end min-w-32" data-testid="picture-lightbox-close">Close</Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
