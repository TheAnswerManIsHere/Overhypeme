// Before any schema is built: zod must never probe `new Function` under the
// web CSP (lib/zodConfig.ts).
import "./lib/zodConfig";
// Then: in development, take the preview key out of the page address before
// error monitoring starts and could record it (launch Phase 14, increment 3).
import { devPreviewKey, DEV_PREVIEW_HEADER } from "./lib/devPreviewUnlock";
// Telemetry must start before App renders so error monitoring can capture render errors.
import { startTelemetry } from "./lib/telemetry";
import { inspectForReadOnly } from "./lib/readOnlyNotice";
import { inspectForInviteRefusal } from "./lib/inviteOnly";
import { readBearerToken } from "./lib/bearerToken";
import { readSupportCredential, SUPPORT_VIEWING_HEADER } from "./lib/supportViewing";
import { inspectForSupportRefusal } from "./lib/supportViewingState";
import { startMonitoring } from "./lib/sentry";
import { recordLastSignIn } from "./lib/lastSignIn";
import { installDevReloadHold } from "./lib/devReloadHold";
import { createRoot } from "react-dom/client";
import App from "./App";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/oswald/500.css";
import "@fontsource/oswald/600.css";
import "@fontsource/oswald/700.css";
import "./index.css";

// A sign-in that just succeeded marks its method for this device's "Last used"
// badge (Issue #846): every sign-in ends in a full page load, so once is enough.
recordLastSignIn();

// Development only: a live-update link lost while the page was in the
// background (iPad Safari after Cmd+Tab) asks before reloading, instead of
// Vite reloading at once (lib/devReloadHold.ts). `import.meta.hot` is absent in a build.
if (import.meta.hot) installDevReloadHold(import.meta.hot);

// ---------------------------------------------------------------------------
// Global fetch interceptor — attaches Authorization: Bearer <token> to every
// /api/ request when a token is stored in localStorage (auth_token key).
// This bypasses iframe cookie restrictions that plague Replit's preview pane.
// ---------------------------------------------------------------------------

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function isMutatingMethod(method: string): boolean {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

const _originalFetch = window.fetch.bind(window);
window.fetch = function (input, init) {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : (input as Request).url;

  if (url.startsWith("/api/") || url.includes("/api/")) {
    const headers = new Headers((init?.headers as HeadersInit) ?? {});

    // Development only: the dev preview's API needs its key (lib/devPreviewUnlock.ts).
    const previewKey = devPreviewKey();
    if (previewKey && !headers.has(DEV_PREVIEW_HEADER)) headers.set(DEV_PREVIEW_HEADER, previewKey);

    // Sign in as a member (increment 5): a tab viewing as a member sends its
    // support credential on every request and no Bearer beside it, so the
    // server answers it as the member and nothing else.
    const support = readSupportCredential();
    if (support) {
      headers.set(SUPPORT_VIEWING_HEADER, support);
      headers.delete("Authorization");
    } else {
      const token = readBearerToken();
      if (token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }

    const method = (init?.method ?? (input as Request)?.method ?? "GET");
    if (isMutatingMethod(method) && !headers.has("X-CSRF-Token")) {
      const csrfToken = readCookie("csrf_token");
      if (csrfToken) {
        headers.set("X-CSRF-Token", csrfToken);
      }
    }

    init = { ...init, headers };

    // Read-only mode (launch Phase 16, increment 4): a refused write raises
    // the site-wide notice; the caller still reads the response as before.
    // Sign in as a member: a request refused because the viewing ended locks
    // the page at once (SupportViewingBar); the caller still reads the response.
    return _originalFetch(input, init).then((response) => {
      void inspectForReadOnly(response);
      // The invite gate (launch Phase 18): a contribution refused because the
      // account came in without an invite shows the invite-only screen.
      void inspectForInviteRefusal(response);
      if (support) void inspectForSupportRefusal(url, response);
      return response;
    });
  }

  return _originalFetch(input, init);
};

// A tab viewing as a member sends nothing to analytics, so nothing in it is
// attributed to the member (increment 5, rule 6); error monitoring still runs.
if (readSupportCredential()) startMonitoring();
else startTelemetry();

createRoot(document.getElementById("root")!).render(<App />);
