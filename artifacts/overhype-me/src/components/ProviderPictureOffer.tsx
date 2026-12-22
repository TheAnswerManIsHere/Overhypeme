/**
 * @purpose After a Google sign-in, asks once "Use your Google picture as your photo?" with the photo confirmation (launch Phase 14, increment 5, Q28 → 1), through the app's one confirmation dialog (PhotoConfirmationProvider). The server says whether there is an offer (GET /api/users/me/provider-picture-offer) and fetches the picture only once the member confirms; No thanks ends the offer for this sign-in. Shows progress and outcome as toasts; a copied picture re-reads the profile, which the header's avatar reads, so it shows without a reload (#1389).
 * @subsystem accounts-auth
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";

import { toast } from "@/hooks/use-toast";
import { usePhotoConfirmation } from "@/components/PhotoConfirmationProvider";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { AI_PAUSED_LINE } from "@/lib/failure-copy";
import { AI_ACCOUNT_REFUSALS, PHOTO_TOO_SMALL_MESSAGE, isAiAccountRefusal } from "@workspace/api-zod";

const OFFER = "/api/users/me/provider-picture-offer";
const TITLE = "Use your Google picture as your photo?";
/** The offer's answers, in David's words (#1388); uploads keep Cancel and Confirm. */
const BUTTONS = { cancel: "No thanks", confirm: "Yes please" };

const answerOffer = (body: { accept: boolean; version?: string }) =>
  fetch(OFFER, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const couldNotUse = (description: string) =>
  toast({ title: "Your Google picture could not be used.", description, variant: "destructive" });

export function ProviderPictureOffer() {
  const { isAuthenticated, isLoading, user, refreshUser } = useAuth();
  const ask = usePhotoConfirmation();
  const queryClient = useQueryClient();
  const answered = useRef(false);

  // Asked again when the account's set-up state changes: an offer made at
  // sign-in waits until onboarding and the Terms are done.
  useEffect(() => {
    if (isLoading || !isAuthenticated || !user?.id || answered.current) return;
    let live = true;
    void (async () => {
      const res = await fetch(OFFER, { credentials: "include" }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { offer?: boolean } | null) : null;
      if (!live || !body?.offer || answered.current) return;
      answered.current = true;
      const version = await ask("photo", TITLE, BUTTONS);
      if (!version) {
        void answerOffer({ accept: false }).catch(() => {});
        return;
      }
      // The toast title is typed string (Radix's HTML title attribute), so the spinner rides the description.
      const progress = toast({ title: "Adding your Google picture…", description: <BusyLabel>This takes a few seconds.</BusyLabel> });
      try {
        const done = await answerOffer({ accept: true, version });
        const result = (await done.json().catch(() => ({}))) as { outcome?: string };
        progress.dismiss();
        if (done.ok && result.outcome === "copied") {
          toast({ title: "Your Google picture is your photo now." });
          void refreshUser();
          // The header's avatar reads the profile, not the auth user (#1389);
          // the picker and the Library list the new upload too.
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }),
            queryClient.invalidateQueries({ queryKey: ["my-uploads-for-profile-picker"] }),
            queryClient.invalidateQueries({ queryKey: ["my-uploads"] }),
          ]).catch(() => {});
        } else if (result.outcome === "paused") {
          // Paid AI work is paused (#1928): the picture's safety check cannot
          // run, so it waits; the server keeps the offer for after the resume.
          toast({ title: "Your Google picture isn't added yet.", description: AI_PAUSED_LINE });
        } else if (isAiAccountRefusal(result.outcome)) {
          // This account's own AI work is stopped (Issue #2071): the offer is kept, as for a pause.
          toast({ title: "Your Google picture isn't added yet.", description: AI_ACCOUNT_REFUSALS[result.outcome] });
        } else if (result.outcome === "too_small") {
          // The picture Google sent is under the minimum (plan PLAN_MIN_PHOTO_SIZE.md).
          couldNotUse(`${PHOTO_TOO_SMALL_MESSAGE} You can upload one from your profile.`);
        } else {
          couldNotUse("You can upload a photo from your profile instead.");
        }
      } catch {
        progress.dismiss();
        couldNotUse("Check your connection, then upload a photo from your profile.");
      }
    })();
    return () => { live = false; };
  }, [isAuthenticated, isLoading, user?.id, user?.eligibility, ask, refreshUser, queryClient]);

  return null;
}
