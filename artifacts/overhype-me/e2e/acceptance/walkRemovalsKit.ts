/**
 * What the two spec files of "Two removals from David's walk" share
 * (docs/plans/PLAN_WALK_REMOVALS.md, Issue #1566): an account and a fact of
 * its own for each test, prepared in the stack's database as the product
 * leaves them. LOCKED with them: .agents/acceptance/walk-removals.json lists it.
 */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

export type Sql = (statement: string, values?: Record<string, string>) => string;

/** Runs SQL in one database, refusing one not marked as a test database, and returns what it printed. */
export function sqlOn(url: () => string): Sql {
  return (statement, values = {}) => {
    const vars = Object.entries(values).flatMap(([k, v]) => ["-v", `${k}=${v}`]);
    const guard = `DO $$ BEGIN IF current_setting('overhype.test_database', true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'not a test database'; END IF; END $$;`;
    return execFileSync("psql", [url(), "-qAt", "-v", "ON_ERROR_STOP=1", ...vars], { encoding: "utf8", input: `${guard}\n${statement}` }).trim();
  };
}

export type Standing = "free" | "legendary" | "unfinished";
export interface Account { id: string; email: string }

/** An account of its own for one test: finished signing up, or verified and stopped before set-up. Its password is TEST_ACCOUNT_PASSWORD. */
export function makeAccount(sql: Sql, standing: Standing): Account {
  const email = `walk-removals-${standing}+${randomUUID()}@example.test`;
  const id = sql(
    `WITH seeded AS (SELECT id, password_hash FROM users WHERE display_name = 'Paid Tester' ORDER BY created_at LIMIT 1),
     made AS (
       INSERT INTO users (email, password_hash, display_name, first_name, last_name, email_verified_at, membership_tier, legendary_since, registered_under_onboarding, onboarding_completed_at, pronouns, date_of_birth)
       SELECT :'email', password_hash, 'Casey Tester', 'Casey', 'Tester', now(),
              (CASE WHEN :'standing' = 'legendary' THEN 'legendary' ELSE 'registered' END)::membership_tier,
              CASE WHEN :'standing' = 'legendary' THEN now() END, true,
              CASE WHEN :'standing' <> 'unfinished' THEN now() END,
              CASE WHEN :'standing' <> 'unfinished' THEN 'they/them' END,
              CASE WHEN :'standing' <> 'unfinished' THEN date '1990-01-01' END
         FROM seeded RETURNING id),
     invited AS (
       INSERT INTO seed_invites (token_hash, status, sent_at, joined_at, joined_user_id, expires_at, block_token)
       SELECT encode(sha256(convert_to(:'email', 'UTF8')), 'hex'), 'joined', now(), now(), id, now() + interval '30 days', replace(gen_random_uuid()::text, '-', '') FROM made),
     agreed AS (
       INSERT INTO legal_acceptances (user_id, document, version)
       SELECT made.id, l.document, l.version FROM made, seeded JOIN legal_acceptances l ON l.user_id = seeded.id
        WHERE :'standing' <> 'unfinished' AND l.upload_object_path IS NULL)
     SELECT id FROM made;`,
    { email, standing },
  );
  if (!id) throw new Error("the account was not prepared: is the stack's database seeded with the E2E accounts?");
  return { id, email };
}

/** A public fact of its own for one test, with the approved gag every live fact has. */
export function makeFact(sql: Sql): string {
  return sql(
    `BEGIN;
     INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
     VALUES ('{NAME} parallel parked the moon.', 'parallel parked the moon ' || :'n', true, now(), 'legacy') RETURNING id \\gset
     INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
     VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon into a parking space."}', now(), true);
     COMMIT;
     SELECT :id;`,
    { n: randomUUID() },
  );
}
