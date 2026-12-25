/** PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): the parts of an Overhype Reel's direction, each edited in words and each open to a new suggestion of its own. */
import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Scroller } from "@/components/ui/Scroller";
import {
  REEL_BEAT_NAMES, REEL_CHARACTERS_MAX, REEL_SECONDS_MAX, REEL_SECONDS_MIN, reelBeatSpans,
  type ReelBeat, type ReelCharacter, type ReelDirection, type ReelOutfitOption, type ReelPart, type ReelStar,
} from "@workspace/api-zod/reelDirection";
import { Choices, Field, PartHeading, Section, SuggestButton, type Suggesting } from "./fields";

type Set = (change: (d: ReelDirection) => ReelDirection) => void;

const BEAT_LINES = [
  "Where we are and what the star is about to do.",
  "The impossible thing happens, in front of us. It can build to something bigger.",
  "What it did to the world and everyone in it.",
];
const PACES = [{ value: "quick", label: "Quick" }, { value: "steady", label: "Steady" }, { value: "linger", label: "Linger" }] as const;

function OutfitPart({ d, set, star, outfits, s }: { d: ReelDirection; set: Set; star: ReelStar; outfits: ReelOutfitOption[]; s: Suggesting }) {
  const fits = star === "nonhuman_animal" ? "pet" : "person";
  const fitting = outfits.filter((o) => o.fits === fits);
  const picked = fitting.find((o) => o.id === d.outfit.id);
  const pick = (id: string | null) => set((x) => ({ ...x, outfit: { ...x.outfit, id } }));
  return (
    <Section title="Outfit" line="Pick one of our outfits, or describe one in your own words." testId="reel-outfit" part="Outfit">
      {picked ? (
        <div className="flex items-center gap-3">
          <img src={picked.imagePath} alt="" className="h-20 w-16 rounded-md object-cover" />
          <p className="text-sm text-foreground" data-testid="reel-outfit-picked">{picked.label}</p>
          <button type="button" onClick={() => pick(null)} className="min-h-[36px] rounded-sm px-2 text-sm text-primary hover:bg-primary/10">Use my own words instead</button>
        </div>
      ) : (
        <>
          <PartHeading part="outfit" what="the outfit" s={s}>In your own words</PartHeading>
          <Field label="What the star wears" hideLabel value={d.outfit.words} max={400} onChange={(words) => set((x) => ({ ...x, outfit: { id: null, words } }))} testId="reel-outfit-words" />
        </>
      )}
      <details>
        <summary className="cursor-pointer text-sm text-primary">Our outfits ({fitting.length})</summary>
        <div className="mt-3 space-y-3">
          {[...new Set(fitting.map((o) => o.group))].map((group) => (
            <div key={group} className="space-y-1">
              <h4 className="text-xs font-semibold text-muted-foreground">{group}</h4>
              <Scroller axis="x" className="flex gap-2 pb-1">
                {fitting.filter((o) => o.group === group).map((o) => (
                  <button
                    key={o.id} type="button" aria-pressed={o.id === picked?.id} onClick={() => pick(o.id)} data-testid={`reel-outfit-${o.id}`}
                    className={`flex w-24 shrink-0 flex-col overflow-hidden rounded-md border-2 ${o.id === picked?.id ? "border-primary" : "border-border"}`}
                  >
                    <img src={o.imagePath} alt="" loading="lazy" className="aspect-[3/4] w-full object-cover" />
                    <span className="px-1 py-1.5 text-xs leading-tight text-foreground">{o.label}</span>
                  </button>
                ))}
              </Scroller>
            </div>
          ))}
        </div>
      </details>
    </Section>
  );
}

function Characters({ list, onChange, beat }: { list: ReelCharacter[]; onChange: (l: ReelCharacter[]) => void; beat: string }) {
  const edit = (i: number, patch: Partial<ReelCharacter>) => onChange(list.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-3">
      {list.map((c, i) => (
        <div key={i} className="space-y-2 rounded-md border border-border p-3" data-testid="reel-character">
          <div className="flex items-end gap-2">
            <div className="flex-1"><Field label="Who (write STAR for the star)" value={c.who} max={120} onChange={(who) => edit(i, { who })} /></div>
            <button type="button" aria-label={`Remove ${c.who || "this character"} from ${beat}`} onClick={() => onChange(list.filter((_, k) => k !== i))} className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive">
              <Trash2 aria-hidden className="h-4 w-4" />
            </button>
          </div>
          <Field label="Does exactly what" value={c.does} max={800} rows={2} onChange={(does) => edit(i, { does })} />
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Says (leave empty for silence)" value={c.says} max={300} onChange={(says) => edit(i, { says })} />
            {c.says.trim() !== "" && <Field label="How it is said, accent included" value={c.voice} max={160} onChange={(voice) => edit(i, { voice })} />}
          </div>
        </div>
      ))}
      {list.length < REEL_CHARACTERS_MAX && (
        <button type="button" onClick={() => onChange([...list, { who: "", does: "", says: "", voice: "" }])} className="inline-flex min-h-[36px] items-center gap-1 rounded-sm px-2 text-sm text-primary hover:bg-primary/10">
          <Plus aria-hidden className="h-4 w-4" /> Add a person or animal
        </button>
      )}
    </div>
  );
}

/** The parts, as the jump links name them. */
export const DIRECTION_PARTS = ["Setup", "Outfit", "Turned up", "Beat 1", "Beat 2", "Beat 3", "Sound", "Length"] as const;

