#!/usr/bin/env node
/**
 * Every in-progress status message shows a spinner.
 * ────────────────────────────────────────────────────────────────────────────
 * `docs/ai-context/async-ui-status.md` requires a spinner beside any status
 * that reports work in flight. Text alone ("Uploading…", "Checking photo…")
 * reads as a frozen screen on a call that takes seconds, and the gap kept
 * coming back screen by screen because nothing checked for it.
 *
 * WHAT IT MATCHES. A user-facing in-progress phrase in the frontend: a word
 * ending in "ing", then optional words, then an ellipsis ("…" or "..."), in
 * a string literal or JSX text, in any case (`LOADING…` too), in .tsx and
 * in the .ts modules that hold status-word maps: `"Saving…"`, `Checking photo...`,
 * `{isPending ? "Sending…" : "Send"}`, `Tracing {name}…`. Also a message
 * whose ellipsis trails markup on a later line (`Sending a link to
 * <span>{email}</span>…`), and a busy branch that is only an ellipsis
 * (`busy ? "…" : "Grant"`). A spread (`...props`) is not an ellipsis;
 * src/generated/ (the help bundle) is not scanned. Comments, `placeholder=` hints and test files are skipped.
 *
 * WHAT COUNTS AS A SPINNER. Within the few lines around the phrase (the same
 * JSX branch, as a formatter lays it out): `animate-spin`, `<Spinner`,
 * `Loader2` / `Loader2Icon`, `<BusyLabel>` (components/ui/BusyLabel.tsx), or
 * the house `<Button isLoading={…}>`, which draws its own spinner.
 *
 * THIS IS A TRIPWIRE FOR THE HABITUAL FORM, NOT A PROOF. A status string
 * built far from where it renders, or a spinner placed far from its text,
 * can escape the window either way. A legitimate exception — copy that ends
 * in an ellipsis but reports no work in flight — goes in ALLOWLIST with its
 * reason, matched on the exact line text, never a whole file.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ROOTS = [join(REPO_ROOT, "artifacts/overhype-me/src")];

/** Lines searched before and after the phrase for a spinner. */
const WINDOW_BEFORE = 6;
const WINDOW_AFTER = 3;

