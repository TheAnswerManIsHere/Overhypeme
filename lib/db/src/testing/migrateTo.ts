/**
 * For the tests of one migration: run the real runner over the journal cut at that migration, so the ones after it are
 * not applied with it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type pg from "pg";

import { applyMigrations, getMigrationsFolder } from "../migrate.js";

/** Applies what is pending up to the migration `tag`, and `tag` itself when `including`. */
export async function migrateTo(client: pg.PoolClient, tag: string, { including }: { including: boolean }): Promise<void> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "journal-cut-"));
  fs.cpSync(getMigrationsFolder(), folder, { recursive: true });
  const journalPath = path.join(folder, "meta/_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex((e) => e.tag === tag);
  if (at < 0) throw new Error(`no migration ${tag} in the journal`);
  journal.entries = journal.entries.slice(0, at + (including ? 1 : 0));
  fs.writeFileSync(journalPath, JSON.stringify(journal));
  const before = process.env.DRIZZLE_MIGRATIONS_FOLDER;
  process.env.DRIZZLE_MIGRATIONS_FOLDER = folder;
  try {
    await applyMigrations(client);
  } finally {
    if (before === undefined) delete process.env.DRIZZLE_MIGRATIONS_FOLDER; else process.env.DRIZZLE_MIGRATIONS_FOLDER = before;
    fs.rmSync(folder, { recursive: true });
  }
}
