/**
 * @purpose An emailed link's one-use token while its page is left for Pricing or a sign-in (docs/plans/PLAN_UPGRADE_RETURN.md): a credential, so it is in no draft and no address, only held on its own in this tab, from leaving the page for Pricing until the page is left any other way.
 * @subsystem accounts-auth
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useWriter } from "@/hooks/use-writer";
import { registerWork } from "@/lib/leavingWork";
import { writingAdapter } from "@/lib/writing";

/** The link's own token, else the held one; undefined until the account is known, null when there is none. */
export function useHeldLinkToken(what: string, fromLink: string | null): string | null | undefined {
  const { isLoading } = useAuth();
  const userId = useWriter();
  const [token, setToken] = useState<string | null | undefined>(fromLink || undefined);
  const adapter = useMemo(() => writingAdapter<string>({ form: `link.${what}`, userId, store: "tab", keepReplaced: false }), [what, userId]);
  useEffect(() => {
    if (token !== undefined || isLoading) return;
    const held = adapter.load() as { value: string } | null;
    setToken(held && typeof held.value === "string" ? held.value : null);
  }, [token, isLoading, adapter]);
  const leavingForPricing = useRef(false);
  const latest = useRef({ token, adapter });
  latest.current = { token, adapter };
  useEffect(() => {
    const close = registerWork(() => {
      if (!latest.current.token) return true;
      leavingForPricing.current = true;
      void latest.current.adapter.save(latest.current.token);
      return true;
    });
    // Read first, so that one held since an earlier journey goes too.
    return () => { close(); if (!leavingForPricing.current) { void latest.current.adapter.load(); void latest.current.adapter.clear(); } };
  }, []);
  return token;
}
