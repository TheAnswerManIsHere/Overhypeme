/** The word a reaction's address uses for each stored kind (`routes/reactions.ts`). A word it does not know is sent as it is, so a test can send a wrong one. */
const REACT_AT: Readonly<Record<string, string>> = { fact: "facts", overhype: "overhypes", ai_image: "ai-images", comment: "comments" };
export const reactAt = (kind: string, id: number | string): string => `/reactions/${REACT_AT[kind] ?? kind}/${id}`;
