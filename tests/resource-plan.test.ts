import assert from "node:assert/strict";
import { test } from "node:test";
import { allocationUnitHours, standardMonthHours, annualResourcePlan, defaultResourceMix, findMonthlyAllocation, internalResourceActivities, personResourceMonths, teamResourceMonths, resourcePersonCapacity, resourcePersonMonth, exceedsResourceDeparture, initialResourcePlanYear, resourcePlanMonth, resourcePlanRowsForYear, resourcePlanSchema } from "../lib/resource-plan";

const row = (title: string, start: string, end: string, hours: number) =>
  ({ cells: { title, person: "ana", start, end, hours } });

test("annual capacity combines overlapping projects and allocates across month boundaries", () => {
  const result = annualResourcePlan([
    row("Design", "2027-01-29", "2027-02-02", 24),
    row("Rollout", "2027-02-01", "2027-02-01", 4),
    row("Weekend", "2027-02-06", "2027-02-06", 6),
  ], 2027, { ana: "ui" });
  const ana = result.people.get("ana")!;
  assert.deepEqual(ana[0], { hours: 8, overtime: 0 });
  assert.deepEqual(ana[1], { hours: 26, overtime: 10 });
  assert.equal(result.capacity[1], 160);
  assert.equal(result.projects.get("Design")![1].roleHours.get("ui"), 16);
  assert.equal(result.projects.get("Rollout")![1].people.size, 1);
});

test("legacy weekly rows retain their interval and cross-year hours keep their share", () => {
  const result = annualResourcePlan([
    { cells: { title: "Legacy", person: "ana", week: "2026-12-28", hours: 40 } },
    row("Invalid", "2027-02-30", "", 8),
  ], 2027);
  assert.equal(result.people.get("ana")![0].hours, 8);
  assert.equal(result.incomplete, 1);
});

test("project role weights accept at most 100 percent", () => {
  assert.ok(resourcePlanSchema.safeParse({ mix: defaultResourceMix }).success);
  assert.ok(resourcePlanSchema.safeParse({ mix: { ...defaultResourceMix, pm: 0 } }).success);
  assert.equal(resourcePlanSchema.safeParse({ mix: { ...defaultResourceMix, pm: 11 } }).success, false);
});

test("annual detail includes overlapping and unfinished allocations and defaults to the planned year", () => {
  const later = row("Q1", "2027-01-04", "2027-03-31", 24);
  const crossYear = row("Handover", "2026-12-31", "2027-01-04", 16);
  const earlier = row("Archive", "2025-09-01", "2025-09-01", 8);
  const unfinished = { cells: { title: "Draft" } };
  assert.deepEqual(resourcePlanRowsForYear([earlier, crossYear, later, unfinished], 2027), [crossYear, later, unfinished]);
  assert.equal(initialResourcePlanYear([earlier, later], 2026), 2027);
  assert.equal(initialResourcePlanYear([earlier, crossYear, later], 2026), 2026);
});

test("dropping on a month uses its full range and edits only the matching allocation", () => {
  assert.deepEqual(resourcePlanMonth(2028, 1), { start: "2028-02-01", end: "2028-02-29" });
  const short = row("Launch", "2028-02-01", "2028-02-07", 16);
  const monthly = row("Launch", "2028-02-01", "2028-02-29", 32);
  assert.equal(findMonthlyAllocation([short, monthly], { project: "Launch", person: "ana", year: 2028, month: 1 }), monthly);
  assert.equal(findMonthlyAllocation([short], { project: "Launch", person: "ana", year: 2028, month: 1 }), undefined);
});


test("month, day and hour entries share the actual calendar while standard person-months stay comparable", () => {
  const month = resourcePlanMonth(2027, 1);
  const calendar = annualResourcePlan([], 2027);
  const capacity = calendar.capacity[1];
  assert.equal(allocationUnitHours("month", capacity), capacity);
  assert.equal(allocationUnitHours("day", capacity), 8);
  assert.equal(allocationUnitHours("hour", capacity), 1);
  const fullMonth = annualResourcePlan([row("P", month.start, month.end, capacity)], 2027);
  assert.ok(fullMonth.people.get("ana")![1].overtime < 0.001);
  const fixedHours = annualResourcePlan([row("P", month.start, month.end, 175)], 2027);
  assert.ok(Math.abs(fixedHours.people.get("ana")![1].overtime - (175 - capacity)) < 0.001);
  assert.equal((175 / standardMonthHours).toFixed(1), "1.0");
  assert.ok(resourcePlanSchema.safeParse({ projectMixes: { P: defaultResourceMix } }).success);
  assert.ok(!resourcePlanSchema.safeParse({ projectMixes: { P: { ...defaultResourceMix, pm: 25 } } }).success);
});

