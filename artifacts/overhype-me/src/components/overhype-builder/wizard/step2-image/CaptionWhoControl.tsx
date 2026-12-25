/**
 * @purpose Whose name the Overhype's caption carries (launch Phase 6, increment 3; Q15: "just like with the Overhype"): Me, the account's own name and pronouns, or Someone Else, with the name the member gives, and their pronouns when the fact's words change with them. No photo and no permission tick: a friend's name needs no gate, and the picture is still the member's own photo or Overhype.
 * @subsystem studio
 */
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { PRONOUN_PRESETS } from "@/lib/pronouns";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";

export type CaptionWho = "me" | "someone";

/**
 * Whether a builder opens on Someone Else: the caption it restores (a draft,
 * or an AI Image) names someone other than the account. A caption
 * equal to the account's own, or none, opens on Me.
 */
export function initialCaptionWho(
  caption: { name?: string; pronouns?: string },
  me: { name: string; pronouns: string },
): CaptionWho {
  const name = caption.name?.trim() ?? "";
  const otherName = !!name && !!me.name && name !== me.name.trim();
  const otherPronouns = !!name && !!me.name && !!caption.pronouns && !!me.pronouns && caption.pronouns !== me.pronouns;
  return otherName || otherPronouns ? "someone" : "me";
}

export function CaptionWhoControl({
  who,
  onWho,
  friendName,
  onFriendName,
  friendPronouns,
  onFriendPronouns,
  asksPronouns,
}: {
  who: CaptionWho;
  onWho: (next: CaptionWho) => void;
  friendName: string;
  onFriendName: (next: string) => void;
  friendPronouns: string;
  onFriendPronouns: (next: string) => void;
  /** Whether the fact's words change with the pronouns. When they don't, the picker is hidden and the pronouns already given are kept. */
  asksPronouns: boolean;
}) {
  const nameField = useNameField(friendName, onFriendName);
  const someone = who === "someone";
  return (
    <section className="space-y-2" aria-labelledby="caption-who-label" data-testid="caption-who">
      <h2 id="caption-who-label" className="font-display text-xs font-bold uppercase tracking-widest text-muted-foreground">
        Who's this Overhype about?
      </h2>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" onKeyDown={rovingKeys} aria-labelledby="caption-who-label">
        {(["me", "someone"] as const).map((w) => (
          <button
            key={w}
            type="button"
            role="radio"
            aria-checked={who === w}
            tabIndex={rovingTabIndex(who === w)}
            onClick={() => onWho(w)}
            className={`rounded-md border px-4 py-2 text-sm font-medium ${who === w ? "border-primary bg-primary text-background" : "border-white/20"}`}
            data-testid={`caption-who-${w}`}
          >
            {w === "me" ? "Me" : "Someone Else"}
          </button>
        ))}
      </div>
      {someone && (
        <div className="space-y-1" data-testid="caption-someone">
          <p className="text-sm">{asksPronouns ? "What name and pronoun should we use?" : "What name should we use?"}</p>
          <div className="flex gap-2">
            <input
              {...nameField.inputProps}
              placeholder="Their name"
              aria-label="Their name"
              aria-describedby="caption-someone-hint"
              className="min-w-0 flex-1 rounded-md border border-white/20 bg-transparent px-3 py-2 text-sm"
              data-testid="caption-someone-name"
            />
            {asksPronouns && <select
              value={friendPronouns}
              onChange={(e) => onFriendPronouns(e.target.value)}
              aria-label="Their pronouns"
              className="rounded-md border border-white/20 bg-secondary px-2 py-2 text-sm"
              data-testid="caption-someone-pronouns"
            >
              {PRONOUN_PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>}
          </div>
          <NameFieldHint hint={nameField.hint} id="caption-someone-hint" />
          {!friendName.trim() && (
            <p className="text-xs text-muted-foreground" data-testid="caption-someone-needed">Give their name to make the Overhype.</p>
          )}
        </div>
      )}
    </section>
  );
}
