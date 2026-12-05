/**
 * @purpose The one projection of a member the admin console may receive (plan PLAN_ADMIN_USERS_SUPPORT.md, "The response boundary"): every admin route that returns a member, mutation responses and the data export included, serializes through adminMemberView, which drops the password hash and the set-up draft and adds what the console derives from them (whether a password is set), the effective test-purchase switch and the shared profile-picture rule. A test walks every /admin/ response for the forbidden keys.
 * @subsystem accounts-auth
 */
import type { User } from "@workspace/db/schema";
import { profilePictureUrl } from "./profilePicture";
import { testPurchaseView, type TestPurchaseSubject } from "./testPurchasePermission";

/**
 * Keys no admin response may carry, at any depth: a credential, a credential's
 * hash or an in-flight secret. `sess` and `sid` are a session's blob and id.
 */
export const ADMIN_FORBIDDEN_KEYS = ["passwordHash", "password_hash", "onboardingDraft", "onboarding_draft", "sess", "sid", "tokenHash", "token_hash"] as const;

type MemberRow = Partial<User> & TestPurchaseSubject & { id: string };

/** A member as the console sees it. */
export function adminMemberView<T extends MemberRow>(row: T) {
  const { passwordHash, onboardingDraft: _draft, ...rest } = row;
  return {
    ...rest,
    ...testPurchaseView(row),
    profileImageUrl: profilePictureUrl(row.profileImageUrl),
    /** Whether the member can sign in with a password; never the password or its hash. */
    hasPassword: passwordHash != null && passwordHash !== "",
  };
}

export type AdminMemberView = ReturnType<typeof adminMemberView>;
