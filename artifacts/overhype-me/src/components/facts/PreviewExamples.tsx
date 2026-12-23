/**
 * @purpose What the Submit page's preview asks a member to check: a fact whose words change with the pronouns (verbs included) as three people read it, and one whose words don't as a single example with somebody else's name, saying nothing about grammar (walk item W30, Issue #1566).
 * @subsystem token-rendering
 */
import { HelpTip } from "@/components/help/HelpTip";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { wordsChangeWithPronouns } from "@/lib/render-fact";

const EXAMPLES: readonly { pronouns: string; name: string }[] = [
  { pronouns: "he/him", name: "David Franklin" },
  { pronouns: "she/her", name: "Raena Franklin" },
  { pronouns: "they/them", name: "Alex Franklin" },
];

/** The one example's person: somebody whose first name the member didn't write, so the swap shows. */
export function exampleNameFor(writtenText: string): string {
  const words = new Set(writtenText.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return (EXAMPLES.find((e) => !words.has(e.name.split(" ")[0]!.toLowerCase())) ?? EXAMPLES[0]!).name;
}

export function PreviewIntro({ template }: { template: string }) {
  return (
    <div>
      <h2 className="text-2xl font-bold text-foreground mb-2 flex items-center gap-2">Does this look right? <HelpTip passage="submitting-facts#what-does-preview-check" label="the preview" /></h2>
      <p className="text-muted-foreground text-lg leading-relaxed" data-testid="submit-preview-intro">
        {wordsChangeWithPronouns(template)
          ? "The system automatically adjusts grammar so the fact sounds natural for any person — regardless of their name or pronouns. Review the three examples below and make sure they all read correctly."
          : "This is your fact about somebody else. Make sure the right name was swapped."}
      </p>
    </div>
  );
}

/** `writtenText` is the wording as the member typed it. */
export function PreviewExamples({ template, writtenText }: { template: string; writtenText: string }) {
  const changes = wordsChangeWithPronouns(template);
  const examples = changes ? EXAMPLES : [{ pronouns: "they/them", name: exampleNameFor(writtenText) }];
  return (
    <div className="space-y-4">
      {examples.map((e) => (
        <div key={e.name} className="rounded-lg border border-border bg-background/60 p-5" data-testid="submit-preview-example">
          <div className="flex items-center gap-3 mb-3">
            {changes && (
              <span className="text-xs font-bold text-primary uppercase tracking-wider bg-primary/10 px-3 py-1 rounded-full">
                {e.pronouns}
              </span>
            )}
            <span className="text-sm text-muted-foreground">{e.name}</span>
          </div>
          <p className="text-xl font-medium text-foreground leading-snug">
            "<HighlightedFactText template={template} name={e.name} pronouns={e.pronouns} />"
          </p>
        </div>
      ))}
    </div>
  );
}
