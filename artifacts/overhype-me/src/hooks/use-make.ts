/**
 * @purpose What a make button does when pressed (docs/plans/PLAN_MAKING_PAGES.md, PI-10): goes where `lib/makingAddress.ts` says, reading the fact first when a signed-out visitor asks to Overhype one the page has not been told can be drawn. An answer that comes after the visitor has gone elsewhere moves nobody.
 * @subsystem public-site
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getGetFactQueryOptions } from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { makingHref, makingPath, type MakingKind } from "@/lib/makingAddress";

/** Signed in, signed out, or null while that is not known. */
export function useSignedIn(): boolean | null {
  const { isAuthenticated, status } = useAuth();
  return isAuthenticated ? true : status === "resolved" ? false : null;
}

/** `drawable`: whether the fact has anything to draw, where the page knows. `asking`: the fact is being read before the visitor is sent on. */
export function useMake(factId: number, drawable: boolean | null): { make: (kind: MakingKind) => void; asking: boolean } {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const signedIn = useSignedIn();
  const [asking, setAsking] = useState(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // Each press takes the place of the one before, whose answer then moves nobody.
  const press = useRef(0);

  const make = (kind: MakingKind) => {
    const mine = ++press.current;
    // Only a signed-out visitor's Overhype turns on whether the fact can be drawn.
    if (drawable !== null || signedIn !== false || kind === "meme") { setLocation(makingHref({ kind, factId, signedIn, drawable: drawable ?? undefined })); return; }
    const from = window.location.pathname;
    setAsking(true);
    queryClient.fetchQuery({ ...getGetFactQueryOptions(factId), staleTime: 60_000 }).then(
      (fact) => makingHref({ kind, factId, signedIn, drawable: fact.canOverhype !== false }),
      // Not told: the page asked for decides for itself.
      () => makingPath(kind, factId),
    ).then((to) => {
      if (!here.current || press.current !== mine) return;
      setAsking(false);
      if (window.location.pathname === from) setLocation(to);
    });
  };
  return { make, asking };
}
