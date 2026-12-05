/**
 * @purpose The mailing lists as members see them (Issue #1535): each list's name and one-line description, in the server registry's order (`EMAIL_LIST_TOPICS`, lib/db/src/schema/emailChoices.ts). The one copy both Profile → Email and the set-up screen read, so a new list appears in both places; an api-server test fails if its lists differ from the registry. Changing a name or line changes what sign-up shows, so bump `LIST_WORDING_VERSION` in artifacts/api-server/src/routes/onboarding.ts with it.
 * @subsystem accounts-auth
 */

export type EmailListTopic = "fact_of_the_day" | "product_news";

export interface EmailListCopy {
  topic: EmailListTopic;
  name: string;
  line: string;
}

export const EMAIL_LISTS: readonly EmailListCopy[] = [
  { topic: "fact_of_the_day", name: "Fact of the Day", line: "One fact a day, made about you. Daily." },
  { topic: "product_news", name: "Product news", line: "What's new on Overhype.me. Occasional — none yet." },
];

/** A list's copy by topic; undefined for a topic this build does not know. */
export function emailListCopy(topic: string): EmailListCopy | undefined {
  return EMAIL_LISTS.find((l) => l.topic === topic);
}
