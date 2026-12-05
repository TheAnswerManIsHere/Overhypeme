/**
 * @purpose The social copy a fact share carries: the fact as rendered for the recipient, wrapped in one sentence. Its input is the rendered sentence, never the stored template (Issue #1526).
 * @subsystem studio
 */

/**
 * The text a fact's share dialog hands to native share, X, WhatsApp and
 * Telegram. `renderedFact` is the fact already rendered with the recipient's
 * name and pronouns; undefined when there is none, so the dialog falls back to
 * its generic sentence.
 */
export function factShareText(renderedFact: string | null | undefined): string | undefined {
  return renderedFact ? `Did you know this? "${renderedFact}" — see your version on Overhype.me →` : undefined;
}
