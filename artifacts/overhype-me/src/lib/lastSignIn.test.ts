import { describe, it, expect } from "vitest";
import { recordLastSignIn, lastSignInMethod } from "./lastSignIn";

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

describe("the \"Last used\" sign-in method, kept on this device", () => {
  it("moves a successful sign-in's mark into storage and clears the cookie", () => {
    const doc = { cookie: "csrf_token=x; oh_last_sign_in=google" };
    const storage = memoryStorage();
    expect(recordLastSignIn(doc, storage)).toBe("google");
    expect(lastSignInMethod(storage)).toBe("google");
    expect(doc.cookie).toContain("oh_last_sign_in=; Max-Age=0");
  });

  it("without a mark (a failed or cancelled attempt), the stored method is unchanged", () => {
    const storage = memoryStorage();
    storage.setItem("overhype.lastSignInMethod", "password");
    expect(recordLastSignIn({ cookie: "csrf_token=x" }, storage)).toBeNull();
    expect(lastSignInMethod(storage)).toBe("password");
  });

  it("ignores an unknown value, and storage that throws never breaks sign-in", () => {
    expect(recordLastSignIn({ cookie: "oh_last_sign_in=facebook" }, memoryStorage())).toBeNull();
    const broken = { setItem: () => { throw new Error("quota"); }, getItem: () => { throw new Error("denied"); } };
    expect(recordLastSignIn({ cookie: "oh_last_sign_in=apple" }, broken)).toBe("apple");
    expect(lastSignInMethod(broken)).toBeNull();
  });
});
