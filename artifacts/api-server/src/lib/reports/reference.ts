/**
 * @purpose A report's reference as people read and quote it ("R-2F").
 * @subsystem community
 */
export function referenceFor(reportId: number): string {
  return `R-${reportId.toString(36).toUpperCase()}`;
}
