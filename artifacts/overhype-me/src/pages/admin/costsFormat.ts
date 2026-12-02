/**
 * @purpose Money formatting shared by the Costs page and its vendor section, so both show the same cents
 * @subsystem cost-ledger
 */

/** US dollars; an amount under a cent keeps four places so it is not shown as nothing. */
export function usd(n: number | null | undefined, digits = 2): string {
  if (n == null) return "—";
  const abs = Math.abs(n);
  const d = abs > 0 && abs < 0.01 ? 4 : digits;
  return `${n < 0 ? "−" : ""}$${abs.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
