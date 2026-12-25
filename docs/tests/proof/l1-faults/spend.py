L='artifacts/api-server/src/lib/'
P=L+'costLedger/pause.ts'; A=L+'costLedger/accountStop.ts'; U=L+'costLedger/uncovered.ts'
WEB='artifacts/overhype-me/src/'
# name: (edits, playwright grep)
F={
'warn_far':([(P,'SITE_WARNING_USD = 25;','SITE_WARNING_USD = 2500;')],r'past \$25|a failed picture'),
'ring_repeats':([(P,'.onConflictDoNothing().returning({ id: aiSpendAlertsTable.id });\n  return rows.length > 0;','.onConflictDoNothing().returning({ id: aiSpendAlertsTable.id });\n  return rows.length >= 0;')],r'past \$25|each account that reaches|at \$10 in a day'),
'warning_pauses':([(P,'DEFAULT_UNPAID_LEVEL_USD = 100;','DEFAULT_UNPAID_LEVEL_USD = 25;')],r'past \$25|past \$100'),
'never_pauses':([(P,'if (seen.paused || unpaidNow <= seenThreshold)','if (seen.paused || unpaidNow <= seenThreshold * 1000)')],r'past \$100|the site is in maintenance|stopping and resuming'),
'pause_silent':([(P,'  if (result.tripped) {\n    logger.warn','  if (result.tripped && !day) {\n    logger.warn')],r'past \$100|the site is in maintenance'),
'level_ignored':([(P,'n >= MIN_UNPAID_LEVEL_USD && n <= MAX_UNPAID_LEVEL_USD ? n :','n < 0 ? n :')],r'past \$100|stopping and resuming'),
'returned_not_counted':([(U,"""sql`(${costs.funding} = 'paid' AND ${pictureHasLedgerRow("picture_return", costs.attemptId)})`""","sql`false`")],r'a failed picture|a delivered picture'),
'returned_counted_twice':([(U,"WHERE ${costs.day} = ${day} AND ${returnedPaidCost()})","WHERE ${costs.day} = ${day} AND ${returnedPaidCost()}) * 2")],r'a failed picture|a delivered picture'),
'paid_counted':([(U,"""sql`(${costs.funding} = 'paid' AND ${pictureHasLedgerRow("picture_return", costs.attemptId)})`""","sql`(${costs.funding} = 'paid')`")],r'a failed picture|a delivered picture|past \$25'),
'pause_no_maintenance':([(P,'confirmed.readable !== false && confirmed.state.paused;','confirmed.readable !== false && confirmed.state.paused && confirmed.state.reason === null;')],r'the site is in maintenance|outlasts an AI pause'),
'tripwire_no_maintenance':([(P,'confirmed.readable !== false && confirmed.state.paused;','confirmed.readable !== false && confirmed.state.reason === "stop";')],r'the site is in maintenance'),
'stop_no_maintenance':([(P,'confirmed.readable !== false && confirmed.state.paused;','confirmed.readable !== false && confirmed.state.reason === "tripwire";')],r'the site is in maintenance'),
'resume_ends_switch':([(P,'    await logChange(tx, actorId, "ai_resumed"','    await tx.update(adminConfigTable).set({ value: "off", updatedAt: sql`now()` }).where(eq(adminConfigTable.key, "read_only_mode"));\n    await logChange(tx, actorId, "ai_resumed"')],r'outlasts an AI pause'),
'resume_trips_again':([(P,'rearmBaseUsd: cents(total) }\n      :','rearmBaseUsd: 0 }\n      :')],r'stopping and resuming'),
'resume_never_trips':([(P,'rearmBaseUsd: cents(total) }\n      :','rearmBaseUsd: 1e6 }\n      :')],r'stopping and resuming'),
'stop_lets_ai_run':([(P,'return confirmed.state.paused ? (confirmed.state.reason ?? "stop") : null;','return confirmed.state.reason === "tripwire" ? "tripwire" : null;')],r'stopping and resuming|a refused picture'),
'costs_lost':([(L+'memberCosts.ts','  try {\n    await db.insert(userGenerationCostsTable)','  if (params) return;\n  try {\n    await db.insert(userGenerationCostsTable)')],r'an Overhype still costs'),
'costs_kept_12':([(L+'dataLifecycle.ts','monthsBefore(now, GENERATION_COST_RETENTION_MONTHS)','monthsBefore(now, 11)')],r'an Overhype still costs'),
'costs_kept_forever':([(L+'dataLifecycle.ts','monthsBefore(now, GENERATION_COST_RETENTION_MONTHS)','monthsBefore(now, 400)')],r'an Overhype still costs'),
'costs_two':([(L+'credits/pictures.ts','kind: "picture_spend", credits: -1,','kind: "picture_spend", credits: -2,')],r'an Overhype still costs|at \$10 in a day'),
'five_not_at_five':([(A,'if (a.spentUsd >= ACCOUNT_WARNING_USD) await ringOnce("account_warning"','if (a.spentUsd > ACCOUNT_WARNING_USD) await ringOnce("account_warning"')],r'each account that reaches'),
'override_no_ring':([(A,'if (a.spentUsd >= ACCOUNT_WARNING_USD) await ringOnce("account_warning"','if (a.spentUsd >= ACCOUNT_WARNING_USD && a.stopUsd === 10) await ringOnce("account_warning"')],r'each account that reaches'),
'one_incident':([(A,'}, [userId, day]);','}, [day]);')],r'each account that reaches'),
'alert_names_person':([(A,'{ day, accountId: userId, spentUsd: spent, stopUsd }','{ day, accountId: userId, email: `${userId}@x.test`, spentUsd: spent, stopUsd }')],r'each account that reaches'),
'stop_absent':([(A,'if (spentUsd < stopUsd) return null;','if (spentUsd < stopUsd * 1000) return null;')],r'at \$10 in a day|a refused picture|own daily stop|one account'),
'stop_everyone':([(U,'.where(and(eq(costs.userId, userId), eq(costs.day, day), uncoveredCost()));\n  return','.where(and(eq(costs.day, day), uncoveredCost()));\n  return')],r'at \$10 in a day|one account'),
'stop_for_good':([(U,'.where(and(eq(costs.userId, userId), eq(costs.day, day), uncoveredCost()));\n  return','.where(and(eq(costs.userId, userId), uncoveredCost()));\n  return')],r'at \$10 in a day'),
'stop_silent':([(A,'void ringOnce("account_stop"','if (!day) void ringOnce("account_stop"'),(A,'if (day === today && a.stopped && a.stopUsd > 0)','if (!day && a.stopped)')],r'at \$10 in a day'),
'admission_open':([(L+'memberPictures/command.ts','  if (refused) throw pausedRefusal(refused);','  if (refused && !cmd.userId) throw pausedRefusal(refused);')],r'at \$10 in a day|a refused picture'),
'list_all':([(A,'.filter((a) => a.spentUsd >= ACCOUNT_WARNING_USD).sort','.filter((a) => a.spentUsd >= 0).sort'),(A,'least(${ACCOUNT_WARNING_USD}::numeric,','least(0::numeric,')],r'the Costs page lists'),
'list_stopped_wrong':([(A,'stopped: spentUsd >= stopUsd };','stopped: true };')],r'the Costs page lists|own daily stop'),
'list_link':([(WEB+'pages/admin/costsAccounts.tsx','?member=${encodeURIComponent(a.userId)}&tab=billing','?tab=billing')],r'the Costs page lists'),
'override_ignored':([(A,'Number.isFinite(own) && own >= 0 ? own','Number.isFinite(own) && own < 0 ? own')],r'own daily stop'),
'zero_is_usual':([(A,'Number.isFinite(own) && own >= 0 ? own','Number.isFinite(own) && own > 0 ? own')],r'own daily stop'),
'blank_is_zero':([(WEB+'components/admin/memberSheet/BillingTab.tsx','limit.trim() === "" ? null : Number(limit);\n  const valid','Number(limit);\n  const valid')],r'own daily stop'),
'unreadable_refuses':([(A,"its AI work goes ahead\");\n    return null;","its AI work goes ahead\");\n    return \"account\";")],r'when spending cannot'),
'stopped_keeps_credit':([(L+'credits/pictures.ts','return writePictureReturn("picture_return", attemptId, tx);','return attemptId < 0;')],r'a refused picture|a failed picture'),
'check_fails_open':([(L+'moderation/nsfwClassifier.ts','    return { outcome: "error", message };','    return { outcome: "accept", score: 0, model: message, raw: null, isNsfwTag: false };')],r'a safety check that cannot'),
'four_at_once':([(L+'codeSettings.ts','memberPicturesMaxInProgress: 3,','memberPicturesMaxInProgress: 4,')],r'three pictures at once'),
'photos_unlimited':([(L+'codeSettings.ts','uploadDailyLimitFree: UPLOAD_DAILY_LIMIT_FREE,','uploadDailyLimitFree: 2000,')],r'three pictures at once'),
'photos_5':([(L+'codeSettings.ts','uploadDailyLimitFree: UPLOAD_DAILY_LIMIT_FREE,','uploadDailyLimitFree: 5,')],r'three pictures at once'),
'maxit_200':([(L+'codeSettings.ts','maxItAllowance: MAX_IT_ALLOWANCE,','maxItAllowance: { count: 200, per: "month" },')],r'three pictures at once'),
'maxit_unenforced':([(L+'enlargements/start.ts','if (allowance.used >= allowance.limit) throw','if (allowance.used < 0) throw')],r'three pictures at once'),
'maxit_daily':([(L+'codeSettings.ts','maxItAllowance: MAX_IT_ALLOWANCE,','maxItAllowance: { count: 20, per: "day" },')],r'three pictures at once'),
'admin_stopped':([(A,'if (!user || isRealAdminRow(user)) return null;','if (!user) return null;')],r"an admin's own"),
'admin_listed':([(A,'rows.filter((r) => !isRealAdminRow(r)).map','rows.map')],r"an admin's own"),
'suspended_words':([('artifacts/api-server/src/middlewares/requireEligibleActor.ts','suspended: "ACCOUNT_SUSPENDED",','suspended: INVITE_REQUIRED_CODE,')],r'a suspended account'),
'uninvited_words':([('artifacts/api-server/src/middlewares/requireEligibleActor.ts','uninvited: INVITE_REQUIRED_CODE,','uninvited: "ACCOUNT_SUSPENDED",')],r'a suspended account'),
'picture_replay_lost':([(L+'memberPictures/command.ts','  if (again) return again;\n  // Someone Else is','  // Someone Else is')],r'while its account is stopped'),
'maxit_replay_lost':([(L+'enlargements/start.ts','  if (earlier) return earlier;\n\n  const o = ','  await assertMayUseAi(userId);\n  if (earlier) return earlier;\n\n  const o = ')],r'while its account is stopped'),
'stop_is_maintenance':([(L+'readOnlyMode.ts','return (await isSwitchedReadOnly()) || (await isAiStoredPaused());','return (await isSwitchedReadOnly()) || (await isAiStoredPaused()) || Number((await db.execute(sql`SELECT count(*) AS n FROM ai_spend_alerts WHERE kind = \'account_stop\' AND day = (now() AT TIME ZONE \'UTC\')::date`)).rows[0]?.["n"] ?? 0) > 0;')],r"one account's stop"),
'resume_ends_switch_now':([(P,'    await logChange(tx, actorId, "ai_resumed"','    const ro = await import("../readOnlyMode"); setTimeout(() => void ro.setReadOnly(false, null), 0);\n    await logChange(tx, actorId, "ai_resumed"')],r'outlasts an AI pause'),
}

