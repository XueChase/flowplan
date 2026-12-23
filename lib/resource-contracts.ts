import { z } from "zod";
import { personIds } from "./person-values";
import { hoursPerWorkday, isInternalResourceActivity, resourceAllocationDays, standardWorkdaysPerMonth } from "./resource-plan";
import type { HolidayCalendarYear } from "./holiday-calendar-schema";

const label = z.string().trim().min(1).max(200);
const cents = z.number().int().min(0).max(100_000_000_000);
const date = z.iso.date();
export const contractSchema = z.object({
  number: label,
  name: label.nullish(),
  signedOn: date.nullish(),
  customer: label,
  amountCents: cents.min(1),
});
export const projectSchema = z.object({ contractNumber: label, name: label, tentative: z.boolean().optional() });
export const projectNumberPrefix = "ABP-";
export const projectNumberSchema = z.string().trim().min(1).max(64)
  .transform((value) => value.toUpperCase())
  .refine((value) => !value.startsWith(projectNumberPrefix), "ABP- is reserved for automatically assigned project numbers.");
export const newContractProjectSchema = projectSchema.extend({ number: projectNumberSchema });
export const assignProjectNumberSchema = z.object({ projectId: z.uuid(), number: projectNumberSchema });
const rateBase = z.object({ personId: label, effectiveOn: date });
export const rateSchema = z.union([rateBase.extend({ centsPerMonth: cents }), rateBase.extend({ centsPerDay: cents })]);

export type ResourceContract = z.infer<typeof contractSchema>;
export type ContractProject = z.infer<typeof projectSchema> & { id: string };
export type NumberedContractProject = ContractProject & { number: string; automaticNumber: boolean };
export type ResourceRate = z.infer<typeof rateSchema>;
export function ratePerDay(rate: ResourceRate) {
  return "centsPerMonth" in rate ? rate.centsPerMonth / standardWorkdaysPerMonth : rate.centsPerDay;
}
export function ratePerMonth(rate: ResourceRate) {
  return "centsPerMonth" in rate ? rate.centsPerMonth : rate.centsPerDay * standardWorkdaysPerMonth;
}
export type ContractFinance = { contracts: ResourceContract[]; rates: ResourceRate[] };

export type ContractManagement = ContractFinance & { projects: NumberedContractProject[]; costs: readonly (readonly [string, { people: [string, PersonCost][]; incomplete: boolean }])[] | null };

// Boundary for a future signed integration. Implementations must resolve
// account and project IDs and upsert on (source, externalId).
export const timesheetEntrySchema = z.object({
  source: label,
  externalId: label,
  projectId: z.uuid(),
  personId: label,
  workDate: date,
  minutes: z.number().int().min(0).max(1440),
});
export type TimesheetEntry = z.infer<typeof timesheetEntrySchema>;

type PersonCost = { hours: number; cents: number; unratedHours: number };
type ProjectEstimate = { people: Map<string, PersonCost>; incomplete: boolean };

export function estimateProjectCosts(
  rows: readonly { cells: Record<string, unknown> }[],
  projects: readonly ContractProject[],
  rates: readonly ResourceRate[],
  calendars: readonly HolidayCalendarYear[] = [],
) {
  const results = new Map<string, ProjectEstimate>(projects.map(({ name }) => [name, { people: new Map(), incomplete: false }]));
  const rateHistory = new Map<string, ResourceRate[]>();
  for (const rate of [...rates].sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn))) {
    const history = rateHistory.get(rate.personId) ?? [];
    history.push(rate);
    rateHistory.set(rate.personId, history);
  }
  const planDays = resourceAllocationDays(calendars);
  for (const { cells } of rows) {
    const name = typeof cells.title === "string" ? cells.title.trim() : "";
    const project = isInternalResourceActivity(name) ? undefined : results.get(name);
    if (!project || typeof cells.hours !== "number" || !Number.isFinite(cells.hours) || cells.hours <= 0) continue;
    const ids = personIds(cells.person);
    const allocation = planDays(cells);
    if (!ids.length || !allocation) {
      project.incomplete = true;
      continue;
    }
    const { people } = project;
    const hoursPerDay = cells.hours / ids.length / allocation.days;
    for (const id of ids) {
      const cost = people.get(id) ?? { hours: 0, cents: 0, unratedHours: 0 };
      cost.hours += cells.hours / ids.length;
      const history = rateHistory.get(id) ?? [];
      let from = allocation.start;
      let rate: number | undefined;
      for (const entry of history) {
        const { effectiveOn } = entry;
        if (effectiveOn > allocation.end) break;
        if (effectiveOn > from) {
          const hours = allocation.daysBetween(from, effectiveOn) * hoursPerDay;
          if (rate === undefined) cost.unratedHours += hours;
          else cost.cents += hours / hoursPerWorkday * rate;
          from = effectiveOn;
        }
        rate = ratePerDay(entry);
      }
      const hours = allocation.daysBetween(from) * hoursPerDay;
      if (rate === undefined) cost.unratedHours += hours;
      else cost.cents += hours / hoursPerWorkday * rate;
      people.set(id, cost);
    }
  }
  return results;
}
