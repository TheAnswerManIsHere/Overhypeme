/**
 * @purpose The draft rule for Profile's text fields (plan PLAN_PROFILE_REDESIGN.md, Editing model): a field's draft belongs to the field. It starts as the saved value and changes only when the person types or when that field's own save is confirmed, so a re-read of the profile for any other reason (a photo, a switch, a password, a sign-in method) never overwrites typing, and a clean field always shows the newest saved value. Pure functions over a map of drafts, so the rule is tested apart from any component.
 * @subsystem accounts-auth
 */

/** Only fields the person has typed in have a draft; every other field shows its saved value. */
export type Drafts<K extends string> = Partial<Record<K, string>>;

/** What the server will store for a field's text, so a save is recognised once it is confirmed (each card supplies its own, from the shared rules). */
export type Normalise<K extends string> = (key: K, value: string) => string;

const asIs = <K extends string>(_key: K, value: string) => value;

/** What the field shows: its draft, or the saved value when it has none. */
export function shown<K extends string>(drafts: Drafts<K>, saved: Record<K, string>, key: K): string {
  return drafts[key] ?? saved[key];
}

/**
 * The person typed. Typing the saved value back exactly drops the draft, so
 * the field is clean again and a later re-read shows whatever is newest —
 * except while this field's own save is in flight: the saved value it would
 * compare with is about to be replaced, so the typing is kept as a draft and
 * `settle` decides once the save has finished.
 */
export function typed<K extends string>(
  drafts: Drafts<K>,
  saved: Record<K, string>,
  key: K,
  value: string,
  pending = false,
): Drafts<K> {
  const next = { ...drafts };
  if (value === saved[key] && !pending) delete next[key];
  else next[key] = value;
  return next;
}

/** The fields whose draft differs from what is saved: what a Save would send, and what enables it. */
export function changed<K extends string>(
  drafts: Drafts<K>,
  saved: Record<K, string>,
  normalise: Normalise<K> = asIs,
): K[] {
  return (Object.keys(drafts) as K[]).filter((k) => drafts[k] !== undefined && normalise(k, drafts[k]!) !== saved[k]);
}

/**
 * A save finished, successfully or not; `nowSaved` is what the server holds
 * afterwards (unchanged after a failure). For each field the save sent:
 * - its draft is dropped when the field still holds exactly what was sent and
 *   the saved value now confirms it;
 * - its draft is also dropped when it now equals the saved value exactly
 *   (typed back to it while the save was in flight), so a clean field shows
 *   the newest saved value again;
 * - anything else stays as typed and unsaved: typing after the request began,
 *   a re-read that has not landed. Fields the save did not send are untouched.
 */
export function settle<K extends string>(
  drafts: Drafts<K>,
  sent: Drafts<K>,
  nowSaved: Record<K, string>,
  normalise: Normalise<K> = asIs,
): Drafts<K> {
  const next = { ...drafts };
  for (const key of Object.keys(sent) as K[]) {
    const value = sent[key];
    const draft = next[key];
    if (value === undefined || draft === undefined) continue;
    const confirmed = draft === value && normalise(key, value) === nowSaved[key];
    if (confirmed || draft === nowSaved[key]) delete next[key];
  }
  return next;
}

/**
 * While a save is in flight: the fields it sent whose draft no longer holds
 * exactly what was sent. That typing is newer than the request, which is about
 * to store the sent value instead, so the unit is unsaved for the leave
 * question even when `changed` (comparing with the old saved value) sees
 * nothing (PR #1584 round 4).
 */
export function movedOffSent<K extends string>(drafts: Drafts<K>, sent: Drafts<K>): K[] {
  return (Object.keys(sent) as K[]).filter((k) => drafts[k] !== undefined && drafts[k] !== sent[k]);
}
