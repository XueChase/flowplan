"use client";

import { useEffect, useEffectEvent, useId, useMemo, useState } from "react";
import { ratePerDay, ratePerMonth, type ContractManagement, type ResourceContract } from "@/lib/resource-contracts";
import type { User } from "@/lib/types";
import { useLocale } from "./i18n";
import DateInput from "./date-input";
import { Select } from "./select";
import { Modal } from "./ui";
import { confirmDanger } from "./confirm-dialog";
import styles from "./resource-contracts.module.css";

export type ContractCommand = (command: Record<string, unknown>) => Promise<ContractManagement>;

export function ResourceContracts({ members, names, revision, command, editable, onClose }: {
  members: Pick<User, "id" | "name">[];
  names: string[];
  revision?: string;
  command: ContractCommand;
  editable: boolean;
  onClose?: () => void;
}) {
  const locale = useLocale();
  const t = (zh: string, en: string) => locale === "zh" || locale === "zh-Hant" ? zh : en;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "CNY" });
  const quantity = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const [data, setData] = useState<ContractManagement | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState("");
  const [signedOn, setSignedOn] = useState("");
  const [editing, setEditing] = useState<"new" | "edit" | null>(null);
  const [preset, setPreset] = useState("");
  const [projectName, setProjectName] = useState("");
  const [projectNumber, setProjectNumber] = useState("");
  const [showRates, setShowRates] = useState(false);
  const [effectiveOn, setEffectiveOn] = useState("");
  const listId = useId();
  const loadContracts = useEffectEvent(() => command({ action: "resourcePlan.contracts.read" }));
  useEffect(() => {
    let active = true;
    void loadContracts().then(
      (value) => { if (active) setData(value); },
      (failure: Error) => { if (active) setError(failure.message); },
    );
    return () => { active = false; };
  }, [revision]);

  const costs = useMemo(() => data?.costs ? new Map(data.costs) : null, [data?.costs]);
  const contract = data?.contracts.find(({ number }) => number === selected) ?? data?.contracts[0];
  const memberNames = new Map(members.map(({ id, name }) => [id, name]));
  const unlinked = names.filter((name) => !data?.projects.some((project) => project.name === name));
  const estimates = new Map((data?.contracts ?? []).map(({ number, amountCents }) => {
    const projectCosts = (data?.projects ?? []).filter((project) => project.contractNumber === number).map((project) => ({
      project,
      people: costs?.get(project.name)?.people ?? [],
      incomplete: costs?.get(project.name)?.incomplete,
    }));
    const planned = projectCosts.flatMap(({ people }) => people.map(([, cost]) => cost));
    const totalCost = planned.reduce((sum, cost) => sum + cost.cents, 0);
    const incomplete = projectCosts.some((project) => project.incomplete);
    const unrated = planned.some((cost) => cost.unratedHours > 0.00001);
    const margin = costs && planned.length && !unrated && !incomplete ? (amountCents - totalCost) / amountCents : null;
    return [number, { projectCosts, planned, totalCost, incomplete, unrated, margin }] as const;
  }));
  const { projectCosts = [], planned = [], totalCost = 0, incomplete = false, unrated = false, margin = null } =
    estimates.get(contract?.number ?? "") ?? {};

  function chooseContract(number: string) {
    select(number);
    setEditing(null);
    setPreset("");
    setProjectName("");
    setProjectNumber("");
  }

  async function save(input: Record<string, unknown>, done?: () => void) {
    if (!editable || busy) return;
    setBusy(true);
    setError("");
    try {
      setData(await command(input));
      done?.();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submitContract(form: FormData, previous?: ResourceContract) {
    const number = String(form.get("number")).trim();
    void save({
      action: previous ? "resourcePlan.contracts.update" : "resourcePlan.contracts.create",
      previousNumber: previous?.number,
      contract: { number, name: String(form.get("name") ?? "").trim() || null, signedOn: signedOn || null,
        customer: form.get("customer"), amountCents: Math.round(Number(form.get("amount")) * 100) },
    }, () => chooseContract(number));
  }

  const content = <div className={onClose ? styles.body : `${styles.body} ${styles.inline}`}>
      {!data && !error && <p role="status">{t("正在加载合同…", "Loading contracts…")}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {data && <>
        <div className={onClose ? undefined : styles.overviewCard}>
          <div className={onClose ? styles.toolbar : `${styles.toolbar} ${styles.overviewHeader}`}>
            {!onClose && <div className={styles.scope}>
              <h3>{t("合同汇总", "Contract overview")}</h3>
              <p>{data.contracts.length > 0
                ? t("按合同全周期汇总，包含跨年排期。", "Totals include planned hours across all years.")
                : editable ? t("创建合同后即可添加项目。", "Create a contract to start adding projects.") : t("暂无合同。", "No contracts yet.")}</p>
            </div>}
            {onClose && contract && <Select aria-label={t("选择合同", "Select contract")} value={contract.number}
              onChange={(event) => chooseContract(event.target.value)}>
              {data.contracts.map((item) => <option key={item.number} value={item.number}>{item.number} · {item.name ?? item.customer}</option>)}
            </Select>}
            <div className={styles.actions}>
              <button type="button" className="button" aria-expanded={showRates} onClick={() => { setEffectiveOn(""); setShowRates(!showRates); }}>{t("人员单价", "Personnel rates")}</button>
              {editable && <button type="button" className="button primary" onClick={() => { setSignedOn(""); setEditing("new"); }}>{t("新建合同", "New contract")}</button>}
            </div>
          </div>
          {!onClose && data.contracts.length > 0 &&
            <div className={styles.overview} role="region" aria-label={t("合同汇总", "Contract overview")} tabIndex={0}>
              <table>
                <thead><tr>
                  <th scope="col">{t("合同编号", "Contract number")}</th>
                  <th scope="col">{t("合同名称", "Contract name")}</th>
                  <th scope="col">{t("客户", "Customer")}</th>
                  <th scope="col">{t("签约日期", "Signing date")}</th>
                  <th scope="col">{t("项目数", "Projects")}</th>
                  <th scope="col">{t("合同金额", "Amount")}</th>
                  <th scope="col">{t("预计人员成本", "Forecast cost")}</th>
                  <th scope="col">{t("预计人力利润率", "Forecast labor margin")}</th>
                </tr></thead>
                <tbody>{data.contracts.map(({ number, name, customer, signedOn, amountCents }) => {
                  const summary = estimates.get(number)!;
                  return <tr key={number} data-selected={contract?.number === number || undefined}>
                    <th scope="row"><button className={styles.contractLink} type="button" aria-pressed={contract?.number === number}
                      onClick={() => chooseContract(number)}>{number}</button></th>
                    <td>{name ?? "—"}</td>
                    <td>{customer}</td>
                    <td>{signedOn ? <time dateTime={signedOn}>{signedOn}</time> : "—"}</td>
                    <td>{summary.projectCosts.length}</td>
                    <td>{money.format(amountCents / 100)}</td>
                    <td>{costs && summary.planned.length ? money.format(summary.totalCost / 100) : "—"}
                      {(summary.incomplete || summary.unrated) && <small>{t("已计价部分", "Rated portion")}</small>}</td>
                    <td className={summary.margin !== null && summary.margin < 0 ? styles.negative : undefined}>
                      {summary.margin === null ? "—" : pct.format(summary.margin)}
                    </td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          }
        </div>
        {showRates && <section className={styles.panel} aria-label={t("人员单价", "Personnel rates")}>
          <p>{t("按月录入单价，日单价 = 月单价 ÷ 21.75。从生效日期起计入成本。", "Enter a monthly rate. The daily rate is the monthly rate divided by 21.75, effective from the chosen date.")}</p>
          {editable && <form className={`${styles.form} ${styles.datedForm}`} onSubmit={(event) => {
            event.preventDefault();
            if (!effectiveOn) return;
            const form = new FormData(event.currentTarget);
            void save({ action: "resourcePlan.contracts.rate", rate: {
              personId: form.get("person"), effectiveOn, centsPerMonth: Math.round(Number(form.get("rate")) * 100),
            } });
          }}>
            <label>{t("人员", "Person")}<Select name="person" required defaultValue="" aria-label={t("人员", "Person")}>
              <option value="" disabled>{t("选择人员", "Select a person")}</option>
              {members.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </Select></label>
            <label>{t("生效日期", "Effective date")}<DateInput name={t("生效日期", "Effective date")}
              value={effectiveOn} onChange={setEffectiveOn} commit="change" allowTime={false} now={false} /></label>
            <label>{t("月单价（元）", "Monthly rate (CNY)")}<input type="number" name="rate" min="0" max="1000000000" step="0.01" required /></label>
            <button className="button primary" disabled={busy || !effectiveOn}>{t("保存单价", "Save rate")}</button>
          </form>}
          {data.rates.length > 0 && <ul className={styles.rates}>
            {[...data.rates].sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn)).map((rate) =>
              <li key={JSON.stringify([rate.personId, rate.effectiveOn])}>
                {memberNames.get(rate.personId) ?? t("已离开成员", "Former member")} · <time>{rate.effectiveOn}</time> · {money.format(ratePerMonth(rate) / 100)}{t("/月", "/month")} · {money.format(ratePerDay(rate) / 100)}{t("/天", "/day")}
              </li>)}
          </ul>}
        </section>}
        {editable && editing && <form key={editing === "edit" ? contract?.number : "new"} className={`${styles.form} ${styles.datedForm}`} onSubmit={(event) => {
          event.preventDefault();
          submitContract(new FormData(event.currentTarget), editing === "edit" ? contract : undefined);
        }}>
          <label>{t("合同编号", "Contract number")}<input name="number" required maxLength={200}
            defaultValue={editing === "edit" ? contract?.number : ""} /></label>
          <label>{t("合同名称", "Contract name")}<input name="name" maxLength={200} required={editing === "new"}
            defaultValue={editing === "edit" ? contract?.name ?? "" : ""} /></label>
          <label>{t("签约日期", "Signing date")}<DateInput name={t("签约日期", "Signing date")}
            value={signedOn} onChange={setSignedOn} commit="change" allowTime={false} now={false} /></label>
          <label>{t("客户", "Customer")}<input name="customer" required maxLength={200} defaultValue={editing === "edit" ? contract?.customer : ""} /></label>
          <label>{t("合同金额（元）", "Contract amount (CNY)")}<input name="amount" type="number" required min="0.01" max="1000000000" step="0.01"
            defaultValue={editing === "edit" && contract ? contract.amountCents / 100 : ""} /></label>
          <button className="button primary" disabled={busy}>{t("保存合同", "Save contract")}</button>
          <button type="button" className="button" onClick={() => setEditing(null)}>{t("取消", "Cancel")}</button>
        </form>}
        {onClose && !contract && !editing && <p>{t("还没有合同。创建合同后即可添加项目。", "Create a contract to start adding projects.")}</p>}
        {contract && <>
          {onClose && (contract.name || contract.signedOn) && <p>
            {[contract.name, contract.signedOn].filter(Boolean).join(" · ")}
          </p>}
          {onClose && <dl className={styles.metrics}>
            <div><dt>{t("合同金额", "Contract amount")}</dt><dd>{money.format(contract.amountCents / 100)}</dd></div>
            <div><dt>{t("预计人员成本", "Forecast staffing cost")}</dt><dd>{costs && planned.length ? money.format(totalCost / 100) : "—"}{costs && (unrated || incomplete) && <small>{t("已计价部分", "Rated portion")}</small>}</dd></div>
            <div><dt>{t("预计人力利润率", "Forecast labor margin")}</dt><dd>{margin === null ? "—" : pct.format(margin)}</dd></div>
          </dl>}
          {!costs ? <p>{t("排期数据不完整，暂无法计算预计利润率。", "The full plan is unavailable, so forecast margin cannot be calculated.")}</p>
            : incomplete ? <p>{t("部分排期缺少人员或有效日期，补齐后显示预计利润率。", "Some planned hours need a person or valid dates before forecast margin can be calculated.")}</p>
            : unrated ? <p>{t("有排期缺少生效的人员单价，补齐后显示预计利润率。", "Some planned hours have no effective rate. Add the missing rates to see forecast margin.")}</p>
              : !planned.length && <p>{t("安排人员工时后即可查看预计利润率。", "Forecast margin appears once staff hours are planned.")}</p>}
          <div className={styles.toolbar}>
            <h3>{t("合同项目", "Contract projects")}{!onClose && ` · ${contract.number}`}</h3>
            {editable && <button type="button" className="button" onClick={() => { setSignedOn(contract.signedOn ?? ""); setEditing("edit"); }}>{t("编辑合同", "Edit contract")}</button>}
            {editable && <button type="button" className="button danger" disabled={busy || projectCosts.length > 0}
              title={projectCosts.length ? t("请先删除合同下的项目", "Delete the contract's projects first") : undefined}
              onClick={async () => {
                if (await confirmDanger(t("删除这份合同？", "Delete this contract?"), t("删除", "Delete"), { dismiss: t("取消", "Cancel") }))
                  void save({ action: "resourcePlan.contracts.delete", contract: { number: contract.number } }, () => chooseContract(""));
              }}>{t("删除合同", "Delete contract")}</button>}
          </div>
          {editable && <form className={styles.form} key={contract.number} onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const fields = new FormData(form);
            void save({ action: "resourcePlan.contracts.project", project: {
              contractNumber: contract.number, name: fields.get("project"), number: fields.get("projectNumber"), tentative: !!preset,
            } }, () => chooseContract(contract.number));
          }}>
            <label>{t("项目预设", "Project preset")}<Select value={preset} onChange={(event) => {
              const type = event.target.value;
              setPreset(type);
              if (!type) { setProjectName(""); setProjectNumber(""); return; }
              const label = type === "delivery" ? t("交付实施", "Delivery")
                : type === "support" ? t("运维支持", "Operations support") : t("待定项目", "Project to be defined");
              let sequence = 1;
              const prefix = contract.number.slice(0, 42).replace(/[^A-Za-z0-9_-]/g, "-");
              const code = () => `PRJ-${prefix}-${type.toUpperCase()}-${sequence}`;
              const name = () => `${contract.number.slice(0, 150)} · ${label} ${sequence}`;
              while (names.includes(name()) || data.projects.some((project) => project.number === code().toUpperCase())) sequence++;
              setProjectName(name());
              setProjectNumber(code());
            }}>
              <option value="">{t("自定义项目", "Custom project")}</option>
              <option value="pending">{t("待定项目", "Project to be defined")}</option>
              <option value="delivery">{t("交付实施", "Delivery")}</option>
              <option value="support">{t("运维支持", "Operations support")}</option>
            </Select></label>
            <label>{t("项目编号", "Project number")}<input name="projectNumber" required maxLength={64} placeholder="PRJ-2027-001"
              value={projectNumber} onChange={(event) => setProjectNumber(event.target.value)} /></label>
            <label>{t("项目名称", "Project name")}<input list={preset ? undefined : listId} name="project" required maxLength={200}
              value={projectName} onChange={(event) => setProjectName(event.target.value)}
              placeholder={t("输入新名称或选择现有项目", "Enter a name or choose an existing project")} /></label>
            <datalist id={listId}>{unlinked.map((name) => <option key={name} value={name} />)}</datalist>
            <button className="button primary" disabled={busy}>{t("添加项目", "Add project")}</button>
          </form>}
          {projectCosts.map(({ project, people }) => <details key={project.id} className={styles.project}>
            <summary><strong>{project.name}</strong> <small className={styles.projectCode} title={project.number}>
              {project.automaticNumber ? `${project.number.slice(0, 12)}…` : project.number}
            </small>{project.tentative && <small className={styles.projectCode}> · {t("待确认", "Tentative")}</small>}<span>{people.length
              ? money.format(people.reduce((sum, [, cost]) => sum + cost.cents, 0) / 100)
              : t("暂无排期成本", "No planned cost")}</span></summary>
            <p className={styles.projectNumber}>{t("项目编号", "Project number")} <strong>{project.number}</strong></p>
            {editable && <form className={styles.form} key={JSON.stringify([project.id, project.name, project.number, project.tentative])} onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const number = String(fields.get("number") ?? "").trim();
              void save({
                action: project.tentative && (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "confirm"
                  ? "resourcePlan.contracts.confirmProject" : "resourcePlan.contracts.updateProject",
                project: { projectId: project.id, name: fields.get("name"), number: number || undefined },
              });
            }}>
              <label>{t("项目名称", "Project name")}<input name="name" required maxLength={200} defaultValue={project.name} /></label>
              <label>{t("项目编号", "Project number")}<input name="number" maxLength={64}
                defaultValue={project.automaticNumber ? "" : project.number} placeholder={project.automaticNumber ? project.number : undefined} /></label>
              <button className="button" disabled={busy}>{t("保存项目", "Save project")}</button>
              {project.tentative && <button className="button primary" disabled={busy} type="submit" value="confirm">{t("确认项目", "Confirm project")}</button>}
              <button className="button danger" type="button" disabled={busy} onClick={async () => {
                if (await confirmDanger(t("删除这个项目？已有排期的项目需先处理排期。", "Delete this project? Move or remove its allocations first."), t("删除", "Delete"), { dismiss: t("取消", "Cancel") }))
                  void save({ action: "resourcePlan.contracts.deleteProject", project: { projectId: project.id } });
              }}>{t("删除项目", "Delete project")}</button>
            </form>}
            {people.length > 0 && <dl className={styles.people}>
              {people.map(([id, cost]) => <div key={id}>
                <dt>{memberNames.get(id) ?? t("已离开成员", "Former member")}</dt>
                <dd>{quantity.format(cost.hours / 8)} {t("人天", "person-days")} · {money.format(cost.cents / 100)}
                  {cost.unratedHours > 0.00001 && <small>{t("部分工时缺单价", "Unrated hours")}</small>}</dd>
              </div>)}
            </dl>}
          </details>)}
        </>}
      </>}
    </div>;

  return onClose ? <Modal open onClose={onClose} title={t("合同管理", "Contracts")} wide sheet>{content}</Modal> : content;
}
