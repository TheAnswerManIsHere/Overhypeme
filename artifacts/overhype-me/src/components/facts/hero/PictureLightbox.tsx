import { PictureModal } from "@/components/ui/PictureModal";
import { MaskedExampleImage } from "../example-mask/MaskedExample";
import type { HeroPicture } from "./heroPictures";

/**
 * A fact's hero picture, large, in the one picture modal (Issue #1731,
 * version 4, David: "some type of large modal … easily closable with an
 * easy-to-find X or a Close button"). A gag example keeps its face cut-out
 * drawn on it: the picture is never shown without its oval.
 */
export function PictureLightbox({ picture, open, onOpenChange }: {
  picture: HeroPicture;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // A member's own AI Image opens its full representation: the larger one once maxed (Phase 17 plan 3, M7).
  const src = picture.source === "own" ? (picture.fullImageUrl ?? picture.imageUrl) : picture.imageUrl;
  if (!src) return null;
  return (
    <PictureModal open={open} onOpenChange={onOpenChange} title="The picture" description="The fact's picture, large." testId="picture-lightbox">
      {picture.source === "example"
        ? <MaskedExampleImage src={src} faceMask={picture.faceMask} alt="" fit="contain" className="w-full h-full object-contain" wrapperClassName="w-full h-full" />
        : <img src={src} alt="" className="w-full h-full object-contain" />}
    </PictureModal>
  );
}
