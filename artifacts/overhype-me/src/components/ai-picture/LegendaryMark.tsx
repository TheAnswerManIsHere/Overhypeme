import { Crown } from "lucide-react";

/** The words on everything only a member's free AI Image may use (Issue #2429): their taste of Legendary. */
const FREE_THIS_TIME = "Free this time";

/** On a look or an outfit's picture: it comes with Legendary. */
export function LegendaryMark() {
  return (
    <>
      <span className="sr-only">, comes with Legendary</span>
      <Crown aria-hidden className="absolute right-1 top-1 h-5 w-5 rounded-full bg-black/75 p-1 text-[#ff6b35]" />
    </>
  );
}

export function FreeThisTime({ className = "" }: { className?: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-full bg-[#ff6b35] px-1.5 py-0.5 text-[10px] font-bold leading-tight text-black ${className}`}>{FREE_THIS_TIME}</span>;
}
