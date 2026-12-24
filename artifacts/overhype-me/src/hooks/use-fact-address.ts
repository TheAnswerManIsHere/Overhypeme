/**
 * @purpose What a fact's own page and its two making pages share (docs/plans/PLAN_MAKING_PAGES.md): the address, read once, and the fact it names, a failed load retried and an answer saying why it is missing final.
 * @subsystem public-site
 */
import { useRoute } from "wouter";
import { useGetFact, getGetFactQueryKey } from "@workspace/api-client-react";
import { missingOf } from "@/components/MissingItem";

export function useFactAddress() {
  const [, params] = useRoute("/facts/:id/:sub?");
  // An address that is not a whole number is malformed, never fetched (Phase 17, increment 2).
  const addressOk = /^[1-9]\d{0,15}$/.test(params?.id ?? "");
  const factId = addressOk ? parseInt(params!.id!, 10) : 0;
  const { data: fact, isLoading: factLoading, error: factError, refetch: refetchFact } = useGetFact(factId, {
    query: { queryKey: getGetFactQueryKey(factId), enabled: !!factId, retry: (count, err) => count < 2 && missingOf(err).kind === "load_failed" },
  });
  return { sub: params?.sub, addressOk, factId, fact, factLoading, factError, refetchFact };
}
