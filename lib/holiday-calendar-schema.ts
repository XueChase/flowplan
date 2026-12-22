import { z } from "zod";

// The provider started publishing archival calendars for 2007.
export const holidayYearSchema = z.number().int().min(2007).max(9998);
const holidayDateSchema = z.iso.date();
const paperSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && (url.hostname === "gov.cn" || url.hostname.endsWith(".gov.cn"));
});
const holidays = ["元旦", "春节", "清明", "劳动", "端午", "中秋", "国庆"];

export const holidayCalendarSchema = z.object({
  year: holidayYearSchema,
  papers: z.array(paperSchema).min(1).max(20),
  days: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    date: holidayDateSchema,
    isOffDay: z.boolean(),
  })).min(1).max(370),
}).superRefine(({ year, days }, ctx) => {
  const expected = year === 2007 ? ["元旦", "春节", "五一", "十一"] : holidays;
  if (days.some((day) => Number(day.date.slice(0, 4)) !== year) ||
      new Set(days.map((day) => day.date)).size !== days.length ||
      expected.some((holiday) => !days.some((day) => day.isOffDay && day.name.includes(holiday)))) {
    ctx.addIssue({ code: "custom", path: ["days"], message: "Expected a full annual calendar with unique dates" });
  }
});

export type HolidayCalendarYear = z.infer<typeof holidayCalendarSchema> & { syncedAt: string | null };
