# The child-safety procedure: from an alert to a filed report

What David does when a child-safety alert arrives. Launch Phase 14,
increment 7 (plan `docs/plans/PLAN_PHASE14_COMPLIANCE.md`, Product intent 7;
Issue #1030). Written to be followed at 2 a.m.: each step says where to go and
what to type.

**Status: provisional until NCMEC answers the two registration questions**
(`legal-registrations.md`, part 2): whether the registered web form accepts a
report without the file, and how NCMEC wants a file sent by a small registered
provider. If NCMEC needs the file inside the report, this procedure and the plan
are amended before Seed (the plan's settled decision S-f).

## What happens before you are involved

1. A safety check refuses an upload and preserves it as a case to report. The
   member sees the same plain
   refusal as for any refused upload; nothing tells them why.
2. The bytes are kept in a private area no page or link can reach, with a case
   record that holds who uploaded it (email, name, our account id) and the
   request details (time, IP address, browser). That record survives the
   account being deleted.
3. An email goes to `legal@overhype.me` and to every admin who has admin
   notifications on, subject **"[Child safety] N case(s) to file"**. It names
   case numbers and how long each has waited, and links the Safety screen. It
   never contains the image or where it is stored.
4. If that email could not be sent, or the case record could not be made at
   the moment of the upload, the daily maintenance run (09:23 UTC) makes it and
   sends the alert. **The alert repeats every day until the case is filed.**

## When the alert arrives

1. **Open the Safety screen:** https://overhype.me/admin/safety (signed in as
   an admin). Each case needing a report is open at the top, marked **Needs
   filing**, with how many days it has waited. File as soon as reasonably
   possible: the law asks for that, not a fixed number of days.
2. **Open NCMEC's CyberTipline reporting form:** https://report.cybertip.org/cybertip/
   and sign in with the credentials NCMEC issued when you registered.
3. **Copy the case details across.** Under *For NCMEC's form* the screen shows:
   incident time (UTC), how it was found, the uploader's email and name, our
   account id, the IP address and the browser. Each value can be selected and
   copied. If the screen says the account has since been deleted, the details
   are as of the upload; report them as they are.
4. **Do not attach the file, and do not try to get it.** There is no viewer
   and no download, by design. The report is filed with the information above;
   NCMEC says how it wants the file, and the file is then sent by the transfer
   below.
5. **Submit the report on NCMEC's site and note the report number it gives
   you.**
6. **Record the filing on the Safety screen.** In the case's *Record the
   filing* box: type the NCMEC report number, type it again (pasting into the
   second box is blocked on purpose), set *Filed on* if you filed on an earlier
   day, then **Continue** and **Yes, record it**. The case turns to **Filed**
   with the date and number, the daily alert stops, and the evidence is kept
   for one year and 30 days from the filing date (Q8). If the save fails, the
   screen says so and nothing changed: try again.
7. **A mistake in a recorded filing** is corrected in the same box, which then
   asks why. The correction is a second entry in the audit log; the first is
   never overwritten.

## Holds

If law enforcement, NCMEC or counsel asks you to keep a case's evidence (for
example under a preservation request), open the case and **Place a hold** with
the reason. While a hold is in place nothing deletes the evidence, whatever its
date. **Release the hold** with a reason when the request ends. Both are in the
audit log with your account.

## When evidence is deleted

The daily run deletes a case's evidence only when all of these are true at the
moment of deletion: the case is filed, its *kept until* date has passed, and it
has no hold. It checks again just before deleting, so a hold placed after the
run started still wins. The case then shows **Evidence deleted** with the date;
the case record itself is kept. Unfiled cases are never deleted. If a deletion
fails, the case says so and the run tries again the next day.

## Handing evidence over

Evidence leaves the system one way: streamed from our storage straight to an
upload address the recipient gives us. No viewer, no link to our storage,
nothing downloaded to your device. Only on your instruction, and with counsel
when the recipient is law enforcement acting under legal process.

1. Get from the recipient (NCMEC, or the agency through counsel) an HTTPS
   upload address and their reference.
2. Tell Claude: the case number, the address, who the recipient is, and why
   (the request it answers). Claude runs the transfer through the Replit
   connector on the published app:
   `scripts/transfer-child-safety-evidence.ts --case <n> --to <address>
   --recipient "<who>" --reason "<why>" --admin <your admin email>`.
3. The attempt is written to the audit log, attributed to you, before a byte
   is read; if that write fails, nothing is sent. The run then reports the
   bytes sent, a fingerprint (sha256) and the recipient's answer, and writes
   the outcome beside the attempt: **delivered**, **refused** (the recipient
   answered with an error), **uncertain** (the connection failed after bytes
   left, so they may have arrived), or **not sent**. The address itself is
   never stored, since it may carry the recipient's token.
4. **Anything but delivered:** ask the recipient whether the file arrived
   before sending it again. An attempt with no outcome beside it (the run was
   cut off) is treated as uncertain.

## Automated filing

David chose automated filing on 2026-12-02 (overriding Q2's volume trigger),
with filing by hand kept as the fallback (Q34). It is being built in three
parts (launch Phase 14, increment 7b); until David switches it on, **file
every case by hand as above**. The 90-day case count on the screen is no
longer a trigger for anything. This procedure is rewritten for the
automated path when the screen can run it (increment 7b.2).

## Checking the machinery

The screen shows **Last successful daily run**. If it is more than a day old,
or the latest run had a failure, the alert and deletion jobs may not be
running: tell Claude. Phase 16 will alert on a missing run automatically.

## What is recorded, where

| What | Where |
|---|---|
| The case, its uploader details and request details | `ncmec_reports`, copied from `quarantined_memes` at preservation |
| Filing date, NCMEC number, kept-until date | `ncmec_reports` |
| Holds, filings, corrections, deletions, transfers | `ncmec_safety_audit_log`, append-only, with who did it |
| Each daily run | `maintenance_runs` (90 days) |
