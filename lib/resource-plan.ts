import { z } from "zod";
import { NEW_TIMELINE } from "./database-timeline";
import type { HolidayCalendarYear } from "./holiday-calendar-schema";
import type { Database, View } from "./types";
import { personIds } from "./person-values";

export const resourceRoles = ["pm", "ba", "architecture", "ui", "development", "qa"] as const;
export type ResourceRole = typeof resourceRoles[number];
export const defaultResourceMix: Record<ResourceRole, number> = {
  pm: 10, ba: 20, architecture: 5, ui: 15, development: 35, qa: 15,
};
// Internal work uses the same allocation rows and calendar as projects.
export const internalResourceActivities = {
  sales: "内部排期 · 销售",
  management: "内部排期 · 管理",
} as const;
export const internalResourceNames = Object.values(internalResourceActivities);
export function isInternalResourceActivity(name: string) {
  return internalResourceNames.some((activity) => activity === name);
}

const percent = z.number().int().min(0).max(100);
const mixSchema = z.object({
  pm: percent, ba: percent, architecture: percent, ui: percent, development: percent, qa: percent,
}).refine((mix) => Object.values(mix).reduce((sum, value) => sum + value, 0) <= 100);
export const planPersonId = /^plan-person:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const resourcePlanSchema = z.object({
  departures: z.record(z.string().min(1).max(100), z.object({ lastDay: z.iso.date(), name: z.string().min(1).max(200) })).optional(),
  excludedMembers: z.array(z.string().min(1).max(100)).max(500).optional(),
  extraPeople: z.record(z.string().regex(planPersonId), z.object({
    name: z.string().trim().min(1).max(80),
    kind: z.enum(["manual", "vacancy"]),
    archived: z.boolean().optional(),
  })).refine((people) => Object.keys(people).length <= 500).optional(),
  mix: mixSchema.optional(),
  projectMixes: z.record(z.string().min(1).max(200), mixSchema).optional(),
  roles: z.record(z.string().min(1).max(500), z.enum(resourceRoles)).optional(),
  projects: z.array(z.string().trim().min(1).max(200)).max(500).optional(),
  availability: z.record(z.string().min(1).max(500), percent).optional(),
});
export type ResourcePlanSettings = z.infer<typeof resourcePlanSchema>;

// Older resource-plan templates predate the settings marker.
export function isResourcePlan({ settings, fields, views }: Pick<Database, "settings" | "fields" | "views">) {
  return !!settings?.resourcePlan ||
    (views.some((view) => view.id === "people" && view.groupBy === "person") &&
      views.some((view) => view.id === "projects" && view.groupBy === "title") &&
      fields.some((field) => field.id === "week" && field.type === "date") &&
      fields.some((field) => field.id === "hours" && field.type === "number"));
}

export function resourcePlanTimeline(name: string, startField: "start" | "week" = "start"): View {
  return {
    id: "resourceTimeline",
    name,
    type: "timeline",
    filters: [],
    sorts: [],
    groupBy: "title",
    dateField: startField,
    endDateField: "end",
    timeline: { ...NEW_TIMELINE, range: "fit", labelFields: ["person", "hours"], colorField: "status", milestoneOnlyField: true },
  };
}

export const standardWorkdaysPerMonth = 21.75;
export const hoursPerWorkday = 8;
export const standardMonthHours = standardWorkdaysPerMonth * hoursPerWorkday;
export type ResourceAllocationUnit = "month" | "day" | "hour";

export function allocationUnitHours(unit: ResourceAllocationUnit, monthCapacity: number) {
  return unit === "month" ? monthCapacity : unit === "day" ? hoursPerWorkday : 1;
}

const dayMs = 86_400_000;
const dailyCapacity = hoursPerWorkday;
const asDay = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return NaN;
  const date = value.slice(0, 10);
  const ms = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms / dayMs : NaN;
};
const weekday = (day: number) => ((day + 4) % 7 + 7) % 7;
const workday = (day: number) => weekday(day) >= 1 && weekday(day) <= 5;
function workdays(start: number, end: number) {
  const days = end - start + 1;
  let count = Math.floor(days / 7) * 5;
  for (let offset = 0; offset < days % 7; offset++) {
    if (workday(start + offset)) count++;
  }
  return count;
}

