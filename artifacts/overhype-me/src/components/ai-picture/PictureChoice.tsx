import { useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Scroller } from "@/components/ui/Scroller";
import { rovingTabIndex } from "@/lib/rovingFocus";

/** One choice of a look or an outfit, in a radio group the arrow keys move through (`rovingKeys`). */
export function Choice({ picked, tabStop = picked, looksOnly = false, spot, testId, onPick, className, children }: {
  picked: boolean;
  /** Its group's one Tab stop, when that is not the picked one. */
  tabStop?: boolean;
  /** Pressing it does more than choose it, so the arrow keys only reach it. */
  looksOnly?: boolean;
  spot?: string;
  testId?: string;
  onPick: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      tabIndex={rovingTabIndex(tabStop)}
      onClick={onPick}
      data-arrows={looksOnly ? "look" : undefined}
      data-spot={spot}
      className={`overflow-hidden rounded-lg border-2 transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"} ${className}`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/** A choice shown as its picture over its name. One whose picture is missing, or cannot be shown, is still offered by name. */
export function PictureChoice({ picture, label, mark, className, ...choice }: Omit<Parameters<typeof Choice>[0], "children"> & { picture: string | null; label: string; mark?: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Choice {...choice} className={`relative flex shrink-0 flex-col sm:w-auto ${className}`}>
      {picture && picture !== failed && <img src={picture} alt="" loading="lazy" onError={() => setFailed(picture)} className="block aspect-[3/4] w-full object-cover" />}
      <span className="flex w-full flex-1 items-center justify-center px-1 py-2 text-center text-xs font-medium leading-tight">{label}</span>
      {mark}
    </Choice>
  );
}

/** A row of them, which slides sideways on a phone; shown again, the one picked before is in view in it. */
export function PictureRow(props: Omit<HTMLAttributes<HTMLElement>, "className">) {
  const row = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (picked && row.current) row.current.scrollLeft = picked.offsetLeft - row.current.offsetLeft;
  }, []);
  return <Scroller {...props} ref={row} axis="x" className="flex gap-2 pb-1 sm:grid sm:grid-cols-6" />;
}
