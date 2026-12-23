/**
 * @purpose Keeps a form's words while its writer goes to Pricing or signs in (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3): restored once the account is known, saved as they are typed and again on leaving, straight after the last key included, over `lib/writing.ts`.
 * @subsystem accounts-auth
 */
import { useMemo } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useWriter } from "@/hooks/use-writer";
import { useFormDraft, type UseFormDraftResult } from "@/hooks/use-form-draft";
import { writingAdapter, type WritingStore } from "@/lib/writing";

export interface UseWritingOptions<T> {
  /** Names the form, and what it is about when it can be about more than one thing. */
  form: string;
  value: T;
  /** Nothing worth keeping: as the page opened. */
  isEmpty: (value: T) => boolean;
  onRestore: (value: T) => void;
  /** False once it has been sent. */
  enabled?: boolean;
  /** False while the page still has to find out what the form is about. */
  ready?: boolean;
  store?: WritingStore;
}

export function useWriting<T>({ form, value, isEmpty, onRestore, enabled, ready = true, store = "tab" }: UseWritingOptions<T>): UseFormDraftResult {
  const { isLoading } = useAuth();
  const userId = useWriter();
  const adapter = useMemo(() => writingAdapter<T>({ form, userId, store }), [form, userId, store]);
  return useFormDraft<T>({ value, adapter, isEmpty, onRestore, enabled, ready: ready && !isLoading, keepOnLeave: true });
}
