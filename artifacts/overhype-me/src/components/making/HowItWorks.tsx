/**
 * @purpose "How it works", the first thing on the one builder's first screen, whichever picture source is chosen (docs/plans/PLAN_ONE_BUILDER.md, PI-22 and PI-23): the three steps, with the AI price the server gives this member, and on the AI Image choice where one is kept and how long it usually takes.
 * @subsystem studio
 */
import type { ReactNode } from "react";
import { typicalWords } from "@/components/ai-picture/show/pacing";
import { hy } from "@/lib/creditWord";

/** The first step, priced from the same two answers as the choice under it (`PictureSource`), so the two never disagree. */
function pick(drawable: boolean, firstIsFree: boolean): string {
  if (!drawable) return "Use your own photo (free).";
  return firstIsFree
    ? "AI draws this fact with your free AI Image, or use your own photo (free)."
    : `AI draws this fact for you (${hy(1)}), or use your own photo (free).`;
}

interface Props {
  /** Whether AI can draw this fact. */
  drawable?: boolean;
  /** This member's next AI Image is free, once the server has said so. */
  firstIsFree: boolean;
  /** On the AI Image choice: how long one usually takes, where that has been measured (PLAN_OVERHYPE_GUIDANCE.md, Q7: 2). */
  aiImage?: { typicalMs: number | null };
}

export function HowItWorks({ drawable = true, firstIsFree, aiImage }: Props) {
  return (
    <section className="space-y-2 rounded-md border border-white/10 bg-white/5 p-4 text-sm" aria-labelledby="how-it-works-label" data-testid="how-it-works">
      <h2 id="how-it-works-label" className="font-display text-lg uppercase tracking-wide">How it works</h2>
      <ol className="list-decimal space-y-1 pl-5">
        <Step name="Pick your picture"><span data-testid="how-it-works-pick">{pick(drawable, firstIsFree)}</span></Step>
        <Step name="Add the words">The fact goes on your picture, and you can adjust how it looks.</Step>
        <Step name="Share it">Save your Overhype, and share it when it's public.</Step>
      </ol>
      {aiImage && (
        <p className="text-muted-foreground">
          {aiImage.typicalMs !== null && <span data-testid="how-it-works-time">An AI Image usually takes {typicalWords(aiImage.typicalMs)}. </span>}
          {aiImage.typicalMs !== null ? "It's" : "Your AI Image is"} kept in your Library, private to you.
        </p>
      )}
    </section>
  );
}

function Step({ name, children }: { name: string; children: ReactNode }) {
  return <li><strong>{name}:</strong> {children}</li>;
}
