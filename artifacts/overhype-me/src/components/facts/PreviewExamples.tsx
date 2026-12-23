/**
 * @purpose What the Submit page's preview says it did to a member's fact, and shows for them to check, in words for somebody who barely reads (Issue #2190): the name we found swapped as a test for David Franklin, or for three people when other words change with the person; every swapped word marked; what they wrote above it; and, when no name was found, that instead. Read off the wording on show, so a restored draft and an Advanced edit are described as they are.
 * @subsystem token-rendering
 */
import type { ReactNode } from "react";
import { HelpTip } from "@/components/help/HelpTip";
import { renderFactSegments, wordsChangeWithPronouns } from "@/lib/render-fact";

const DAVID = { pronouns: "he/him", name: "David Franklin" };
const PEOPLE: readonly { pronouns: string; name: string }[] = [
  DAVID,
  { pronouns: "she/her", name: "Raena Franklin" },
  { pronouns: "they/them", name: "Alex Franklin" },
];

const segmentsFor = (template: string, person: typeof DAVID) =>
  renderFactSegments(template, person.name, person.pronouns, { markSwapped: true });

/** What the preview has to explain: whether the fact holds the name, and the other words it swaps, as David's example shows them. */
function swapsIn(template: string) {
  const segments = segmentsFor(template, DAVID);
  // An a/an that changed to suit the name is marked, but is no example to quote.
  const words = segments.filter((s) => s.isSwapped).map((s) => s.text.toLowerCase()).filter((w) => !/^an?$/.test(w));
  return { named: segments.some((s) => s.isName), changes: wordsChangeWithPronouns(template), words: [...new Set(words)] };
}

/** `words like "he" and "doesn't"`, or `the word "his"` when there is one. */
function wordsLike(words: string[]): string {
  const [first, second] = words;
  return second ? `words like "${first}" and "${second}"` : `the word "${first}"`;
}

/** A swapped word: told apart by weight and to a screen reader, not by colour alone. */
const Swapped = ({ children }: { children: ReactNode }) => <mark className="bg-transparent font-bold text-primary">{children}</mark>;
const Label = ({ children }: { children: ReactNode }) => <p className="text-sm font-bold uppercase tracking-wider text-muted-foreground">{children}</p>;
const Edit = () => <strong>Edit</strong>;

export function PreviewIntro({ template }: { template: string }) {
  const { named, changes, words } = swapsIn(template);
  return (
    <div data-testid="submit-preview-intro">
      <h2 className="text-2xl font-bold text-foreground mb-2 flex items-center gap-2">
        {changes ? "Did we swap the right words?" : named ? "Did we find the right name?" : "We didn't find a name"}{" "}
        <HelpTip passage="submitting-facts#what-does-preview-check" label="the preview" />
      </h2>
      <div className="space-y-3 text-foreground text-lg leading-relaxed">
        {named && <p>We found the name you wrote. As a test, we swapped it for {changes ? "three test names" : <Swapped>{DAVID.name}</Swapped>}.</p>}
        {changes && <p>{named ? "We also" : "As a test, we"} swapped {wordsLike(words)} to fit {named ? "each person" : "three different people"}.</p>}
        {named && <p>That's how your fact will work for ANY name.</p>}
        {!named && (changes
          ? <p>We didn't find a name. If you wrote one, press <Edit /> and check it.</p>
          : <p>So we can't swap in anybody else's. Press <Edit /> and put somebody's name in your fact.</p>)}
      </div>
    </div>
  );
}

/** `wrote` is the wording this preview was made from, or null when that is not certain. */
export function PreviewExamples({ template, wrote }: { template: string; wrote: string | null }) {
  const { named, changes } = swapsIn(template);
  const swapped = named || changes;
  return (
    <div className="space-y-4">
      {swapped && wrote?.trim() && (
        <div className="space-y-2 rounded-lg border border-dashed border-border p-5">
          <Label>You wrote</Label>
          <p className="text-lg text-muted-foreground leading-snug">"<span>{wrote.trim()}</span>"</p>
        </div>
      )}
      <Label>{changes ? <>We swapped the <span className="text-primary">orange words</span></> : named ? "We swapped the name" : "Your fact"}</Label>
      {(changes ? PEOPLE : [DAVID]).map((person) => (
        <div key={person.name} className="rounded-lg border border-border bg-background/60 p-5" data-testid="submit-preview-example">
          {changes && (
            <div className="flex items-center gap-3 mb-3">
              <span className="text-xs font-bold text-primary uppercase tracking-wider bg-primary/10 px-3 py-1 rounded-full">
                {person.pronouns}
              </span>
              <span className="text-sm text-muted-foreground">{person.name}</span>
            </div>
          )}
          <p className="text-xl font-medium text-foreground leading-snug">
            "{segmentsFor(template, person).map((s, i) => (s.isName || s.isSwapped ? <Swapped key={i}>{s.text}</Swapped> : <span key={i}>{s.text}</span>))}"
          </p>
        </div>
      ))}
      {swapped && (
        <p className="text-lg text-foreground leading-relaxed">
          {changes ? "Do all three sound right?" : <>Is <Swapped>{DAVID.name}</Swapped> in the right spot?</>} If not, press <Edit />.
        </p>
      )}
    </div>
  );
}
