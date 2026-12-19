/**
 * @purpose The bake-off's blind letters (prototype phase, #2046): the six samples, shuffled once for version 1 into A–F, fixed so every reload and device shows the same mapping. Builders are revealed in chat only after David scores them. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { SampleEntry } from "./types";

/** Shuffled once (2026-12-19) and fixed for version 1. */
export const LETTERS: ReadonlyArray<{ letter: string; id: string }> = [
  { letter: "A", id: "claude-vessel" },
  { letter: "B", id: "astra-hero" },
  { letter: "C", id: "astra-forge" },
  { letter: "D", id: "claude-hero" },
  { letter: "E", id: "astra-vessel" },
  { letter: "F", id: "claude-forge" },
];

const modules = import.meta.glob<{ default: SampleEntry }>("./samples/*/{hero,forge,vessel}.ts", { eager: true });
const byId = new Map(Object.values(modules).map((m) => [m.default.id, m.default] as const));

/** Every letter whose sample is present. */
export const ROSTER: ReadonlyArray<{ letter: string; entry: SampleEntry }> = LETTERS.flatMap(({ letter, id }) => {
  const entry = byId.get(id);
  return entry ? [{ letter, entry }] : [];
});
