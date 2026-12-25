/**
 * @purpose The words of Profile's "Complete your identity" card, which name only what the member hasn't given yet: a photo, a name, or both (walk item W6, Issue #1566). The card itself shows only while something is missing.
 * @subsystem accounts-auth
 */
export interface MissingIdentity {
  photo: boolean;
  name: boolean;
}

export function identityPromptHeading(missing: MissingIdentity): string {
  return missing.photo ? "Your face is the Overhype" : "Your name goes in the facts";
}

export function IdentityPromptLine({ missing }: { missing: MissingIdentity }) {
  const name = <strong className="text-foreground">name</strong>;
  const photo = <strong className="text-foreground">photo of you</strong>;
  if (!missing.photo) return <>Add your {name}, so facts, AI Images and Overhypes can be about you. Free for everyone.</>;
  return <>Add {missing.name && <>your {name} and </>}a {photo} — your photo becomes your picture and stars in your AI Images and Overhypes. Free for everyone.</>;
}
