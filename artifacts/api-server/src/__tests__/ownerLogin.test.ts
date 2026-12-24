/**
 * The server on production's kind of login: the database's owner, which is not
 * a superuser (`neondb_owner`; decisions.md, 2026-11-27). Every other suite
 * connects as a superuser, which hides a start-up step or migration that needs
 * a privilege production does not have.
 *
 * Its own database, started by the real start-up (scripts/boot-database.ts) in
 * a child process.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

import { pgCommandConnection } from "../lib/pgCommandLine.js";
import { droppablePool } from "./helpers/droppablePool.js";

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const id = crypto.randomBytes(3).toString("hex");
const login = `owner_${id}`;
const password = crypto.randomBytes(12).toString("hex");
const dbName = `owner_login_${id}`;
const restoredName = `owner_login_restored_${id}`;

function urlFor(database: string, asOwner: boolean): string {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${database}`;
  if (asOwner) {
    url.username = login;
    url.password = password;
  }
  url.searchParams.delete("options");
  return url.href;
}

function start(database: string): void {
  const r = spawnSync("npx", ["tsx", "scripts/boot-database.ts"], {
    cwd: apiRoot, encoding: "utf8", env: { ...process.env, DATABASE_URL: urlFor(database, true), PGOPTIONS: "" },
  });
  assert.equal(r.status, 0, `${database} starts: ${`${r.stdout}\n${r.stderr}`.slice(-2000)}`);
}

let control: pg.Pool;
let skipped: string | null = null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "owner-login-"));

async function createOwned(database: string): Promise<void> {
  await control.query(`CREATE DATABASE "${database}" OWNER "${login}" TEMPLATE template0`);
  // The one extension the migrations create needs a superuser here; Neon lets its owner.
  const su = droppablePool(urlFor(database, false));
  await su.query("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public");
  await su.end();
}

describe("the server on production's kind of login", () => {
  before(async () => {
    control = droppablePool(process.env.DATABASE_URL!);
    try {
      await control.query(`CREATE ROLE "${login}" LOGIN CREATEROLE NOSUPERUSER PASSWORD '${password}'`);
      await createOwned(dbName);
    } catch (err) {
      skipped = `CREATE ROLE / CREATE DATABASE is not permitted here (${(err as Error).message})`;
    }
  });
  after(async () => {
    for (const database of [dbName, restoredName]) await control.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => {});
    await control.query(`DROP ROLE IF EXISTS "${login}"`).catch(() => {});
    await control.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("builds an empty database, holds the audit ledger against its own login, and starts again from a restored backup", async (t) => {
    if (skipped) return t.skip(skipped);
    start(dbName);

    const owner = droppablePool(urlFor(dbName, true));
    await owner.query("INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('owner login test', 'retry')");
    await assert.rejects(owner.query("UPDATE ncmec_safety_audit_log SET reason = 'edited'"), /is append-only/);
    await assert.rejects(owner.query("TRUNCATE ncmec_safety_audit_log"), /is append-only/);
    await owner.end();

    // The media backup's flags (lib/mediaBackup/capture.ts), minus the snapshot.
    const dump = path.join(tmp, "owner.dump");
    const from = pgCommandConnection(urlFor(dbName, true), { ...process.env, PGOPTIONS: "" });
    execFileSync("pg_dump", ["-Fc", "--no-owner", "--no-acl", "-f", dump, from.url], { env: from.env, stdio: "pipe" });
    await createOwned(restoredName);
    const to = pgCommandConnection(urlFor(restoredName, true), { ...process.env, PGOPTIONS: "" });
    const restore = spawnSync("pg_restore", ["--no-owner", "--no-acl", "-d", to.url, dump], { env: to.env, encoding: "utf8" });
    const errors = restore.stderr.split("\n").filter((l) => /error:/i.test(l))
      .filter((l) => !/extension "vector" already exists|schema "public" already exists|must be owner of extension vector/.test(l));
    assert.deepEqual(errors, [], restore.stderr.slice(-2000));
    start(restoredName);
  });
});
