import { z } from "zod";
import { randomUUID } from "node:crypto";
import { HttpError } from "./auth";
import { all, one, run } from "./db";
import { assignProjectNumberSchema, contractSchema, newContractProjectSchema, projectNumberPrefix, rateSchema, type ContractFinance, type ContractProject, type NumberedContractProject } from "./resource-contracts";

async function list<T>(pageId: string, kind: string): Promise<T[]> {
  const found = await all<{ value: string }>(
    "SELECT value FROM resource_contract_entries WHERE page_id=? AND kind=? ORDER BY entry_key", pageId, kind,
  );
  return found.map(({ value }) => JSON.parse(value) as T);
}

export const contractProjects = (pageId: string) => list<ContractProject>(pageId, "project");

export async function numberedContractProjects(pageId: string): Promise<NumberedContractProject[]> {
  const projects = await contractProjects(pageId);
  const numbers = new Map((await all<{ project_id: string; number: string }>(
    "SELECT project_id,number FROM resource_contract_project_numbers WHERE page_id=?", pageId,
  )).map(({ project_id, number }) => [project_id, number]));
  return projects.map((project) => {
    const number = numbers.get(project.id);
    return { ...project, number: number ?? projectNumberPrefix + project.id.toUpperCase(), automaticNumber: !number };
  });
}

async function insertProjectNumber(pageId: string, projectId: string, number: string) {
  const inserted = await run(
    "INSERT INTO resource_contract_project_numbers(page_id,project_id,number) VALUES(?,?,?) ON CONFLICT DO NOTHING",
    pageId, projectId, number,
  );
  if (!inserted.changes) throw new HttpError(409, "This project number is in use or the project already has an assigned number.");
}

export async function assignProjectNumber(pageId: string, input: unknown) {
  const { projectId, number } = assignProjectNumberSchema.parse(input);
  if (!(await contractProjects(pageId)).some(({ id }) => id === projectId)) throw new HttpError(404, "Project not found.");
  await insertProjectNumber(pageId, projectId, number);
}

export async function contractFinance(pageId: string): Promise<ContractFinance> {
  return { contracts: await list(pageId, "contract"), rates: await list(pageId, "rate") };
}

export async function saveResourceContract(pageId: string, input: unknown, edit: boolean) {
  const contract = contractSchema.parse(input);
  if (edit) {
    const existing = await one<{ value: string }>(
      "SELECT value FROM resource_contract_entries WHERE page_id=? AND kind='contract' AND entry_key=?",
      pageId, contract.number,
    );
    if (!existing) throw new HttpError(404, "Contract not found.");
    const updated = await run(
      "UPDATE resource_contract_entries SET value=? WHERE page_id=? AND kind='contract' AND entry_key=?",
      JSON.stringify({ ...JSON.parse(existing.value), ...contract }), pageId, contract.number,
    );
    if (!updated.changes) throw new HttpError(404, "Contract not found.");
  } else {
    const inserted = await run(
      "INSERT INTO resource_contract_entries(page_id,kind,entry_key,value) VALUES(?,'contract',?,?) ON CONFLICT DO NOTHING",
      pageId, contract.number, JSON.stringify(contract),
    );
    if (!inserted.changes) throw new HttpError(409, "This contract number is already in use.");
  }
}

export async function linkContractProject(pageId: string, input: unknown) {
  const { number, ...project } = newContractProjectSchema.parse(input);
  if (!(await one("SELECT 1 FROM resource_contract_entries WHERE page_id=? AND kind='contract' AND entry_key=?", pageId, project.contractNumber)))
    throw new HttpError(404, "Contract not found.");
  const record: ContractProject = { ...project, id: randomUUID() };
  const inserted = await run(
    "INSERT INTO resource_contract_entries(page_id,kind,entry_key,value) VALUES(?,'project',?,?) ON CONFLICT DO NOTHING",
    pageId, project.name, JSON.stringify(record),
  );
  if (!inserted.changes) throw new HttpError(409, "This project is already linked to a contract.");
  await insertProjectNumber(pageId, record.id, number);
}

export async function confirmContractProject(pageId: string, input: unknown, renameAllocations: (from: string, to: string) => Promise<void>) {
  const { projectId, name } = z.object({ projectId: z.uuid(), name: z.string().trim().min(1).max(200) }).parse(input);
  const project = (await contractProjects(pageId)).find(({ id }) => id === projectId);
  if (!project?.tentative) throw new HttpError(409, "Only a tentative project can be confirmed.");
  if (name !== project.name) {
    if (await one("SELECT 1 FROM resource_contract_entries WHERE page_id=? AND kind='project' AND entry_key=?", pageId, name))
      throw new HttpError(409, "This project name is already in use.");
    await renameAllocations(project.name, name);
  }
  await run("UPDATE resource_contract_entries SET entry_key=?,value=? WHERE page_id=? AND kind='project' AND entry_key=?",
    name, JSON.stringify({ ...project, name, tentative: false }), pageId, project.name);
}

export async function saveResourceRate(pageId: string, workspaceId: string, input: unknown) {
  const rate = rateSchema.parse(input);
  const extras = (await (await import("./database-settings")).databaseSettings(pageId)).resourcePlan?.extraPeople;
  if (!Object.hasOwn(extras ?? {}, rate.personId) && !(await one("SELECT user_id FROM members WHERE workspace_id=? AND user_id=?", workspaceId, rate.personId)))
    throw new HttpError(404, "Workspace member not found.");
  await run(
    "INSERT INTO resource_contract_entries(page_id,kind,entry_key,value) VALUES(?,'rate',?,?) ON CONFLICT(page_id,kind,entry_key) DO UPDATE SET value=excluded.value",
    pageId, JSON.stringify([rate.personId, rate.effectiveOn]), JSON.stringify(rate),
  );
}
