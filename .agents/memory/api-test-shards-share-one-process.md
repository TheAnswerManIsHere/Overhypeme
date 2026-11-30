# The API test shards share one process, so one file's state leaks into the next

**The gotcha.** CI's `Test` job splits the api-server suite into shards by
file index. Each shard runs in **one process** (`--test-isolation=none`) on
its own empty database. From 2026-11-21 to 2026-11-29 this broke unrelated
PRs at least six times (harvest notes on #1018, #1030, #1174, #1299, #1304,
#875). Every time, a PR added a test file, the shards were dealt again, and
a coupling that had always been there came to the surface.

**The shapes it took:**

- **File-level `before`/`after` hooks wrap the whole shard.** A setting a
  file pins at top level stays pinned for every later file. Another file's
  teardown can also run in the middle of yours
  ([`node-test-top-level-hook-is-root-hook.md`](node-test-top-level-hook-is-root-hook.md)).
  Keep hooks inside the suite.
- **A value read in a `describe` body is read at load time,** before any hook
  has run. "Restoring" that value later can delete another file's setting.
  Read env and config in `before()`.
- **A guessed id writes to someone else's row.** Shard databases start empty,
  so id `1` is whichever row another file in the shard inserted first. Use an
  id no row can hold (`2147483646`).
- **A test that fails between `BEGIN` and `ROLLBACK` on a pooled client** puts
  the connection back mid-transaction. The next file's writes then never
  commit.
- **A database-wide helper called from a test** (a fingerprint fill, a purge)
  rewrites another file's fixtures. Scope it to the test's own ids.
- **Roles are cluster-wide, but shards are separate databases.** A committed
  fixed-name role in one shard collides with an unconditional `CREATE ROLE`
  in another.

**Reading a failure.** The tail of the `Test` job's log is the Postgres
service log: the job-log cap is hit before the test output appears. Run the
suspect files locally with the same shard count. A local `overhype_test`
built by `setup-test-db.sh` is not a shard database either, so judge a
cross-file failure with the sharded runner.
