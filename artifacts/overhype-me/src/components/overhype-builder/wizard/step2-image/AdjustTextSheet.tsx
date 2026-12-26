import { useMemo, useState } from "react";
import { DEFAULT_BOTTOM_Y, DEFAULT_TOP_Y, type AspectRatio, type OverhypeTextOptions } from "../../types";
import { FontSizeSlider } from "./sliders/FontSizeSlider";
import { SplitSlider } from "./sliders/SplitSlider";
import { VerticalPositionSlider } from "./sliders/VerticalPositionSlider";
import { captionFontSize, type CaptionLayout } from "@workspace/api-zod";
import { sliderRange } from "../../captionLayout";
import { cn } from "@/lib/utils";
import { getWords, intelligentSplit } from "./sliders/splitLogic";

interface Props {
  factText: string;
  defaultSplitIndex: number | null;
  splitIndex: number;
  onSplitChange: (next: number) => void;
  textOptions: OverhypeTextOptions;
  onTextOptionsChange: (next: OverhypeTextOptions) => void;
  /**
   * Where the preview is drawing the caption (`useCaptionLayout`), or null
   * before its face has loaded. The position sliders take their limits and
   * their percentages from it (#1260).
   */
  captionLayout: CaptionLayout | null;
  /** The screen's own subject: shown under a heading, with nothing to open. */
  alwaysOpen?: boolean;
  /** Where the words go is still being worked out: what places them is not there to be moved yet. */
  waiting?: boolean;
  /** Where the size control starts, when not at its usual 32. */
  smallestSize?: number;
  /** The picture's shape, which sets the caption's size until one is chosen. */
  aspectRatio: AspectRatio;
}

/**
 * Inline collapsible for the caption's layout controls, in this order (David,
 * 2026-11-25): split position, font size, top position, bottom position.
 * Previously a bottom-drawer; now lives inside the scrollable controls
 * panel so it can never obscure the locked preview above. On an AI Image the
 * screen is about these alone, so they are simply there (`alwaysOpen`).
 */
export function AdjustTextSheet({
  factText,
  defaultSplitIndex,
  splitIndex,
  onSplitChange,
  textOptions,
  onTextOptionsChange,
  captionLayout,
  aspectRatio,
  alwaysOpen = false,
  waiting = false,
  smallestSize,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);

  const words = useMemo(() => getWords(factText), [factText]);
  const fallbackSplit = useMemo(() => intelligentSplit(factText), [factText]);
  const effectiveSplit = splitIndex ?? defaultSplitIndex ?? fallbackSplit;

  // Each slider runs between the positions its block can really take: from
  // the picture's edge to the other block. With no layout yet (the caption
  // face still loading) the drawing still keeps the blocks inside the picture
  // and apart, whatever a slider says.
  const topBlock = captionLayout?.blocks.find((b) => b.role === "top");
  const bottomBlock = captionLayout?.blocks.find((b) => b.role === "bottom");
  const top = sliderRange(topBlock) ?? {
    min: 0, max: 100, value: textOptions.topY ?? DEFAULT_TOP_Y,
  };
  const bottom = sliderRange(bottomBlock) ?? {
    min: 0, max: 100, value: textOptions.bottomY ?? DEFAULT_BOTTOM_Y,
  };

  // The number and the thumb read the size the caption is drawn at, chosen or
  // not (#1271, #1380): the layout's, which draws a caption too tall for the
  // picture at the largest size that fits; before the face has loaded, the
  // size it will be drawn at. The track ends at that largest size (David, Q20).
  const fontSize = captionLayout?.fontSize ?? captionFontSize(textOptions, aspectRatio);

  const sliders = (
    <>
      <SplitSlider
        factText={factText}
        value={Math.min(Math.max(effectiveSplit, 1), Math.max(1, words.length - 1))}
        onChange={onSplitChange}
      />

      <div className={cn("space-y-5", waiting && "invisible")}>
      <FontSizeSlider
        value={fontSize}
        min={smallestSize}
        max={captionLayout?.largestFit}
        onChange={(n) => onTextOptionsChange({ ...textOptions, fontSize: n })}
      />

      <VerticalPositionSlider
        label="Top position"
        value={top.value}
        min={top.min}
        max={top.max}
        // The other block is recorded where it is drawn, so the range this
        // slider was given (measured against that block) stays true.
        onChange={(v) => onTextOptionsChange({ ...textOptions, topY: v, bottomY: bottomBlock?.yPct ?? textOptions.bottomY })}
      />

      <VerticalPositionSlider
        label="Bottom position"
        value={bottom.value}
        min={bottom.min}
        max={bottom.max}
        onChange={(v) => onTextOptionsChange({ ...textOptions, bottomY: v, topY: topBlock?.yPct ?? textOptions.topY })}
      />
      </div>
    </>
  );

  if (alwaysOpen) {
    return (
      <section className="space-y-5 pb-2" aria-labelledby="adjust-text-heading">
        <h2 id="adjust-text-heading" className="font-display text-lg uppercase tracking-wide">Adjust the text</h2>
        {sliders}
      </section>
    );
  }

  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        className="flex w-full items-center justify-between bg-white/5 px-4 py-3 text-left text-sm hover:bg-white/10 rounded-md"
        onClick={() => setIsOpen((v) => !v)}
        data-testid="adjust-text-trigger"
        aria-expanded={isOpen}
      >
        <span className="uppercase tracking-wider">Adjust the text</span>
        <span
          aria-hidden
          className={`text-muted-foreground transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        >
          ▾
        </span>
      </button>

      {isOpen && (
        <div className="space-y-5 border-t border-border px-4 pb-6 pt-4">
          {sliders}
        </div>
      )}
    </div>
  );
}
