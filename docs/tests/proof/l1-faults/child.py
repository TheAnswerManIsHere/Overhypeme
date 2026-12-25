L='artifacts/api-server/src/lib/'; HO=L+'reports/handoff.ts'; RE=L+'reports/representation.ts'; AC=L+'reports/actions.ts'
SC=L+'moderation/safetyCases.ts'; CF=L+'moderation/caseFiles.ts'; ET=L+'moderation/evidenceTransfer.ts'; NS=L+'moderation/ncmecSubmission.ts'; ST='artifacts/api-server/src/routes/storage.ts'
MI='lib/db/migrations/0248_old_ai_pictures.sql'; LIB='artifacts/overhype-me/src/pages/Library.tsx'
C="acceptance/childSafety"
F={
'page_dropped':([(RE,'if (served?.screen) versions.push','if (served?.screen && !served?.full) versions.push')],r'a maxed Overhype confirmed|a meme with a larger|each file of a case'),
'maxed_dropped':([(RE,'if (served?.full) versions.push','if (served?.full && !served?.screen) versions.push')],r'a maxed Overhype confirmed|a meme with a larger|names the versions'),
'meme_maxed_dropped':([(RE,'if (served?.full) versions.push','if (served?.full && report.targetKind === "overhype") versions.push')],r'a maxed Overhype confirmed|a meme with a larger'),
'overhype_maxed_dropped':([(RE,'if (served?.full) versions.push','if (served?.full && report.targetKind === "meme") versions.push')],r'a maxed Overhype confirmed|a meme with a larger'),
'wrong_names':([(CF,'maxed: "Maxed version",\n  page: "Page version",','maxed: "Page version",\n  page: "Maxed version",')],r'names the versions|a meme with a larger'),
'path_sent':([(CF,'    number: f.number,\n    label: VERSION_LABEL','    number: f.number, ...({ path: f.path } as object),\n    label: VERSION_LABEL')],r'names the versions|evidence cannot be opened'),
'sends_without_file':([(ET,'if (input.file === undefined && held.length > 1) {','if (input.file === undefined && held.length > 99) {')],r'each file of a case'),
'address_reused':([(ET,'if (taken) throw','if (taken && input.file === 0) throw')],r'each file of a case'),
'always_first_file':([(ET,'files.find((f) => f.number === input.file);','held[0];')],r'each file of a case|a meme with a larger'),
'refusal_as_delivered':([(ET,'const outcome = res ? (res.ok ? "delivered" : "refused")','const outcome = res ? "delivered"')],r'each file of a case'),
'deleted_too_soon':([(SC,'if (held.length > 1) return "more";','if (held.length > 99) return "more";')],r'is deleted only when|made before this change is filed'),
'hold_ignored':([(SC,'  AND NOT ${isOnHoldSql})`;','  )`;')],r'is deleted only when|made before this change is filed'),
'never_deleted':([(SC,'AND ${ncmecReportsTable.evidenceRetentionUntil} < now()','AND ${ncmecReportsTable.evidenceRetentionUntil} < now() - interval \'9 years\'')],r'is deleted only when|made before this change is filed'),
'recovery_none':([(SC,'const recovered = await recoverMissingCaseRows();','const recovered = 0;')],r'recovered whole'),
'recovery_automatic':([(SC,"CASE WHEN quarantined_memes.source = 'human_report' THEN quarantined_memes.created_at END","CASE WHEN quarantined_memes.source = 'nobody' THEN quarantined_memes.created_at END")],r'recovered whole'),
'row_failure_fatal':([(HO,'logger.error({ err, quarantineId }, "[reports] report row failed; left to the daily recovery");','throw err;')],r'recovered whole'),
'unreadable_is_gone':([(HO,'  if (got === null) throw new VersionUnreadable(`','  if (got === null) return "missing";\n  if (got === undefined) throw new VersionUnreadable(`')],r'cannot be read just now|gone for good'),
'leftover_file':([(HO,'got: await read(files, report.id, v) })));\n    if (reads.every','got: await read(files, report.id, v).then(async (g) => { if (g !== "missing") await files.store(g); return g; }) })));\n    if (reads.every'),(HO,'if (this.named.length === 0) return;','if (this.named.length >= 0) return;')],r'cannot be read just now'),
'gone_stops_it':([(HO,'if (reads.every((r) => r.got === "missing")) throw','if (reads.some((r) => r.got === "missing")) throw')],r'cannot be read just now|gone for good'),
'gone_not_named':([(HO,'    primary = versions.find((v) => v.path)!.path!;','    versions = versions.filter((v) => v.path);\n    primary = versions.find((v) => v.path)!.path!;')],r'gone for good'),
'second_case':([(HO,'  return q?.id ?? null;\n}','  return q && kind === "comment" ? q.id : null;\n}')],r'a later report|two reports'),
'later_adds_nothing':([(HO,'  if (madeBy === report.id) return;','  if (madeBy) return;')],r'a later report'),
'later_adds_nothing_old_case':([(HO,'  if (madeBy === report.id) return;','  if (madeBy === report.id || !madeBy) return;')],r'a later report'),
'after_filing_unsaid':([(HO,'afterFiling: filed };\n  const stored','afterFiling: false };\n  const stored')],r'a later report'),
'second_copy':([(HO,'got.bytes.equals(held.bytes)','got.bytes.equals(Buffer.alloc(1))')],r'a later report'),
'photo_kept_twice':([(HO,'    primary = await files.store(got);\n  }','    primary = await files.store(got);\n    await files.store(got);\n  }')],r'one-file case'),
'original_kept_too':([(HO,'    primary = versions.find((v) => v.path)!.path!;','    primary = versions.find((v) => v.path)!.path!;\n    if (recorded.length === 1) await files.store(reads[0]!.got as Stored);')],r'one-file case'),
'old_case_unreadable':([(CF,'c.versions ?? [{ version: "record", source: null, path: c.primaryPath }];','c.versions ?? [];')],r'made before this change|known-material'),
'file_always_needed':([(ET,'input.file === undefined && held.length > 1','input.file === undefined && held.length > 0')],r'one-file case|made before this change is filed'),
'no_item_lock':([(AC,'        await lockReportTarget(tx, report.targetKind, report.targetKey);\n        files =','        files =')],r'two reports|a later report joins'),
'viewed_twice':([(AC,'if (report.assessedAt) throw','if (report.assessedAt && !reportId) throw'),(AC,'isNull(contentReportsTable.assessedAt), ne(','ne(')],r'evidence cannot be opened'),
'view_shows_one':([(AC,'dataUrl: first.dataUrl, versions: shown };','dataUrl: first.dataUrl, versions: shown.slice(0, 1) };')],r'evidence cannot be opened'),
'evidence_served':([(ST,'    if (wildcardPath.startsWith("restricted/")) {','    if (wildcardPath.startsWith("restricted/")) {\n      const kept = await objectStorageService.downloadObject(await objectStorageService.getObjectEntityFile(`/objects/${wildcardPath}`), 0);\n      res.setHeader("Content-Type", kept.headers.get("content-type") ?? "image/png");\n      await sendStorageBody(res, kept.body, { route: req.path });\n      return;\n    }\n    if (wildcardPath === "never") {')],r'evidence cannot be opened'),
'human_case_filed':([(NS,'if (row.matchSource === "human_report") return "a case','if (row.matchSource === "never") return "a case'),(NS,'isNonFinal, notInManualHandling, ne(ncmecReportsTable.matchSource, "human_report")','isNonFinal'),(L+'moderation/ncmecWorker.ts','if (row.manualHandlingSince != null) {','if (row.manualHandlingSince === undefined) {')],r'known-material'),
'human_worker_guard':([(NS,'if (row.matchSource === "human_report") return "a case','if (row.matchSource === "never") return "a case')],r'known-material'),
'match_not_filed':([(NS,'if (row.evidenceDeletedAt) return','if (row.matchSource === "arachnid") return "no";\n  if (row.evidenceDeletedAt) return')],r'known-material'),
}
W='walkOld'
F.update({
'takes_needed':([(MI,"strpos(COALESCE(m.image_source::text, ''), u.storage_path) > 0","false")],W),
'forgets_deleted_memes':([(MI,"          WHERE strpos(COALESCE(m.image_source::text, ''), u.storage_path) > 0\n             OR strpos(m.image_url, u.storage_path) > 0\n             OR m.image_source ->> 'aiImageId' = u.id::text)","          WHERE m.deleted_at IS NULL AND strpos(COALESCE(m.image_source::text, ''), u.storage_path) > 0)")],W),
'leaves_generic':([(MI,"     WHERE u.image_type IN ('reference', 'generic')","     WHERE u.image_type IN ('reference')")],W),
'leaves_reference':([(MI,"     WHERE u.image_type IN ('reference', 'generic')","     WHERE u.image_type IN ('generic')")],W),
'leaves_files':([(MI,"    SELECT DISTINCT g.storage_path, 'old_ai_pictures'\n      FROM old_ai_pictures_going g\n     WHERE NOT","    SELECT DISTINCT g.storage_path, 'old_ai_pictures'\n      FROM old_ai_pictures_going g\n     WHERE false AND NOT")],W),
'leaves_upload_record':([(MI,"   WHERE x.object_path = g.storage_path;","   WHERE false AND x.object_path = g.storage_path;")],W),
'takes_overhypes':([(MI,"     WHERE u.image_type IN ('reference', 'generic')","     WHERE u.image_type IN ('reference', 'generic', 'member_picture')")],W),
'takes_photos':([(MI,"  GET DIAGNOSTICS n_uploads = ROW_COUNT;","  GET DIAGNOSTICS n_uploads = ROW_COUNT;\n  INSERT INTO stored_file_deletions (path, reason) SELECT object_path, 'old_ai_pictures' FROM upload_image_metadata WHERE transform IS NULL ON CONFLICT DO NOTHING;\n  DELETE FROM upload_image_metadata WHERE transform IS NULL;")],W),
'keeps_none_by_member':([(MI,"       AND NOT EXISTS (\n         SELECT 1 FROM memes m\n","       AND NOT EXISTS (SELECT 1 FROM memes k WHERE k.created_by_id = u.user_id)\n       AND NOT EXISTS (\n         SELECT 1 FROM memes m\n")],W),
'section_back':([(LIB,"Photos you've uploaded for your memes and Overhypes. Tap one to see it large.</p>","Photos you've uploaded for your memes and Overhypes. Tap one to see it large.</p>\n              <h3>AI Reference Backgrounds</h3>")],W),
})
NC=L+'moderation/ncmec.ts'
F.update({
'human_not_manual':([(NC,'manualHandlingSince: human ? now : null,','manualHandlingSince: null,')],r'known-material'),
'human_not_manual_and_filed':([(NC,'manualHandlingSince: human ? now : null,','manualHandlingSince: null,'),(NS,'if (row.matchSource === "human_report") return "a case','if (row.matchSource === "never") return "a case'),(NS,'isNonFinal, notInManualHandling, ne(ncmecReportsTable.matchSource, "human_report")','isNonFinal, notInManualHandling')],r'known-material'),
'human_resumable':([(SC,'if (before.matchSource === "human_report") throw','if (before.matchSource === "never") throw')],r'known-material'),
})

F['clean']=([],'')
