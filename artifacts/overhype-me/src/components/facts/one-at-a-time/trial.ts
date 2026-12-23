/**
 * @purpose PROTOTYPE (Issue #2202): whether the one-fact-at-a-time try-out is on. Only on the dev site, and only while the address carries oneFact=1; leaving that address restores ordinary scrolling at once. A published build never has it.
 * @subsystem public-site
 */
import { useSearch } from "wouter";

export function useOneFactTrial(): boolean {
  const search = useSearch();
  return import.meta.env.DEV && new URLSearchParams(search).get("oneFact") === "1";
}
