/**
 * The big red "EXAMPLE" across a look's sample (plan PLAN_OVERHYPE_GUIDANCE.md;
 * David, UAT T3 of PR #1446: "a big red 'EXAMPLE' watermark over the image going
 * diagonally from the lower left to upper right"). Drawn over the sample, never
 * into it: the sample file is unchanged, and no member's picture ever carries it.
 *
 * An SVG sized to the image's own proportions, so the word runs corner to
 * corner along the rising diagonal at any size and stays undistorted: its
 * angle is the diagonal's, and `textLength` holds it to most of the diagonal's
 * length whatever the font's metrics.
 */
interface Props {
  /** The sample's natural size; a square is assumed until the image has loaded. */
  width: number;
  height: number;
}

/** The angle, in degrees, of the diagonal rising from the lower left to the upper right: negative in SVG's downward y. */
export function risingDiagonalDegrees(width: number, height: number): number {
  return -(Math.atan2(height, width) * 180) / Math.PI;
}

export function ExampleMark({ width, height }: Props) {
  const w = width > 0 ? width : 100;
  const h = height > 0 ? height : 100;
  const diagonal = Math.hypot(w, h);
  const angle = risingDiagonalDegrees(w, h);
  const size = diagonal * 0.17;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden
      data-testid="ai-picture-example-mark"
      data-angle={angle.toFixed(1)}
    >
      <text
        x={w / 2}
        y={h / 2}
        textAnchor="middle"
        dominantBaseline="central"
        transform={`rotate(${angle} ${w / 2} ${h / 2})`}
        textLength={diagonal * 0.78}
        lengthAdjust="spacingAndGlyphs"
        fontSize={size}
        fontWeight={700}
        className="font-display"
        fill="hsl(var(--destructive))"
        fillOpacity={0.72}
        stroke="rgba(0,0,0,0.55)"
        strokeWidth={size * 0.05}
        paintOrder="stroke"
      >
        EXAMPLE
      </text>
    </svg>
  );
}
