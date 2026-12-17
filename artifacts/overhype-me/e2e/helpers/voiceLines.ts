/**
 * @purpose Matching a voice message in a browser test by any of its lines, since a rotating one shows a different line each time (Issue #1877).
 * @subsystem public-site
 */
/**
 * A voice message's text, matched the way the app shows it. A rotating message
 * (src/lib/voiceLines.ts) picks one of its lines each time it appears, so a
 * spec that pins one line fails whenever another is drawn (Issue #1877). This
 * matches any of the message's lines, with each `{hole}` standing for any text.
 */
import { VOICE, type VoiceKey } from "../../src/lib/voiceLines";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function anyLineOf(key: VoiceKey): RegExp {
  const lines = VOICE[key].lines.map((line) => line.split(/\{\w+\}/).map(escape).join(".+"));
  return new RegExp(`(?:${lines.join("|")})`);
}
