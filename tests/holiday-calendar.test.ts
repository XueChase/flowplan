import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { holidayCalendarSchema } from "../lib/holiday-calendar-schema";
import { bundledHolidayCalendars } from "../lib/holiday-calendar-seed";
import { annualResourcePlan } from "../lib/resource-plan";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "aboard-holidays-"));
const { savedHolidayCalendars, syncHolidayCalendar } = await import("../lib/holiday-calendar");

test("2027 Q1 counts compensatory workdays, days off, and overtime on days off", () => {
  for (const calendar of bundledHolidayCalendars) assert.ok(holidayCalendarSchema.safeParse(calendar).success);
  const result = annualResourcePlan([
    { cells: { title: "Holiday work", person: "ana", start: "2027-02-05", hours: 8 } },
    { cells: { title: "Make-up workday", person: "ana", start: "2027-02-14", hours: 8 } },
  ], 2027, {}, bundledHolidayCalendars);
  assert.deepEqual(result.capacity.slice(0, 3), [168, 120, 184]);
  assert.deepEqual(result.people.get("ana")![1], { hours: 16, overtime: 8 });
});

test("sync archives each year, falls back to the mirror and retains data on failed updates", async (t) => {
  let payload: unknown = bundledHolidayCalendars[0];
  const mock = t.mock.method(globalThis, "fetch", async (url: string) =>
    url.startsWith("https://raw.githubusercontent.com/")
      ? new Response("", { status: 503 })
      : Response.json(payload));
  const earlier = await syncHolidayCalendar(2026);
  assert.equal(earlier.year, 2026);
  assert.ok(earlier.syncedAt);
  assert.equal(mock.mock.callCount(), 2);

  payload = bundledHolidayCalendars[1];
  const later = await syncHolidayCalendar(2027);
  assert.equal(later.year, 2027);
  assert.deepEqual(await savedHolidayCalendars(), [later, earlier]);

  payload = { ...bundledHolidayCalendars[0], days: bundledHolidayCalendars[0].days.slice(0, 3) };
  await assert.rejects(syncHolidayCalendar(2026), /complete holiday calendar/);
  assert.deepEqual(await savedHolidayCalendars(), [later, earlier]);
});
