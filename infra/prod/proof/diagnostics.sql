CREATE TABLE IF NOT EXISTS members (id int PRIMARY KEY, session text NOT NULL);
INSERT INTO members VALUES (1, 'made-up-session-1'), (2, 'made-up-session-2') ON CONFLICT DO NOTHING;
CREATE SCHEMA IF NOT EXISTS diagnostics;
CREATE OR REPLACE VIEW diagnostics.member_counts AS SELECT count(*) AS members FROM members;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'overhype_diagnostics') THEN
    CREATE ROLE overhype_diagnostics LOGIN;
  END IF;
END $$;
GRANT rds_iam TO overhype_diagnostics;
GRANT USAGE ON SCHEMA diagnostics TO overhype_diagnostics;
GRANT SELECT ON ALL TABLES IN SCHEMA diagnostics TO overhype_diagnostics;
