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

**Open the Safety screen:** https://overhype.me/admin/safety (signed in as an
admin). Each case still to be filed is at the top, and its state is written
out in words. The panel **Automatic filing with NCMEC** says whether automatic
filing is on and against which system: **Real filing** files with NCMEC;
**NCMEC's test system** or off files nothing real, so every case is filed by
hand as below.

### When automatic filing is on (the normal path)

A new case is sent to NCMEC by itself within minutes; you do nothing unless
the screen asks you to. What each state means and what to do:

| The case says | What it means | What you do |
|---|---|---|
| **Queued for NCMEC** / **Being sent to NCMEC** | It is being filed now | Nothing |
| **Retrying — last error: …** | NCMEC refused or could not be reached; it tries again by itself (8 attempts over about four days) | Nothing, unless it stays there |
| **Failed — …** | Every attempt failed, or NCMEC refused it outright. An email says so | Read the error. If the cause has passed, type why and **Retry**. Otherwise **Take into manual handling** and file it by hand (below) |
| **Waiting on you — NCMEC may already hold report N** | A filing started and we do not know whether it finished | Settle it first (below). Nothing else is offered until you do |
| **Filed … (filed automatically)** | NCMEC confirmed it; the evidence is kept for one year and 30 days from the filing | Nothing |

**Settling a report NCMEC may already hold.** Type why, then **Ask NCMEC**:
the screen asks NCMEC to withdraw that unfinished report. If NCMEC answers that
it is already finished, the case is recorded as filed with that number. If it
was withdrawn or never existed, the case is cleared to be filed again. If NCMEC
cannot be asked, sign in to NCMEC's portal, look the number up, and use **Or
record what NCMEC's portal shows**: *The report is finished (filed)* or *The
report is not filed*, type why, **Record it**, and confirm.

### Filing by hand (the fallback)

Use this when automatic filing is off or on the test system, when a case
failed and will not go through, or when you choose to. If automatic filing is
on and the case is not already **In manual handling**, first type why and
**Take into manual handling**, so the two methods never file the same case.

1. **Open NCMEC's CyberTipline reporting form:** https://report.cybertip.org/cybertip/
   and sign in with the credentials NCMEC issued when you registered.
2. **Copy the case details across.** Under *For NCMEC's form* the screen shows:
   incident time (UTC), how it was found, the uploader's email and name, our
   account id, the IP address and the browser. Each value can be selected and
   copied. If the screen says the account has since been deleted, the details
   are as of the upload; report them as they are.
3. **Do not attach the file, and do not try to get it.** There is no viewer
   and no download, by design. NCMEC says how it wants the file, and the file
   is then sent by the transfer below. **Look at the case's *Evidence* list
   first**: a maxed picture's case holds two files, the maxed version and the
   page version, and an enlargement can change a face. If there is more than
   one, say so in the report, with what each is.
4. **Submit the report on NCMEC's site and note the report number it gives
   you.**
5. **Record the filing on the Safety screen.** In the case's *Record the
   filing* box: type the NCMEC report number, type it again (pasting into the
   second box is blocked on purpose), set *Filed on* if you filed on an earlier
   day, then **Continue** and **Yes, record it**. The case turns to **Filed**
   with the date and number, the daily alert stops, and the evidence is kept
   for one year and 30 days from the filing date (Q8). If the save fails, the
   screen says so and nothing changed: try again.
6. **A mistake in a recorded filing** is corrected in the same box, which then
   asks why. The correction is a second entry in the audit log; the first is
   never overwritten.

**A file added after you filed.** A later report on the same item can add a
version the case did not have. The case's heading then says *A file was added
after it was filed*. Tell NCMEC, quoting the report number, and send the new
file by the transfer below. The kept-until date does not move, and it may
already have passed: place a hold if the new file must be kept longer.

To hand a case back to automatic filing instead, type why and **Resume
automatic filing**; a failed case then still needs **Retry**.

The alert repeats every day until each case is filed, by either method.

## Holds

If law enforcement, NCMEC or counsel asks you to keep a case's evidence (for
example under a preservation request), open the case and **Place a hold** with
the reason. While a hold is in place nothing deletes the evidence, whatever its
date. **Release the hold** with a reason when the request ends. Both are in the
audit log with your account.

## When evidence is deleted

