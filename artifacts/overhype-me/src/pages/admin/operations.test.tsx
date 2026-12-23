/**
 * The Operations page never shows a reading it does not have (launch Phase 16,
 * Issue #1029): a failed first load is not a healthy page, incidents Sentry
 * cannot supply read "unavailable" rather than "none", and the test alert
 * says whether it will ring.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminOperations from "./operations";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { __resetReadOnlyNoticeForTests } from "@/lib/readOnlyNotice";

const LANE = { lane: "render", liveInstanceCount: 1, lastScheduledAt: new Date().toISOString(), inFlightCount: 0, stalled: false };

function stub(payload: unknown, rings: boolean | "not_connected" = true, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes("/test-alert")) {
      return new Response(JSON.stringify(rings === "not_connected" ? { sent: false, reason: "not_connected" } : { sent: true, rings }), { status: 200 });
    }
    return new Response(JSON.stringify(payload), { status });
  }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); __resetReadOnlyNoticeForTests(); });

describe("Operations page", () => {
  it("shows the Someone Else switch off by default, asks before turning it on, and shows who changed it last (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1)", async () => {
    const puts: boolean[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/someone-else") && init?.method === "PUT") {
        const on = (JSON.parse(String(init.body)) as { on: boolean }).on;
        puts.push(on);
        return new Response(JSON.stringify({ someoneElse: { status: "ok", state: { on, savedAt: "2026-12-03T12:00:00Z", savedBy: "David" } } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] },
        someoneElse: { status: "ok", state: { on: false, savedAt: null, savedBy: null } },
      }), { status: 200 });
    }));
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    render(<AdminOperations />);
    expect((await screen.findByTestId("someone-else-state")).textContent).toMatch(/^Off:/);
    expect(screen.getByTestId("someone-else-last-change").textContent).toContain("Never changed: off by default.");

    fireEvent.click(screen.getByTestId("someone-else-toggle"));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(puts, "declining the question saves nothing").toEqual([]);

    fireEvent.click(screen.getByTestId("someone-else-toggle"));
    await waitFor(() => expect(screen.getByTestId("someone-else-state").textContent).toMatch(/^On:/));
    expect(puts).toEqual([true]);
    expect(screen.getByTestId("someone-else-last-change").textContent).toContain("by David");

    fireEvent.click(screen.getByTestId("someone-else-toggle"));
    await waitFor(() => expect(screen.getByTestId("someone-else-state").textContent).toMatch(/^Off:/));
    expect(ask, "turning it off asks nothing").toHaveBeenCalledTimes(2);
  });

  describe.each([
    { panel: "someone-else", key: "someoneElse", held: (on: boolean) => ({ status: "ok", state: { on, savedAt: null, savedBy: null } }) },
    { panel: "read-only", key: "readOnly", held: (on: boolean) => ({ instanceId: "abcdef0123", enforcing: on ? "on" : "off", aiPaused: false, status: "ok", confirmedAt: null, savedAt: null, refreshSeconds: 30 }) },
  ])("a $panel save that fails (#1534)", ({ panel, key, held }) => {
    /** The page with the switch off, a save that answers `put`, and every read after it held until `release`. */
    async function saveAnswering(put: () => Promise<Response>, onAfter: boolean) {
      let release = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      let saved = false;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes(`/${panel}`) && init?.method === "PUT") { saved = true; return put(); }
        const after = saved;
        if (after) await gate;
        return new Response(JSON.stringify({
          checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] },
          [key]: held(after && onAfter),
        }), { status: 200 });
      }));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<AdminOperations />);
      fireEvent.click(await screen.findByTestId(`${panel}-toggle`));
      return { release };
    }

    it.each([
      ["whose reply never arrived", () => Promise.reject(new TypeError("Failed to fetch"))],
      ["answered by the network in front of the server", () => Promise.resolve(new Response("<html>", { status: 504 }))],
      ["whose reply was cut off", () => Promise.resolve(new Response("{", { status: 200 }))],
    ])("%s may have taken effect: the state is unconfirmed until it is read again, at once", async (_, put) => {
      const { release } = await saveAnswering(put, true);
      const warning = await screen.findByTestId(`${panel}-unconfirmed`);
      expect(warning.textContent).toContain("may have taken effect");
      expect(screen.getByTestId(`${panel}-panel`).textContent).not.toContain("Nothing changed");
      release();
      await waitFor(() => expect(screen.getByTestId(`${panel}-state`).textContent).toMatch(/^On:/));
      expect(screen.queryByTestId(`${panel}-unconfirmed`)).toBeNull();
    });

    /** The page with every read and save held, each settled by the test in the order it chooses. */
    async function heldPage() {
      type Held = { answer: (r: Response) => Promise<void>; drop: () => Promise<void> };
      const reads: Held[] = [];
      const saves: Held[] = [];
      vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((ok, no) => {
        if (!String(input).includes("/admin/operations")) return ok(new Response("{}", { status: 404 }));
        (init?.method === "PUT" ? saves : reads).push({
          answer: async (r) => { await act(async () => { ok(r); await new Promise((done) => setTimeout(done, 0)); }); },
          drop: async () => { await act(async () => { no(new TypeError("Failed to fetch")); await new Promise((done) => setTimeout(done, 0)); }); },
        });
      })));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(<AdminOperations />);
      const page = (on: boolean) => new Response(JSON.stringify({
        checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, [key]: held(on),
      }), { status: 200 });
      await reads[0].answer(page(false));
      return { reads, saves, page, press: () => fireEvent.click(screen.getByTestId(`${panel}-toggle`)) };
    }

    it("stays unconfirmed when a read asked for before the failure answers after it, until a later read answers", async () => {
      const { reads, saves, page, press } = await heldPage();
      document.dispatchEvent(new Event("visibilitychange"));
      press();
      await saves[0].drop();
      expect(reads).toHaveLength(3);
      await reads[1].answer(page(false));
      expect(screen.queryByTestId(`${panel}-unconfirmed`), "the older read settles nothing").not.toBeNull();
      await reads[2].drop();
      expect(screen.queryByTestId(`${panel}-unconfirmed`), "nor does a reread that failed").not.toBeNull();
      document.dispatchEvent(new Event("visibilitychange"));
      await reads[3].answer(page(false));
      expect(screen.queryByTestId(`${panel}-unconfirmed`), "a later read does, even with the same value").toBeNull();
    });

    it("stays unconfirmed when the next try is refused, which speaks only for that try", async () => {
      const { reads, saves, page, press } = await heldPage();
      press();
      await saves[0].drop();
      press();
      expect(screen.queryByTestId(`${panel}-unconfirmed`)).not.toBeNull();
      await saves[1].answer(new Response("{}", { status: 503 }));
      expect(screen.queryByTestId(`${panel}-unconfirmed`)).not.toBeNull();
      const text = screen.getByTestId(`${panel}-panel`).textContent;
      expect(text).toContain("The latest try was refused (HTTP 503) and changed nothing.");
      expect(text).not.toContain("Nothing changed.");
      await reads[1].answer(page(true));
      expect(screen.queryByTestId(`${panel}-unconfirmed`)).toBeNull();
      expect(screen.getByTestId(`${panel}-state`).textContent).toMatch(/^On:/);
    });

    it("that the server refused says nothing changed", async () => {
      const { release } = await saveAnswering(() => Promise.resolve(new Response(JSON.stringify({ error: "no" }), { status: 503 })), false);
      release();
      await waitFor(() => expect(screen.getByTestId(`${panel}-panel`).textContent).toContain("Nothing changed."));
      expect(screen.queryByTestId(`${panel}-unconfirmed`)).toBeNull();
      expect(screen.getByTestId(`${panel}-state`).textContent).toMatch(/^Off:/);
    });
  });

  it("says the Someone Else switch could not be read, never that it is off", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, someoneElse: { status: "unavailable" } });
    render(<AdminOperations />);
    expect((await screen.findByTestId("someone-else-unavailable")).textContent).toContain("could not be read");
    expect(screen.queryByTestId("someone-else-toggle")).toBeNull();
  });

  it("says a failed first load is not a healthy reading", async () => {
    stub({ error: "boom" }, true, 500);
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-load-error")).textContent).toContain("not a healthy reading");
    expect(screen.queryByTestId("operations-lanes")).toBeNull();
  });

  it("shows incidents as unavailable, not as none, when Sentry cannot be read", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "unavailable", reason: "unreachable" } });
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-incidents-unavailable")).textContent).toContain("Unavailable");
    expect(screen.queryByTestId("operations-incidents-none")).toBeNull();
    expect(screen.getByTestId("operations-lanes").textContent).toContain("running");
  });

  it("says the access key needs replacing, not that Sentry is unreachable, when Sentry rejects it", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "unavailable", reason: "refused" } });
    render(<AdminOperations />);
    const text = (await screen.findByTestId("operations-incidents-unavailable")).textContent ?? "";
    expect(text).toContain("rejected the server's access key");
    expect(text).not.toContain("could not be reached");
  });

  it("lists incidents with their source and a link to Sentry", async () => {
    stub({
      checkedAt: new Date().toISOString(),
      lanes: { status: "ok", lanes: [{ ...LANE, stalled: true }] },
      incidents: { status: "ok", incidents: [{ title: "Downtime detected", source: "site_down", label: "Site down", ongoing: false, lastSeen: new Date().toISOString(), count: 3, link: "https://sentry.example/1" }] },
    });
    render(<AdminOperations />);
    const list = await screen.findByTestId("operations-incidents");
    expect(list.textContent).toContain("Site down");
    expect(list.textContent).toContain("resolved");
    expect(screen.getByRole("link", { name: /Open in Sentry/ }).getAttribute("href")).toBe("https://sentry.example/1");
    expect(screen.getByTestId("operations-lanes").textContent).toContain("stopped");
  });

  it("says plainly when the server is not connected to Sentry, never that it sent", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] } }, "not_connected");
    render(<AdminOperations />);
    fireEvent.click(await screen.findByTestId("operations-test-alert"));
    await waitFor(() => expect(screen.getByTestId("operations-test-not-connected").textContent).toContain("not connected to Sentry"));
    expect(screen.queryByTestId("operations-test-sent")).toBeNull();
  });

  it("says a test alert from a non-live site does not ring", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] } }, false);
    render(<AdminOperations />);
    fireEvent.click(await screen.findByTestId("operations-test-alert"));
    await waitFor(() => expect(screen.getByTestId("operations-test-sent").textContent).toContain("does not ring"));
  });
  const verdict = (over: Record<string, unknown>) => ({
    checkedAt: new Date().toISOString(),
    healthy: true,
    tasks: { status: "ok", healthy: true, detail: [{ id: "content_purge", label: "Deleted content purge", cadenceMs: 3_600_000, lastCompletedAt: new Date().toISOString(), dueBy: new Date().toISOString(), overdue: false }] },
    jobs: { status: "ok", healthy: true, detail: { unclaimedQueues: [], held: [] } },
    payments: { status: "ok", healthy: true, detail: { expected: 4, unprocessed: 0, oldestUnprocessedAt: null } },
    ...over,
  });
  const withAlerts = (health: unknown) => ({
    checkedAt: new Date().toISOString(),
    lanes: { status: "ok", lanes: [LANE] },
    incidents: { status: "ok", incidents: [] },
    alerts: { status: "ok", health },
  });

  it("shows what the uptime check reads, part by part", async () => {
    stub(withAlerts(verdict({})));
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-alert-verdict")).textContent).toContain("reads 200");
    expect(screen.getByTestId("operations-tasks").textContent).toContain("Deleted content purge");
    expect(screen.getByTestId("operations-payments").textContent).toContain("4 checked");
  });

  it("names the part that is failing, and never calls an unjudged part healthy", async () => {
    stub(withAlerts(verdict({
      healthy: false,
      jobs: { status: "ok", healthy: false, detail: { unclaimedQueues: [], held: [{ id: 7, queue: "operations_drill", heldForMs: 180_000 }] } },
      payments: { status: "unjudgeable", reason: "incomplete" },
    })));
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-alert-verdict")).textContent).toContain("503");
    expect(screen.getByTestId("operations-jobs").textContent).toContain("operations_drill job 7: held for 3 min");
    expect(screen.getByTestId("operations-payments-unjudgeable").textContent).toContain("not a healthy reading");
    expect(screen.getByTestId("operations-payments-icon-unjudgeable")).toBeTruthy();
  });

  describe("Stripe delivery checks (Operations watch, Phase 1)", () => {
    const at = "2026-12-17T10:03:00Z";
    const check = (over: Record<string, unknown>) => ({
      id: "stripe_heartbeat", label: "Stripe delivers a test event to this site", status: "passing",
      reason: "Stripe's test event for this hour arrived as a signed delivery and was processed.",
      failing: false, overdue: false, failingSince: null, lastAttemptAt: at, lastPassAt: at, lastJudgedAt: at, ...over,
    });
    const show = async (canary: unknown, healthy = true) => {
      stub(withAlerts(verdict({ healthy, canary })));
      render(<AdminOperations />);
      await screen.findByTestId("operations-alert-verdict");
    };

    it("shows a passing check with its last attempt and pass", async () => {
      await show({ status: "ok", healthy: true, detail: { checks: [check({})] } });
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-reason").textContent).toContain("arrived as a signed delivery");
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-icon-ok")).toBeTruthy();
      expect(screen.getByTestId("operations-canary-stripe_heartbeat").textContent).toContain("last pass");
      expect(screen.getByTestId("operations-canary-probe-elsewhere").textContent).toContain("runs from production");
    });

    it("shows each state in words a person can act on", async () => {
      const checks = [
        check({ status: "failing", failing: true, failingSince: at, reason: "Replit answered the payment address with a 307 redirect to replit.com: Private preview may be on (Repl → Networking).", id: "dev_webhook_probe", label: "The development site's payment address answers from outside" }),
        check({ status: "not_running", reason: "Not running in live mode: the hourly test event is sent only in test mode until its live check is proven safe." }),
      ];
      await show({ status: "ok", healthy: false, detail: { checks } }, false);
      expect(screen.getByTestId("operations-canary-dev_webhook_probe-reason").textContent).toContain("Private preview may be on (Repl → Networking)");
      expect(screen.getByTestId("operations-canary-dev_webhook_probe-icon-failing")).toBeTruthy();
      expect(screen.getByTestId("operations-canary-dev_webhook_probe").textContent).toContain("failing since");
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-reason").textContent).toContain("Not running in live mode");
      expect(screen.queryByTestId("operations-canary-probe-elsewhere")).toBeNull();
    });

    it("names a stopped check, even when its last state was a pass", async () => {
      await show({ status: "ok", healthy: false, detail: { checks: [check({ overdue: true })] } }, false);
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-overdue").textContent).toContain("stopped running");
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-icon-failing")).toBeTruthy();
    });

    it("shows a check that has never run, and states with no reason of their own", async () => {
      await show({ status: "ok", healthy: true, detail: { checks: [check({ status: "never", reason: null, lastAttemptAt: null, lastPassAt: null }), check({ id: "x", status: "asleep", reason: null })] } });
      expect(screen.getByTestId("operations-canary-stripe_heartbeat-reason").textContent).toContain("Not run yet");
      expect(screen.getByTestId("operations-canary-stripe_heartbeat").textContent).toContain("no attempt yet");
      expect(screen.getByTestId("operations-canary-x-reason").textContent).toContain("asleep, not checked");
    });

    it("never calls an unreadable record healthy", async () => {
      await show({ status: "unjudgeable" }, false);
      expect(screen.getByTestId("operations-canary-unjudgeable").textContent).toContain("not a healthy reading");
      expect(screen.getByTestId("operations-canary-icon-unjudgeable")).toBeTruthy();
    });

    it("says no check runs where Stripe is the test double", async () => {
      await show({ status: "ok", healthy: true, detail: { checks: [] } });
      expect(screen.getByTestId("operations-canary-none").textContent).toContain("test double");
    });
  });

  it("says the verdict is unavailable rather than showing nothing", async () => {
    stub({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, alerts: { status: "unavailable" } });
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-alerts-unavailable")).textContent).toContain("not a healthy reading");
  });

  it("lists each health change with the parts that failed, newest first (launch Phase 18, increment 2)", async () => {
    stub({
      checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "ok", incidents: [] },
      healthRecord: {
        status: "ok",
        unstored: null,
        sentryLink: null,
        transitions: [
          { at: "2026-12-10T12:05:00Z", verdict: "healthy", failedParts: [] },
          { at: "2026-12-10T12:00:00Z", verdict: "unhealthy", failedParts: [{ part: "lanes", state: "unhealthy", reason: "stalled: bulk" }, { part: "payments", state: "unjudgeable", reason: "stripe_unavailable" }] },
        ],
      },
    });
    render(<AdminOperations />);
    const items = (await screen.findByTestId("operations-health-record")).querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("Healthy again");
    expect(items[1]!.textContent).toContain("Unhealthy");
    expect(items[1]!.textContent).toContain("Background work: stalled: bulk");
    expect(items[1]!.textContent).toContain("Stripe events: could not be judged (stripe_unavailable)");
    expect(screen.queryByTestId("operations-health-unstored")).toBeNull();
  });

  it("says a health change could not be stored and points to Sentry; an unreadable record is never read as no change", async () => {
    stub({
      checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "ok", incidents: [] },
      healthRecord: {
        status: "unavailable",
        unstored: { at: "2026-12-10T12:00:00Z", verdict: "unjudgeable", failedParts: [] },
        sentryLink: "https://sentry.io/organizations/overhypeme/issues/?query=operational_diagnosis%3Ahealth_transition_unstored",
      },
    });
    render(<AdminOperations />);
    const note = await screen.findByTestId("operations-health-unstored");
    expect(note.textContent).toContain("could not be stored");
    expect(note.querySelector("a")?.getAttribute("href")).toContain("health_transition_unstored");
    expect(screen.getByTestId("operations-health-record-unavailable").textContent).toContain("does not mean nothing changed");
    expect(screen.queryByTestId("operations-health-record-none")).toBeNull();
  });

  it("says when there was no health change in the last 30 days", async () => {
    stub({
      checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "ok", incidents: [] },
      healthRecord: { status: "ok", transitions: [], unstored: null, sentryLink: null },
    });
    render(<AdminOperations />);
    expect((await screen.findByTestId("operations-health-record-none")).textContent).toContain("No change in the last 30 days.");
  });

  it("runs the spend-recording drill only after asking, and says whether the alert fired and re-armed (launch Phase 18, increment 3)", async () => {
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/spend-drill")) {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ failures: [], rang: true, rearmed: true, rings: false }), { status: 200 });
      }
      return new Response(JSON.stringify({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "ok", incidents: [] } }), { status: 200 });
    }));
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    render(<AdminOperations />);
    fireEvent.click(await screen.findByTestId("operations-spend-drill"));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(posts, "declining runs nothing").toEqual([]);
    fireEvent.click(screen.getByTestId("operations-spend-drill"));
    const result = await screen.findByTestId("operations-spend-drill-result");
    expect(posts).toEqual([{ confirm: "spend" }]);
    expect(result.textContent).toContain("The alert fired on the third failure and the success re-armed it");
    expect(result.textContent).toContain("the phone will not ring");
  });

  it("calls a drill whose alert did not fire a fault, never a pass", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/spend-drill")) return new Response(JSON.stringify({ failures: [], rang: false, rearmed: false, rings: false }), { status: 200 });
      return new Response(JSON.stringify({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [LANE] }, incidents: { status: "ok", incidents: [] } }), { status: 200 });
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AdminOperations />);
    fireEvent.click(await screen.findByTestId("operations-spend-drill"));
    expect((await screen.findByTestId("operations-spend-drill-result")).textContent).toContain("That is a fault in the check, not a pass.");
  });

  it("starts the drill and says when it will read as stuck", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/drill")) return new Response(JSON.stringify({ started: true, alreadyRunning: false, jobId: 1, holdMinutes: 10, alertAfterMinutes: 2 }), { status: 200 });
      return new Response(JSON.stringify(withAlerts(verdict({}))), { status: 200 });
    }));
    render(<AdminOperations />);
    fireEvent.click(await screen.findByTestId("operations-drill"));
    await waitFor(() => expect(screen.getByTestId("operations-drill-started").textContent).toContain("stuck after 2 minutes"));
  });
  it("shows and hides the site-wide notice in this tab as soon as the switch is saved, without waiting for its next read (Issue #1111)", async () => {
    const readOnly = (enforcing: "on" | "off") => ({ instanceId: "abcdef0123", enforcing, aiPaused: false, status: "ok", confirmedAt: new Date().toISOString(), savedAt: new Date().toISOString(), refreshSeconds: 30 });
    const configReads: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // The notice's own read keeps answering "off", as another server that has
      // not yet picked the change up would: only the save can show the notice.
      if (url.includes("/api/config")) { configReads.push(url); return new Response(JSON.stringify({ readOnlyMode: false }), { status: 200 }); }
      if (url.includes("/read-only") && init?.method === "PUT") {
        const on = (JSON.parse(String(init.body)) as { on: boolean }).on;
        return new Response(JSON.stringify({ readOnly: readOnly(on ? "on" : "off") }), { status: 200 });
      }
      return new Response(JSON.stringify({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, readOnly: readOnly("off") }), { status: 200 });
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<><ReadOnlyNotice /><AdminOperations /></>);
    await waitFor(() => expect(configReads.length).toBe(1));
    expect(screen.queryByTestId("read-only-notice")).toBeNull();

    fireEvent.click(await screen.findByTestId("read-only-toggle"));
    await waitFor(() => expect(screen.getByTestId("read-only-state").textContent).toMatch(/^On:/));
    expect(screen.getByTestId("read-only-notice")).toBeTruthy();

    fireEvent.click(screen.getByTestId("read-only-toggle"));
    await waitFor(() => expect(screen.getByTestId("read-only-state").textContent).toMatch(/^Off:/));
    expect(screen.queryByTestId("read-only-notice")).toBeNull();
    expect(configReads.length, "no read of the switch was needed").toBe(1);
  });
  it("shows the saved switch and an AI pause as separate causes, and keeps the notice when only the switch goes off", async () => {
    const readOnly = (enforcing: "on" | "off") => ({ instanceId: "abcdef0123", enforcing, aiPaused: true, status: "ok", confirmedAt: new Date().toISOString(), savedAt: new Date().toISOString(), refreshSeconds: 30 });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/config")) return new Response(JSON.stringify({ readOnlyMode: true }), { status: 200 });
      if (url.includes("/costs/pause")) return new Response(JSON.stringify({ state: { paused: true } }), { status: 200 });
      if (url.includes("/read-only") && init?.method === "PUT") return new Response(JSON.stringify({ readOnly: readOnly("off") }), { status: 200 });
      return new Response(JSON.stringify({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, readOnly: readOnly("on") }), { status: 200 });
    }));
    render(<><ReadOnlyNotice /><AdminOperations /></>);
    expect((await screen.findByTestId("read-only-ai-paused")).textContent).toContain("read-only until you turn both off");
    expect(screen.getByTestId("read-only-state").textContent).toMatch(/^On:/);
    fireEvent.click(screen.getByTestId("read-only-toggle"));
    await waitFor(() => expect(screen.getByTestId("read-only-state").textContent).toMatch(/^Off:/));
    expect(screen.getByTestId("read-only-ai-paused").textContent).toContain("read-only right now anyway");
    expect(screen.getByTestId("read-only-notice"), "the AI pause still holds the site read-only").toBeTruthy();
  });
  it("keeps the notice in this tab when a server that has not picked the save up answers the next read (Issue #1114)", async () => {
    const readOnly = (enforcing: "on" | "off") => ({ instanceId: "abcdef0123", enforcing, aiPaused: false, status: "ok", confirmedAt: new Date().toISOString(), savedAt: new Date().toISOString(), refreshSeconds: 30 });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // Every read of the public config reaches a server still holding "off".
      if (url.includes("/api/config")) return new Response(JSON.stringify({ readOnlyMode: false }), { status: 200 });
      if (url.includes("/read-only") && init?.method === "PUT") return new Response(JSON.stringify({ readOnly: readOnly("on") }), { status: 200 });
      return new Response(JSON.stringify({ checkedAt: new Date().toISOString(), lanes: { status: "ok", lanes: [] }, incidents: { status: "ok", incidents: [] }, readOnly: readOnly("off") }), { status: 200 });
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<><ReadOnlyNotice /><AdminOperations /></>);
    fireEvent.click(await screen.findByTestId("read-only-toggle"));
    await waitFor(() => expect(screen.getByTestId("read-only-notice")).toBeTruthy());

    // The tab returns to view a moment later: the notice reads the switch again.
    const reads = vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("/api/config")).length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("/api/config")).length).toBe(reads + 1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId("read-only-notice"), "the stale answer did not take the notice away").toBeTruthy();
  });
});
