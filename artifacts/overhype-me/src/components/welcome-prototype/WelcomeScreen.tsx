/**
 * @purpose The welcome screen at the front door (Issue #1731): what a first-time visitor with no name meets in place of the Facts page, the shared welcome panel on a page of its own. "Hype me" saves the name and pronouns; "Just look around" skips it for this tab. Either way the Facts page then opens at its top (version 2).
 * @subsystem public-site
 */
import { usePersonName } from "@/hooks/use-person-name";
import { dismissIdentitySheet } from "@/hooks/use-identity-gate";
import { trackPersonaliseOnce } from "@/lib/analytics";
import { loginHrefHere } from "@/lib/safe-return-to";
import { FRONT_DOOR_IDS, WelcomePanel } from "./WelcomePanel";

export { WELCOME_LINES } from "./WelcomePanel";

/** The Facts page opens at its top, the first fact just below the filter, whichever way the visitor leaves. */
function toTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
}

export function WelcomeScreen() {
  const { setName, setPronouns } = usePersonName();
  return (
    <main className="min-h-[100svh] bg-background text-foreground">
      <WelcomePanel
        ids={FRONT_DOOR_IDS}
        signInHref={loginHrefHere()}
        onSave={(name, pronouns) => {
          setName(name);
          setPronouns(pronouns);
          trackPersonaliseOnce();
          toTop();
        }}
        onSkip={() => {
          dismissIdentitySheet();
          toTop();
        }}
      />
    </main>
  );
}
