// Keep each year's accepted calendar in the instance database and backups.
import { all, run } from "./db";
import { holidayCalendarSchema, holidayYearSchema, type HolidayCalendarYear } from "./holiday-calendar-schema";
import { bundledHolidayCalendars } from "./holiday-calendar-seed";
import { HttpError } from "./auth";

const prefix = "holidayCalendar.cn.";
const origins = [
  "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/",
  "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/",
] as const;

export async function savedHolidayCalendars(): Promise<HolidayCalendarYear[]> {
  const saved = new Map(bundledHolidayCalendars.map((calendar) => [calendar.year, calendar]));
  const rows = await all<{ key: string; value: string }>("SELECT key,value FROM instance_settings WHERE key LIKE ?", prefix + "%");
  for (const row of rows) {
    try {
      const value = JSON.parse(row.value);
      const calendar = holidayCalendarSchema.parse(value);
      if (row.key !== prefix + calendar.year) continue;
      saved.set(calendar.year, { ...calendar, syncedAt: typeof value.syncedAt === "string" ? value.syncedAt : null });
    } catch {
      // A bad record for one year must never hide the other years.
    }
  }
  return [...saved.values()].sort((a, b) => b.year - a.year);
}

export async function syncHolidayCalendar(input: unknown): Promise<HolidayCalendarYear> {
  const year = holidayYearSchema.parse(input);
  let calendar: HolidayCalendarYear | undefined;
  for (const origin of origins) {
    try {
      const response = await fetch(origin + year + ".json", {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) continue;
      const payload = await response.text();
      if (payload.length > 100_000) continue;
      const json = JSON.parse(payload);
      // Some published years cross a calendar-year boundary. Each stored
      // snapshot only owns dates in its named year.
      if (!Array.isArray(json?.days)) continue;
      json.days = json.days.filter((day: { date?: unknown } | null) => typeof day?.date !== "string" || day.date.startsWith(`${year}-`));
      const parsed = holidayCalendarSchema.safeParse(json);
      if (parsed.success && parsed.data.year === year) {
        calendar = { ...parsed.data, syncedAt: new Date().toISOString() };
        break;
      }
    } catch {
      // Try the mirror before returning an error. Never replace stored data with a failed response.
    }
  }
  if (!calendar) throw new HttpError(502, "A complete holiday calendar could not be retrieved. Previously saved years are still available.");
  await run(
    "INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    prefix + year,
    JSON.stringify(calendar),
  );
  return calendar;
}
