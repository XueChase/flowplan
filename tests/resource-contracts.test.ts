import assert from "node:assert/strict";
import test from "node:test";
import { estimateProjectCosts } from "../lib/resource-contracts";
import { bundledHolidayCalendars } from "../lib/holiday-calendar-seed";

const project = { id: "p1", name: "Delivery", contractNumber: "C1" };

test("project cost prices only its allocations against effective-dated rates", () => {
  const dates = { start: "2026-01-05", end: "2026-01-06", hours: 16 };
  const rows = [
    { cells: { ...dates, title: "Delivery", person: "ada" } },
    { cells: { ...dates, title: "Other", person: "ada" } },
    { cells: { ...dates, title: "Delivery", person: "sam" } },
  ];
  const rates = [
    { personId: "ada", effectiveOn: "2026-01-01", centsPerDay: 100_000 },
    { personId: "ada", effectiveOn: "2026-01-06", centsPerDay: 120_000 },
    { personId: "sam", effectiveOn: "2026-01-06", centsPerDay: 0 },
  ];
  const cost = estimateProjectCosts(rows, [project], rates).get(project.name)?.people;
  assert.deepEqual(cost?.get("ada"), { hours: 16, cents: 220_000, unratedHours: 0 });
  assert.deepEqual(cost?.get("sam"), { hours: 16, cents: 0, unratedHours: 8 });
});

test("holiday and make-up dates control which rate applies to planned hours", () => {
  const calendar = bundledHolidayCalendars.find(({ year }) => year === 2026);
  assert.ok(calendar);
  const rows = [{ cells: { title: "Delivery", person: "ada", start: "2026-01-01", end: "2026-01-04", hours: 8 } }];
  const rates = [
    { personId: "ada", effectiveOn: "2026-01-01", centsPerDay: 100_000 },
    { personId: "ada", effectiveOn: "2026-01-04", centsPerDay: 140_000 },
  ];
  assert.deepEqual(estimateProjectCosts(rows, [project], rates, [calendar]).get(project.name)?.people.get("ada"),
    { hours: 8, cents: 140_000, unratedHours: 0 });
});