F['clean']=([],'')

F['two']=([],r'stopping and resuming|three pictures at once|at \$10 in a day')

EL='artifacts/api-server/src/middlewares/requireEligibleActor.ts'
F.update({
'late':([],r"a suspended account|an admin's own"),
'words_swapped':([(EL,'  suspended: SUSPENDED_MESSAGE,','  suspended: INVITE_ONLY_MESSAGE,'),(EL,'  uninvited: INVITE_ONLY_MESSAGE,','  uninvited: SUSPENDED_MESSAGE,')],r'a suspended account'),
'admin_on_list_only':([(A,'  return (await accountsAtAFigure(utcDay(now))).filter(','  return (await db.select({ ...accountColumns, email: usersTable.email }).from(aiAccountCostsTable).innerJoin(usersTable, eq(usersTable.id, aiAccountCostsTable.userId)).where(eq(aiAccountCostsTable.day, utcDay(now))).groupBy(usersTable.id)).map((u) => ({ userId: u.id, email: u.email, spentUsd: 12, stopUsd: 10, stopped: true })).filter(')],r"an admin's own"),
})
F['both_picture_guards_out']=([(L+'memberPictures/command.ts','  if (refused) throw pausedRefusal(refused);','  if (refused && !cmd.userId) throw pausedRefusal(refused);'),(L+'memberPictures/command.ts','    try { await assertAiAllowed(userId); } catch (err) { throw asPausedRefusal(err); }','    if (!userId) await assertAiAllowed(userId);')],r'at \$10 in a day')
