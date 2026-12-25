L='artifacts/api-server/src/lib/'; P=L+'costLedger/pause.ts'; A=L+'costLedger/accountStop.ts'; WEB='artifacts/overhype-me/src/'
B=WEB+'components/admin/memberSheet/BillingTab.tsx'; RA='artifacts/api-server/src/routes/admin.ts'; AC=L+'reports/actions.ts'; EL=L+'eligibility.ts'
adm=r"an admin's own"; three=r'three pictures at once'; ten=r'at \$10 in a day'; hand=r'stopping and resuming'; own=r'a suspended account'; ev=r'evidence cannot'
F={
'both':([],adm+'|'+three+'|'+ev),
'legendary_2000':([(L+'codeSettings.ts','uploadDailyLimitPaying: UPLOAD_DAILY_LIMIT_LEGENDARY,','uploadDailyLimitPaying: 2000,')],three),
'legendary_150':([(L+'codeSettings.ts','uploadDailyLimitPaying: UPLOAD_DAILY_LIMIT_LEGENDARY,','uploadDailyLimitPaying: 150,')],three),
'no_grant':([(B,'const kind = billing.hasActiveAdminGrant ? "revoke" : billing.isLifetime ? null : "grant";','const kind = billing.hasActiveAdminGrant ? "revoke" : null;')],adm),
'no_revoke':([(B,'const kind = billing.hasActiveAdminGrant ? "revoke" : billing.isLifetime ? null : "grant";','const kind = billing.isLifetime ? null : "grant";')],adm),
'no_reason_asked':([(B,'disabled={!reason.trim() || state.kind === "saving"}\n              isLoading={state.kind === "saving"}\n              className={asking','disabled={state.kind === "saving"}\n              isLoading={state.kind === "saving"}\n              className={asking')],adm),
'switch_unsaved':([(RA,'updates.mayTestPurchase = body["mayTestPurchase"];','void 0;')],adm),
'recheck_dead':([(B,'onClick={() => void start()} disabled={running || starting}','onClick={() => {}} disabled={running || starting}')],adm),
'view_unaudited':([(AC,'    await record(tx, adminId, "report_assess_view", report);\n','')],ev),
'evidence_link':([(WEB+'pages/admin/safety.tsx','<p className="text-sm font-medium">For NCMEC\'s form</p>','<p className="text-sm font-medium">For NCMEC\'s form</p><a href="/api/storage/x" download>Download</a>')],ev),
'resume_ignored':([(P,'    if (!before.paused) return { state: before, updatedAt: 0 };\n    const day','    if (before) return { state: before, updatedAt: 0 };\n    const day')],hand),
'suspended_let_in':([(EL,'if (row.suspendedAt != null) return "suspended";','if (row.suspendedAt === 0) return "suspended";')],own),
'uninvited_let_in':([(EL,'if (row.invited !== true) return "uninvited";','if (row.invited === 0) return "uninvited";')],own),
'stop_words':([('lib/api-zod/src/aiAccountStop.ts','new AI work is paused until tomorrow. Your Hypium is untouched.','new AI work is paused.')],ten),
'admin_rung':([(A,'rows.filter((r) => !isRealAdminRow(r)).map','rows.map')],adm),
'clean':([],'.'),
}