test("resource contracts inherit plan permissions and projects appear in the shared resource plan", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "aboard-contracts-"));
  process.env.FLOWPLAN_DATA_DIR = dir;
  try {
    const { id, run } = await import("../lib/db");
    const { createWorkspace } = await import("../lib/seed");
    const { command, pageData, resourcePlanData } = await import("../lib/api");
    const admin = { id: id(), name: "Admin", email: "admin@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", admin.id, admin.id, admin.name, admin.email);
    const workspaceId = await createWorkspace(admin.id, "Contracts");
    const { id: spaceId } = await command(admin, {
      action: "space.create", workspaceId, name: "Planning", private: true,
    }) as { id: string };
    const { id: pageId } = await command(admin, {
      action: "page.create", workspaceId, spaceId, title: "Resource plan", kind: "database", starterTemplate: "resourcePlan",
    }) as { id: string };
    const post = (input: Record<string, unknown>) => command(admin, { pageId, ...input });
    const contract = { number: "C1", customer: "Customer", amountCents: 2_000_000 };
    await post({ action: "admin.resourceContracts.create", contract });
    await assert.rejects(post({ action: "admin.resourceContracts.create", contract }), /already in use/);
    await assert.rejects(post({ action: "admin.resourceContracts.update",
      contract: { ...contract, signedOn: "2027-02-30" },
    }), { name: "ZodError" });
    await post({ action: "admin.resourceContracts.update",
      contract: { ...contract, name: "  Supplier portal agreement  ", signedOn: "2027-01-05" },
    });
    const saved = await post({ action: "admin.resourceContracts.update", contract }) as import("../lib/resource-contracts").ContractManagement;
    assert.deepEqual(saved.contracts[0], { ...contract, name: "Supplier portal agreement", signedOn: "2027-01-05" });
    await post({ action: "admin.resourceContracts.project", project: { name: "Delivery", contractNumber: "C1", number: "prj-001" } });
    await assert.rejects(post({ action: "admin.resourceContracts.project", project: {
      name: "Duplicate code", contractNumber: "C1", number: "PRJ-001",
    } }), { status: 409 });
    const legacyId = id();
    await run("INSERT INTO resource_contract_entries(page_id,kind,entry_key,value) VALUES(?,'project',?,?)",
      pageId, "Legacy", JSON.stringify({ id: legacyId, name: "Legacy", contractNumber: "C1" }));
    const before = await post({ action: "admin.resourceContracts.read" });
    assert.match(JSON.stringify(before), /"number":"ABP-/);
    await post({ action: "admin.resourceContracts.projectNumber", project: { projectId: legacyId, number: "prj-002" } });
    await assert.rejects(post({ action: "admin.resourceContracts.projectNumber", project: { projectId: legacyId, number: "PRJ-003" } }), { status: 409 });
    const linked = await post({ action: "admin.resourceContracts.rate", rate: { personId: admin.id, effectiveOn: "2026-01-01", centsPerDay: 12_345 } });
    assert.match(JSON.stringify(linked), /12345/);
    assert.match(JSON.stringify(linked), /"number":"PRJ-001"/);
    assert.match(JSON.stringify(linked), /"number":"PRJ-002"/);
    assert.doesNotMatch(JSON.stringify(linked), /Duplicate code/);
    await post({ action: "row.create", cells: {
      title: "Delivery", person: admin.id, start: "2027-01-01", end: "2027-01-31", hours: 16,
    } });
    const overview = await pageData(admin, pageId, { rows: "window", resourceOverview: true });
    assert.match(JSON.stringify(overview), /"resourceOverview":/);
    assert.match(JSON.stringify(overview), /"rows":\[\]/);
    const january = await resourcePlanData(admin, pageId, new URLSearchParams({ year: "2027" }));
    assert.ok("plan" in january);
    assert.equal(january.count, 1);
    assert.equal(january.plan.projects[0][1][0].hours, 16);
    const filtered = await resourcePlanData(admin, pageId, new URLSearchParams({ year: "2027", query: "no matching project" }));
    assert.ok("plan" in filtered);
    assert.equal(filtered.count, 0);
    const details = await resourcePlanData(admin, pageId, new URLSearchParams({ year: "2027", mode: "details" }));
    assert.ok("rows" in details);
    assert.equal(details.rows.length, 1);
    const finance = await post({ action: "admin.resourceContracts.read" }) as import("../lib/resource-contracts").ContractManagement;
    assert.equal(finance.costs?.find(([name]) => name === "Delivery")?.[1].people[0][1].cents, 24_690);
    const member = { ...admin, id: id(), name: "Planner", email: "planner@example.test", isAdmin: false };
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", member.id, member.id, member.name, member.email);
    await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", workspaceId, member.id);
    const asMember = (action: string, input = {}) => command(member, { action, pageId, ...input });
    await assert.rejects(asMember("resourcePlan.contracts.read"), { status: 403 });
    await run("INSERT INTO grants(resource_id,user_id,role,resource_kind,workspace_id) VALUES(?,?,'editor','space',?)", spaceId, member.id, workspaceId);
    const page = await pageData(member, pageId);
    assert.match(JSON.stringify(page), /"canManageContracts":true/);
    assert.deepEqual(await asMember("resourcePlan.contracts.read"), finance);
    await asMember("resourcePlan.contracts.create", { contract: { ...contract, number: "C-EDITOR" } });
    await asMember("resourcePlan.contracts.rate", { rate: { personId: member.id, effectiveOn: "2027-01-01", centsPerMonth: 217_500 } });
    await asMember("resourcePlan.contracts.delete", { contract: { number: "C-EDITOR" } });
    await run("UPDATE grants SET role='viewer' WHERE resource_id=? AND user_id=?", spaceId, member.id);
    assert.match(JSON.stringify(await pageData(member, pageId)), /"canManageContracts":false/);
    assert.deepEqual(await asMember("resourcePlan.contracts.read"), await post({ action: "admin.resourceContracts.read" }));
    await assert.rejects(asMember("resourcePlan.contracts.create", { contract: { ...contract, number: "C-VIEWER" } }), { status: 403 });
    await assert.rejects(asMember("admin.resourceContracts.rate", { rate: { personId: member.id, effectiveOn: "2027-01-01", centsPerMonth: 1 } }), { status: 403 });
    assert.match(JSON.stringify(page), /"contractProjectNames":\["Delivery","Legacy"\]/);
    assert.doesNotMatch(JSON.stringify(page), /12345|PRJ-001|PRJ-002|"amountCents"|"contractNumber"/);
    const { personId: outsider } = await post({ action: "resourcePlan.person.add",
      person: { name: "External QA", kind: "manual", role: "qa" },
    }) as { personId: string };
    const { personId: vacant, resourcePlan } = await post({ action: "resourcePlan.person.add",
      person: { name: "Open designer", kind: "vacancy", role: "ui" },
    }) as { personId: string; resourcePlan: import("../lib/resource-plan").ResourcePlanSettings };
    assert.equal(resourcePlan.extraPeople?.[outsider]?.kind, "manual");
    assert.equal(resourcePlan.extraPeople?.[vacant]?.kind, "vacancy");
    assert.equal(resourcePlan.roles?.[vacant], "ui");
    const tentative = await post({ action: "admin.resourceContracts.project",
      project: { contractNumber: "C1", name: "Tentative implementation", number: "PRJ-004", tentative: true },
    }) as import("../lib/resource-contracts").ContractManagement;
    const project = tentative.projects.find(({ number }) => number === "PRJ-004")!;
    const planCells = { title: project.name, start: "2027-02-01", end: "2027-02-28", hours: 24 };
    for (const person of [outsider, vacant]) {
      await post({ action: "row.create", cells: { ...planCells, person } });
      await post({ action: "admin.resourceContracts.rate", rate: { personId: person, effectiveOn: "2027-01-01", centsPerMonth: 217_500 } });
    }
    await assert.rejects(post({ action: "row.create", cells: { ...planCells, person: `plan-person:${id()}` } }), { status: 400 });
    const confirmed = await post({ action: "admin.resourceContracts.confirmProject",
      project: { projectId: project.id, name: "Implementation" },
    }) as import("../lib/resource-contracts").ContractManagement;
    assert.deepEqual(confirmed.projects.find(({ id }) => id === project.id), { ...project, name: "Implementation", tentative: false });
    assert.deepEqual(confirmed.costs?.find(([name]) => name === "Implementation")?.[1].people.map(([, cost]) => cost.cents), [30_000, 30_000]);
    const searched = await resourcePlanData(admin, pageId, new URLSearchParams({ year: "2027", query: "Open designer" }));
    assert.ok("plan" in searched);
    assert.equal(searched.count, 1);
    const edited = await post({ action: "resourcePlan.person.update", personId: vacant,
      person: { name: "Designer hired", kind: "manual", role: "ui" },
    }) as { resourcePlan: import("../lib/resource-plan").ResourcePlanSettings };
    assert.equal(edited.resourcePlan.extraPeople?.[vacant]?.name, "Designer hired");
    const archived = await post({ action: "resourcePlan.person.remove", personId: vacant }) as typeof edited;
    assert.equal(archived.resourcePlan.extraPeople?.[vacant]?.archived, true);
    await assert.rejects(post({ action: "row.create", cells: { ...planCells, person: vacant } }), { status: 409 });
    const reactivated = await post({ action: "resourcePlan.person.restore", personId: vacant }) as typeof edited;
    assert.equal(reactivated.resourcePlan.extraPeople?.[vacant]?.archived, false);
    const unused = await post({ action: "resourcePlan.person.add", person: { name: "Unused", kind: "vacancy", role: "qa" } }) as { personId: string };
    const removed = await post({ action: "resourcePlan.person.remove", personId: unused.personId }) as typeof edited;
    assert.equal(removed.resourcePlan.extraPeople?.[unused.personId], undefined);
    const excluded = await post({ action: "resourcePlan.person.remove", personId: admin.id }) as typeof edited;
    assert.deepEqual(excluded.resourcePlan.excludedMembers, [admin.id]);
    const included = await post({ action: "resourcePlan.person.restore", personId: admin.id }) as typeof edited;
    assert.deepEqual(included.resourcePlan.excludedMembers, []);
    await assert.rejects(post({ action: "admin.resourceContracts.deleteProject", project: { projectId: project.id } }), { status: 409 });
    await assert.rejects(post({ action: "admin.resourceContracts.delete", contract: { number: "C1" } }), { status: 409 });
    const renamed = await post({ action: "admin.resourceContracts.update", previousNumber: "C1",
      contract: { ...contract, number: "C2" },
    }) as import("../lib/resource-contracts").ContractManagement;
    assert.equal(renamed.projects.find(({ id }) => id === project.id)?.contractNumber, "C2");
    const updatedProject = await post({ action: "admin.resourceContracts.updateProject",
      project: { projectId: project.id, name: "Implementation II", number: "PRJ-005" },
    }) as import("../lib/resource-contracts").ContractManagement;
    assert.equal(updatedProject.projects.find(({ id }) => id === project.id)?.number, "PRJ-005");
    assert.equal(updatedProject.costs?.find(([name]) => name === "Implementation II")?.[1].people.length, 2);
    await post({ action: "admin.resourceContracts.create", contract: { ...contract, number: "C3" } });
    const draftContract = await post({ action: "admin.resourceContracts.project",
      project: { contractNumber: "C3", name: "Discarded project", number: "PRJ-006" },
    }) as import("../lib/resource-contracts").ContractManagement;
    await post({ action: "admin.resourceContracts.deleteProject",
      project: { projectId: draftContract.projects.find(({ number }) => number === "PRJ-006")!.id },
    });
    const removedContract = await post({ action: "admin.resourceContracts.delete", contract: { number: "C3" } }) as typeof draftContract;
    assert.ok(!removedContract.contracts.some(({ number }) => number === "C3"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
