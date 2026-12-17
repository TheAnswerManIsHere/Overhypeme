/**
 * @purpose One fresh request id per press of a control whose resend after a lost answer must be the same request (the redo, "Max it"): the server answers a known id with its original result.
 */
export const newRequestId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
