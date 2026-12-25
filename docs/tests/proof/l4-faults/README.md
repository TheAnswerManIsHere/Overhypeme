# The faults section L4 planted (Issue #1971)

Kept on this branch only, not for merging. Each file holds `F`, faults by name,
as exact text replacements in the web app's source, against `ce332ab`. `run2.py
<module> <outdir> [names]` puts each in, runs the module's locked spec, and logs
which tests noticed. Edit `S` in it to your own scratch folder; the clean checkout
is `S/wt`, served on 5173 with the API on 8080.

Repeated runs pass the server's limit of 30 sign-ins per account in 15 minutes,
and tests then time out at sign-in, which looks like a fault being noticed. In the
throwaway test database, `delete from rate_limit_counters` between runs.
