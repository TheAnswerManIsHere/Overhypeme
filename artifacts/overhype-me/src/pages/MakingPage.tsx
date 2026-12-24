/**
 * @purpose The two making pages' addresses (docs/plans/PLAN_MAKING_PAGES.md): `/facts/:id/meme`, the meme builder, and `/facts/:id/overhype`, the Overhype page. Each is a page of its own, with nothing of the fact page running behind it. It reads the fact, waits for the member's identity, sends a signed-out visitor to Create account and back, and mounts the form for someone signed in alone; a signed-out visitor sees one thing here, that a fact has nothing to draw and can be made into a meme.
 * @subsystem studio
 */
import { Suspense, useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { overhypePagePath } from "@/components/ai-picture/pictureApi";
import { MakingLoading } from "@/components/making/MakingShell";
import { roleToIdentity } from "@/components/meme-builder/integration/studioAdapter";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { useFactAddress } from "@/hooks/use-fact-address";
import { useIdentityGate, useRenderIdentity } from "@/hooks/use-identity-gate";
import { useSignedIn } from "@/hooks/use-make";
import { useWriter } from "@/hooks/use-writer";
import { makingHref, makingPath } from "@/lib/makingAddress";
import { lazyWithRetry } from "@/lib/lazy-retry";
import { signupHrefFrom } from "@/lib/safe-return-to";

const loadOverhype = () => import("@/components/ai-picture/AiPictureFlow");
const loadMeme = () => import("@/components/meme-builder/wizard");
const AiPictureFlow = lazyWithRetry(() => loadOverhype().then(m => ({ default: m.AiPictureFlow })));
const MemeBuilderWizard = lazyWithRetry(() => loadMeme().then(m => ({ default: m.MemeBuilderWizard })));

export default function MakingPage() {
  const { sub, addressOk, factId, fact, factLoading, factError, refetchFact } = useFactAddress();
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const asked = new URLSearchParams(search);
  const gagId = Number(asked.get("gag")) || null;
  const queryClient = useQueryClient();
  const { user, role, entitlements } = useAuth();
  const signedIn = useSignedIn();
  const writer = useWriter();
  const { pronouns } = useRenderIdentity();
  // A builder copies the identity once, as it mounts, so it waits for a complete one (#719).
  const { builderReady, builderSeed } = useIdentityGate();
  const making = sub === "meme" ? "meme" : "overhype";
  // The Overhype page's old address.
  const old = sub === "picture";

  // The form's file comes beside the fact, not after it; one that fails is asked for again as the form opens.
  useEffect(() => {
    if (signedIn) (making === "meme" ? loadMeme() : loadOverhype()).catch(() => undefined);
  }, [signedIn, making]);

  useEffect(() => {
    if (old) setLocation(overhypePagePath(factId, { gagId: gagId ?? undefined }), { replace: true });
  }, [old, factId, gagId, setLocation]);

  // Signed out, this address is Create account's, which says why and returns here (Issue #1731, version 3). A fact
  // with nothing to draw keeps its own answer, so an Overhype waits for the fact.
  const away = signedIn === false && !old && (making === "meme" || (!factLoading && fact?.canOverhype !== false && !factError));
  useEffect(() => {
    if (away) setLocation(signupHrefFrom(`${location}${search ? `?${search}` : ""}`), { replace: true });
  }, [away, location, search, setLocation]);

  if (!addressOk) return <MissingItem item="fact" missing={{ kind: "bad_address" }} />;
  if (!factLoading && factError) return <MissingItem item="fact" missing={missingOf(factError)} onRetry={() => void refetchFact()} />;
  if (factLoading || away || old) return <MakingLoading />;
  if (!fact) return <MissingItem item="fact" missing={{ kind: "not_found" }} />;
  // Not known to be signed in, or the name still being asked for: nothing is mounted that could make anything.
  if (signedIn === null || (signedIn && !builderReady)) return <MakingLoading />;

  const toFact = () => setLocation(`/facts/${factId}`);
  const account = user as { displayName?: string | null; pronouns?: string; eligibility?: string } | null;
  const relist = () => void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });

  if (making === "overhype") {
    return (
      <Suspense fallback={<MakingLoading />}>
        <AiPictureFlow
          factId={String(factId)}
          factText={fact.text}
          memberName={builderSeed.name || account?.displayName || ""}
          memberPronouns={builderSeed.pronouns || account?.pronouns || "they/them"}
          signedIn={signedIn}
          verified={account?.eligibility !== "unverified"}
          initialGagId={gagId}
          // Fact of the Day's "Make it about someone" opens on Someone Else (launch Phase 12, increment 2).
          initialWho={asked.get("who") === "someone" ? "someone" : "me"}
          // ?attempt=<id>: follow that Overhype of this fact from the start (a Library tile's progress page).
          initialAttemptId={Number(asked.get("attempt")) || null}
          canSetPrivate={entitlements?.["meme_private_visibility"]?.allowed === true}
          canRemoveWatermark={entitlements?.["remove_watermark"]?.allowed === true}
          drawable={fact.canOverhype !== false}
          onMakeMeme={() => setLocation(makingHref({ kind: "meme", factId, signedIn }))}
          onBack={toFact}
          onFinished={(slug) => setLocation(`/o/${slug}`)}
        />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<MakingLoading />}>
    <MemeBuilderWizard
      factId={String(factId)}
      factText={fact.text}
      viewerContext={{
        tier: roleToIdentity(role),
        entitlements,
        userId: writer ?? undefined,
        name: account?.displayName ?? undefined,
        pronouns: account?.pronouns ?? pronouns ?? undefined,
      }}
      initialName={builderSeed.name || undefined}
      initialPronouns={builderSeed.pronouns || undefined}
      onComplete={(result) => {
        relist();
        if (result.kind === "saved" && result.permalinkUrl) setLocation(result.permalinkUrl);
        else toFact();
      }}
      onCancel={() => { relist(); toFact(); }}
      onSignedOut={() => setLocation(signupHrefFrom(makingPath("meme", factId)))}
    />
    </Suspense>
  );
}
