/**
 * @purpose The names of the Activity pass's two running-state rows in `admin_config` (Phase 17 plan 1, increment 6c): its cutoff, set once at the release's first run, and its watermark. Alone so the settings registry can name them without loading the pass.
 * @subsystem community
 */
export const ACTIVITY_PASS_SINCE_KEY = "activity_pass_since";
export const ACTIVITY_PASS_SCANNED_TO_KEY = "activity_pass_scanned_to";

/**
 * A Hypium entry's occurrence identity: its statement line's kind and id (Phase 17 plan 1, increment 6c). Built
 * and read here only, so the feed's read-time enrichment (Issue #1921) cannot drift from the pass that writes it.
 */
export function creditEventKey(lineKind: string, lineId: number): string {
  return `credits:${lineKind}:${lineId}`;
}

/** The statement line id a Hypium entry's occurrence identity names, or null for any other entry. */
export function creditLineIdOfEventKey(eventKey: string | null): number | null {
  const m = /^credits:[a-z_]+:(\d+)$/.exec(eventKey ?? "");
  return m ? Number(m[1]) : null;
}
