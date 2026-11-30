/**
 * @purpose After a Google sign-in, asks once "Use your Google picture as your photo?" with the photo confirmation (launch Phase 14, increment 5, Q28 → 1). The server says whether there is an offer (GET /api/users/me/provider-picture-offer) and fetches the picture only once the member confirms; "Cancel" ends the offer for this sign-in. Shows its progress and outcome as toasts.
 * @subsystem accounts-auth
 */
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";

import { toast } from "@/hooks/use-toast";

const PhotoConfirmationDialog = lazy(() => import("./PhotoConfirmationDialog"));

interface Wording {
  version: string;
  photo: string;
}

const OFFER = "/api/users/me/provider-picture-offer";

export function ProviderPictureOffer() {
  const { isAuthenticated, isLoading, user, refreshUser } = useAuth();
  const [open, setOpen] = useState(false);
  const [wording, setWording] = useState<Wording | null>(null);
  const [failed, setFailed] = useState(false);
  const answered = useRef(false);

  // Asked again when the account's set-up state changes: an offer made at
  // sign-in waits until onboarding and the Terms are done.
  useEffect(() => {
    if (isLoading || !isAuthenticated || !user?.id || answered.current) return;
    let live = true;
    fetch(OFFER, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { offer?: boolean } | null) => { if (live && body?.offer) setOpen(true); })
      .catch(() => {});
    return () => { live = false; };
  }, [isAuthenticated, isLoading, user?.id, user?.eligibility]);

  const loadWording = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/photo-confirmation", { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      setWording((await res.json()) as Wording);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (open && !wording) void loadWording();
  }, [open, wording, loadWording]);

  const answer = useCallback(async (accept: boolean) => {
    answered.current = true;
    setOpen(false);
    const version = wording?.version;
    if (!accept) {
      void fetch(OFFER, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept: false }),
      }).catch(() => {});
      return;
    }
    const progress = toast({ title: "Adding your Google picture…", description: "This takes a few seconds." });
    try {
      const res = await fetch(OFFER, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept: true, version }),
      });
      const body = (await res.json().catch(() => ({}))) as { outcome?: string };
      progress.dismiss();
      if (res.ok && body.outcome === "copied") {
        toast({ title: "Your Google picture is your photo now." });
        void refreshUser();
      } else {
        toast({ title: "Your Google picture could not be used.", description: "You can upload a photo from your profile instead.", variant: "destructive" });
      }
    } catch {
      progress.dismiss();
      toast({ title: "Your Google picture could not be used.", description: "Check your connection, then upload a photo from your profile.", variant: "destructive" });
    }
  }, [wording, refreshUser]);

  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <PhotoConfirmationDialog
        title="Use your Google picture as your photo?"
        text={wording?.photo ?? null}
        failed={failed}
        ready={!!wording}
        onCancel={() => void answer(false)}
        onRetry={() => void loadWording()}
        onConfirm={() => wording && void answer(true)}
      />
    </Suspense>
  );
}
