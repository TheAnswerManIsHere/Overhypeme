/**
 * @purpose Renders a personalized fact with the visitor's name in the brand colour, splitting from the template so a possessive name stays one segment.
 * @subsystem token-rendering
 */

import { renderFactSegments } from "@/lib/render-fact";

/**
 * Render a fact template with the personalized name in the brand colour.
 *
 * Works from the raw template via `renderFactSegments` — not by splitting the
 * already-rendered sentence on the bare name — so a `{NAME_POSSESSIVE}`
 * substitution ("James's") is highlighted as one whole name segment, `'s`
 * included. When no name is set (cold visitor) the "___" placeholder renders
 * unhighlighted, matching the plain-text fallback.
 */
export function HighlightedFactText({
  template,
  name,
  pronouns,
  nameIsFallback = false,
}: {
  template: string;
  name: string;
  pronouns?: string;
  /** The name is a stand-in such as "your pet": capitalised where it starts a sentence. */
  nameIsFallback?: boolean;
}) {
  return (
    <>
      {renderFactSegments(template, name, pronouns, { nameIsFallback }).map((seg, i) =>
        seg.isName && name
          ? <span key={i} className="text-primary">{seg.text}</span>
          : <span key={i}>{seg.text}</span>
      )}
    </>
  );
}
