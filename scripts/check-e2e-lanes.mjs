#!/usr/bin/env node
/**
 * Every browser spec is in a lane and a job, and every job runs somewhere
 * (CI Phase 2a, Issue #1971; docs/plans/PLAN_CI_SPEED.md, Proposed Design 2a, item 4).
 * ────────────────────────────────────────────────────────────────────────────
 * The browser suite runs several workers at once. A spec that changes
 * admin-owned or server-wide state runs alone, in the serial lane; every other
 * spec runs in the parallel lane. `artifacts/overhype-me/e2e/lanes.json` holds
 * that classification, with each spec's reason and the jobs (CI steps) that run
 * it, and is the only list of what runs where: playwright.config.ts and
 * e2e/run-job.mjs derive from it.
 *
 * This fails when a spec file on disk has no entry (a new spec nobody
 * classified, which no job would run), an entry names no file, a lane or reason
 * is missing, a spec is in no job, a spec added since 2026-12-25 does not say
 * why it needs a browser, or a job meant for CI is run by no package.json
 * script or no step of build.yml. The rules live in
 * e2e/lanes.mjs `problems()`, tested in scripts/__tests__/check-e2e-lanes.test.mjs.
 *
 * It also fails when a shard uploads its part of the acceptance evidence
 * without replacing an earlier attempt's: `staleEvidence()` below.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadLanes, problems, specFilesOnDisk } from "../artifacts/overhype-me/e2e/lanes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The specs that were here before `browserBecause` was asked for. A new spec is
 * never added: it says why it needs a browser. A spec that goes comes off.
 */
export const BEFORE_BROWSER_BECAUSE = [
  "a11yAdminJourneys.spec.ts",
  "a11yFoundation.spec.ts",
  "a11yGuard.spec.ts",
  "a11yJourneys.spec.ts",
  "acceptance/aiSpendAlert.spec.ts",
  "acceptance/buttonsInView.spec.ts",
  "acceptance/buttonsInViewLists.spec.ts",
  "acceptance/buttonsInViewScreens.spec.ts",
  "acceptance/canary.spec.ts",
  "acceptance/cancelEmailChange.spec.ts",
  "acceptance/childSafetyBothVersions.spec.ts",
  "acceptance/drawingShow.spec.ts",
  "acceptance/factListOneAtATime.spec.ts",
  "acceptance/heicFraming.spec.ts",
  "acceptance/makingPages.spec.ts",
  "acceptance/makingPagesReal.spec.ts",
  "acceptance/newestEmailChangeLink.spec.ts",
  "acceptance/oneBuilder.spec.ts",
  "acceptance/oneBuilderCaption.spec.ts",
  "acceptance/oneBuilderFirst.spec.ts",
  "acceptance/oneBuilderRefused.spec.ts",
  "acceptance/oneBuilderWho.spec.ts",
  "acceptance/purchaseCelebration.spec.ts",
  "acceptance/sharing.spec.ts",
  "acceptance/submitPreviewWords.spec.ts",
  "acceptance/upgradeReturnForms.spec.ts",
  "acceptance/upgradeReturnMaking.spec.ts",
  "acceptance/upgradeReturnRoute.spec.ts",
  "acceptance/verifyLinkSignsIn.spec.ts",
  "acceptance/walkNoCaptcha.spec.ts",
  "acceptance/walkOldPictures.spec.ts",
  "acceptance/walkPageChanges.spec.ts",
  "acceptance/welcomeScreen.spec.ts",
  "adminBillingSync.spec.ts",
  "adminEntryGesture.spec.ts",
  "adminHelp.spec.ts",
  "adminPermissions.spec.ts",
  "adminQueueHealth.spec.ts",
  "adminScreens.spec.ts",
  "aiPictureFlow.spec.ts",
  "analyticsOutbound.spec.ts",
  "authJourney.spec.ts",
  "authJourneyEmailList.spec.ts",
  "builderCaptionSliders.spec.ts",
  "builderWideLayout.spec.ts",
  "buttonLabels.spec.ts",
  "capture/aiImageGuidance.capture.spec.ts",
  "capture/tiles.capture.spec.ts",
  "checkoutPackQuantity.spec.ts",
  "closeCelebrations.spec.ts",
  "dashboardLinks.spec.ts",
  "devColdLoad.spec.ts",
  "drawingShowPolicy.spec.ts",
  "enforcedWebCsp.spec.ts",
  "exampleMask.spec.ts",
  "factsPhone.spec.ts",
  "feedbackWidgetPlacement.spec.ts",
  "identityFlow.spec.ts",
  "inviteOnly.spec.ts",
  "layoutStep.spec.ts",
  "memberHelp.spec.ts",
  "moderationKeyboard.spec.ts",
  "oauthJourney.spec.ts",
  "photoUpload.spec.ts",
  "pricingEntryPoints.spec.ts",
  "pricingFirstScreen.spec.ts",
  "profileLanding.spec.ts",
  "profilePhotoCrop.spec.ts",
  "profileRedesign.spec.ts",
  "publicScreens.spec.ts",
  "purchaseCelebrationPolicy.spec.ts",
  "readOnlyMode.spec.ts",
  "routeLoadSmoke.spec.ts",
  "slowMachine.spec.ts",
  "supportViewingLock.spec.ts",
  "testAccounts.spec.ts",
  "uploadConversion.spec.ts",
];

/**
 * The uploads the review gate's evidence is joined from, that a re-run would
 * leave beside the earlier attempt's. The join takes one artifact of each name
 * by its id, and ids do not follow time, so without `overwrite: true` a passing
 * re-run can hand the gate the failed attempt's report.
 */
export function staleEvidence(workflow) {
  // Each step's inputs: the lines after its `with:`, comments dropped.
  const inputs = (action) =>
    workflow
      .replace(/^\s*#.*\n/gm, "")
      .split(/\n(?=\s*- )/)
      .filter((step) => step.includes(`uses: ${action}@`))
      .map((step) => Object.fromEntries([...(step.split(/\n\s*with:/)[1] ?? "").matchAll(/^\s*([\w-]+):[ \t]*(.*)$/gm)].map((m) => [m[1], m[2].trim()])));
  const joined = inputs("actions/upload-artifact/merge").map((w) => w.pattern?.replace(/\*$/, "")).filter(Boolean);
  const parts = inputs("actions/upload-artifact").filter((w) => joined.some((prefix) => w.name?.startsWith(prefix)));
  if (!parts.length) return ["build.yml: no upload found that the acceptance results are joined from"];
  return parts
    .filter((w) => w.overwrite !== "true")
    .map((w) => `build.yml: the upload \`${w.name}\` needs \`overwrite: true\`, or a re-run can leave the failed attempt's report as the evidence`);
}

export function check() {
  const scripts = JSON.parse(readFileSync(resolve(ROOT, "artifacts/overhype-me/package.json"), "utf8")).scripts;
  const workflow = readFileSync(resolve(ROOT, ".github/workflows/build.yml"), "utf8");
  return [...problems(loadLanes(), { files: specFilesOnDisk(), scripts, workflow, before: BEFORE_BROWSER_BECAUSE }), ...staleEvidence(workflow)];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = check();
  if (found.length) {
    console.error(`check-e2e-lanes: ${found.length} problem(s) with artifacts/overhype-me/e2e/lanes.json or build.yml:\n${found.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("check-e2e-lanes: every browser spec is in a lane and a job, and every CI job runs");
}