export function resourcePlanMonth(year: number, month: number) {
  const start = new Date(0);
  start.setUTCFullYear(year, month, 1);
  const end = new Date(0);
  end.setUTCFullYear(year, month + 1, 0);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export function resourcePersonMonth(year: number, month: number, lastDay?: string) {
  const { start, end } = resourcePlanMonth(year, month);
  if (lastDay && lastDay < start) return null;
  return { start, end: lastDay && lastDay < end ? lastDay : end };
}

export type ResourceMonthCopy = { project: string; year: number; source: number; targets: number[] };
export type ResourceMonthCopyResult = { copied: number[]; occupied: number[]; unavailable: number[] };

export type ResourceMonthAllocation = { project: string; person: string; year: number; month: number; hours: number };

export function monthlyAllocationKey(project: string, person: string, start: string) {
  return JSON.stringify([project, person, start]);
}

export function monthlyAllocations<T extends { cells: Record<string, unknown> }>(rows: readonly T[], year: number, departures?: ResourcePlanSettings["departures"]) {
  const boundaries = new Map(Array.from({ length: 12 }, (_, month) => {
    const { start, end } = resourcePlanMonth(year, month);
    return [start, end];
  }));
  const index = new Map<string, T>();
  for (const row of rows) {
    const { cells } = row;
    const start = cells.start ?? cells.week;
    if (typeof start !== "string" || !boundaries.has(start) || typeof cells.title !== "string") continue;
    const people = personIds(cells.person);
    if (people.length !== 1) continue;
    const lastDay = departures?.[people[0]]?.lastDay;
    const end = boundaries.get(start)!;
    const storedMonthly = cells._resourcePlanMonthly === true && typeof cells.end === "string" && cells.end >= start && cells.end <= end;
    if (cells.end !== end && !storedMonthly && !(lastDay && lastDay >= start && lastDay < end && cells.end === lastDay)) continue;
    const key = monthlyAllocationKey(cells.title.trim(), people[0], start);
    if (!index.has(key)) index.set(key, row);
  }
  return index;
}

export function findMonthlyAllocation<T extends { cells: Record<string, unknown> }>(
  rows: readonly T[],
  { project, person, year, month }: Omit<ResourceMonthAllocation, "hours">,
) {
  return monthlyAllocations(rows, year).get(monthlyAllocationKey(project, person, resourcePlanMonth(year, month).start));
}

function allocationDays(cells: Record<string, unknown>) {
  const start = asDay(cells.start ?? cells.week);
  const end = cells.end ? asDay(cells.end) : start + (cells.start ? 0 : 6);
  return { start, end };
}

function resourceWorkdays(calendars: readonly HolidayCalendarYear[]) {
  const overrides = new Map(calendars.flatMap(({ days }) => days.map(({ date, isOffDay }) => [asDay(date), !isOffDay] as const)));
  const working = (day: number) => overrides.get(day) ?? workday(day);
  const differences = [...overrides].filter(([day, isWorking]) => workday(day) !== isWorking);
  const countWorking = (start: number, end: number) => {
    let count = workdays(start, end);
    for (const [day, isWorking] of differences) {
      if (day >= start && day <= end) count += isWorking ? 1 : -1;
    }
    return count;
  };
  return { working, countWorking };
}

export function resourcePersonCapacity(year: number, calendars: readonly HolidayCalendarYear[], lastDay: string) {
  const { countWorking } = resourceWorkdays(calendars);
  return Array.from({ length: 12 }, (_, month) => {
    const interval = resourcePersonMonth(year, month, lastDay);
    return interval ? countWorking(asDay(interval.start), asDay(interval.end)) * hoursPerWorkday : 0;
  });
}

export function resourceScheduleChanged(before: Record<string, unknown>, after: Record<string, unknown>) {
  return ["start", "week", "end", "person", "hours"].some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

export function exceedsResourceDeparture(cells: Record<string, unknown>, departures?: ResourcePlanSettings["departures"]) {
  const { end } = allocationDays(cells);
  return Number.isFinite(end) && personIds(cells.person).some((id) => {
    const lastDay = departures?.[id]?.lastDay;
    return !!lastDay && end > asDay(lastDay);
  });
}

export function resourceAllocationDays(calendars: readonly HolidayCalendarYear[]) {
  const { countWorking } = resourceWorkdays(calendars);
  return (cells: Record<string, unknown>) => {
    const { start, end } = allocationDays(cells);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    const weekdays = countWorking(start, end);
    const iso = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
    return {
      start: iso(start),
      end: iso(end),
      days: weekdays || end - start + 1,
      daysBetween(from: string, until?: string) {
        const first = Math.max(start, asDay(from));
        const last = until ? Math.min(end, asDay(until) - 1) : end;
        if (last < first) return 0;
        return weekdays ? countWorking(first, last) : last - first + 1;
      },
    };
  };
}

export function resourcePlanRowsForYear<T extends { cells: Record<string, unknown> }>(rows: readonly T[], year: number): T[] {
  const first = asDay(`${year}-01-01`);
  const next = asDay(`${year + 1}-01-01`);
  return rows.filter(({ cells }) => {
    const { start, end } = allocationDays(cells);
    // Keep incomplete rows available for editing.
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return true;
    return start < next && end >= first;
  });
}

export function initialResourcePlanYear(rows: readonly { cells: Record<string, unknown> }[], currentYear: number) {
  const years = new Set<number>();
  for (const { cells } of rows) {
    const { start, end } = allocationDays(cells);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const from = new Date(start * dayMs).getUTCFullYear();
    const to = new Date(end * dayMs).getUTCFullYear();
    if (from <= currentYear && currentYear <= to) return currentYear;
    years.add(from > currentYear ? from : to);
  }
  const ordered = [...years].sort((a, b) => a - b);
  return ordered.find((year) => year > currentYear) ?? ordered.at(-1) ?? currentYear;
}

type PersonMonth = { hours: number; overtime: number };
export type ProjectMonth = { hours: number; people: Set<string>; roleHours: Map<ResourceRole, number>; personHours: Map<string, number> };
export function annualResourcePlan(rows: readonly { cells: Record<string, unknown> }[], year: number, roles: ResourcePlanSettings["roles"] = {}, calendars: readonly HolidayCalendarYear[] = []) {
  const startOfYear = asDay(String(year).padStart(4, "0") + "-01-01");
  const monthStarts = Array.from({ length: 13 }, (_, i) => {
    const date = new Date(startOfYear * dayMs);
    date.setUTCMonth(i);
    return date.getTime() / dayMs;
  });
  const { working, countWorking } = resourceWorkdays(calendars);
  const capacity = monthStarts.slice(0, 12).map((start, month) => countWorking(start, monthStarts[month + 1] - 1) * dailyCapacity);
  const people = new Map<string, PersonMonth[]>();
  const projects = new Map<string, ProjectMonth[]>();
  const daily = new Map<string, Map<number, number>>();
  let incomplete = 0;

  for (const { cells } of rows) {
    const { start, end } = allocationDays(cells);
    if (start >= monthStarts[12] || end < startOfYear) continue;
    const ids = personIds(cells.person);
    const project = typeof cells.title === "string" ? cells.title.trim() : "";
    const hours = cells.hours;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || !project || !ids.length || typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) {
      incomplete++;
      continue;
    }

    const weekdays = countWorking(start, end);
    const share = hours / (weekdays || end - start + 1) / ids.length;
    for (let month = 0; month < 12; month++) {
      const first = Math.max(start, monthStarts[month]);
      const last = Math.min(end, monthStarts[month + 1] - 1);
      if (last < first) continue;
      const days = weekdays ? countWorking(first, last) : last - first + 1;
      if (!days) continue;
      let projectMonths = projects.get(project);
      if (!projectMonths) {
        projectMonths = Array.from({ length: 12 }, () => ({ hours: 0, people: new Set(), roleHours: new Map(), personHours: new Map() }));
        projects.set(project, projectMonths);
      }
      const projectMonth = projectMonths[month];
      for (const id of ids) {
        let personMonths = people.get(id);
        if (!personMonths) {
          personMonths = Array.from({ length: 12 }, () => ({ hours: 0, overtime: 0 }));
          people.set(id, personMonths);
        }
        let personDays = daily.get(id);
        if (!personDays) {
          personDays = new Map();
          daily.set(id, personDays);
        }
        const allocated = share * days;
        personMonths[month].hours += allocated;
        projectMonth.hours += allocated;
        projectMonth.people.add(id);
        projectMonth.personHours.set(id, (projectMonth.personHours.get(id) ?? 0) + allocated);
        const role = roles[id];
        if (role) projectMonth.roleHours.set(role, (projectMonth.roleHours.get(role) ?? 0) + allocated);
        for (let day = first; day <= last; day++) {
          if (weekdays && !working(day)) continue;
          const capacityForDay = working(day) ? dailyCapacity : 0;
          const before = personDays.get(day) ?? 0;
          const after = before + share;
          personDays.set(day, after);
          personMonths[month].overtime += Math.max(0, after - capacityForDay) - Math.max(0, before - capacityForDay);
        }
      }
    }
  }
  return { capacity, people, projects, incomplete };
}

export function personResourceMonths(
  plan: ReturnType<typeof annualResourcePlan>, id: string, availability: number,
  workingCapacity = plan.capacity, unfilteredHours?: readonly number[],
) {
  const months = plan.people.get(id);
  return workingCapacity.map((fullCapacity, month) => {
    const capacity = fullCapacity * availability / 100;
    const hours = months?.[month].hours ?? 0;
    const sales = plan.projects.get(internalResourceActivities.sales)?.[month]?.personHours.get(id) ?? 0;
    const management = plan.projects.get(internalResourceActivities.management)?.[month]?.personHours.get(id) ?? 0;
    return {
      capacity,
      hours,
      project: Math.max(0, hours - sales - management),
      sales,
      management,
      idle: Math.max(0, capacity - (unfilteredHours?.[month] ?? hours)),
      overbooked: Math.max(0, hours - capacity),
      overtime: months?.[month].overtime ?? 0,
    };
  });
}

export function teamResourceMonths(
  plan: ReturnType<typeof annualResourcePlan>,
  memberIds: readonly string[],
  availability?: ResourcePlanSettings["availability"],
  workingCapacity?: ReadonlyMap<string, number[]>,
  unfilteredHours?: ReadonlyMap<string, number[]>,
) {
  return plan.capacity.map((fullCapacity, month) => {
    const capacity = fullCapacity ? memberIds.reduce((sum, id) =>
      sum + (workingCapacity?.get(id)?.[month] ?? fullCapacity) / fullCapacity * (availability?.[id] ?? 100) / 100, 0) : 0;
    const hours = memberIds.reduce((sum, id) => sum + (unfilteredHours
      ? unfilteredHours.get(id)?.[month] ?? 0 : plan.people.get(id)?.[month].hours ?? 0), 0);
    const scheduled = hours / (fullCapacity || standardMonthHours);
    return {
      capacity,
      scheduled,
      idle: Math.max(0, capacity - scheduled),
      overbooked: Math.max(0, scheduled - capacity),
    };
  });
}

export function packAnnualResourcePlan(plan: ReturnType<typeof annualResourcePlan>) {
  return {
    capacity: plan.capacity,
    people: [...plan.people],
    projects: [...plan.projects].map(([name, months]) => [name, months.map((month) => ({
      hours: month.hours,
      roleHours: [...month.roleHours],
      personHours: [...month.personHours],
    }))] as const),
    incomplete: plan.incomplete,
  };
}

export type ResourcePlanOverview = {
  year: number;
  viewId: string;
  query: string;
  count: number;
  names: string[];
  plan: ReturnType<typeof packAnnualResourcePlan>;
  teamHours?: [string, number[]][];
};

export function unpackAnnualResourcePlan(plan: ReturnType<typeof packAnnualResourcePlan>): ReturnType<typeof annualResourcePlan> {
  return {
    capacity: plan.capacity,
    people: new Map(plan.people),
    projects: new Map(plan.projects.map(([name, months]) => [name, months.map((month) => ({
      hours: month.hours,
      people: new Set(month.personHours.map(([id]) => id)),
      roleHours: new Map(month.roleHours),
      personHours: new Map(month.personHours),
    }))])),
    incomplete: plan.incomplete,
  };
}
