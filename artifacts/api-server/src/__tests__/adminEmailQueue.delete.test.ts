/**
 * Integration tests for /admin/email-queue: DELETE (Task #259), and what GET
 * tells the page (Issue #1971).
 *
 * Verifies that DELETE:
 *  - deletes only rows with the requested status (delivered or abandoned)
 *  - leaves rows with other statuses untouched
 *  - rejects missing or invalid status query params with 400
 *  - returns 401 for unauthenticated requests
 *  - returns 403 for authenticated non-admin requests
 *
 * Each test manages its own DB rows (prefixed "test:t259") and cleans up
 * after itself. A shared HTTP test server (started once per sub-suite) is used
 * for all request assertions.
 */

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { asyncJobsTable, usersTable } from "@workspace/db/schema";
import { eq, and, count, sql } from "drizzle-orm";

import { CODE_SETTINGS } from "../lib/codeSettings.js";
import adminRouter from "../routes/admin.js";
import { buildTestApp, type FakeAuth } from "./helpers/buildTestApp.js";
import { TEST_KIND_PREFIX } from "./helpers/testConstants.js";


const TEST_TAG = `${TEST_KIND_PREFIX}t259`;

// ── DB helpers ────────────────────────────────────────────────────────────────

async function insertOutboxRow(status: string) {
  // Use a far-future nextAttemptAt so that the async-jobs worker in concurrently
  // running test files never picks up these rows and mutates their status
  // mid-test. This test suite only exercises the DELETE endpoint, not delivery
  // behaviour, so the scheduled time is irrelevant to what is being tested here.
  const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  const [row] = await db.insert(asyncJobsTable).values({
    queue: "email",
    payload: {
      to:      "test@example.com",
      subject: "Test subject",
      text:    "Test body",
      html:    "<p>Test</p>",
      kind:    TEST_TAG,
    },
    status,
    attempts:      1,
    maxAttempts:   5,
    nextAttemptAt: farFuture,
  }).returning();
  return row!;
}

async function getTestRows() {
  return db.select().from(asyncJobsTable).where(and(
    eq(asyncJobsTable.queue, "email"),
    sql`${asyncJobsTable.payload}->>'kind' = ${TEST_TAG}`,
  ));
}

async function cleanupTestOutboxRows() {
  await db.delete(asyncJobsTable).where(and(
    eq(asyncJobsTable.queue, "email"),
    sql`${asyncJobsTable.payload}->>'kind' = ${TEST_TAG}`,
  ));
}


