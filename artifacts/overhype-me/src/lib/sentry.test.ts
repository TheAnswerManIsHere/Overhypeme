import { vi, describe, it, expect, afterEach, beforeAll } from "vitest";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const { mockInit } = vi.hoisted(() => ({
  mockInit: vi.fn(),
}));

vi.mock("@sentry/react", () => ({
  init: mockInit,
  browserTracingIntegration: () => ({ name: "BrowserTracing" }),
  feedbackIntegration: () => ({ name: "Feedback" }),
}));

vi.mock("@workspace/redact", async (importOriginal) => {
  return importOriginal<typeof import("@workspace/redact")>();
});

type SentryHooks = {
  integrations: { name: string }[];
  replaysSessionSampleRate?: number;
  replaysOnErrorSampleRate?: number;
  sendDefaultPii: boolean;
  beforeSend: (event: Record<string, unknown>) => Record<string, unknown> | null;
  beforeSendTransaction: (event: Record<string, unknown>) => Record<string, unknown> | null;
  beforeBreadcrumb: (crumb: Record<string, unknown>) => Record<string, unknown>;
};

async function loadSentry(dropDebugEvents: boolean): Promise<{ mod: typeof import("./sentry"); hooks: SentryHooks }> {
  vi.resetModules();
  vi.stubEnv("VITE_DROP_DEBUG_EVENTS", dropDebugEvents ? "true" : "false");
  mockInit.mockClear();
  const mod = await import("./sentry");
  mod.startMonitoring();
  const initArg = mockInit.mock.calls[0][0] as SentryHooks;
  return { mod, hooks: initArg };
}

beforeAll(async () => {
  vi.stubEnv("VITE_DROP_DEBUG_EVENTS", "false");
  (await import("./sentry")).startMonitoring();
  vi.unstubAllEnvs();
  mockInit.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sentry.ts init options", () => {
  it("records no session replay: no replay integration and no replay sample rates (launch Phase 16, increment 3)", async () => {
    const { hooks } = await loadSentry(false);
    const names = hooks.integrations.map((i) => i.name);
    expect(names).not.toContain("Replay");
    expect(hooks.replaysSessionSampleRate).toBeUndefined();
    expect(hooks.replaysOnErrorSampleRate).toBeUndefined();
  });

  it("keeps the feedback widget", async () => {
    const { hooks } = await loadSentry(false);
    expect(hooks.integrations.map((i) => i.name)).toContain("Feedback");
  });

  it("keeps sendDefaultPii as false", async () => {
    const { hooks } = await loadSentry(false);
    expect(hooks.sendDefaultPii).toBe(false);
  });

  it("does nothing until telemetry starts it, then starts once", async () => {
    vi.resetModules();
    mockInit.mockClear();
    const mod = await import("./sentry");
    expect(mockInit).not.toHaveBeenCalled();
    mod.startMonitoring();
    mod.startMonitoring();
    expect(mockInit).toHaveBeenCalledOnce();
  });
});

