/**
 * @purpose The fact page's "See it drawn" block: each offered gag's approved example, shown to anyone, with an invitation to star in it.
 * @subsystem public-site
 */

import { Link } from "wouter";
import { Flame } from "lucide-react";
import type { OverhypeExample } from "@workspace/api-client-react";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { overhypePagePath } from "@/components/ai-picture/pictureApi";
import { MaskedExampleImage } from "@/components/facts/example-mask/MaskedExample";

/**
 * Launch Phase 7, increment 3, "Examples in public" (plan
 * PLAN_PHASE7_IMAGE_OFFERING.md §3): what each of the fact's gags looks like
 * drawn, so a visitor sees the joke before signing up. Only the male example,
 * the one every gag has and the one the Overhype page shows (plan
 * PLAN_PHASE7_OVERHYPES.md §3, §6). Each example is shown whole, never cropped
 * (#1351), and has no "use this" action: it is never a meme background. Its
 * one link opens the Overhype page on that gag (the page's `?gag=` contract),
 * which shows a signed-out or unverified visitor its sign-up and verify panels.
 *
 * Renders nothing for a fact with no examples.
 */
export function FactExamples({
  factId,
  examples,
  signedIn,
  name,
  pronouns,
  suppliedName = null,
}: {
  factId: number;
  examples: OverhypeExample[];
  signedIn: boolean;
  /** The visitor's name and pronouns, which each description is read in. */
  name: string;
  pronouns?: string;
  /** The name the visitor supplied, for the face cut-out's label (Issue #1733); null says "your". */
  suppliedName?: string | null;
}) {
  if (examples.length === 0) return null;
  const several = examples.length > 1;
  return (
    <section className="mb-8" aria-labelledby="fact-examples-heading" data-testid="fact-examples">
      <div className="mb-3">
        <h3 id="fact-examples-heading" className="text-2xl font-display uppercase tracking-wide">
          {several ? "See it drawn, " + examples.length + " ways" : "See it drawn"}
        </h3>
        <p className="text-sm text-muted-foreground" data-testid="fact-examples-invite">
          {signedIn
            ? "Put yourself, or your pet, in the picture."
            : "Star in it yourself: sign up free and your first Overhype is on us."}
        </p>
      </div>
      <div className={`grid grid-cols-1 items-start gap-4 ${several ? "sm:grid-cols-2" : ""}`}>
        {examples.map((ex) => (
          <figure
            key={ex.gagId}
            className="rounded-[16px] border border-white/10 bg-card p-3"
            data-testid="fact-example"
          >
            {/* The face cut-out a moderator placed (Issue #1733). The frame carries the rounding, so the cut-out is clipped with the picture. */}
            <MaskedExampleImage
              src={ex.imageUrl}
              faceMask={ex.faceMask}
              suppliedName={suppliedName}
              alt={ex.description ? "" : "An example of this fact drawn"}
              className="block h-auto w-full"
              wrapperClassName="overflow-hidden rounded-[10px]"
              loading="lazy"
              draggable={false}
              data-testid="fact-example-image"
            />
            <figcaption className="mt-3 space-y-3">
              {ex.description && (
                <p className="text-sm leading-snug" data-testid="fact-example-description">
                  <HighlightedFactText template={ex.description} name={name} pronouns={pronouns} />
                </p>
              )}
              <Link
                href={overhypePagePath(factId, { gagId: ex.gagId })}
                className="inline-flex items-center gap-2 text-sm font-display uppercase tracking-wider text-primary hover:underline"
                data-testid="fact-example-make"
              >
                <Flame className="h-4 w-4" />
                {signedIn ? "Make yours" : "Sign up for a free one"}
              </Link>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
