/** For the tests of one migration: a scratch database left just before it by the runner and seeded, and copies of it to run the migration's files on. */
import crypto from "node:crypto";
import pg from "pg";

import { migrateTo } from "./migrateTo.js";

/** What the runner does with a file: every statement in one transaction. */
export async function runMigrationSql(c: pg.ClientBase, sql: string): Promise<void> {
  await c.query("BEGIN");
  try {
    for (const statement of sql.split("--> statement-breakpoint")) await c.query(statement);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  }
}

/** Every table's rows in one order, whatever their kind is called. */
export const sortedRows = (all: Record<string, unknown[]>): Record<string, string[]> =>
  Object.fromEntries(Object.entries(all).map(([t, rows]) => [t, rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r as object).sort(([a], [b]) => a.localeCompare(b))))).sort()]));

export interface MigrationScratch {
  create(): Promise<void>;
  /** Runs `use` on a fresh copy of the seeded database just before the migration. */
  copy<T>(use: (c: pg.Client) => Promise<T>): Promise<T>;
  drop(): Promise<void>;
}

export function migrationScratch(tag: string, seed: (c: pg.Client) => Promise<void>): MigrationScratch {
  const template = `scratch_${tag.slice(0, 4)}_${crypto.randomBytes(3).toString("hex")}`;
  const made: string[] = [];
  let control: pg.Pool;
  const urlOf = (name: string): string => { const u = new URL(process.env.DATABASE_URL!); u.pathname = `/${name}`; return u.href; };
  return {
    async create() {
      control = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
      await control.query(`CREATE DATABASE "${template}" TEMPLATE template0`);
      made.push(template);
      const pool = new pg.Pool({ connectionString: urlOf(template), max: 1 });
      try {
        const c = await pool.connect();
        try { await migrateTo(c, tag, { including: false }); await seed(c as unknown as pg.Client); } finally { c.release(); }
      } finally {
        await pool.end();
      }
    },
    async copy(use) {
      const name = `${template}_${made.length}`;
      await control.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
      made.push(name);
      const c = new pg.Client({ connectionString: urlOf(name) });
      await c.connect();
      try { return await use(c); } finally { await c.end(); }
    },
    async drop() {
      for (const name of [...made].reverse()) await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await control.end();
    },
  };
}
