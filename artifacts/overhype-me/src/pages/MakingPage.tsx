/**
 * @purpose The two making pages' addresses (docs/plans/PLAN_MAKING_PAGES.md): `/facts/:id/overhype`, the Overhype builder, and `/facts/:id/ai-image`, the AI Image page. Each is a page of its own, with nothing of the fact page running behind it. It reads the fact, waits for the member's identity, sends a signed-out visitor to Create account and back, and mounts the form for someone signed in alone; a signed-out visitor sees one thing here, that a fact has nothing to draw and can be made from their own photo. A drawing just finished opens the caption step on itself (`?picture=<slug>`), once the server's owner read of that picture says it can be used (plan docs/plans/PLAN_ONE_BUILDER.md).
 * @subsystem studio
 */
import { Suspense, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { aiImagePagePath, aiImageQuery, type AiImageView } from "@/components/ai-picture/pictureApi";
import { MakingLoading } from "@/components/making/MakingShell";
import { roleToIdentity } from "@/components/overhype-builder/integration/studioAdapter";
import type { OpeningPicture } from "@/components/overhype-builder/wizard/state/wizardStorage";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { useFactAddress } from "@/hooks/use-fact-address";
import { useIdentityGate, useRenderIdentity } from "@/hooks/use-identity-gate";
import { useSignedIn } from "@/hooks/use-make";
import { useWriter } from "@/hooks/use-writer";
import { JUST_SAVED } from "@/lib/justSaved";
import { takingAlong } from "@/components/making/photoStart";
import { captionPath, makingHref, makingPath } from "@/lib/makingAddress";
import { lazyWithRetry } from "@/lib/lazy-retry";
import { signupHrefFrom } from "@/lib/safe-return-to";

const loadAiImage = () => import("@/components/ai-picture/AiPictureFlow");
const loadOverhype = () => import("@/components/overhype-builder/wizard");
/** The caption step's file, asked for early; one that fails is asked for again as it opens. */
const captionStepSoon = () => { loadOverhype().catch(() => undefined); };
const AiPictureFlow = lazyWithRetry(() => loadAiImage().then(m => ({ default: m.AiPictureFlow })));
const OverhypeBuilderWizard = lazyWithRetry(() => loadOverhype().then(m => ({ default: m.OverhypeBuilderWizard })));

/** What a builder opens with from its maker's own usable picture of this fact; null when it is not one. */
function openingOn(read: AiImageView | "private" | null | undefined, factId: number): OpeningPicture | null {
  if (!read || read === "private" || !read.isOwner || read.factId !== factId || read.factOff || !read.aiImageId) return null;
  return { aiImageId: read.aiImageId, imageUrl: read.imageUrl, aspectRatio: read.aspectRatio, caption: read.drawnAs ?? null, boxes: read.boxes ?? null };
}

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
  const making = sub === "overhype" ? "overhype" : "ai-image";
  // The Overhype page's old address.
  const old = sub === "picture";

  // The AI Image the words go on. Its address keeps it, so a reload or a purchase comes back to it; without one, this is the member's own photo.
  const pictureSlug = making === "overhype" ? asked.get("picture") : null;
  // Read once: a builder that is open is never replaced by a later answer, and the save checks the picture again.
  const pictureRead = useQuery({
    ...aiImageQuery(pictureSlug ?? ""),
    enabled: !!pictureSlug && signedIn === true,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const picture = pictureSlug ? openingOn(pictureRead.data, factId) : null;
  // One that cannot be used says why on its own page: private, gone, or its fact is off the site.
  const unusable = pictureSlug && pictureRead.data !== undefined && !picture ? pictureSlug : null;
  useEffect(() => {
    if (unusable) setLocation(`/i/${unusable}`, { replace: true });
  }, [unusable, setLocation]);

  // The form's file comes beside the fact, not after it; one that fails is asked for again as the form opens.
  useEffect(() => {
    if (signedIn) (making === "overhype" ? loadOverhype() : loadAiImage()).catch(() => undefined);
  }, [signedIn, making]);

  useEffect(() => {
    if (old) setLocation(aiImagePagePath(factId, { gagId: gagId ?? undefined }), { replace: true });
  }, [old, factId, gagId, setLocation]);

  // Signed out, this address is Create account's, which says why and returns here (Issue #1731, version 3). A fact
  // with nothing to draw keeps its own answer, so an Overhype waits for the fact.
  const away = signedIn === false && !old && (making === "overhype" || (!factLoading && fact?.canDrawAiImage !== false && !factError));
  useEffect(() => {
    if (away) setLocation(signupHrefFrom(`${location}${search ? `?${search}` : ""}`), { replace: true });
  }, [away, location, search, setLocation]);

  // With nothing for AI to draw, a member starts on their own photo (PI-5); following a drawing already made still opens it.
  const photoOnly = signedIn === true && making === "ai-image" && !old && !asked.get("attempt") && fact?.canDrawAiImage === false;
  useEffect(() => {
    if (photoOnly) setLocation(makingPath("overhype", factId), { replace: true });
  }, [photoOnly, factId, setLocation]);

  if (!addressOk) return <MissingItem item="fact" missing={{ kind: "bad_address" }} />;
  if (!factLoading && factError) return <MissingItem item="fact" missing={missingOf(factError)} onRetry={() => void refetchFact()} />;
  if (factLoading || away || old || photoOnly) return <MakingLoading />;
  if (!fact) return <MissingItem item="fact" missing={{ kind: "not_found" }} />;
  // Not known to be signed in, or the name still being asked for: nothing is mounted that could make anything.
  if (signedIn === null || (signedIn && !builderReady)) return <MakingLoading />;

  const toFact = () => setLocation(`/facts/${factId}`);
  const account = user as { displayName?: string | null; pronouns?: string; eligibility?: string } | null;
  const relist = () => void queryClient.invalidateQueries({ queryKey: ["listFactOverhypes", factId] });

  if (making === "ai-image") {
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
          canRemoveWatermark={entitlements?.["remove_watermark"]?.allowed === true}
          drawable={fact.canDrawAiImage !== false}
          // Back returns to the form as it was left.
          onMakeOverhype={(start) => setLocation(makingHref({ kind: "overhype", factId, signedIn }), { state: start && writer ? takingAlong(writer, String(factId), start) : null })}
          onBack={toFact}
          onNearlyFinished={captionStepSoon}
          onFinished={(slug) => setLocation(captionPath(factId, slug), { replace: true })}
        />
      </Suspense>
    );
  }
  if (pictureSlug && !picture) {
    // The picture is safe and paid for: only its read is tried again, never the drawing.
    return pictureRead.isError
      ? <MissingItem item="AI Image" missing={missingOf(pictureRead.error)} onRetry={() => void pictureRead.refetch()} />
      : <MakingLoading />;
  }
  return (
    <Suspense fallback={<MakingLoading />}>
    <OverhypeBuilderWizard
      key={pictureSlug ?? "own-photo"}
      picture={picture ?? undefined}
      onPictureGone={() => void pictureRead.refetch()}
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
        if (result.kind === "saved" && result.permalinkUrl) setLocation(result.permalinkUrl, { state: JUST_SAVED });
        else toFact();
      }}
      drawable={fact.canDrawAiImage !== false}
      onCancel={() => { relist(); toFact(); }}
      onSignedOut={() => setLocation(signupHrefFrom(pictureSlug ? captionPath(factId, pictureSlug) : makingPath("overhype", factId)))}
    />
    </Suspense>
  );
}
