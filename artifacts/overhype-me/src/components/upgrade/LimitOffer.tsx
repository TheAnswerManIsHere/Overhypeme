/**
 * @purpose The offer beside a daily limit Legendary raises (Phase 17, increment 5): the server's limit answer carries a code and the limit as data, the surface's plain line says what happened, and this adds what Legendary raises it to and a Go Legendary button opening the matching offer. It shows only when Legendary would raise the limit the member met, read from the answer's own limit, so a Legendary member who meets theirs is offered nothing.
 * @subsystem membership
 */
import { OVERHYPE_DAILY_SAVE_CAP_LEGENDARY, UPLOAD_DAILY_LIMIT_LEGENDARY } from "@workspace/api-zod";
import { readFailure } from "@/lib/failure-copy";
import type { UpgradeModalContext } from "./UnifiedUpgradeModal";
import { UpgradeOfferButton } from "./UpgradeOfferButton";

type LimitContext = Extract<UpgradeModalContext, "overhype-limit" | "upload-limit">;

/** Each limit Legendary raises: the answer's code, Legendary's limit, and the line that says so. */
const LIMITS: Readonly<Record<string, { context: LimitContext; legendary: number; line: string }>> = {
  daily_cap_reached: {
    context: "overhype-limit",
    legendary: OVERHYPE_DAILY_SAVE_CAP_LEGENDARY,
    line: `Legendary members can save up to ${OVERHYPE_DAILY_SAVE_CAP_LEGENDARY} Overhypes a day.`,
  },
  upload_limit_reached: {
    context: "upload-limit",
    legendary: UPLOAD_DAILY_LIMIT_LEGENDARY,
    line: `Legendary members can upload up to ${UPLOAD_DAILY_LIMIT_LEGENDARY} photos a day.`,
  },
};

/** The limit offer a failure earns: its code is a limit Legendary raises and the limit met is below Legendary's. */
export function limitOfferFor(failureOrError: unknown): { context: LimitContext; line: string } | null {
  const f = readFailure(failureOrError);
  const entry = f.code ? LIMITS[f.code] : undefined;
  const met = f.data?.["limit"];
  if (!entry || typeof met !== "number" || met >= entry.legendary) return null;
  return { context: entry.context, line: entry.line };
}

interface Props {
  /** The failed answer, a FailedRequest, or anything a catch holds. Renders nothing unless it is a limit Legendary raises. */
  failure: unknown;
  className?: string;
}

export function LimitOffer({ failure, className = "" }: Props) {
  const offer = limitOfferFor(failure);
  if (!offer) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${className}`} data-testid={`limit-offer-${offer.context}`}>
      <span className="text-muted-foreground">{offer.line}</span>
      <UpgradeOfferButton context={offer.context} testId="limit-offer-cta" />
    </div>
  );
}