A case with two files is deleted file by file, and shows **Evidence deleted**
only when every one is gone. The daily run deletes a case's evidence only when all of these are true at the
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
   upload address and their reference: **one address for each file** the case's
   *Evidence* list shows as held. A second file sent to the first one's
   address could replace it, so the transfer refuses that. It cannot check a
   transfer made before December 2026, when addresses were not fingerprinted:
   if the case's first file was sent before then, ask for a fresh address for
   the added one, and settle any uncertain transfer first.
2. Tell Claude: the case number, the file's number, the address, who the recipient is, and why
   (the request it answers). Claude runs the transfer through the Replit
   connector on the published app:
   `scripts/transfer-child-safety-evidence.ts --case <n> --file <n> --to <address>
   --recipient "<who>" --reason "<why>" --admin <your admin email>`.
3. The attempt is written to the audit log, attributed to you, before a byte
   is read; if that write fails, nothing is sent. The run then reports the
   bytes sent, a fingerprint (sha256) and the recipient's answer, and writes
   the outcome beside the attempt: **delivered**, **refused** (the recipient
   answered with an error), **uncertain** (the connection failed after bytes
   left, so they may have arrived), or **not sent**. The address itself is
   never stored, since it may carry the recipient's token; a one-way
   fingerprint of it is. The run ends by naming any file this recipient has
   not been sent.
4. **Anything but delivered:** ask the recipient whether the file arrived
   before sending it again. An attempt with no outcome beside it (the run was
   cut off) is treated as uncertain.

## A handoff that failed partway

If confirming a report fails, nothing is half made: the report waits as
*Awaiting hand-off* and can be confirmed again. An alert naming a report with
*child_safety_leftover_files* means copies may have been stored that no case
names. Tell Claude the report's number. The copies are named
`report-<report id>-…` under `restricted/quarantine/`; Claude compares them
with the files the item's case names and brings you what is left over, and one
is deleted only on your word. The item's originals are held throughout.

## Switching automatic filing on

David chose automated filing on 2026-12-02 (overriding Q2's volume trigger),
with filing by hand kept as the fallback (Q34). The switch is in the panel
**Automatic filing with NCMEC** → **Set the switches**, with a reason. Off,
or the test system, never files a real report.

1. **Prove it on NCMEC's test system first**, in the dev app: with the test
   system selected, a case offers **Send to NCMEC's test system**, which runs
   the whole filing there and leaves the case to be filed. The screen updates
   by itself while it runs. The case's **Last test send** line then says how it
   ended: **Completed in NCMEC's test system (test report N)** is a complete
   test filing; **Failed — …** or **Not sent — …** gives the reason (a missing
   reporting contact shows here). If a test send does not report back, the
   case says so; check NCMEC's test portal and record whether a report is
   there. Recording its number does not make it a complete test filing: the
   next test send finishes or withdraws it.
2. **Acknowledge the complete test filing** in the panel with its test report
   number. Real filing cannot be switched on without one.
3. **Go through every case still to be filed** (the counts at the top of the
   screen say how many wait for automatic filing). For each: if it was already
   filed by hand on NCMEC's form, record that filing in its *Record the filing*
   box; if it is not a real case (a test upload, for example), type why and
   **Mark not reportable** (it is then never sent, its evidence is kept, and
   **Reopen** undoes it, back into manual handling). Every other case will be
   sent the moment real filing is on.
4. **Switch on real filing**, only in the published app, once the panel lists
   nothing under *Real filing cannot be switched on here yet*. The
   confirmation names how many cases will be sent, and which. The screen
   checks NCMEC's real service before it saves. Each switch change is in the
   audit log with who made it and why.

To stop automatic filing at any time, set the switches to off; anything not
yet sent waits, and every case can still be filed by hand.

## Checking the machinery

The screen shows **Last successful daily run**. If it is more than a day old,
or the latest run had a failure, the alert and deletion jobs may not be
running: tell Claude. Phase 16 will alert on a missing run automatically.

## What is recorded, where

| What | Where |
|---|---|
| The case, its uploader details and request details | `ncmec_reports`, copied from `quarantined_overhypes` at preservation |
| Filing date, NCMEC number, kept-until date | `ncmec_reports` |
| Holds, filings, corrections, deletions, transfers | `ncmec_safety_audit_log`, append-only, with who did it |
| Each daily run | `maintenance_runs` (90 days) |
