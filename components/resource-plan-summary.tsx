"use client";

import { useEffect, useMemo, useState } from "react";
import { CaretLeft, CaretRight, CheckCircle, Plus, Warning, WarningCircle } from "@phosphor-icons/react";
import { annualResourcePlan, defaultResourceMix, monthlyAllocationKey, monthlyAllocations, resourcePlanMonth, resourceRoles, unpackAnnualResourcePlan, type ResourcePlanOverview, type ProjectMonth, type ResourceMonthAllocation, type ResourcePlanSettings, type ResourceRole } from "@/lib/resource-plan";
import type { HolidayCalendarYear } from "@/lib/holiday-calendar-schema";
import type { Row, User } from "@/lib/types";
import { Modal } from "./ui";
import { ResourceContracts, type ContractCommand } from "./resource-contracts";
import { PeoplePicker } from "./people-picker";
import { Select } from "./select";
import { useLocale, useT } from "./i18n";

const resourcePersonDragType = "application/x-aboard-resource-person";
const roleMarks: Record<ResourceRole, string> = { pm: "PM", ba: "BA", architecture: "SA", ui: "UI", development: "DEV", qa: "QA" };


const roleNames = {
  pm: ["项目经理（PM）", "Project manager (PM)"],
  ba: ["业务分析（BA）", "Business analyst (BA)"],
  architecture: ["架构", "Architecture"],
  ui: ["UI 设计", "UI design"],
  development: ["开发", "Development"],
  qa: ["测试", "QA"],
} as const;

function inspectProjectMix(point: ProjectMonth | undefined, targets: NonNullable<ResourcePlanSettings["mix"]>) {
  const hours = point?.hours ?? 0;
  const roles = resourceRoles.map((role) => ({
    role,
    target: targets[role],
    actual: hours ? (point?.roleHours.get(role) ?? 0) / hours * 100 : 0,
  }));
  const unassigned = hours > 0 && 100 - roles.reduce((sum, { actual }) => sum + actual, 0) > 0.001;
  let status: "empty" | "ok" | "warn" | "over" = "empty";
  if (hours) {
    if (unassigned || roles.some(({ actual, target }) => (target > 0 && actual === 0) || Math.abs(actual - target) >= 15)) status = "over";
    else status = roles.some(({ actual, target }) => Math.abs(actual - target) > 1) ? "warn" : "ok";
  }
  return { roles, status, unassigned };
}