test("internal work reduces idle capacity and separates monthly overbooking from daily overtime", () => {
  const { start, end } = resourcePlanMonth(2027, 1);
  const result = annualResourcePlan([
    row("Design", start, end, 40),
    row(internalResourceActivities.sales, start, end, 28),
    row(internalResourceActivities.management, start, end, 20),
    row(internalResourceActivities.management, "2027-03-01", "2027-03-01", 12),
  ], 2027);
  const months = personResourceMonths(result, "ana", 50);
  assert.deepEqual(months[1], {
    capacity: 80, hours: 88, project: 40, sales: 28, management: 20, idle: 0, overbooked: 8, overtime: 0,
  });
  assert.equal(months[2].idle, result.capacity[2] / 2 - 12);
  assert.equal(months[2].overbooked, 0);
  assert.equal(months[2].overtime, 4);
  assert.equal(personResourceMonths(result, "unallocated", 50)[1].idle, 80);
});

test("team idle is net monthly capacity, including members without their own allocations", () => {
  const members = Array.from({ length: 10 }, (_, index) => `employee-${index}`);
  const { start, end } = resourcePlanMonth(2027, 1);
  const result = annualResourcePlan([
    { cells: { title: "Project work", person: members.slice(0, 8), start, end, hours: 8 * 160 } },
    { cells: { title: internalResourceActivities.sales, person: members[0], start, end, hours: 32 } },
    { cells: { title: internalResourceActivities.management, person: members[1], start, end, hours: 16 } },
  ], 2027);
  const february = teamResourceMonths(result, members)[1];
  assert.equal(february.capacity, 10);
  assert.equal(february.scheduled, 8.3);
  assert.ok(Math.abs(february.idle - 1.7) < 1e-9);
  assert.equal(february.overbooked, 0);
  const partTime = teamResourceMonths(result, members, { [members[9]]: 50 })[1];
  assert.equal(partTime.capacity, 9.5);
  assert.ok(Math.abs(partTime.idle - 1.2) < 1e-9);
});

test("last working day limits monthly capacity without altering historical allocations", () => {
  const history = row("Delivery", "2027-01-04", "2027-01-04", 8);
  const result = annualResourcePlan([history], 2027);
  const lastDay = "2027-02-12";
  const capacity = resourcePersonCapacity(2027, [], lastDay);
  const periods = personResourceMonths(result, "ana", 100, capacity);
  assert.equal(periods[0].hours, 8);
  assert.equal(periods[0].capacity, result.capacity[0]);
  assert.equal(periods[1].capacity, 80);
  assert.equal(periods[2].capacity, 0);
  assert.deepEqual(resourcePersonMonth(2027, 1, lastDay), { start: "2027-02-01", end: lastDay });
  assert.equal(resourcePersonMonth(2027, 2, lastDay), null);
  assert.equal(exceedsResourceDeparture(history.cells, { ana: { lastDay, name: "Ana" } }), false);
  assert.equal(exceedsResourceDeparture(row("Delivery", "2027-02-12", "2027-02-13", 8).cells, { ana: { lastDay, name: "Ana" } }), true);
  const shortened = { cells: { ...row("Delivery", "2027-02-01", lastDay, 8).cells, _resourcePlanMonthly: true } };
  assert.equal(findMonthlyAllocation([shortened], { project: "Delivery", person: "ana", year: 2027, month: 1 }), shortened);
});

test("project filters cannot create team idle when overall hours are known", () => {
  const filteredPlan = annualResourcePlan([], 2027);
  const capacity = filteredPlan.capacity[1];
  const totals = teamResourceMonths(filteredPlan, ["ana"], undefined, undefined,
    new Map([["ana", [0, capacity]]]));
  assert.equal(totals[1].scheduled, 1);
  assert.equal(totals[1].idle, 0);
  const person = personResourceMonths(filteredPlan, "ana", 100, undefined, [0, capacity]);
  assert.equal(person[1].hours, 0);
  assert.equal(person[1].idle, 0);
});
