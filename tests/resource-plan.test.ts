import assert from "node:assert/strict";
import { test } from "node:test";
import { allocationUnitHours, standardMonthHours, annualResourcePlan, defaultResourceMix, findMonthlyAllocation, initialResourcePlanYear, resourcePlanMonth, resourcePlanRowsForYear, resourcePlanSchema } from "../lib/resource-plan";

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
