/**
 * @purpose The looks and outfits a new member has not tried, under Share on an Overhype their free Hy made (docs/plans/PLAN_FREE_TASTE.md, Issue #2429; David, 2026-12-26: "Users won't know to scroll"). What is in it is the server's answer. Pressing one, or Go Legendary, opens the one offer. It sits among the page's main buttons, so it is measured with them, and on a small screen it gives up its words before the picture gives up room.
 * @subsystem membership
 */
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Scroller } from "@/components/ui/Scroller";
import { lookPreviewUrl } from "@/components/ai-picture/pictureApi";
import { lookOfferHeadline, outfitOfferHeadline, UnifiedUpgradeModal, type UpgradeModalContext } from "@/components/upgrade/UnifiedUpgradeModal";
import type { FreeTaste } from "@/lib/fetchOverhype";
import { sizedPictureUrl } from "@/lib/pictureSize";

interface Tried { id: string; label: string; picture: string | null; offer: { context: UpgradeModalContext; headline: string } }

/** Two looks, then an outfit, and so on: both kinds are in view at once. */
function mixed({ looks, outfits }: FreeTaste): Tried[] {
  const those: Tried[] = looks.map((l) => ({
    id: `look:${l.id}`, label: l.label, picture: sizedPictureUrl(lookPreviewUrl(l.previewImagePath), "tile"), offer: { context: "look-ai-image", headline: lookOfferHeadline(l.label) },
  }));
  outfits.forEach((o, i) => those.splice(Math.min(i * 3 + 2, those.length), 0, {
    id: `outfit:${o.id}`, label: o.label, picture: o.imagePath, offer: { context: "outfit-ai-image", headline: outfitOfferHeadline(o.label) },
  }));
  return those;
}

export function FreeTasteRow({ taste }: { taste: FreeTaste }) {
  const [offer, setOffer] = useState<Tried["offer"] | null>(null);
  const [open, setOpen] = useState(false);
  const show = (next: Tried["offer"] | null) => { setOffer(next); setOpen(true); };
  return (
    <section className="free-taste rounded-md border border-white/15 p-2 md:p-3" aria-label="Keep every look and outfit" data-testid="overhype-free-taste">
      <p className="free-taste-words text-sm font-semibold">Loved it? Keep every look and outfit.</p>
      <Scroller axis="x" className="flex gap-2" frame="min-w-0 flex-1">
        {mixed(taste).map((t) => (
          <button key={t.id} type="button" onClick={() => show(t.offer)} className="free-taste-one">
            {t.picture && <img src={t.picture} alt="" loading="lazy" />}
            <span className="[@media(max-height:600px)]:sr-only">{t.label}</span>
          </button>
        ))}
      </Scroller>
      <Button type="button" variant="outlinePrimary" size="sm" className="shrink-0" onClick={() => show(null)} data-testid="overhype-free-taste-legendary">Go Legendary</Button>
      <UnifiedUpgradeModal open={open} onClose={() => setOpen(false)} context={offer?.context ?? "look-ai-image"} headline={offer?.headline} />
    </section>
  );
}