describe("sentry.ts beforeSend filter", () => {
  it("drops events tagged debug:sentry-test when VITE_DROP_DEBUG_EVENTS=true", async () => {
    const { mod, hooks } = await loadSentry(true);
    mod.markNextEventAsDebugTest();
    const result = hooks.beforeSend({ tags: {} });
    expect(result).toBeNull();
  });

  it("passes events tagged debug:sentry-test through when VITE_DROP_DEBUG_EVENTS=false", async () => {
    const { mod, hooks } = await loadSentry(false);
    mod.markNextEventAsDebugTest();
    const result = hooks.beforeSend({ tags: {} });
    expect(result).not.toBeNull();
    expect((result as Record<string, unknown>).tags).toMatchObject({ debug: "sentry-test" });
  });

  it("passes untagged events through regardless of VITE_DROP_DEBUG_EVENTS=true", async () => {
    const { hooks } = await loadSentry(true);
    const event = { exception: { values: [{ type: "Error", value: "oops" }] } };
    const result = hooks.beforeSend(event);
    expect(result).not.toBeNull();
  });

  it("passes untagged events through regardless of VITE_DROP_DEBUG_EVENTS=false", async () => {
    const { hooks } = await loadSentry(false);
    const event = { exception: { values: [{ type: "Error", value: "oops" }] } };
    const result = hooks.beforeSend(event);
    expect(result).not.toBeNull();
  });

  it("scrubs token from request.url in beforeSend", async () => {
    const { hooks } = await loadSentry(false);
    const event = { request: { url: "https://example.com/api?token=secret&page=1" } };
    const result = hooks.beforeSend(event) as Record<string, { url: string }>;
    expect(result?.request?.url).not.toContain("secret");
    expect(result?.request?.url).toContain("page=1");
  });

  it("scrubs code from request.query_string in beforeSend", async () => {
    const { hooks } = await loadSentry(false);
    const event = { request: { query_string: "code=oauth-val&redirect=%2Fhome" } };
    const result = hooks.beforeSend(event) as Record<string, { query_string: string }>;
    expect(result?.request?.query_string).not.toContain("oauth-val");
    expect(result?.request?.query_string).toContain("redirect=");
  });

  it("removes cookies from request in beforeSend", async () => {
    const { hooks } = await loadSentry(false);
    const event = { request: { cookies: { session: "sess-id" }, url: "/api" } };
    const result = hooks.beforeSend(event) as Record<string, Record<string, unknown>>;
    expect(result?.request?.cookies).toBeUndefined();
  });
});

describe("sentry.ts drops what an email link scanner's visit reports", () => {
  // As recorded in all six production reports of 2026-12-19 to 2026-12-21 that carried it.
  const SCANNER_LINE = { category: "console", level: "info", message: "antifingerprint not defined yet. will try and handle event after its ready..." };
  const cutout = () => ({ message: "Face cut-out not drawn: image-failed", tags: { cutout_failure: "image-failed" } });
  const rejection = () => ({ exception: { values: [{ type: "UnhandledRejection", value: "Non-Error promise rejection captured with value: Object Not Found Matching Id:6, MethodName:update, ParamCount:4" }] } });

  it("sends nothing for the rest of the visit once the scanner's console line is seen", async () => {
    const { hooks } = await loadSentry(false);
    hooks.beforeBreadcrumb({ ...SCANNER_LINE });
    for (let i = 0; i < 150; i++) hooks.beforeBreadcrumb({ category: "fetch", data: { url: "/api/config" } });
    expect(hooks.beforeSend(cutout())).toBeNull();
    expect(hooks.beforeSend(rejection())).toBeNull();
  });

  it("still sends the same reports from a visit without that line", async () => {
    const { hooks } = await loadSentry(false);
    hooks.beforeBreadcrumb({ category: "console", level: "info", message: "ready" });
    hooks.beforeBreadcrumb({ category: "fetch", data: { url: "/api/config" } });
    expect(hooks.beforeSend(cutout())).not.toBeNull();
    expect(hooks.beforeSend(rejection())).not.toBeNull();
  });

  it("reads only the console: the same words anywhere else change nothing", async () => {
    const { hooks } = await loadSentry(false);
    hooks.beforeBreadcrumb({ ...SCANNER_LINE, category: "ui.click" });
    hooks.beforeBreadcrumb({ category: "console", level: "info", message: `someone wrote: ${SCANNER_LINE.message}` });
    expect(hooks.beforeSend(cutout())).not.toBeNull();
  });
});

