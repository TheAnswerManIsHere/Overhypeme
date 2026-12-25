/**
 * @purpose PROTOTYPE (Issue #2281; plan PLAN_VIRTUAL_OUTFITS.md): the wording that dresses an Overhype's star in the outfit sent as image 2, after the photo as image 1. Tried on both engines before it was built (the exploration on #2281).
 * @subsystem visual-pipeline
 */
/** An outfit as a picture's render controls keep it: everything drawing it needs, so a later change to the list changes no stored picture. */
export interface FrozenOutfit {
  id: string;
  /** The design's picture where the engine can fetch it: always sent second, after the star's photo. */
  imageUrl: string;
  lettering: boolean;
}

export function outfitInstruction(subject: string, wearer: "person" | "pet", lettering: boolean): string {
  const shown = wearer === "pet" ? "a pet costume on an empty animal-shaped stand" : "a costume on an empty mannequin";
  const fit = wearer === "pet" ? "remade to fit the animal's own body and pose, with its face and tail uncovered" : "fitted naturally to their own body and pose";
  return [
    `Image 1 is the photo of ${subject}. Image 2 shows ${shown}.`,
    `${subject} wears exactly that complete costume, with every piece, colour, pattern and fastening on the same side of the body as in image 2, ${fit}.`,
    `Take only the costume from image 2, not its ${wearer === "pet" ? "stand" : "mannequin"}, pose or background.`,
    `Ignore anything ${subject} is wearing in image 1.`,
    "Nobody else wears any part of the costume.",
    lettering ? "The lettering printed on the costume is part of it and stays exactly as in image 2." : "",
  ].filter(Boolean).join(" ");
}
