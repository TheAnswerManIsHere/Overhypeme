/**
 * @purpose The Hypium coin (Phase 17 plan 2, increment 1; PLAN_PHASE17_HYPIUM_PRICES.md, A4; Q52, David 2026-12-12): one six-sided coin stamped Hy, drawn three ways — `soft` corners for the balance (header chip, Profile card), `thick` on Pricing's Legendary card, a `stack` on packs and "Get more Hypium". The drawings are the 64×64 sources saved on Issue #1566. It always carries the text alternative "Hypium"; the amount beside it says "Hy" in text, so the coin never stands alone for a number's unit.
 * @subsystem membership
 */
import { useId } from "react";
import { HYPIUM } from "@/lib/creditWord";

export type HypiumCoinVariant = "soft" | "thick" | "stack";

const LETTERING = { fontFamily: "Oswald, sans-serif", fontWeight: 700, fill: "#1a0d06" } as const;

export function HypiumCoin({ variant, className }: { variant: HypiumCoinVariant; className?: string }) {
  // Several coins on one page each need their own gradient id.
  const g = `hy-coin-${useId().replace(/:/g, "")}`;
  const fill = `url(#${g})`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      role="img"
      aria-label={HYPIUM}
      className={className}
      data-testid={`hypium-coin-${variant}`}
    >
      <title>{HYPIUM}</title>
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb347" />
          <stop offset="1" stopColor="#ff5a1f" />
        </linearGradient>
      </defs>
      {variant === "soft" && (
        <>
          <polygon points="32.0,8.0 52.8,20.0 52.8,44.0 32.0,56.0 11.2,44.0 11.2,20.0" fill={fill} stroke={fill} strokeWidth="11" strokeLinejoin="round" />
          <text x="32" y="41.5" textAnchor="middle" fontSize="25" {...LETTERING}>Hy</text>
        </>
      )}
      {variant === "thick" && (
        <>
          <polygon points="32.0,7.5 55.8,21.2 55.8,48.8 32.0,62.5 8.2,48.8 8.2,21.2" fill="#a53a0c" stroke="#a53a0c" strokeWidth="2" strokeLinejoin="round" />
          <polygon points="32.0,2.0 55.8,15.8 55.8,43.2 32.0,57.0 8.2,43.2 8.2,15.7" fill={fill} stroke={fill} strokeWidth="2" strokeLinejoin="round" />
          <polygon points="32.0,8.5 50.2,19.0 50.2,40.0 32.0,50.5 13.8,40.0 13.8,19.0" fill="none" stroke="#7a2a08" strokeWidth="1.8" opacity=".55" />
          <text x="32" y="38.5" textAnchor="middle" fontSize="23" {...LETTERING}>Hy</text>
        </>
      )}
      {variant === "stack" && (
        <>
          <polygon points="59.0,53.0 45.5,62.8 18.5,62.8 5.0,53.0 18.5,43.2 45.5,43.2" fill="#8a2f08" />
          <polygon points="59.0,48.0 45.5,57.8 18.5,57.8 5.0,48.0 18.5,38.2 45.5,38.2" fill="#d9541a" />
          <polygon points="59.0,41.0 45.5,50.8 18.5,50.8 5.0,41.0 18.5,31.2 45.5,31.2" fill="#8a2f08" />
          <polygon points="59.0,36.0 45.5,45.8 18.5,45.8 5.0,36.0 18.5,26.2 45.5,26.2" fill="#e8651f" />
          <polygon points="59.0,29.0 45.5,38.8 18.5,38.8 5.0,29.0 18.5,19.2 45.5,19.2" fill="#8a2f08" />
          <polygon points="59.0,24.0 45.5,33.8 18.5,33.8 5.0,24.0 18.5,14.2 45.5,14.2" fill={fill} />
          <text x="32" y="30" textAnchor="middle" fontSize="16" transform="translate(0 6.3) scale(1 .78)" {...LETTERING}>Hy</text>
        </>
      )}
    </svg>
  );
}
