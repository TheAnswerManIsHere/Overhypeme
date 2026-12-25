/**
 * @purpose "Max it"'s two settings (launch Phase 17, plan 3, increment 3): how many times wider and taller a maxed AI Image is, and the allowance. Here, beside the daily limits, so the server enforces exactly what Pricing, the offers and help say. David picks the factor from the factor comparison (Q96) and the allowance from the measured fallback rate (Q97); these are the recommendations he was given until he answers.
 */

/** How many times wider and taller a maxed picture is. */
export const MAX_IT_FACTOR = 3;

/** How many pictures a member may max in each period: a day, or their membership month. */
export const MAX_IT_ALLOWANCE: { readonly per: "day" | "month"; readonly count: number } = { per: "month", count: 20 };

/** The allowance in words: "20 a month". */
export function maxItAllowanceWords(): string {
  return `${MAX_IT_ALLOWANCE.count} a ${MAX_IT_ALLOWANCE.per}`;
}

/** The factor in words: "three times". */
export function maxItFactorWords(): string {
  const words: Record<number, string> = { 2: "twice", 3: "three times", 4: "four times" };
  return words[MAX_IT_FACTOR] ?? `${MAX_IT_FACTOR} times`;
}