const seconds = (n: number) => `${n} ${n === 1 ? "second" : "seconds"}`;

export function DirectionEditor({ d, set, star, outfits, s }: { d: ReelDirection; set: Set; star: ReelStar; outfits: ReelOutfitOption[]; s: Suggesting }) {
  const spans = reelBeatSpans(d);
  const secondsId = useId();
  const setupField = (k: keyof ReelDirection["setup"]) => (v: string) => set((x) => ({ ...x, setup: { ...x.setup, [k]: v } }));
  const beat = (i: number, patch: Partial<ReelBeat>) => set((x) => ({ ...x, beats: x.beats.map((b, k) => (k === i ? { ...b, ...patch } : b)) }));
  return (
    <div className="space-y-5">
      <Section title="Setup" line="Where and when, in broad strokes." testId="reel-setup" part="Setup">
        <div className="flex justify-end"><SuggestButton part="setup" what="the setup" s={s} /></div>
        <Field label="Place" value={d.setup.place} max={400} rows={2} onChange={setupField("place")} testId="reel-place" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Time of day" value={d.setup.time} max={160} onChange={setupField("time")} />
          <Field label="Weather" value={d.setup.weather} max={160} onChange={setupField("weather")} />
        </div>
        <Field label="Look" value={d.setup.look} max={300} onChange={setupField("look")} />
        <Field label="Who else is there, animals included" value={d.setup.others} max={600} rows={2} onChange={setupField("others")} />
      </Section>

      <OutfitPart d={d} set={set} star={star} outfits={outfits} s={s} />

      <Section title="Turned up" line="What is bigger than life: the star's build, shockwaves, cracking ground." testId="reel-turned-up" part="Turned up">
        <div className="flex justify-end"><SuggestButton part="turnedUp" what="what is turned up" s={s} /></div>
        <Field label="What is bigger than life" hideLabel value={d.turnedUp} max={800} rows={3} onChange={(turnedUp) => set((x) => ({ ...x, turnedUp }))} testId="reel-turned-up-words" />
      </Section>

      {d.beats.map((b, i) => {
        const name = REEL_BEAT_NAMES[i]!;
        const part = (k: string) => `beat${i + 1}.${k}` as ReelPart;
        const long = spans[i]!.to - spans[i]!.from;
        return (
          <Section key={i} title={`${i + 1}. ${name}`} line={BEAT_LINES[i]} testId={`reel-beat-${i + 1}`} part={`Beat ${i + 1}`}>
            <PartHeading part={part("happens")} what={`what happens in ${name.toLowerCase()}`} s={s}>What happens</PartHeading>
            <Field label={`${name}: what happens`} hideLabel value={b.happens} max={1200} rows={4} onChange={(happens) => beat(i, { happens })} testId={`reel-happens-${i + 1}`} />
            <PartHeading part={part("characters")} what={`who does what in ${name.toLowerCase()}`} s={s}>Who does what</PartHeading>
            <Characters list={b.characters} beat={name.toLowerCase()} onChange={(characters) => beat(i, { characters })} />
            <PartHeading part={part("camera")} what={`the camera in ${name.toLowerCase()}`} s={s}>Camera</PartHeading>
            <Field label={`${name}: camera`} hideLabel value={b.camera} max={600} rows={2} onChange={(camera) => beat(i, { camera })} testId={`reel-camera-${i + 1}`} />
            {i > 0 && (
              <Choices
                label={`${name}: same shot or a cut`} value={b.cut ? "cut" : "same"} onChange={(v) => beat(i, { cut: v === "cut" })}
                options={[{ value: "same", label: "Continue the same shot" }, { value: "cut", label: "Cut to a new shot" }]}
              />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Choices label={`${name}: pace`} value={b.pace} options={PACES} onChange={(pace) => beat(i, { pace })} />
              <span className="text-sm text-muted-foreground" data-testid={`reel-beat-seconds-${i + 1}`}>About {seconds(long)}</span>
            </div>
          </Section>
        );
      })}

      <Section title="Sound" testId="reel-sound" part="Sound">
        <PartHeading part="effects" what="the sound effects" s={s}>Sound effects</PartHeading>
        <Field label="Sound effects" hideLabel value={d.sound.effects} max={800} rows={3} onChange={(effects) => set((x) => ({ ...x, sound: { ...x.sound, effects } }))} />
        <PartHeading part="music" what="the music" s={s}>Music</PartHeading>
        <Field label="Music" hideLabel value={d.sound.music} max={500} rows={2} onChange={(music) => set((x) => ({ ...x, sound: { ...x.sound, music } }))} />
      </Section>

      <Section title="Length and shape" line="The whole length. Each beat's pace decides its share." testId="reel-length" part="Length">
        <PartHeading part="timing" what="the length and pace" s={s}><label htmlFor={secondsId}>{seconds(d.seconds)}</label></PartHeading>
        <input
          id={secondsId} type="range" min={REEL_SECONDS_MIN} max={REEL_SECONDS_MAX} step={1} value={d.seconds} data-testid="reel-seconds"
          aria-valuetext={seconds(d.seconds)} className="w-full accent-primary" onChange={(e) => set((x) => ({ ...x, seconds: Number(e.target.value) }))}
        />
        <Choices label="Shape" value={d.shape} options={[{ value: "wide", label: "Wide" }, { value: "tall", label: "Tall" }]} onChange={(shape) => set((x) => ({ ...x, shape }))} />
      </Section>
    </div>
  );
}
