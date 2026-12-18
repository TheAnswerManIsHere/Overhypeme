/**
 * After every worker has stopped (CI Phase 2a, Issue #1971): fold the capture
 * set's per-worker manifests into the one `manifest.jsonl` its readers use. A
 * run that took no shot leaves the directory as it was.
 */
import { mergeCaptureManifests } from "./capture/captureKit";

export default function globalTeardown(): void {
  mergeCaptureManifests();
}
