/**
 * The one likeness rule for a picture made from a friend's photo (plan
 * `docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md`, product intent 3; David,
 * 2026-12-03).
 *
 * Defined once, here, and sent word for word on every Someone Else picture's
 * prompt (`compileDirect`, whenever the attempt's stored subject is
 * someone): the first compile and the photoreal fallback's recompile both go
 * through it, and a retry resends the prompt already stored. No recipe version
 * may reword or drop it, and no Me or pet picture carries it.
 *
 * @purpose The single sentence that forbids a sexual, nude or degrading depiction of the person in a friend's photo.
 * @subsystem legal-safety
 */
export const LIKENESS_RULE =
  "The subject is a real person or pet shown with permission: never depict them sexually, nude or partially nude, or in a degrading or humiliating way; keep them fully clothed and the humour good-natured.";

/** The stored subject kinds a member picture can have; only "someone" carries the rule. */
export type MemberSubjectKind = "me" | "pet" | "someone";

/** Whether a stored attempt's subject is someone else (an AI picture made from a friend's photo). Never taken from a request. */
export function isSomeoneSubject(memberSubject: unknown): boolean {
  return !!memberSubject && typeof memberSubject === "object" && (memberSubject as { kind?: unknown }).kind === "someone";
}