const ELLIPSIS = String.raw`(…|\.\.\.(?![\w$([]))`;
/** "-ing" word, then anything on the line (markup, an interpolated name), then an ellipsis. */
const PHRASE = new RegExp(String.raw`\b[A-Za-z]+ing\b[^\n]{0,200}?` + ELLIPSIS, "i");
/** An ellipsis right after markup or a value: the tail of a message that may have started a line or two above. */
const TRAILING = new RegExp(String.raw`(</\w+>|\})` + ELLIPSIS);
/** A busy branch that is nothing but an ellipsis: `busy ? "…" : "Grant"`. */
const BARE_BUSY = new RegExp(String.raw`\?\s*["'\`]` + ELLIPSIS + String.raw`["'\`]\s*:`);
/** Lines of context a TRAILING tail looks back over for its "-ing" word. */
const LOOKBACK = 2;
const SPINNER =
  /animate-spin|<Spinner\b|\bLoader2(Icon)?\b|<BusyLabel\b|\bisLoading=\{/;

/**
 * Exceptions: each `{ file, text, why }` suppresses only a line in `file`
 * containing `text`.
 */
const ALLOWLIST = [
  {
    file: "artifacts/overhype-me/src/components/PhotoCropEditor.tsx",
    text: "busyLabel = \"Uploading…\",",
    why: "the prop's default; the editor renders busyLabel only beside its Loader2 (the Save button's busy branch).",
  },
  {
    file: "artifacts/overhype-me/src/components/profile/ProfilePhotoCard.tsx",
    text: "const busyLabel = checking ? CHECKING_PHOTO_LABEL : \"Saving…\";",
    why: "useProfilePhoto returns the busy words; every render of photo.busyLabel (ProfilePhotoCard, Profile's Add Photo) sits beside a Loader2 in the uploading branch.",
  },
  {
    file: "artifacts/overhype-me/src/lib/profilePhotoChoice.ts",
    text: "export const CHECKING_PHOTO_LABEL = \"Checking your photo…\";",
    why: "a shared constant; it is shown only through busyLabel, which every caller renders beside a Loader2 (PhotoCropEditor, ProfilePhotoCard, Profile).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/memberSheet/memberSheetView.ts",
    text: "return m.displayName ?? m.email ?? `${m.id.slice(0, 12)}…`;",
    why: "a shortened member id's ellipsis, naming a member with no name or email; no work is in flight.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"queued\": return \"Queued…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"drawing\": return \"Drawing…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"resuming\": return \"Picking back up…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"saving\": return \"Saving…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"retrying\": return \"Retrying shortly…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/PictureResult.tsx",
    text: "case \"rendering\": return \"Drawing…\";",
    why: "statusWords() returns the picture's words; Picture draws a BusyLabel beside them whenever the render is in flight (IN_FLIGHT).",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/GagsPanel.tsx",
    text: ": GAG_EXAMPLE_KINDS.some((k) => IN_FLIGHT.has(g.roles[k].working?.status ?? \"\")) ? [\"Drawing…\", \"busy\"]",
    why: "an entry of the gag list; GagList draws a Loader2 beside every entry whose tone is \"busy\".",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/reels/ReelGagCard.tsx",
    text: ": waiting || sending ? [\"Rendering…\", \"busy\"]",
    why: "an entry of the gag list; GagList draws a Loader2 beside every entry whose tone is \"busy\".",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/reels/ReelGagCard.tsx",
    text: ": asking ? [asking === \"draft\" ? \"Drafting…\" : \"Thinking…\", \"busy\"]",
    why: "an entry of the gag list; GagList draws a Loader2 beside every entry whose tone is \"busy\".",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/AiPictureFlow.tsx",
    text: "return \"Make it is disabled while we check your photo shows a person or a pet we can draw…\";",
    why: "A blocker string; the blocker paragraph wraps any blocker ending in … in <BusyLabel>.",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/AiPictureFlow.tsx",
    text: "return \"Make it is disabled while the permission wording loads…\";",
    why: "A blocker string; the blocker paragraph wraps any blocker ending in … in <BusyLabel>.",
  },
  {
    file: "artifacts/overhype-me/src/pages/admin/moderation.tsx",
    text: ": \"working…\";",
    why: "The prep pill's word; the pill draws its Loader2 for the same branch a few lines below.",
  },
  {
    file: "artifacts/overhype-me/src/pages/admin/billing.tsx",
    text: "? \"syncing…\"",
    why: "The sync row's {icon} is a Loader2 for the same running state, set just above.",
  },
  {
    file: "artifacts/overhype-me/src/pages/SubmitFact.tsx",
    text: "\"Complete verification above to start writing…\"",
    why: "A textarea placeholder (a multi-line prop), not a status: nothing is in flight.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/moderationQueueState.ts",
    text: "label: \"Analyzing the fact…\", spinner: true",
    why: "Carries spinner: true; moderation.tsx draws a Loader2 for every state that sets it.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/moderationQueueState.ts",
    text: "label: \"Writing gag ideas…\", spinner: true",
    why: "Carries spinner: true; moderation.tsx draws a Loader2 for every state that sets it.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/moderationQueueState.ts",
    text: "label: \"Rendering test images…\", spinner: true",
    why: "Carries spinner: true; moderation.tsx draws a Loader2 for every state that sets it.",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/pictureApi.ts",
    text: "queued: \"Waiting to start drawing…\",",
    why: "STATUS_WORDS; AiPictureFlow wraps it in <BusyLabel> while the picture is in flight.",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/pictureApi.ts",
    text: "drawing: \"Drawing your AI Image…\",",
    why: "STATUS_WORDS; AiPictureFlow wraps it in <BusyLabel> while the picture is in flight.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/gags/gagApi.ts",
    text: "return \"Drafting a description…\";",
    why: "draftingWords(); GagsPanel's description status line draws a Loader2 while drafting === \"drafting\".",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/AiPictureFlow.tsx",
    text: "return \"Make it is disabled while this fact's choices load…\";",
    why: "A blocker string; the blocker paragraph wraps any blocker ending in … in <BusyLabel>.",
  },
  {
    file: "artifacts/overhype-me/src/components/admin/helpSearch.ts",
    text: "return `${start > 0 ? \"…\" : \"\"}",
    why: "A search snippet's elision marks, not a status: nothing is in flight.",
  },
  {
    file: "artifacts/overhype-me/src/components/ai-picture/show/phrases.ts",
    text: "return `${QUEUED_PHRASE}…`;",
    why: "DrawingProgress's own animated show draws these phrases; it is the moving indicator.",
  },
  {
    file: "artifacts/overhype-me/src/pages/admin/syncStatusSummary.ts",
    text: "message: \"Sync in progress…\"",
    why: "The running summary; billing.tsx draws a Loader2 beside it for tone \"running\".",
  },
];

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      // generated/ holds the help bundle, built from docs/manual/ prose.
      if (name === "node_modules" || name === "__tests__" || name === "generated") continue;
      walk(p, out);
    } else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

function isSkippable(line) {
  const t = line.trim();
  if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return true;
  if (/placeholder=/.test(line)) return true;
  return false;
}

const violations = [];
for (const root of ROOTS) {
  for (const file of walk(root, [])) {
    const rel = relative(REPO_ROOT, file);
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      // A trailing comment is prose, not UI ("// he, she, they, …").
      const code = line.replace(/\s\/\/.*$/, "");
      if (isSkippable(line)) return;
      const tail = TRAILING.test(code) && PHRASE.test(lines.slice(Math.max(0, i - LOOKBACK), i).join(" ") + " " + code);
      if (!PHRASE.test(code) && !BARE_BUSY.test(code) && !tail) return;
      if (ALLOWLIST.some((a) => a.file === rel && line.includes(a.text))) return;
      const lo = Math.max(0, i - WINDOW_BEFORE);
      const hi = Math.min(lines.length, i + WINDOW_AFTER + 1);
      if (lines.slice(lo, hi).some((l) => SPINNER.test(l))) return;
      violations.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
}

if (violations.length) {
  console.error(
    `✗ ${violations.length} in-progress status message(s) with no spinner beside them ` +
      `(docs/ai-context/async-ui-status.md). Add a spinner (Loader2 with animate-spin) ` +
      `in the same element, or allowlist the line with its reason in ` +
      `scripts/check-async-status-spinner.mjs:\n`,
  );
  for (const v of violations) console.error("  " + v);
  process.exit(1);
}
console.log("✓ Every in-progress status message has a spinner beside it.");
