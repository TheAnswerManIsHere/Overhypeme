/**
 * @purpose The one way a refusal's sentence reaches a member (Phase 17, increment 1): the body sets `memberMessage`, the field the API specification declares member-facing, from a sentence written as product copy, beside `error` for logs. A handler that answers with developer text sends `{ error }` alone, and the client words that failure from its own table.
 * @subsystem security
 */

/** A refusal body whose `sentence` is written for the member; `extra` adds `code`, `field` and data. */
export function memberRefusal(sentence: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { error: sentence, memberMessage: sentence, ...extra };
}