describe("sentry.ts beforeSendTransaction filter", () => {
  it("scrubs token from request.url in beforeSendTransaction", async () => {
    const { hooks } = await loadSentry(false);
    const event = { request: { url: "https://example.com/track?token=tx-secret&view=home" } };
    const result = hooks.beforeSendTransaction(event) as Record<string, { url: string }>;
    expect(result?.request?.url).not.toContain("tx-secret");
    expect(result?.request?.url).toContain("view=home");
  });

  it("removes Authorization header in beforeSendTransaction", async () => {
    const { hooks } = await loadSentry(false);
    const event = {
      request: { headers: { Authorization: "Bearer tok", "content-type": "application/json" } },
    };
    const result = hooks.beforeSendTransaction(event) as Record<string, { headers: Record<string, string> }>;
    expect(result?.request?.headers?.Authorization).toBeUndefined();
    expect(result?.request?.headers?.["content-type"]).toBe("application/json");
  });

  it("passes transaction events with no sensitive data through unchanged", async () => {
    const { hooks } = await loadSentry(false);
    const event = { request: { url: "https://example.com/facts?page=2" } };
    const result = hooks.beforeSendTransaction(event) as Record<string, { url: string }>;
    expect(result?.request?.url).toBe("https://example.com/facts?page=2");
  });
});

describe("sentry.ts beforeBreadcrumb filter", () => {
  it("scrubs token from breadcrumb data.url", async () => {
    const { hooks } = await loadSentry(false);
    const crumb = { type: "http", data: { url: "https://example.com/api?token=bread-tok&ok=1" } };
    const result = hooks.beforeBreadcrumb(crumb) as Record<string, { url: string }>;
    expect(result?.data?.url).not.toContain("bread-tok");
    expect(result?.data?.url).toContain("ok=1");
  });

  it("scrubs code from breadcrumb data.from in navigation breadcrumbs", async () => {
    const { hooks } = await loadSentry(false);
    const crumb = {
      type: "navigation",
      data: { from: "/callback?code=nav-secret&state=s", to: "/dashboard" },
    };
    const result = hooks.beforeBreadcrumb(crumb) as Record<string, { from: string; to: string }>;
    expect(result?.data?.from).not.toContain("nav-secret");
    expect(result?.data?.to).toBe("/dashboard");
  });

  it("scrubs token from breadcrumb data.to in navigation breadcrumbs", async () => {
    const { hooks } = await loadSentry(false);
    const crumb = {
      type: "navigation",
      data: { from: "/home", to: "/verify?token=magic-link" },
    };
    const result = hooks.beforeBreadcrumb(crumb) as Record<string, { from: string; to: string }>;
    expect(result?.data?.to).not.toContain("magic-link");
    expect(result?.data?.from).toBe("/home");
  });

  it("leaves breadcrumbs with no sensitive params unchanged", async () => {
    const { hooks } = await loadSentry(false);
    const crumb = { type: "http", data: { url: "https://example.com/facts?page=3" } };
    const result = hooks.beforeBreadcrumb(crumb) as Record<string, { url: string }>;
    expect(result?.data?.url).toBe("https://example.com/facts?page=3");
  });

  it("does not throw on breadcrumbs with no data", async () => {
    const { hooks } = await loadSentry(false);
    const crumb = { message: "user clicked button" };
    expect(() => hooks.beforeBreadcrumb(crumb)).not.toThrow();
  });
});

describe("sentry.ts keeps a Seed invite's token out of monitoring (launch Phase 13, increment 4)", () => {
  const TOKEN = "f".repeat(64);
  const page = `https://overhype.me/invite#t=${TOKEN}`;

  it("drops the fragment from an error's page address and from a navigation breadcrumb", async () => {
    const { hooks } = await loadSentry(false);
    const event = hooks.beforeSend({ request: { url: page } });
    expect(JSON.stringify(event)).not.toContain(TOKEN);
    const crumb = hooks.beforeBreadcrumb({ category: "navigation", data: { from: `/invite#t=${TOKEN}`, to: "/invite" } });
    expect(JSON.stringify(crumb)).not.toContain(TOKEN);
  });

  it("drops it from a transaction's page address, its trace and its spans", async () => {
    const { hooks } = await loadSentry(false);
    const tx = hooks.beforeSendTransaction({
      request: { url: page },
      contexts: { trace: { data: { "url.full": page } } },
      spans: [{ data: { url: page, "http.url": page } }],
    });
    expect(JSON.stringify(tx)).not.toContain(TOKEN);
  });
});
