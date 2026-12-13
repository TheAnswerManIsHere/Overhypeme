/**
 * @purpose Renders one appearance of a voice-library message (Phase 17, increment 2): the line is picked when the component mounts and kept for as long as it stays, so a rotating message reads differently on each visit but never changes under the reader.
 * @subsystem frontend-shell
 */
import { useVoiceLine, type VoiceKey } from "@/lib/voiceLines";

export function VoiceLine({ k, values }: { k: VoiceKey; values?: Readonly<Record<string, string>> }) {
  return <>{useVoiceLine(k, values)}</>;
}
