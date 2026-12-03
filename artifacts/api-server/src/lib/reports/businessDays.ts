/**
 * @purpose The US federal business-day calendar the copyright restoration window is counted on (launch Phase 9, increment 3): weekends and the eleven federal holidays of 5 U.S.C. § 6103 with their observed days, counted on calendar dates in New York (the designated agent's address), and the restoration window "not before 10 and not after 14 business days" after a counter-notice was received.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Copyright*; the
 * published Copyright policy: "we restore the material between 10 and 14
 * business days after we received the counter-notice". The day of receipt is
 * day 0; business day n is the n-th business day after it. The window opens
 * when the 10th business day has ended (the complainant has had all ten) and
 * closes when the 14th ends, both at midnight in New York.
 */

export const BUSINESS_TZ = "America/New_York";

/** A calendar date, year / month (1–12) / day. */
export interface CalendarDate { y: number; m: number; d: number }

const key = (c: CalendarDate) => `${c.y}-${String(c.m).padStart(2, "0")}-${String(c.d).padStart(2, "0")}`;

function weekday(c: CalendarDate): number {
  return new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay();
}

function addDays(c: CalendarDate, n: number): CalendarDate {
  const t = new Date(Date.UTC(c.y, c.m - 1, c.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** The n-th `dow` (0 = Sunday) of a month; n = -1 is the last. */
function nthWeekday(y: number, m: number, dow: number, n: number): CalendarDate {
  if (n > 0) {
    const first = weekday({ y, m, d: 1 });
    return { y, m, d: 1 + ((dow - first + 7) % 7) + 7 * (n - 1) };
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = weekday({ y, m, d: lastDay });
  return { y, m, d: lastDay - ((last - dow + 7) % 7) };
}

/** A fixed-date holiday's observed day: Saturday → the Friday before, Sunday → the Monday after (5 U.S.C. § 6103(b); Executive Order 11582). */
function observed(c: CalendarDate): CalendarDate {
  const w = weekday(c);
  return w === 6 ? addDays(c, -1) : w === 0 ? addDays(c, 1) : c;
}

/** The observed federal holidays falling in or next to year `y` (New Year's Day of y+1 can be observed on 31 December of y). */
function holidaysAround(y: number): CalendarDate[] {
  return [
    observed({ y, m: 1, d: 1 }),          // New Year's Day
    nthWeekday(y, 1, 1, 3),                // Birthday of Martin Luther King, Jr.
    nthWeekday(y, 2, 1, 3),                // Washington's Birthday
    nthWeekday(y, 5, 1, -1),               // Memorial Day
    observed({ y, m: 6, d: 19 }),          // Juneteenth National Independence Day
    observed({ y, m: 7, d: 4 }),           // Independence Day
    nthWeekday(y, 9, 1, 1),                // Labor Day
    nthWeekday(y, 10, 1, 2),               // Columbus Day
    observed({ y, m: 11, d: 11 }),         // Veterans Day
    nthWeekday(y, 11, 4, 4),               // Thanksgiving Day
    observed({ y, m: 12, d: 25 }),         // Christmas Day
    observed({ y: y + 1, m: 1, d: 1 }),    // next New Year's Day, when observed on 31 December
  ];
}

const holidayCache = new Map<number, Set<string>>();

export function isFederalHoliday(c: CalendarDate): boolean {
  let set = holidayCache.get(c.y);
  if (!set) {
    set = new Set([...holidaysAround(c.y - 1), ...holidaysAround(c.y)].filter((h) => h.y === c.y).map(key));
    holidayCache.set(c.y, set);
  }
  return set.has(key(c));
}

export function isBusinessDay(c: CalendarDate): boolean {
  const w = weekday(c);
  return w !== 0 && w !== 6 && !isFederalHoliday(c);
}

/** The n-th business day after `c` (n ≥ 1). */
export function addBusinessDays(c: CalendarDate, n: number): CalendarDate {
  let cur = c;
  for (let left = n; left > 0;) {
    cur = addDays(cur, 1);
    if (isBusinessDay(cur)) left--;
  }
  return cur;
}

/** The calendar date an instant falls on in New York. */
export function businessDateOf(at: Date): CalendarDate {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TZ, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: n("year"), m: n("month"), d: n("day") };
}

/** How far New York's wall clock is ahead of UTC at an instant, in milliseconds (negative). */
function offsetMs(at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(at));
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - (at - (at % 1000));
}

/** Midnight at the start of a calendar date in New York. */
export function startOfBusinessDate(c: CalendarDate): Date {
  const wall = Date.UTC(c.y, c.m - 1, c.d);
  // Two passes: the offset at the guess can differ from the offset at the answer across a DST change.
  let utc = wall - offsetMs(wall);
  utc = wall - offsetMs(utc);
  return new Date(utc);
}

export const RESTORE_NOT_BEFORE_DAYS = 10;
export const RESTORE_NOT_AFTER_DAYS = 14;

/**
 * The restoration window for a counter-notice received at `receivedAt`:
 * opens when the 10th business day after the day of receipt has ended,
 * closes when the 14th has ended.
 */
export function restorationWindow(receivedAt: Date): { restoreAfter: Date; restoreBy: Date } {
  const day0 = businessDateOf(receivedAt);
  return {
    restoreAfter: startOfBusinessDate(addDays(addBusinessDays(day0, RESTORE_NOT_BEFORE_DAYS), 1)),
    restoreBy: startOfBusinessDate(addDays(addBusinessDays(day0, RESTORE_NOT_AFTER_DAYS), 1)),
  };
}