export function ResourcePlanSummary({ rows, allRows, holidayCalendars, contractProjectNames, onContractCommand, overview, revision, loadMonth, onError, loading, year, onYear, members, settings, paged, onSave, onAddPerson, onAllocate, onTimeline }: {
  rows: Row[];
  allRows: Row[];
  holidayCalendars?: HolidayCalendarYear[];
  contractProjectNames?: string[];
  onContractCommand?: ContractCommand;
  overview?: ResourcePlanOverview;
  revision?: string;
  onError: (message: string) => void;
  loading?: boolean;
  loadMonth?: (project: string, month: number) => Promise<Row[]>;

  year: number;
  onYear: (year: number) => void;
  members: Pick<User, "id" | "name">[];
  settings: ResourcePlanSettings;
  paged: boolean;
  onAddPerson?: (person: { name: string; kind: "manual" | "vacancy"; role: ResourceRole }) =>
    Promise<{ personId: string; resourcePlan: ResourcePlanSettings } | null>;
  onSave?: (settings: ResourcePlanSettings) => Promise<boolean>;
  onAllocate?: (allocation: ResourceMonthAllocation) => Promise<boolean>;
  onTimeline?: () => Promise<unknown> | void;
}) {
  const tr = useT();
  const locale = useLocale();
  const t = (zh: string, en: string) => locale === "zh" || locale === "zh-Hant" ? zh : tr(en, en);
  const [yearWindow, setYearWindow] = useState(year - 1);
  const [perspective, setPerspective] = useState<"people" | "projects" | "contracts">("projects");
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [recentPeople, setRecentPeople] = useState<string[]>([]);
  const [avatarStrip, setAvatarStrip] = useState<HTMLDivElement | null>(null);
  const [avatarLimit, setAvatarLimit] = useState(4);
  const [poolMessage, setPoolMessage] = useState("");
  const [extraKind, setExtraKind] = useState<"manual" | "vacancy" | null>(null);
  const [poolOpen, setPoolOpen] = useState(false);
  const [dragPerson, setDragPerson] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ project: string; month: number; year: number } | null>(null);
  const [monthRows, setMonthRows] = useState<Row[]>([]);
  const [openingMonth, setOpeningMonth] = useState(false);
  const [entry, setEntry] = useState<(Omit<ResourceMonthAllocation, "hours"> & { hours: string }) | null>(null);
  const [allocationSaving, setAllocationSaving] = useState(false);
  const [projectDraft, setProjectDraft] = useState<string | null>(null);
  const [projectSaving, setProjectSaving] = useState(false);
  const [contractsOpen, setContractsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<ResourcePlanSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const active = draft ?? settings;
  const mix = active.mix ?? defaultResourceMix;
  const total = Object.values(mix).reduce((sum, value) => sum + value, 0);
  const roleLabel = (role: ResourceRole) => t(roleNames[role][0], roleNames[role][1]);
  const result = useMemo(() => overview ? unpackAnnualResourcePlan(overview.plan) : annualResourcePlan(rows, year, settings.roles, holidayCalendars), [overview, rows, year, settings.roles, holidayCalendars]);
  const hasHolidayCalendar = holidayCalendars?.some((calendar) => calendar.year === year);
  const savedMix = settings.mix ?? defaultResourceMix;
  const byName = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const resourceMembers = useMemo(() => members.filter(({ id }) => settings.extraPeople?.[id] || settings.roles?.[id] || settings.availability?.[id] !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name, locale)), [members, settings.extraPeople, settings.roles, settings.availability, locale]);
  useEffect(() => {
    if (!avatarStrip) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      const slots = Math.min(8, Math.floor(width / 37));
      setAvatarLimit(resourceMembers.length <= slots ? slots : Math.max(0, Math.min(8, Math.floor((width - 120) / 37))));
    });
    observer.observe(avatarStrip);
    return () => observer.disconnect();
  }, [avatarStrip, resourceMembers.length]);
  const compactPool = resourceMembers.length > avatarLimit;
  const recentOrder = new Map(recentPeople.map((id, index) => [id, index]));
  const visibleMembers = compactPool
    ? [...resourceMembers].sort((a, b) => (recentOrder.get(a.id) ?? recentPeople.length) - (recentOrder.get(b.id) ?? recentPeople.length)).slice(0, avatarLimit)
    : resourceMembers;
  const rememberPerson = (id: string) =>
    setRecentPeople((recent) => [id, ...recent.filter((other) => other !== id)].slice(0, 8));
  const selectPerson = (id: string, toggle = true) => {
    if (allocationSaving) return;
    setEntry(null);
    rememberPerson(id);
    if (onAllocate) {
      setPerspective("projects");
      setSelectedPerson(toggle && selectedPerson === id ? null : id);
    }
  };
  const poolMembers = [...members, ...Object.entries(active.extraPeople ?? {}).filter(([id]) => !byName.has(id))
    .map(([id, { name }]) => ({ id, name }))];
  const kindLabel = (kind: "manual" | "vacancy") => kind === "manual" ? t("无账号", "No account") : t("待招聘", "Open position");
  const badge = (id: string, name: string, role = settings.roles?.[id]) => <span className="resource-role-avatar"
    data-role={role} data-vacancy={settings.extraPeople?.[id]?.kind === "vacancy" || undefined} aria-hidden="true">
    {Array.from(name.trim())[0] ?? "?"}{role && <small>{roleMarks[role]}</small>}
  </span>;
  const personName = (id: string) => byName.get(id) ?? t("未知成员", "Unknown member");
  const people = [...result.people].sort(([a], [b]) => personName(a).localeCompare(personName(b)));
  const projectNames = useMemo(() => [...new Set([
    ...(settings.projects ?? []),
    ...(contractProjectNames ?? []),
    ...(overview?.names ?? []),
    ...allRows.map(({ cells }) => typeof cells.title === "string" ? cells.title.trim() : "").filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, locale)), [settings.projects, contractProjectNames, overview?.names, allRows, locale]);
  const projects = useMemo(() => projectNames.map((name) => [name, result.projects.get(name)] as const), [projectNames, result.projects]);
  const projectMix = useMemo(() => new Map(projects.map(([project, months]) =>
    [project, result.capacity.map((_, month) => inspectProjectMix(months?.[month], savedMix))] as const)),
    [projects, result.capacity, savedMix]);
  const directAllocations = useMemo(() => monthlyAllocations(loadMonth ? monthRows : allRows, year), [loadMonth, monthRows, allRows, year]);
  const monthlyStarts = Array.from({ length: 12 }, (_, month) => resourcePlanMonth(year, month).start);
  const openMonth = async (project: string, month: number, person?: string) => {
    if (allocationSaving || openingMonth || (person && (!onAllocate || !byName.has(person)))) return;
    const target = { project, month, year };
    setOpeningMonth(true);
    try {
      const loaded = loadMonth ? await loadMonth(project, month) : allRows;
      if (loadMonth) setMonthRows(loaded);
      setDetail(target);
      if (person) {
        const stored = monthlyAllocations(loaded, year).get(monthlyAllocationKey(project, person, monthlyStarts[month]));
        setEntry({ ...target, person, hours: typeof stored?.cells.hours === "number" ? String(stored.cells.hours) : "" });
      } else setEntry(null);
      setSelectedPerson(null);
      setDragPerson(null);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setOpeningMonth(false);
    }
  };
  const projectTotals = result.capacity.map((capacity, month) => {
    const hours = projects.reduce((sum, [, months]) => sum + (months?.[month].hours ?? 0), 0);
    return { hours, fte: capacity ? hours / capacity : 0 };
  });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const fmt = (value: number) => number.format(value);
  const firstYear = Math.min(year, Math.max(year - 2, yearWindow));
  const selectYear = (nextYear: number) => {
    setDetail(null);
    setYearWindow(Math.min(nextYear, Math.max(nextYear - 2, firstYear)));
    setEntry(null);
    setSelectedPerson(null);
    onYear(nextYear);
  };
  const monthNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, month) => format.format(new Date(Date.UTC(2020, month, 1))));
  }, [locale]);

  const openDetail = detail?.year === year ? detail : null;
  const detailPoint = openDetail && result.projects.get(openDetail.project)?.[openDetail.month];
  const detailMix = inspectProjectMix(detailPoint || undefined, savedMix);
  const statusLabel = {
    empty: t("未排期", "No allocations"),
    ok: t("配比正常", "Mix on target"),
    warn: t("配比有偏差", "Mix variance"),
    over: t("配比警告", "Mix warning"),
  };

  return (
    <section className="resource-plan-summary" aria-label={t("年度资源计划", "Annual resource plan")}>
      <div className="resource-plan-toolbar">
        <div className="resource-plan-years" role="group" aria-label={t("切换年份", "Choose year")}>
          <button type="button" className="resource-plan-year-arrow" aria-label={t("上一年", "Previous year")} onClick={() => selectYear(year - 1)}>
            <CaretLeft size={14} aria-hidden="true" />
          </button>
          {[firstYear, firstYear + 1, firstYear + 2].map((value) => (
            <button type="button" key={value} aria-pressed={value === year} onClick={() => selectYear(value)}>{value}</button>
          ))}
          <button type="button" className="resource-plan-year-arrow" aria-label={t("下一年", "Next year")} onClick={() => selectYear(year + 1)}>
            <CaretRight size={14} aria-hidden="true" />
          </button>
        </div>
        {resourceMembers.length > 0 && (
          <div ref={setAvatarStrip} className="resource-plan-avatars" role="group" aria-label={t("已配置的资源池成员", "Configured pool members")}>
            {visibleMembers.map(({ id, name }) => {
              const role = settings.roles?.[id];
              const kind = settings.extraPeople?.[id]?.kind;
              const caption = [name, kind && kindLabel(kind), role && roleLabel(role), `${settings.availability?.[id] ?? 100}%`].filter(Boolean).join(" · ");
              return onAllocate
                ? <button key={id} type="button" title={caption} draggable
                    aria-label={t(`选择 ${name}`, `Select ${name}`)}
                    aria-pressed={selectedPerson === id}
                    onClick={() => selectPerson(id)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(resourcePersonDragType, id);
                      event.dataTransfer.effectAllowed = "copy";
                      setDragPerson(id);
                      setPerspective("projects");
                    }}
                    onDragEnd={() => { rememberPerson(id); setDragPerson(null); }}>
                    {badge(id, name, role)}
                  </button>
                : <span key={id} title={caption}>{badge(id, name, role)}</span>;
            })}
            {compactPool && <button className="button resource-plan-all-people" type="button" onClick={() => setPoolOpen(true)}>
              {t("全部人员", "All staff")} · {resourceMembers.length}
            </button>}
          </div>
        )}
        <div className="resource-plan-controls">
          {onContractCommand && perspective !== "contracts" && <button className="button" type="button" onClick={() => setContractsOpen(true)}>
            {t("合同管理", "Contracts")}
          </button>}
          {onSave && perspective === "projects" && <button className="button" type="button" onClick={() => setProjectDraft("")}>
            <Plus size={15} aria-hidden="true" />{t("新建项目", "New project")}
          </button>}
          {onTimeline && <button className="button" type="button" onClick={() => void onTimeline()}>{t("排期时间轴", "Schedule")}</button>}
          <button className="button" type="button" onClick={() => { setPoolMessage(""); setSettingsOpen(true); }}>{t("资源池", "Resource pool")}</button>
          <div className="resource-plan-perspectives" role="group" aria-label={t("统计视角", "Summary perspective")}>
            <button className="button" type="button" aria-label={t("人员视角", "People view")} aria-pressed={perspective === "people"} onClick={() => setPerspective("people")}>{t("人员", "People")}</button>
            <button className="button" type="button" aria-label={t("项目视角", "Projects view")} aria-pressed={perspective === "projects"} onClick={() => setPerspective("projects")}>{t("项目", "Projects")}</button>
            {onContractCommand && <button className="button" type="button" aria-label={t("合同视角", "Contracts view")} aria-pressed={perspective === "contracts"}
              onClick={() => { setProjectDraft(null); setPerspective("contracts"); }}>{t("合同", "Contracts")}</button>}
          </div>
        </div>
      </div>
      {contractsOpen && onContractCommand && <ResourceContracts members={members}
        names={projectNames} revision={revision}
        command={onContractCommand} onClose={() => setContractsOpen(false)} />}
      {projectDraft !== null && onSave && <form className="resource-project-create" onSubmit={async (event) => {
        event.preventDefault();
        const name = projectDraft.trim();
        if (!name || projectSaving) return;
        if (projectNames.includes(name)) {
          setProjectDraft(null);
          return;
        }
        setProjectSaving(true);
        try {
          if (await onSave({ ...settings, projects: [...(settings.projects ?? []), name] })) setProjectDraft(null);
        } finally {
          setProjectSaving(false);
        }
      }}>
        <input autoFocus aria-label={t("项目名称", "Project name")} placeholder={t("项目名称", "Project name")} maxLength={200} value={projectDraft} onChange={(event) => setProjectDraft(event.target.value)} disabled={projectSaving} />
        <button className="button primary" type="submit" disabled={projectSaving || !projectDraft.trim()}>{t("创建", "Create")}</button>
        <button className="button" type="button" disabled={projectSaving} onClick={() => setProjectDraft(null)}>{t("取消", "Cancel")}</button>
      </form>}
      {perspective === "contracts" && onContractCommand ? <ResourceContracts members={members}
        names={projectNames} revision={revision} command={onContractCommand} /> : <>
      {perspective === "projects" && onAllocate && <p aria-live="polite">
        {selectedPerson
          ? t(`已选 ${personName(selectedPerson)}，点项目对应的月份填工时。`, `Select a project month for ${personName(selectedPerson)}.`)
          : resourceMembers.length
            ? t("拖头像到项目月份，或先点头像再点月份。", "Drag an avatar onto a project month, or select an avatar and then a month.")
            : t("在资源池为成员设置岗位后，可以拖动头像排期。", "Set a team member's role in the resource pool to schedule them by dragging their avatar.")}
      </p>}
      <p>{hasHolidayCalendar
        ? t("已应用中国大陆节假日和补班。工作日按 8 小时计，工时按区间内的工作日均摊。", "Mainland China holidays and make-up workdays apply. Capacity is 8 hours per working day.")
        : t("暂估 · 本年度没有节假日快照，按周一至周五每天 8 小时计算。", "Estimate · No holiday calendar is saved for this year. Capacity is 8 hours per weekday.")}</p>
      <p>{t("上方统计与下方明细使用相同的年度及筛选条件。", "The summary and allocation details use the same year and filters.")}</p>
      {loading ? <p role="status">{t("正在更新年度统计…", "Updating annual totals…")}</p> : paged ? <p role="status">{t("该表已启用分页，年度统计需要完整记录。", "Annual totals require all records. This database uses paged rows.")}</p> : (
        <div className={`resource-plan-scroll${perspective === "projects" ? " resource-project-overview" : ""}`} tabIndex={0} role="region" aria-label={t("月度统计表", "Monthly totals")}>
          <table>
            <thead>
              <tr>
                <th scope="col">{perspective === "people" ? t("人员", "Person") : t("项目", "Project")}</th>
                {result.capacity.map((capacity, month) => <th key={month} scope="col" title={`${fmt(capacity)} h`}>{monthNames[month]}</th>)}
                <th scope="col">{t("年度合计", "Year total")}</th>
              </tr>
            </thead>
            <tbody>
              {perspective === "people" ? people.map(([id, months]) => {
                const role = settings.roles?.[id];
                const available = settings.availability?.[id] ?? 100;
                const hours = months.reduce((sum, month) => sum + month.hours, 0);
                const overtime = months.reduce((sum, month) => sum + month.overtime, 0);
                return <tr key={id}>
                  <th scope="row">{personName(id)}<small>{role ? roleLabel(role) : t("未设置岗位", "No role")}{available !== 100 ? ` · ${available}%` : ""}</small></th>
                  {months.map(({ hours, overtime }, month) => {
                    const capacity = result.capacity[month] * available / 100;
                    const overbooked = hours > capacity + 0.001;
                    return <td key={month} data-tone={overtime > 0.001 ? "over" : overbooked ? "warn" : hours ? "ok" : undefined}>
                      {hours ? <>
                        <strong>{capacity ? `${fmt(hours / capacity * 100)}%` : t("无可用容量", "No capacity")}</strong>
                        <small>{fmt(hours)} h{ overtime > 0.001 ? ` · +${fmt(overtime)} h` : ""}</small>
                        {overbooked && <small>{t("超出可投入工时", "Above availability")}</small>}
                      </> : "—"}
                    </td>;
                  })}
                  <td data-tone={overtime > 0.001 ? "over" : undefined}><strong>{fmt(hours)} h</strong>{overtime > 0.001 && <small>{t("加班", "Overtime")} {fmt(overtime)} h</small>}</td>
                </tr>;
              }) : projects.map(([project, months]) => {
                const allPeople = new Set(months?.flatMap((month) => [...month.people]) ?? []);
                const hours = months?.reduce((sum, month) => sum + month.hours, 0) ?? 0;
                const personMonths = months?.reduce((sum, month, i) => sum + (result.capacity[i] ? month.hours / result.capacity[i] : 0), 0) ?? 0;
                return <tr key={project}>
                  <th scope="row">{project}</th>
                  {result.capacity.map((capacity, month) => {
                    const point = months?.[month];
                    const hours = point?.hours ?? 0;
                    const status = projectMix.get(project)?.[month].status ?? "empty";
                    const StatusIcon = status === "ok" ? CheckCircle : status === "warn" ? Warning : WarningCircle;
                    const monthName = monthNames[month];
                    return <td key={month} className="resource-project-month" data-droppable={!!dragPerson || undefined}
                      onDragOver={(event) => {
                        if (!onAllocate || allocationSaving || !event.dataTransfer.types.includes(resourcePersonDragType)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(event) => {
                        if (!onAllocate || !event.dataTransfer.types.includes(resourcePersonDragType)) return;
                        event.preventDefault();
                        void openMonth(project, month, event.dataTransfer.getData(resourcePersonDragType));
                      }}>
                      <button type="button" className="resource-project-month-open" data-status={status}
                        aria-label={selectedPerson && onAllocate
                          ? t(`安排到 ${project} ${monthName}`, `Allocate to ${project}, ${monthName}`)
                          : `${project} · ${monthName} · ${statusLabel[status]}`}
                        onClick={() => {
                          if (selectedPerson && onAllocate) void openMonth(project, month, selectedPerson);
                          else void openMonth(project, month);
                        }}>
                        {hours ? <><strong>{capacity ? fmt(hours / capacity) : "—"}</strong><StatusIcon size={14} weight="fill" aria-hidden /></>
                          : selectedPerson && onAllocate ? <Plus size={14} aria-hidden /> : <span>—</span>}
                      </button>
                    </td>;
                  })}
                  <td><strong>{fmt(personMonths)} {t("人月", "FTE-months")}</strong><small>{allPeople.size} {t("人", "people")} · {fmt(hours)} h</small></td>
                </tr>;
              })}
              {(perspective === "people" ? people : projects).length === 0 && <tr><td colSpan={14}>{t("本年度暂无排期。可在项目视角新建项目，再把人员放进对应月份。", "No allocations this year. Create a project in the project view, then place a person in a month.")}</td></tr>}
            </tbody>
            {perspective === "projects" && projects.length > 0 && <tfoot>
              <tr>
                <th scope="row">{t("所有项目", "All projects")}</th>
                {projectTotals.map(({ hours, fte }, month) => <td key={month}>
                  {hours ? <><strong>{fmt(fte)}</strong></> : "—"}
                </td>)}
                <td><strong>{fmt(projectTotals.reduce((sum, month) => sum + month.fte, 0))} {t("人月", "FTE-months")}</strong>
                  <small>{people.length} {t("人", "people")} · {fmt(projectTotals.reduce((sum, month) => sum + month.hours, 0))} h</small>
                </td>
              </tr>
            </tfoot>}
          </table>
        </div>
      )}
      {!paged && result.incomplete > 0 && <p className="resource-plan-alert" role="status">{result.incomplete} {t("条记录信息不完整或日期有误，未计入统计。", "records are incomplete or have invalid dates and are excluded from totals.")}</p>}
      {perspective === "projects" && <div className="resource-project-legend">
        <span>{t("月格单位 FTE", "Monthly values in FTE")}</span>
        <span data-status="ok"><CheckCircle size={14} weight="fill" aria-hidden />{t("正常", "On target")}</span>
        <span data-status="warn"><Warning size={14} weight="fill" aria-hidden />{t("有偏差", "Variance")}</span>
        <span data-status="over"><WarningCircle size={14} weight="fill" aria-hidden />{t("警告", "Warning")}</span>
      </div>}
      </>}
      {poolOpen && <Modal open sheet title={t("全部人员", "All staff")} onClose={() => setPoolOpen(false)}>
        <PeoplePicker people={resourceMembers} chosen={[]} max={1} label={t("搜索人员", "Search staff")} full="" autoFocus
          onChange={([id]) => {
            if (!id) return;
            selectPerson(id, false);
            setPoolOpen(false);
          }} />
      </Modal>}
      {openDetail && <Modal open wide sheet title={`${openDetail.project} · ${year} ${monthNames[openDetail.month]}`}
        onClose={() => { if (!allocationSaving) { setEntry(null); setDetail(null); } }}>
        {entry && onAllocate && <form className="resource-project-create" onSubmit={async (event) => {
          event.preventDefault();
          const value = Number(entry.hours);
          if (allocationSaving || !Number.isFinite(value) || value <= 0) return;
          setAllocationSaving(true);
          try {
            if (await onAllocate({ ...entry, hours: value })) {
              if (loadMonth) setMonthRows(await loadMonth(entry.project, entry.month));
              setEntry(null);
            }
          } catch (error) {
            onError((error as Error).message);
          } finally {
            setAllocationSaving(false);
          }
        }}>
          <label>{personName(entry.person)}
            <input type="number" autoFocus required min="0.01" step="0.01" aria-label={t("本月工时", "Hours this month")}
              value={entry.hours} disabled={allocationSaving} onChange={(event) => setEntry({ ...entry, hours: event.target.value })} />
          </label>
          <button type="submit" className="button primary" disabled={allocationSaving}>{t("保存工时", "Save hours")}</button>
          <button type="button" className="button" disabled={allocationSaving} onClick={() => setEntry(null)}>{t("取消", "Cancel")}</button>
        </form>}
        {detailPoint?.hours ? <div className="resource-project-detail">
          <p>{statusLabel[detailMix.status]} · {detailPoint.people.size} {t("人", "people")} · {fmt(detailPoint.hours)} h
            {detailMix.unassigned && ` · ${t("有人员未设置岗位", "Some people have no role")}`}</p>
          <div>
            <h3>{t("岗位配比", "Role mix")}</h3>
            <p>{t("偏差超过 1 个百分点标黄。缺少目标岗位、有人未定岗，或偏差达到 15 个百分点标红。",
              "Yellow marks a variance above 1 percentage point. Red marks a missing role, unassigned staff, or a variance of at least 15 points.")}</p>
            <table><thead><tr><th scope="col">{t("岗位", "Role")}</th><th scope="col">{t("目标", "Target")}</th><th scope="col">{t("实际", "Actual")}</th></tr></thead>
              <tbody>{detailMix.roles.map(({ role, target, actual }) => <tr key={role}>
                <th scope="row">{roleLabel(role)}</th><td>{target}%</td><td>{fmt(actual)}%</td>
              </tr>)}</tbody>
            </table>
          </div>
          <div>
            <h3>{t("人员工时", "Planned hours by person")}</h3>
            <ul>{[...detailPoint.personHours].sort(([a], [b]) => personName(a).localeCompare(personName(b), locale)).map(([person, hours]) => {
              const role = settings.roles?.[person];
              const editableMonth = !!onAllocate && byName.has(person) && directAllocations.has(
                monthlyAllocationKey(openDetail.project, person, monthlyStarts[openDetail.month]),
              );
              return <li key={person}>
                {badge(person, personName(person))}
                <span>{personName(person)}<small>{role ? roleLabel(role) : t("未设置岗位", "No role")}
                  {settings.extraPeople?.[person] && ` · ${kindLabel(settings.extraPeople[person].kind)}`}
                </small></span>
                <strong>{fmt(hours)} h</strong>
                {editableMonth && <button type="button" className="button" disabled={allocationSaving}
                  onClick={() => void openMonth(openDetail.project, openDetail.month, person)}
                  aria-label={t(`调整 ${personName(person)} 的工时`, `Edit hours for ${personName(person)}`)}>{t("调整", "Edit")}</button>}
              </li>;
            })}</ul>
          </div>
        </div> : <p>{statusLabel.empty}</p>}
      </Modal>}
      <Modal open={settingsOpen} sheet title={t("资源池", "Resource pool")} onClose={() => {
        if (!saving) {
          setDraft(null);
          setExtraKind(null);
          setSettingsOpen(false);
        }
      }}>
        {onAddPerson && <div className="resource-project-create">
          <button type="button" className="button" disabled={saving} onClick={() => setExtraKind("manual")}>{t("添加无账号人员", "Add person without an account")}</button>
          <button type="button" className="button" disabled={saving} onClick={() => setExtraKind("vacancy")}>{t("添加待招聘岗位", "Add open position")}</button>
        </div>}
        {poolMessage && <p role="status">{poolMessage}</p>}
        {extraKind && onAddPerson && <form className="resource-project-create" key={extraKind} onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name") ?? "").trim();
          const role = resourceRoles.find((item) => item === form.get("role"));
          if (!name || !role || saving) return;
          setSaving(true);
          setPoolMessage("");
          try {
            const result = await onAddPerson({ name, role, kind: extraKind });
            if (!result) return;
            const person = result.resourcePlan.extraPeople?.[result.personId];
            if (person) setDraft((previous) => previous ? {
              ...previous,
              extraPeople: { ...result.resourcePlan.extraPeople, ...previous.extraPeople },
              roles: { ...previous.roles, [result.personId]: role },
            } : null);
            rememberPerson(result.personId);
            setExtraKind(null);
            setPoolMessage(t(`${name} 已保存，可用于项目排期。`, `${name} was saved and can be scheduled.`));
          } finally {
            setSaving(false);
          }
        }}>
          <label>{extraKind === "manual" ? t("人员姓名", "Person name") : t("岗位占位名称", "Position name")}
            <input name="name" required maxLength={80} />
          </label>
          <label>{t("岗位", "Role")}<Select name="role" required defaultValue="">
            <option value="" disabled>{t("选择岗位", "Choose role")}</option>
            {resourceRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
          </Select></label>
          <button className="button primary" type="submit" disabled={saving}>{t("保存并加入", "Save and add")}</button>
          <button className="button" type="button" disabled={saving} onClick={() => setExtraKind(null)}>{t("取消新增", "Cancel add")}</button>
        </form>}
        <fieldset className="resource-pool" disabled={!onSave || saving}>
          <legend>{t("资源成员", "Pool members")} · {poolMembers.length}</legend>
          <div className="resource-pool-row resource-pool-head" aria-hidden="true">
            <span>{t("人员", "Person")}</span>
            <span>{t("岗位", "Role")}</span>
            <span>{t("可投入比例", "Availability")}</span>
          </div>
          {[...poolMembers].sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) => {
            const availability = active.availability?.[id] ?? 100;
            return <div className="resource-pool-row" key={id}>
              <span className="resource-pool-name" title={name}>{name}
                {active.extraPeople?.[id] && <small> · {kindLabel(active.extraPeople[id].kind)}</small>}
              </span>
              <Select disabled={!onSave || saving} aria-label={t(`${name} 的岗位`, `Role for ${name}`)} value={active.roles?.[id] ?? ""} onChange={(event) => {
                const roles = { ...active.roles };
                const next = resourceRoles.find((role) => role === event.target.value);
                if (next) roles[id] = next;
                else delete roles[id];
                setDraft({ ...active, roles });
              }}>
                <option value="">{t("未设置", "Not set")}</option>
                {resourceRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
              </Select>
              <div className="resource-pool-slider">
                <input type="range" min={0} max={100} value={availability} aria-label={t(`${name} 的可投入比例`, `Availability for ${name}`)}
                  aria-valuetext={`${availability}%`} onChange={(event) => {
                    const next = { ...active.availability };
                    if (event.target.valueAsNumber === 100) delete next[id];
                    else next[id] = event.target.valueAsNumber;
                    setDraft({ ...active, availability: next });
                  }} />
                <output>{availability}%</output>
              </div>
            </div>;
          })}
        </fieldset>
        <details className="resource-pool-defaults">
          <summary>{t("默认项目岗位配比", "Default project role mix")} · {total}% / 100%</summary>
          <fieldset disabled={!onSave || saving}>
            {resourceRoles.map((role) => <label className="resource-pool-mix-row" key={role}>
              <span>{roleLabel(role)}</span>
              <span className="resource-pool-slider">
                <input type="range" min={0} max={100} value={mix[role]} aria-valuetext={`${mix[role]}%`}
                  onChange={(event) => setDraft({ ...active, mix: { ...mix, [role]: Math.min(100 - total + mix[role], event.target.valueAsNumber) } })} />
                <output>{mix[role]}%</output>
              </span>
            </label>)}
          </fieldset>
        </details>
        {onSave && <div className="modal-actions">
          <button type="button" className="button primary" disabled={saving || !draft || !!extraKind} onClick={async () => {
            if (!draft) return;
            setSaving(true);
            try {
              if (await onSave(draft)) {
                setDraft(null);
                setSettingsOpen(false);
              }
            } finally {
              setSaving(false);
            }
          }}>{saving ? t("保存中", "Saving") : t("保存设置", "Save settings")}</button>
          <button type="button" className="button" disabled={saving} onClick={() => { setDraft(null); setExtraKind(null); setSettingsOpen(false); }}>{t("取消", "Cancel")}</button>
        </div>}
      </Modal>
    </section>
  );
}
