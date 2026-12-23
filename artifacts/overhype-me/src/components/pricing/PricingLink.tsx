/**
 * @purpose Every link into Pricing from inside the app: it carries the page the member is on (`lib/pricingRoute.ts`), read again as it is pressed, since a page can change its own address without this link being drawn again.
 * @subsystem membership
 */
import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { leaveWithWork, noteSpot } from "@/lib/leavingWork";
import { pricingHrefHere } from "@/lib/pricingRoute";

interface Props extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  /** Land on the Hypium pack. */
  pack?: boolean;
  /** The part of the page this link is in, by its `data-spot`: what a member coming back is shown. */
  spot?: string;
}

/** Go to Pricing from a button or a handler. */
export function useGoToPricing(): (opts?: { pack?: boolean; spot?: string }) => void {
  const [, setLocation] = useLocation();
  return (opts) => leaveWithWork(() => {
    if (opts?.spot) noteSpot(opts.spot);
    setLocation(pricingHrefHere(opts));
  });
}

export function PricingLink({ pack, spot, onClick, ...rest }: Props) {
  const go = useGoToPricing();
  // Drawn again when the router's address changes, so opening it in a new tab carries this page too.
  useLocation();
  useSearch();
  const press = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    e.preventDefault();
    go({ pack, spot });
  };
  return <Link {...rest} href={pricingHrefHere({ pack })} onClick={press} />;
}
