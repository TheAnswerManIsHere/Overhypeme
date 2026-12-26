import { CAPTION_FONT_SIZE_MAX, CAPTION_FONT_SIZE_SLIDER_MIN } from "@workspace/api-zod";
import { Slider } from "@/components/ui/slider";

interface Props {
  /** The size the caption is drawn at. */
  value: number;
  /** The largest size the caption fits the picture at, up to 120 (#1380): the track ends here. */
  max?: number;
  /** Where the track starts: 32, or lower on an AI Image, whose caption can open smaller to come clear of what is in it. */
  min?: number;
  onChange: (value: number) => void;
}

/**
 * The caption's font size, 32 to 120 px: the shared bounds the save and render
 * endpoints accept too (Issue #1387). It sits in Adjust the text, second
 * after the split, because the size decides how many lines each half wraps to
 * and so how far the position sliders below it can move (David, 2026-11-25).
 * A caption too tall for the picture at 120 ends the track at the largest size
 * it fits at, and one drawn smaller than the size chosen sits its thumb there
 * (David, Q20, #1380), so the number is always the size drawn.
 */
export function FontSizeSlider({ value, max = CAPTION_FONT_SIZE_MAX, min = CAPTION_FONT_SIZE_SLIDER_MIN, onChange }: Props) {
  const top = Math.min(max, CAPTION_FONT_SIZE_MAX);
  // A caption too tall even at the track's floor has no size to choose: the whole track, disabled, its thumb at the
  // floor and the number the size drawn (a one-point track would put the thumb at calc(NaN%)).
  const stuck = top <= min;
  return (
    <div className="space-y-2" data-testid="font-size-control">
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Font size</span>
        <span className="text-xs tabular-nums text-muted-foreground">{value}px</span>
      </div>
      <Slider
        aria-label="Font size"
        value={[value]}
        min={min}
        max={stuck ? CAPTION_FONT_SIZE_MAX : top}
        disabled={stuck}
        step={1}
        onValueChange={(next) => {
          const n = next[0];
          if (typeof n === "number") onChange(Math.round(n));
        }}
      />
    </div>
  );
}
