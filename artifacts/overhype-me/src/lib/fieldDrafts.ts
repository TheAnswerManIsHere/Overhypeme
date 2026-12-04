/**
 * @purpose The draft rule for Profile's text fields (plan PLAN_PROFILE_REDESIGN.md, Editing model): a field's draft belongs to the field. It starts as the saved value and changes only when the person types or when that field's own save is confirmed, so a re-read of the profile for any other reason (a photo, a switch, a password, a sign-in method) never overwrites typing, and a clean field always shows the newest saved value. Pure functions over a map of drafts, so the rule is tested apart from any component.
 * @subsystem accounts-auth
 */

/** Only fields the person has typed in have a draft; every other field shows its saved value. */
export type Drafts<K extends string> = Partial<Record<K, string>>;

/** How a field's text compares with what the server keeps (names are kept trimmed). */
export type Normalise<K extends string> = (key: K, value: string) => string;

const asIs = <K extends string>(_key: K, value: string) => value;

/** What the field shows: its draft, or the saved value when it has none. */
export function shown<K extends string>(drafts: Drafts<K>, saved: Record<K, string>, key: K): string {
  return drafts[key] ?? saved[key];
}

/**
 * The person typed. Typing the saved value back exactly drops the draft, so
 * the field is clean again and a later re-read shows whatever is newest.
 */
export function typed<K extends string>(drafts: Drafts<K>, saved: Record<K, string>, key: K, value: string): Drafts<K> {
  const next = { ...drafts };
  if (value === saved[key]) delete next[key];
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
 * A save came back. A field's draft is dropped only when the field still holds
 * exactly what was sent and the saved value now confirms it: typing after the
 * request began stays as typed and unsaved, and so does a field the save held
 * back or a re-read that has not landed.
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
    if (value === undefined || next[key] !== value) continue;
    if (normalise(key, value) === nowSaved[key]) delete next[key];
  }
  return next;
}
