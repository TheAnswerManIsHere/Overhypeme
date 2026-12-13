import { beforeEach, describe, expect, it } from "vitest";
import { VOICE, fill, pickVoiceLine, resetVoiceMemory, type VoiceKey } from "./voiceLines";

const AT_STAKE = new Set(["error", "money", "deletion", "report"]);

describe("voice lines (Phase 17, increment 2)", () => {
  beforeEach(() => resetVoiceMemory());

  it("declares no at-stake message as rotating", () => {
    for (const [key, message] of Object.entries(VOICE)) {
      if (AT_STAKE.has(message.category)) expect({ key, rotating: message.rotating }).toEqual({ key, rotating: false });
    }
  });

  it("gives every rotating message at least two distinct lines", () => {
    for (const [key, message] of Object.entries(VOICE)) {
      if (!message.rotating) continue;
      expect({ key, distinct: new Set(message.lines).size >= 2 }).toEqual({ key, distinct: true });
    }
  });

  it("never shows the same line twice running for a key, across many appearances", () => {
    for (const key of Object.keys(VOICE) as VoiceKey[]) {
      if (!VOICE[key].rotating) continue;
      let previous = pickVoiceLine(key);
      for (let i = 0; i < 200; i += 1) {
        const next = pickVoiceLine(key);
        expect(next).not.toBe(previous);
        previous = next;
      }
    }
  });

  it("does not repeat even when the random source always answers the same", () => {
    const first = pickVoiceLine("notFound", undefined, () => 0);
    const second = pickVoiceLine("notFound", undefined, () => 0);
    expect(second).not.toBe(first);
    expect(pickVoiceLine("notFound", undefined, (n) => n - 1)).not.toBe(second);
  });

  it("reaches every line of a rotating message", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) seen.add(pickVoiceLine("linkCopied"));
    expect(seen).toEqual(new Set(VOICE.linkCopied.lines));
  });

  it("starts every Activity line with David's opening and every link-copied line with what happened", () => {
    for (const line of VOICE.activityEmpty.lines) expect(line.startsWith("No activity yet.")).toBe(true);
    for (const line of VOICE.linkCopied.lines) expect(line.startsWith("Link copied.")).toBe(true);
  });

  it("fills holes, and leaves a missing one visible", () => {
    expect(fill("There's no creator page at @{handle}.", { handle: "ace" })).toBe("There's no creator page at @ace.");
    expect(fill("{Noun} restored.", {})).toBe("{Noun} restored.");
  });

  it("returns a plain message's one line every time", () => {
    for (let i = 0; i < 5; i += 1) expect(pickVoiceLine("factsListDownSerious")).toBe(VOICE.factsListDownSerious.lines[0]);
  });
});
