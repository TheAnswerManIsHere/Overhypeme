/**
 * @purpose The copyright restoration run (launch Phase 9, increment 3), every fifteen minutes: restores the material of every accepted counter-notice whose window (10 business days after receipt) has opened, unless a court action was reported, and alerts while one is still unrestored past its 14th business day. A recurring task, so a restart never loses a scheduled restoration, and one that stops running reads as overdue on Operations.
 * @subsystem community
 *
 * Safe on several instances: each restoration re-checks its counter-notice
 * under that row's lock, and the second run finds it restored.
 */
export { runCopyrightRestorations } from "../lib/reports/copyright";