async function createTestUser(opts: { isAdmin: boolean }) {
  const id = `t259_${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    membershipTier: "registered",
    isAdmin: opts.isAdmin,
  });
  return id;
}

async function deleteTestUser(id: string) {
  await db.delete(usersTable).where(eq(usersTable.id, id));
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

function startServer(app: express.Express): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function deleteRequest(
  server: http.Server,
  path: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const addr = server.address() as { port: number };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: addr.port,
        path,
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk: string) => (data += chunk));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode!, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode!, body: { raw: data } });
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

// ── Suite setup ───────────────────────────────────────────────────────────────

describe("DELETE /admin/email-queue", () => {
  let adminUserId: string;
  let nonAdminUserId: string;

  before(async () => {
    adminUserId    = await createTestUser({ isAdmin: true });
    nonAdminUserId = await createTestUser({ isAdmin: false });
  });

  after(async () => {
    await cleanupTestOutboxRows();
    await deleteTestUser(adminUserId);
    await deleteTestUser(nonAdminUserId);
  });

  beforeEach(async () => {
    await cleanupTestOutboxRows();
  });

  // ── Authorisation ──────────────────────────────────────────────────────────

  describe("auth enforcement", () => {
    it("returns 401 for unauthenticated requests", async () => {
      const app    = buildTestApp({ kind: "unauthenticated" }, adminRouter);
      const server = await startServer(app);
      try {
        const { status } = await deleteRequest(
          server,
          "/api/admin/email-queue?status=done",
        );
        assert.equal(status, 401, "unauthenticated request should receive 401");
      } finally {
        await closeServer(server);
      }
    });

    it("returns 403 for authenticated non-admin requests", async () => {
      const app    = buildTestApp({ kind: "authenticated", userId: nonAdminUserId }, adminRouter);
      const server = await startServer(app);
      try {
        const { status } = await deleteRequest(
          server,
          "/api/admin/email-queue?status=done",
        );
        assert.equal(status, 403, "non-admin request should receive 403");
      } finally {
        await closeServer(server);
      }
    });
  });

  // ── Input validation ───────────────────────────────────────────────────────

  describe("status param validation", () => {
    let server: http.Server;

    before(async () => {
      const app = buildTestApp({ kind: "authenticated", userId: adminUserId }, adminRouter);
      server    = await startServer(app);
    });

    after(async () => {
      await closeServer(server);
    });

    it("returns 400 when status param is missing", async () => {
      const { status, body } = await deleteRequest(server, "/api/admin/email-queue");
      assert.equal(status, 400, "missing status should return 400");
      assert.ok(
        typeof body["error"] === "string" && body["error"].length > 0,
        "response body should include an error message",
      );
    });

    it("returns 400 when status param is invalid", async () => {
      const { status, body } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=unknown",
      );
      assert.equal(status, 400, "invalid status should return 400");
      assert.ok(
        typeof body["error"] === "string" && body["error"].length > 0,
        "response body should include an error message",
      );
    });

    it("returns 200 when status is pending", async () => {
      const { status } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=pending",
      );
      assert.equal(status, 200, "pending is a clearable status");
    });
  });

  // ── Deletion isolation ─────────────────────────────────────────────────────

  describe("deletion isolation", () => {
    let server: http.Server;

    before(async () => {
      const app = buildTestApp({ kind: "authenticated", userId: adminUserId }, adminRouter);
      server    = await startServer(app);
    });

    after(async () => {
      await closeServer(server);
    });

    it("deleting delivered removes only delivered rows", async () => {
      const d1 = await insertOutboxRow("done");
      const d2 = await insertOutboxRow("done");
      const ab = await insertOutboxRow("failed");
      const pe = await insertOutboxRow("pending");

      const { status, body } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=done",
      );

      assert.equal(status, 200, "should succeed with 200");
      assert.equal(body["success"], true, "body.success should be true");
      assert.ok(
        typeof body["deleted"] === "number" && (body["deleted"] as number) >= 2,
        `deleted count should be at least 2, got ${body["deleted"]}`,
      );

      const remaining = await getTestRows();
      const remainingIds = new Set(remaining.map((r) => r.id));

      assert.ok(!remainingIds.has(d1.id), "first delivered row must be removed");
      assert.ok(!remainingIds.has(d2.id), "second delivered row must be removed");
      assert.ok(remainingIds.has(ab.id),  "abandoned row must remain");
      assert.ok(remainingIds.has(pe.id),  "pending row must remain");
    });

    it("deleting abandoned removes only abandoned rows", async () => {
      const a1 = await insertOutboxRow("failed");
      const a2 = await insertOutboxRow("failed");
      const dl = await insertOutboxRow("done");
      const pe = await insertOutboxRow("pending");

      const { status, body } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=failed",
      );

      assert.equal(status, 200, "should succeed with 200");
      assert.equal(body["success"], true, "body.success should be true");
      assert.ok(
        typeof body["deleted"] === "number" && (body["deleted"] as number) >= 2,
        `deleted count should be at least 2, got ${body["deleted"]}`,
      );

      const remaining = await getTestRows();
      const remainingIds = new Set(remaining.map((r) => r.id));

      assert.ok(!remainingIds.has(a1.id), "first abandoned row must be removed");
      assert.ok(!remainingIds.has(a2.id), "second abandoned row must be removed");
      assert.ok(remainingIds.has(dl.id),  "delivered row must remain");
      assert.ok(remainingIds.has(pe.id),  "pending row must remain");
    });

    it("deleting pending removes only pending rows", async () => {
      const p1 = await insertOutboxRow("pending");
      const p2 = await insertOutboxRow("pending");
      const dl = await insertOutboxRow("done");
      const ab = await insertOutboxRow("failed");

      const { status, body } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=pending",
      );

      assert.equal(status, 200, "should succeed with 200");
      assert.equal(body["success"], true, "body.success should be true");
      assert.ok(
        typeof body["deleted"] === "number" && (body["deleted"] as number) >= 2,
        `deleted count should be at least 2, got ${body["deleted"]}`,
      );

      const remaining = await getTestRows();
      const remainingIds = new Set(remaining.map((r) => r.id));

      assert.ok(!remainingIds.has(p1.id), "first pending row must be removed");
      assert.ok(!remainingIds.has(p2.id), "second pending row must be removed");
      assert.ok(remainingIds.has(dl.id),  "delivered row must remain");
      assert.ok(remainingIds.has(ab.id),  "abandoned row must remain");
    });

    it("leaves non-matching rows intact when deleting a different status", async () => {
      // Insert only a pending row — no delivered rows for this test kind.
      // The DELETE for "delivered" status must not touch it.
      const pe = await insertOutboxRow("pending");

      const { status, body } = await deleteRequest(
        server,
        "/api/admin/email-queue?status=done",
      );

      assert.equal(status, 200, "should succeed with 200");
      assert.equal(body["success"], true);
      assert.ok(typeof body["deleted"] === "number", "deleted must be a number");

      const remaining = await getTestRows();
      const remainingIds = new Set(remaining.map((r) => r.id));
      assert.ok(remainingIds.has(pe.id), "pending row must still exist after a delivered-status delete");
    });
  });
});

describe("GET /admin/email-queue", () => {
  let adminUserId: string;
  before(async () => { adminUserId = await createTestUser({ isAdmin: true }); });
  after(async () => { await cleanupTestOutboxRows(); await deleteTestUser(adminUserId); });

  it("a status shows only its own emails, with how many there are and how long finished ones are kept", async () => {
    const failed = await insertOutboxRow("failed");
    const done = await insertOutboxRow("done");
    const app = buildTestApp({ kind: "authenticated", userId: adminUserId }, adminRouter);

    const res = await request(app).get("/api/admin/email-queue?status=failed&limit=100");
    assert.equal(res.status, 200);
    const rows = res.body.rows as Array<{ id: number; status: string; subject: string }>;
    assert.deepEqual([...new Set(rows.map((r) => r.status))], ["failed"]);
    assert.equal(rows.find((r) => r.id === failed.id)?.subject, "Test subject");
    assert.equal(rows.some((r) => r.id === done.id), false);
    const [{ n }] = await db.select({ n: count() }).from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), eq(asyncJobsTable.status, "failed")));
    assert.equal(res.body.total, n);
    assert.equal(res.body.retentionDays, CODE_SETTINGS.emailOutboxRetentionDays);

    const all = await request(app).get("/api/admin/email-queue?limit=100");
    const ids = (all.body.rows as Array<{ id: number }>).map((r) => r.id);
    assert.ok(ids.includes(failed.id) && ids.includes(done.id), "with no status, both are listed");
  });
});
