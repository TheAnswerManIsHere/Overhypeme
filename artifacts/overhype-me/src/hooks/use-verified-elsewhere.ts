/**
 * @purpose Watches, for the "Check your email" window, whether the account it opened with has had its address verified in another tab, browser or device (Issue #2104): asks the server every few seconds while the window is visible and at once when it becomes visible again. A failed read changes nothing; an answer about another account or address, or a session that has ended, is `ended`, never `verified`.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 3_000;

export interface WaitingAccount { id: string; email: string | null }

export type EmailWait = "waiting" | "verified" | "ended";

/** What the server says now about the account this window opened with; null when it did not say. */
async function readEmailWait(account: WaitingAccount): Promise<EmailWait | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL ?? "/"}api/auth/email-status`, { credentials: "include", cache: "no-store" });
    if (res.status === 401) return "ended";
    if (!res.ok) return null;
    const now = (await res.json()) as { userId?: string; email?: string | null; verified?: boolean };
    if (now.userId !== account.id || now.email !== account.email) return "ended";
    return now.verified ? "verified" : "waiting";
  } catch {
    return null;
  }
}

/** `account` is null until the window knows whose it is; nothing is asked before then. */
export function useVerifiedElsewhere(account: WaitingAccount | null): { wait: EmailWait; check: () => Promise<EmailWait | null> } {
  const [wait, setWait] = useState<EmailWait>("waiting");
  const reading = useRef<Promise<EmailWait | null> | null>(null);
  const id = account?.id;
  const email = account?.email ?? null;

  const check = useCallback((): Promise<EmailWait | null> => {
    if (!id) return Promise.resolve(null);
    // One read at a time: a slow answer never overtakes a newer one.
    reading.current ??= readEmailWait({ id, email }).then((now) => {
      reading.current = null;
      if (now) setWait(now);
      return now;
    });
    return reading.current;
  }, [id, email]);

  useEffect(() => {
    if (!id || wait !== "waiting") return;
    const ask = () => { if (document.visibilityState === "visible") void check(); };
    const timer = setInterval(ask, POLL_MS);
    document.addEventListener("visibilitychange", ask);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", ask); };
  }, [id, wait, check]);

  return { wait, check };
}
