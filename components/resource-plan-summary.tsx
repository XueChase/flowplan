"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowCounterClockwise, CaretLeft, CaretRight, CheckCircle, CalendarBlank, PencilSimple, Plus, UserMinus, Warning, WarningCircle } from "@phosphor-icons/react";
import { allocationUnitHours, annualResourcePlan, internalResourceActivities, internalResourceNames, isInternalResourceActivity, personResourceMonths, teamResourceMonths, resourcePersonCapacity, resourcePersonMonth, defaultResourceMix, standardMonthHours, hoursPerWorkday, type ResourceAllocationUnit, monthlyAllocationKey, monthlyAllocations, resourcePlanMonth, resourceRoles, unpackAnnualResourcePlan, type ResourcePlanOverview, type ProjectMonth, type ResourceMonthAllocation, type ResourceMonthCopy, type ResourceMonthCopyResult, type ResourcePlanSettings, type ResourceRole } from "@/lib/resource-plan";
import type { HolidayCalendarYear } from "@/lib/holiday-calendar-schema";
import type { Row, User } from "@/lib/types";
import { Modal } from "./ui";
import { confirmDanger } from "./confirm-dialog";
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

export function ResourcePlanSummary({ rows, allRows, holidayCalendars, contractProjectNames, onContractCommand, canManageContracts, overview, revision, loadMonth, onError, loading, year, onYear, members, settings, paged, onSave, onManagePerson, onDeparture, onManageProject, onAllocate, onCopyMonth, onTimeline }: {
  rows: Row[];
  allRows: Row[];
  holidayCalendars?: HolidayCalendarYear[];
  contractProjectNames?: string[];
  onContractCommand?: ContractCommand;
  canManageContracts: boolean;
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
  onManagePerson?: (operation: "add" | "update" | "remove" | "restore", input: {
    personId?: string; person?: { name: string; kind: "manual" | "vacancy"; role: ResourceRole };
  }) => Promise<{ personId: string; resourcePlan: ResourcePlanSettings } | null>;
  onDeparture?: (id: string, lastDay: string | null) => Promise<{ personId: string; resourcePlan: ResourcePlanSettings; affectedRows: number } | null>;
  onManageProject?: (operation: "update" | "delete", project: { current: string; name?: string }) => Promise<boolean>;
  onSave?: (settings: ResourcePlanSettings) => Promise<boolean>;
  onAllocate?: (allocation: ResourceMonthAllocation) => Promise<boolean>;
  onCopyMonth?: (copy: ResourceMonthCopy) => Promise<ResourceMonthCopyResult | null>;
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
  const [poolQuery, setPoolQuery] = useState("");
  const [poolMessage, setPoolMessage] = useState("");
  const [departurePerson, setDeparturePerson] = useState<string | null>(null);
  const [editingPerson, setEditingPerson] = useState<string | null>(null);
  const [extraKind, setExtraKind] = useState<"manual" | "vacancy" | null>(null);
  const [poolOpen, setPoolOpen] = useState(false);
  const [dragPerson, setDragPerson] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ project: string; month: number; year: number } | null>(null);
  const [personDetail, setPersonDetail] = useState<{ id: string; year: number; month: number | null } | null>(null);
  const [monthRows, setMonthRows] = useState<Row[]>([]);
  const [copyTargets, setCopyTargets] = useState<number[] | null>(null);
  const [copyResult, setCopyResult] = useState<ResourceMonthCopyResult | null>(null);
  const [openingMonth, setOpeningMonth] = useState(false);
  const [unit, setUnit] = useState<ResourceAllocationUnit>("hour");
  const [mixDraft, setMixDraft] = useState<{ project: string; values: typeof defaultResourceMix } | null>(null);
  const [entry, setEntry] = useState<(Omit<ResourceMonthAllocation, "hours"> & { quantity: string }) | null>(null);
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
  const departures = settings.departures;
  const departureCapacities = useMemo(() => new Map(Object.entries(departures ?? {}).map(([id, { lastDay }]) =>
    [id, resourcePersonCapacity(year, holidayCalendars ?? [], lastDay)])), [departures, year, holidayCalendars]);
  const canSchedule = (id: string, month: number) => !settings.excludedMembers?.includes(id) &&
    !settings.extraPeople?.[id]?.archived && !!resourcePersonMonth(year, month, departures?.[id]?.lastDay);
  const hasHolidayCalendar = holidayCalendars?.some((calendar) => calendar.year === year);
  const savedMix = settings.mix ?? defaultResourceMix;
  const byName = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const resourceMembers = useMemo(() => members.filter(({ id }) => !settings.extraPeople?.[id]?.archived && !settings.excludedMembers?.includes(id) && (settings.extraPeople?.[id] || settings.roles?.[id] || settings.availability?.[id] !== undefined))
    .filter(({ id }) => !departures?.[id] || departures[id].lastDay >= resourcePlanMonth(year, 0).start)
    .sort((a, b) => a.name.localeCompare(b.name, locale)), [members, departures, year, settings.extraPeople, settings.excludedMembers, settings.roles, settings.availability, locale]);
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
  const syncPoolDraft = (personId: string, saved: ResourcePlanSettings) => setDraft((previous) => {
    if (!previous) return null;
    const extraPeople = { ...previous.extraPeople };
    const roles = { ...previous.roles };
    const availability = { ...previous.availability };
    if (saved.extraPeople?.[personId]) {
      extraPeople[personId] = saved.extraPeople[personId];
      if (saved.roles?.[personId]) roles[personId] = saved.roles[personId];
    } else if (Object.hasOwn(extraPeople, personId)) {
      delete extraPeople[personId];
      delete roles[personId];
      delete availability[personId];
    }
    return { ...previous, extraPeople, roles, availability, departures: saved.departures, excludedMembers: saved.excludedMembers };
  });
  const changePoolPerson = async (personId: string, archived: boolean) => {
    if (!onManagePerson || saving) return;
    if (!archived && !(await confirmDanger(t("移除这名资源？已有排期和单价会保留。", "Remove this resource? Existing allocations and rates will be kept."), t("移除资源", "Remove resource"), { dismiss: t("取消", "Cancel") }))) return;
    setSaving(true);
    try {
      const result = await onManagePerson(archived ? "restore" : "remove", { personId });
      if (!result) return;
      syncPoolDraft(personId, result.resourcePlan);
      if (!archived) {
        setSelectedPerson((selected) => selected === personId ? null : selected);
        setPoolMessage(result.resourcePlan.excludedMembers?.includes(personId) ? t("已移出资源池。", "Removed from the resource pool.")
          : result.resourcePlan.extraPeople?.[personId]?.archived ? t("资源已归档。", "Resource archived.") : t("资源已删除。", "Resource deleted."));
      } else setPoolMessage(t("资源已恢复。", "Resource restored."));
    } finally { setSaving(false); }
  };
  const kindLabel = (kind: "manual" | "vacancy") => kind === "manual" ? t("无账号", "No account") : t("待招聘", "Open position");
  const badge = (id: string, name: string, role = settings.roles?.[id]) => <span className="resource-role-avatar"
    data-role={role} data-vacancy={settings.extraPeople?.[id]?.kind === "vacancy" || undefined} aria-hidden="true">
    {Array.from(name.trim())[0] ?? "?"}{role && <small>{roleMarks[role]}</small>}
  </span>;
  const personName = (id: string) => byName.get(id) ?? t("未知成员", "Unknown member");
  const people = [...new Set([
    ...result.people.keys(),
    ...members.filter(({ id }) => departures?.[id] ? departures[id].lastDay >= resourcePlanMonth(year, 0).start
      : !settings.extraPeople?.[id]?.archived && !settings.excludedMembers?.includes(id)).map(({ id }) => id),
  ])].sort((a, b) => personName(a).localeCompare(personName(b), locale));
  const activityLabel = (name: string) => name === internalResourceActivities.sales ? t("销售", "Sales")
    : name === internalResourceActivities.management ? t("管理", "Management") : name;
  const projectNames = useMemo(() => [...new Set([
    ...(settings.projects ?? []),
    ...(contractProjectNames ?? []),
    ...(overview?.names ?? []),
    ...allRows.map(({ cells }) => typeof cells.title === "string" ? cells.title.trim() : "").filter(Boolean),
  ])].filter((name) => !isInternalResourceActivity(name)).sort((a, b) => a.localeCompare(b, locale)), [settings.projects, contractProjectNames, overview?.names, allRows, locale]);
  const projects = useMemo(() => projectNames.map((name) => [name, result.projects.get(name)] as const), [projectNames, result.projects]);
  const schedulingRows = [...internalResourceNames.map((name) => [name, result.projects.get(name)] as const), ...projects];
  const projectMix = useMemo(() => new Map(projects.map(([project, months]) =>
    [project, result.capacity.map((_, month) => inspectProjectMix(months?.[month], Object.hasOwn(settings.projectMixes ?? {}, project) ? settings.projectMixes![project] : savedMix))] as const)),
    [projects, result.capacity, savedMix, settings.projectMixes]);
  const directAllocations = useMemo(() => monthlyAllocations(loadMonth ? monthRows : allRows, year, departures), [loadMonth, monthRows, allRows, year, departures]);
  const monthlyStarts = Array.from({ length: 12 }, (_, month) => resourcePlanMonth(year, month).start);
  const openMonth = async (project: string, month: number, person?: string) => {
    if (allocationSaving || openingMonth || (person && (!onAllocate || !byName.has(person)))) return;
    if (person && !canSchedule(person, month)) {
      onError(t("这名人员在所选月份已离职或已移出资源池。", "This person has left or is outside the pool for the selected month."));
      return;
    }
    const target = { project, month, year };
    setOpeningMonth(true);
    try {
      const loaded = loadMonth ? await loadMonth(project, month) : allRows;
      if (loadMonth) setMonthRows(loaded);
      setPersonDetail(null);
      setCopyTargets(null);
      setCopyResult(null);
      setDetail(target);
      if (person) {
        const stored = monthlyAllocations(loaded, year, departures).get(monthlyAllocationKey(project, person, monthlyStarts[month]));
        setUnit("hour");
        setEntry({ ...target, person, quantity: typeof stored?.cells.hours === "number" ? String(stored.cells.hours) : "" });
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
    return { hours, monthlyFte: capacity > 0 ? hours / capacity : null };
  });
  const projectYearHours = projectTotals.reduce((sum, month) => sum + month.hours, 0);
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
  const internalDetail = !!openDetail && isInternalResourceActivity(openDetail.project);
  const detailPoint = openDetail && result.projects.get(openDetail.project)?.[openDetail.month];
  const hasCustomMix = !!openDetail && Object.hasOwn(settings.projectMixes ?? {}, openDetail.project);
  const detailTargets = hasCustomMix ? settings.projectMixes![openDetail.project] : savedMix;
  const detailMix = inspectProjectMix(detailPoint || undefined, detailTargets);
  const entryCapacity = entry ? (departureCapacities.get(entry.person) ?? result.capacity)[entry.month] : 0;
  const entryHours = entry ? Number(entry.quantity) * allocationUnitHours(unit, entryCapacity) : 0;
  const editedMix = openDetail && mixDraft?.project === openDetail.project ? mixDraft.values : null;
  const editedMixTotal = Object.values(editedMix ?? detailTargets).reduce((sum, value) => sum + value, 0);
  const activePerson = personDetail?.year === year ? personDetail : null;
  const personProjects = useMemo(() => {
    if (!activePerson) return [];
    const { id, month } = activePerson;
    return [...result.projects].map(([project, months]) => ({
      project,
      hours: month === null
        ? months.reduce((sum, point) => sum + (point.personHours.get(id) ?? 0), 0)
        : months[month]?.personHours.get(id) ?? 0,
    })).filter(({ hours }) => hours > 0)
      .sort((a, b) => b.hours - a.hours || a.project.localeCompare(b.project, locale));
  }, [activePerson, result.projects, locale]);
  const filteredPoolMembers = settingsOpen ? poolMembers
    .filter(({ name }) => name.toLocaleLowerCase(locale).includes(poolQuery.trim().toLocaleLowerCase(locale)))
    .sort((a, b) => a.name.localeCompare(b.name, locale)) : [];
  const workLabels = {
    project: t("项目", "Project"), sales: t("销售", "Sales"),
    management: t("管理", "Management"), idle: t("闲置", "Idle"),
  };
  const workKinds = ["project", "sales", "management", "idle"] as const;
  const workSummary = (months: ReturnType<typeof personResourceMonths>, month: number | null) => month === null
    ? months.reduce((sum, item) => ({
      capacity: sum.capacity + item.capacity, hours: sum.hours + item.hours,
      project: sum.project + item.project, sales: sum.sales + item.sales,
      management: sum.management + item.management, idle: sum.idle + item.idle,
      overbooked: sum.overbooked + item.overbooked, overtime: sum.overtime + item.overtime,
    }))
    : months[month];
  const workBreakdown = (summary: ReturnType<typeof workSummary>) => <span className="resource-person-work-breakdown">
    {workKinds.map((kind) => <span key={kind}>{workLabels[kind]} <b>{fmt(summary[kind])} h</b></span>)}
  </span>;
  const workWarnings = (summary: ReturnType<typeof workSummary>) => <span className="resource-person-work-warnings">
    {summary.overbooked > .001 && <small data-work-warning="overbooked">{t("超排", "Overbooked")} {fmt(summary.overbooked)} h</small>}
    {summary.overtime > .001 && <small data-work-warning="overtime">{t("加班", "Overtime")} {fmt(summary.overtime)} h</small>}
  </span>;
  const unfilteredHours = useMemo(() => {
    if (overview) return overview.teamHours ? new Map(overview.teamHours) : undefined;
    if (allRows === rows) return undefined;
    return new Map([...annualResourcePlan(allRows, year, settings.roles, holidayCalendars).people]
      .map(([id, months]) => [id, months.map(({ hours }) => hours)]));
  }, [overview, allRows, rows, year, settings.roles, holidayCalendars]);
  const fullPersonHours = (id: string) => unfilteredHours ? unfilteredHours.get(id) ?? [] : undefined;
  const personDetailMonth = activePerson?.month ?? null;
  const personDetailSummary = activePerson
    ? workSummary(personResourceMonths(result, activePerson.id, settings.availability?.[activePerson.id] ?? 100, departureCapacities.get(activePerson.id), fullPersonHours(activePerson.id)), activePerson.month)
    : null;
  const teamMonths = perspective === "people" ? teamResourceMonths(result, members.filter(({ id }) =>
    (departures?.[id] || (!settings.excludedMembers?.includes(id) && !settings.extraPeople?.[id]?.archived))
      && settings.extraPeople?.[id]?.kind !== "vacancy").map(({ id }) => id), settings.availability, departureCapacities, unfilteredHours) : [];
  const teamYear = teamMonths.reduce((sum, month) => ({
    capacity: sum.capacity + month.capacity,
    scheduled: sum.scheduled + month.scheduled,
    idle: sum.idle + month.idle,
    overbooked: sum.overbooked + month.overbooked,
  }), { capacity: 0, scheduled: 0, idle: 0, overbooked: 0 });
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
          {canManageContracts && onContractCommand && perspective !== "contracts" && <button className="button" type="button" onClick={() => setContractsOpen(true)}>
            {t("合同管理", "Contracts")}
          </button>}
          {onSave && perspective === "projects" && <button className="button" type="button" onClick={() => setProjectDraft("")}>
            <Plus size={15} aria-hidden="true" />{t("新建项目", "New project")}
          </button>}
          {onTimeline && <button className="button" type="button" onClick={() => void onTimeline()}>{t("排期时间轴", "Schedule")}</button>}
          <button className="button" type="button" onClick={() => { setPoolMessage(""); setPoolQuery(""); setSettingsOpen(true); }}>{t("资源池", "Resource pool")}</button>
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
        editable={canManageContracts} command={onContractCommand} onClose={() => setContractsOpen(false)} />}
      {projectDraft !== null && onSave && <form className="resource-project-create" onSubmit={async (event) => {
        event.preventDefault();
        const name = projectDraft.trim();
        if (!name || projectSaving) return;
        if (isInternalResourceActivity(name)) { onError(t("这个名称用于内部排期。", "This name is reserved for internal scheduling.")); return; }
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
        names={projectNames} revision={revision} editable={canManageContracts} command={onContractCommand} /> : <>
      {perspective === "projects" && onAllocate && <p aria-live="polite">
        {selectedPerson
          ? t(`已选 ${personName(selectedPerson)}，点项目、销售或管理对应的月份填工时。`, `Select a project month for ${personName(selectedPerson)}.`)
          : resourceMembers.length
            ? t("拖头像到项目、销售或管理的月份，或先点头像再点月份。", "Drag an avatar onto a project month, or select an avatar and then a month.")
            : t("在资源池为成员设置岗位后，可以拖动头像排期。", "Set a team member's role in the resource pool to schedule them by dragging their avatar.")}
      </p>}
      <p>{hasHolidayCalendar
        ? t("已应用中国大陆节假日和补班。工作日按 8 小时计，工时按区间内的工作日均摊。", "Mainland China holidays and make-up workdays apply. Capacity is 8 hours per working day.")
        : t("暂估 · 本年度没有节假日快照，按周一至周五每天 8 小时计算。", "Estimate · No holiday calendar is saved for this year. Capacity is 8 hours per weekday.")}</p>
      {perspective === "people" && <p>{t("团队和个人闲置按全部排期计算。其余人员工时明细随筛选更新。离职人员的容量计算至最后工作日。", "Team and individual idle include all scheduled work. Other staff totals follow the filters. Capacity includes the last working day.")}</p>}
      <p>{t("上方统计与下方明细使用相同的年度及筛选条件。", "The summary and allocation details use the same year and filters.")}</p>
      {loading ? <p role="status">{t("正在更新年度统计…", "Updating annual totals…")}</p> : paged ? <p role="status">{t("该表已启用分页，年度统计需要完整记录。", "Annual totals require all records. This database uses paged rows.")}</p> : (
        <div className={`resource-plan-scroll${perspective === "projects" ? " resource-project-overview" : ""}`} tabIndex={0} role="region" aria-label={t("月度统计表", "Monthly totals")}>
          <table>
            <thead>
              <tr>
                <th scope="col">{perspective === "people" ? t("人员", "Person") : t("项目", "Project")}</th>
                {result.capacity.map((capacity, month) => <th key={month} scope="col" title={`${fmt(capacity)} h`}>{monthNames[month]}</th>)}
                <th scope="col">{perspective === "projects" ? t("全年标准人月", "Standard person-months") : t("年度合计", "Year total")}</th>
              </tr>
            </thead>
            <tbody>
              {perspective === "people" && <tr className="resource-team-idle">
                <th scope="row">{t("团队闲置", "Team idle capacity")}</th>
                {[...teamMonths, teamYear].map(({ capacity, scheduled, idle, overbooked }, index) => <td key={index}
                  data-tone={overbooked > .001 ? "warn" : undefined}>
                  <strong>{fmt(idle)} {t("人月", "person-months")}</strong>
                  <small>{t("已排", "Scheduled")} {fmt(scheduled)} / {t("可投入", "Available")} {fmt(capacity)}</small>
                  {overbooked > .001 && <small>{t("超排", "Overbooked")} {fmt(overbooked)} {t("人月", "person-months")}</small>}
                </td>)}
              </tr>}
              {perspective === "people" ? people.map((id) => {
                const role = settings.roles?.[id];
                const available = settings.availability?.[id] ?? 100;
                const months = personResourceMonths(result, id, available, departureCapacities.get(id), fullPersonHours(id));
                return <tr key={id}>
                  <th scope="row"><button className="resource-person-detail-link" type="button"
                    onClick={() => setPersonDetail({ id, year, month: null })}>{personName(id)}</button><small>{role ? roleLabel(role) : t("未设置岗位", "No role")}{available !== 100 ? ` · ${available}%` : ""}</small>{departures?.[id] && <small>{t("最后工作日", "Last working day")} {departures[id].lastDay}</small>}</th>
                  {[...months, workSummary(months, null)].map((summary, index) => {
                    const annual = index === 12;
                    const period = annual ? t("全年", "Full year") : monthNames[index];
                    return <td key={index} data-tone={summary.overtime > .001 ? "over" : summary.overbooked > .001 ? "warn" : summary.hours ? "ok" : undefined}>
                      <button type="button" className="resource-person-detail-link"
                        aria-label={t(`${personName(id)} · ${period} · ${fmt(summary.hours)} 小时`, `${personName(id)} · ${period} · ${fmt(summary.hours)} hours`)}
                        onClick={() => setPersonDetail({ id, year, month: annual ? null : index })}>
                        <strong>{annual ? `${fmt(summary.hours)} h` : summary.capacity ? `${fmt(summary.hours / summary.capacity * 100)}%` : t("无可用容量", "No capacity")}</strong>
                        {!annual && <small className="resource-person-work-total">{fmt(summary.hours)} h</small>}
                        {workBreakdown(summary)}
                        {workWarnings(summary)}
                      </button>
                    </td>;
                  })}
                </tr>;
              }) : schedulingRows.map(([project, months]) => {
                const internal = isInternalResourceActivity(project);
                const label = activityLabel(project);
                const allPeople = new Set(months?.flatMap((month) => [...month.people]) ?? []);
                const hours = months?.reduce((sum, month) => sum + month.hours, 0) ?? 0;
                const personMonths = hours / standardMonthHours;
                return <tr key={project}>
                  <th scope="row">{label}{internal && <small>{t("内部排期", "Internal work")}</small>}</th>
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
                        title={hours ? t(`${fmt(hours)} 小时投入 · 当月满配 ${fmt(capacity)} 小时`,
                          `${fmt(hours)} planned hours · ${fmt(capacity)} hours per full-time person this month`) : undefined}
                        aria-label={selectedPerson && onAllocate
                          ? t(`安排到 ${label} ${monthName}`, `Allocate to ${label}, ${monthName}`)
                          : `${label} · ${monthName} · ${internal && hours ? `${fmt(hours)} h` : statusLabel[status]}`}
                        onClick={() => {
                          if (selectedPerson && onAllocate) void openMonth(project, month, selectedPerson);
                          else void openMonth(project, month);
                        }}>
                        {hours ? <><strong>{internal ? `${fmt(hours)} h` : capacity > 0 ? fmt(hours / capacity) : "—"}</strong>{!internal && <StatusIcon size={14} weight="fill" aria-hidden />}</>
                          : selectedPerson && onAllocate ? <Plus size={14} aria-hidden /> : <span>—</span>}
                      </button>
                    </td>;
                  })}
                  <td><strong>{internal ? `${fmt(hours)} h` : `${fmt(personMonths)} ${t("人月", "FTE-months")}`}</strong><small>{allPeople.size} {t("人", "people")}{!internal && ` · ${fmt(hours)} h`}</small></td>
                </tr>;
              })}
              {(perspective === "people" ? people : schedulingRows).length === 0 && <tr><td colSpan={14}>{t("本年度暂无排期。可在项目视角新建项目，再把人员放进对应月份。", "No allocations this year. Create a project in the project view, then place a person in a month.")}</td></tr>}
            </tbody>
            {perspective === "projects" && projects.length > 0 && <tfoot>
              <tr>
                <th scope="row">{t("所有项目", "All projects")}</th>
                {projectTotals.map(({ hours, monthlyFte }, month) => <td key={month}>
                  {hours && monthlyFte !== null ? <strong>{fmt(monthlyFte)}</strong> : "—"}
                </td>)}
                <td><strong>{fmt(projectYearHours / standardMonthHours)} {t("人月", "FTE-months")}</strong>
                  <small>{new Set(projects.flatMap(([, months]) => months?.flatMap(({ people }) => [...people]) ?? [])).size} {t("人", "people")} · {fmt(projectYearHours)} h</small>
                </td>
              </tr>
            </tfoot>}
          </table>
        </div>
      )}
      {!paged && result.incomplete > 0 && <p className="resource-plan-alert" role="status">{result.incomplete} {t("条记录信息不完整或日期有误，未计入统计。", "records are incomplete or have invalid dates and are excluded from totals.")}</p>}
      {perspective === "projects" && <div className="resource-project-legend">
        <span>{t("月格：按当月工作日折算，1 表示 1 人满配；全年：174 小时折合 1 标准人月。", "Monthly cells: 1 means one full-time person for that month. Year totals: 174 hours per standard person-month.")}</span>
        <span data-status="ok"><CheckCircle size={14} weight="fill" aria-hidden />{t("正常", "On target")}</span>
        <span data-status="warn"><Warning size={14} weight="fill" aria-hidden />{t("有偏差", "Variance")}</span>
        <span data-status="over"><WarningCircle size={14} weight="fill" aria-hidden />{t("警告", "Warning")}</span>
      </div>}
      </>}
      {poolOpen && <Modal open sheet className="resource-plan-dialog" title={t("全部人员", "All staff")} onClose={() => setPoolOpen(false)}>
        <PeoplePicker people={resourceMembers} chosen={[]} max={1} label={t("搜索人员", "Search staff")} full="" autoFocus
          onChange={([id]) => {
            if (!id) return;
            selectPerson(id, false);
            setPoolOpen(false);
          }} />
      </Modal>}
      {activePerson && personDetailSummary && <Modal open sheet className="resource-plan-dialog"
        title={`${personName(activePerson.id)} · ${t(`${year}年工时分配`, `${year} work allocations`)}`}
        onClose={() => setPersonDetail(null)}>
        <div className="resource-person-detail-toolbar">
          <Select aria-label={t("查看月份", "View month")} value={activePerson.month ?? ""}
            onChange={(event) => setPersonDetail({ ...activePerson, month: event.target.value === "" ? null : Number(event.target.value) })}>
            <option value="">{t("全年", "Full year")}</option>
            {monthNames.map((name, month) => <option key={month} value={month}>{name}</option>)}
          </Select>
          <strong>{t("合计", "Total")} {fmt(personDetailSummary.hours)} h</strong>
        </div>
        <div className="resource-person-detail-breakdown">{workBreakdown(personDetailSummary)}{workWarnings(personDetailSummary)}</div>
        {personDetailMonth !== null && onAllocate && byName.has(activePerson.id) && canSchedule(activePerson.id, personDetailMonth) &&
          <div className="resource-person-detail-actions">
            {internalResourceNames.map((activity) => <button key={activity} type="button" className="button" disabled={openingMonth}
              onClick={() => void openMonth(activity, personDetailMonth, activePerson.id)}>
              {t(`排期 · ${activityLabel(activity)}`, `Schedule ${activityLabel(activity)}`)}
            </button>)}
          </div>}
        {personProjects.length ? <div className="resource-project-detail resource-person-projects">
          <table>
            <thead><tr><th scope="col">{t("排期事项", "Scheduled work")}</th><th scope="col">{t("计划工时", "Planned hours")}</th></tr></thead>
            <tbody>{personProjects.map(({ project, hours }) => <tr key={project}>
              <th scope="row">{activityLabel(project)}</th><td>{fmt(hours)} h</td>
            </tr>)}</tbody>
          </table>
        </div> : <p>{t("该时段未安排工时", "No hours scheduled for this period")}</p>}
      </Modal>}
      {openDetail && <Modal open wide sheet className="resource-plan-dialog" title={`${activityLabel(openDetail.project)} · ${new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(Date.UTC(year, openDetail.month, 1))}`}
        onClose={() => { if (!allocationSaving && !saving) { setEntry(null); setDetail(null); setMixDraft(null); } }}>
        {detailPoint?.hours ? <p className="resource-project-detail-summary">
          {!internalDetail && <strong>{statusLabel[detailMix.status]}</strong>}
          <span>{detailPoint.people.size} {t("人", "people")} · {fmt(detailPoint.hours)} h</span>
          {!internalDetail && detailMix.unassigned && <span>{t("有人员未设置岗位", "Some people have no role")}</span>}
        </p> : <p className="resource-project-detail-summary">{statusLabel.empty}</p>}
        {onCopyMonth && !entry && !!detailPoint?.hours && <>
          {copyTargets === null ? <button type="button" className="button" onClick={() => {
            setCopyResult(null);
            setCopyTargets([]);
          }}>{t("复制排期", "Copy allocations")}</button> : <form className="resource-month-copy" onSubmit={async (event) => {
            event.preventDefault();
            if (allocationSaving || !copyTargets.length) return;
            setAllocationSaving(true);
            try {
              const copied = await onCopyMonth({ project: openDetail.project, year: openDetail.year, source: openDetail.month, targets: copyTargets });
              if (copied) {
                setCopyResult(copied);
                setCopyTargets(null);
              }
            } finally {
              setAllocationSaving(false);
            }
          }}>
            <fieldset disabled={allocationSaving}>
              <legend>{t("选择目标月份", "Choose target months")}</legend>
              <div className="resource-month-copy-options">
                {monthNames.map((label, month) => <label key={month}>
                  <input type="checkbox" disabled={month === openDetail.month} checked={copyTargets.includes(month)} onChange={(event) =>
                    setCopyTargets(event.target.checked ? [...copyTargets, month] : copyTargets.filter((item) => item !== month))} />
                  {label}
                </label>)}
              </div>
              <p>{t("按目标月工作日折算，保留每人投入比例。已有排期的月份会跳过。",
                "Each person's allocation is scaled to the target month's working days. Months with existing allocations are skipped.")}</p>
              <div className="resource-month-copy-actions">
                {openDetail.month < 11 && <button type="button" className="button" onClick={() =>
                  setCopyTargets(monthNames.flatMap((_, month) => month > openDetail.month ? [month] : []))}>
                  {t("选择后续月份", "Select remaining months")}
                </button>}
                <button type="submit" className="button primary" disabled={!copyTargets.length}>{t("确认复制", "Confirm copy")}</button>
                <button type="button" className="button" onClick={() => setCopyTargets(null)}>{t("取消", "Cancel")}</button>
              </div>
            </fieldset>
          </form>}
          {copyResult && <div role="status" className="resource-month-copy-result">
            {!!copyResult.copied.length && <div>{t("已复制", "Copied")} · {copyResult.copied.map((month) => monthNames[month]).join("、")}</div>}
            {!!copyResult.occupied.length && <div>{t("已有排期，已跳过", "Skipped existing allocations")} · {copyResult.occupied.map((month) => monthNames[month]).join("、")}</div>}
            {!!copyResult.unavailable.length && <div>{t("人员或工作日不可用，已跳过", "Skipped unavailable staff or working days")} · {copyResult.unavailable.map((month) => monthNames[month]).join("、")}</div>}
          </div>}
        </>}
        {entry && onAllocate && <form className="resource-project-create" onSubmit={async (event) => {
          event.preventDefault();
          const value = Math.round(entryHours * 100) / 100;
          if (allocationSaving || !Number.isFinite(value) || value <= 0) return;
          setAllocationSaving(true);
          try {
            if (await onAllocate({ project: entry.project, person: entry.person, month: entry.month, year: entry.year, hours: value })) {
              if (loadMonth) setMonthRows(await loadMonth(entry.project, entry.month));
              setEntry(null);
            }
          } catch (error) {
            onError((error as Error).message);
          } finally {
            setAllocationSaving(false);
          }
        }}>
          <label>{t("填写单位", "Allocation unit")}<Select value={unit} disabled={allocationSaving} onChange={(event) => {
            const next = event.target.value as ResourceAllocationUnit;
            const scale = allocationUnitHours(next, entryCapacity);
            setUnit(next);
            setEntry({ ...entry, quantity: entry.quantity && scale ? String(Number((entryHours / scale).toFixed(6))) : "" });
          }}>
            <option value="month" disabled={!entryCapacity}>{t("月", "Month")}</option>
            <option value="day">{t("工作日", "Workday")}</option>
            <option value="hour">{t("小时", "Hour")}</option>
          </Select></label>
          <label>{personName(entry.person)}
            <input type="number" autoFocus required min="0.000001" step="any" aria-label={t("排期数量", "Allocation quantity")}
              value={entry.quantity} disabled={allocationSaving} onChange={(event) => setEntry({ ...entry, quantity: event.target.value })} />
          </label>
          <button type="submit" className="button primary" disabled={allocationSaving}>{t("保存工时", "Save hours")}</button>
          <button type="button" className="button" disabled={allocationSaving} onClick={() => setEntry(null)}>{t("取消", "Cancel")}</button>
        </form>}
        {entry && <p>{t(`本月 ${fmt(entryCapacity / hoursPerWorkday)} 个工作日 · 当前折合 ${fmt(entryHours)} 小时`,
          `${fmt(entryCapacity / hoursPerWorkday)} working days this month · ${fmt(entryHours)} planned hours`)}</p>}
        {!internalDetail && onManageProject && !contractProjectNames?.includes(openDetail.project) && <details className="resource-pool-defaults">
          <summary>{t("管理项目", "Manage project")}</summary>
          <form className="resource-project-create" key={openDetail.project} onSubmit={async (event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
            if (name && await onManageProject("update", { current: openDetail.project, name })) setDetail(null);
          }}>
            <label>{t("项目名称", "Project name")}<input name="name" required maxLength={200} defaultValue={openDetail.project} /></label>
            <button className="button primary" type="submit">{t("保存项目名称", "Save project name")}</button>
            <button className="button danger" type="button" onClick={async () => {
              if (await confirmDanger(t("删除这个项目？", "Delete this project?"), t("删除", "Delete"), { dismiss: t("取消", "Cancel") }) &&
                await onManageProject("delete", { current: openDetail.project })) setDetail(null);
            }}>{t("删除项目", "Delete project")}</button>
          </form>
        </details>}
        <div className="resource-project-detail">
          {!internalDetail && <section className="resource-project-mix-section">
            <div className="resource-project-mix-heading">
              <h3>{t("岗位配比", "Role mix")}</h3>
              <span>{hasCustomMix ? t("项目独立配比", "Custom project mix") : t("使用默认配比", "Using default mix")}</span>
            </div>
            {onSave && <details className="resource-pool-defaults resource-project-mix">
              <summary>{t("编辑配比", "Edit role mix")}</summary>
              <div className="resource-project-mix-fields">
                {resourceRoles.map((role) => <label key={role}>
                  <span>{roleLabel(role)}</span>
                  <span className="resource-project-mix-input">
                    <input type="number" min="0" max="100" step="1" disabled={saving} value={(editedMix ?? detailTargets)[role]} onChange={(event) => {
                      setMixDraft({ project: openDetail.project, values: { ...(editedMix ?? detailTargets), [role]: event.target.valueAsNumber || 0 } });
                    }} />
                    <span aria-hidden="true">%</span>
                  </span>
                </label>)}
              </div>
              <div className="resource-project-mix-footer">
                <output data-invalid={editedMixTotal > 100 || undefined}>{t("合计", "Total")} {editedMixTotal}% / 100%</output>
                <div className="resource-project-mix-actions">
                  <button className="button primary" type="button" disabled={saving || !editedMix || Object.values(editedMix).some((value) => !Number.isInteger(value) || value < 0 || value > 100)
                    || editedMixTotal > 100} onClick={async () => {
                      if (!editedMix) return;
                      setSaving(true);
                      try { if (await onSave({ ...settings, projectMixes: { ...settings.projectMixes, [openDetail.project]: editedMix } })) setMixDraft(null); }
                      finally { setSaving(false); }
                    }}>{t("保存项目配比", "Save project mix")}</button>
                  {hasCustomMix && <button className="button" type="button" disabled={saving} onClick={async () => {
                    const projectMixes = { ...settings.projectMixes };
                    delete projectMixes[openDetail.project];
                    setSaving(true);
                    try { if (await onSave({ ...settings, projectMixes })) setMixDraft(null); }
                    finally { setSaving(false); }
                  }}>{t("恢复默认配比", "Restore default mix")}</button>}
                </div>
              </div>
            </details>}
            {!!detailPoint?.hours && <>
              <table><thead><tr><th scope="col">{t("岗位", "Role")}</th><th scope="col">{t("目标", "Target")}</th><th scope="col">{t("实际", "Actual")}</th></tr></thead>
                <tbody>{detailMix.roles.map(({ role, target, actual }) => <tr key={role}>
                  <th scope="row">{roleLabel(role)}</th><td>{target}%</td><td>{fmt(actual)}%</td>
                </tr>)}</tbody>
              </table>
              <p className="resource-project-mix-help">{t("偏差超过 1 个百分点标黄。缺少目标岗位、有人未定岗，或偏差达到 15 个百分点标红。",
                "Yellow marks a variance above 1 percentage point. Red marks a missing role, unassigned staff, or a variance of at least 15 points.")}</p>
            </>}
          </section>}
          {!!detailPoint?.hours && <div>
            <h3>{t("人员工时", "Planned hours by person")}</h3>
            <ul>{[...detailPoint.personHours].sort(([a], [b]) => personName(a).localeCompare(personName(b), locale)).map(([person, hours]) => {
              const role = settings.roles?.[person];
              const editableMonth = !!onAllocate && byName.has(person) && canSchedule(person, openDetail.month) && directAllocations.has(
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
          </div>}
        </div>
      </Modal>}
      <Modal open={settingsOpen} wide sheet className="resource-plan-dialog resource-pool-dialog"
        title={t("资源池", "Resource pool")} subtitle={String(poolMembers.length)} actions={onSave && <button type="button" className="button primary" disabled={saving || !draft || !!extraKind || !!departurePerson} onClick={async () => {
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
          }}>{saving ? t("保存中", "Saving") : t("保存设置", "Save settings")}</button>}
        onClose={() => {
        if (!saving) {
          setDraft(null);
          setExtraKind(null);
          setEditingPerson(null);
          setDeparturePerson(null);
          setSettingsOpen(false);
        }
      }}>
        <div className="resource-pool-toolbar">
          <input type="search" aria-label={t("搜索资源成员", "Search pool members")}
            placeholder={t("搜索姓名", "Search names")} value={poolQuery} onChange={(event) => setPoolQuery(event.target.value)} />
          {onManagePerson && <div className="resource-pool-add">
            <button type="button" className="button" disabled={saving} onClick={() => { setDeparturePerson(null); setEditingPerson(null); setExtraKind("manual"); }}>{t("添加无账号人员", "Add person without an account")}</button>
            <button type="button" className="button" disabled={saving} onClick={() => { setDeparturePerson(null); setEditingPerson(null); setExtraKind("vacancy"); }}>{t("添加待招聘岗位", "Add open position")}</button>
          </div>}
        </div>
        {poolMessage && <p role="status">{poolMessage}</p>}
        {departurePerson && onDeparture && <form className="resource-project-create" key={departurePerson}
          onSubmit={async (event) => {
            event.preventDefault();
            const lastDay = String(new FormData(event.currentTarget).get("lastDay") ?? "");
            if (!lastDay && !departures?.[departurePerson]) return;
            setSaving(true);
            try {
              const result = await onDeparture(departurePerson, lastDay || null);
              if (!result) return;
              syncPoolDraft(departurePerson, result.resourcePlan);
              setDeparturePerson(null);
              setPoolMessage(result.affectedRows
                ? t(`最后工作日已保存。有 ${result.affectedRows} 条原排期超过该日期，请调整或重新分配。`,
                  `Last working day saved. Review or reassign ${result.affectedRows} existing allocations past that date.`)
                : lastDay ? t("最后工作日已保存，原有排期保留。", "Last working day saved. Existing allocations are kept.")
                  : t("离职日期已清除。", "Departure date cleared."));
            } finally { setSaving(false); }
          }}>
          <label>{personName(departurePerson)} · {t("最后工作日", "Last working day")}
            <input autoFocus type="date" name="lastDay" required={!departures?.[departurePerson]} defaultValue={departures?.[departurePerson]?.lastDay} />
          </label>
          <small className="resource-pool-departure-help">{t("最后工作日当天可排期。清空日期并保存可撤销离职标记。", "Work can be scheduled through the last working day. Clear the date and save to remove it.")}</small>
          <button className="button primary" disabled={saving} type="submit">{t("保存离职日期", "Save departure date")}</button>
          <button className="button" disabled={saving} type="button" onClick={() => setDeparturePerson(null)}>{t("取消", "Cancel")}</button>
        </form>}
        {extraKind && onManagePerson && <form className="resource-project-create" key={editingPerson ?? extraKind} onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name") ?? "").trim();
          const role = resourceRoles.find((item) => item === form.get("role"));
          if (!name || !role || saving) return;
          setSaving(true);
          setPoolMessage("");
          try {
            const kind = form.get("kind") === "manual" || form.get("kind") === "vacancy" ? form.get("kind") as "manual" | "vacancy" : extraKind;
            const result = await onManagePerson(editingPerson ? "update" : "add", {
              personId: editingPerson ?? undefined, person: { name, role, kind },
            });
            if (!result) return;
            syncPoolDraft(result.personId, result.resourcePlan);
            if (!result.resourcePlan.extraPeople?.[result.personId]?.archived) rememberPerson(result.personId);
            setExtraKind(null);
            setEditingPerson(null);
            setPoolMessage(result.resourcePlan.extraPeople?.[result.personId]?.archived
              ? t(`${name} 的资料已保存。`, `${name}'s details were saved.`)
              : t(`${name} 已保存，可用于项目排期。`, `${name} was saved and can be scheduled.`));
          } finally {
            setSaving(false);
          }
        }}>
          <label>{extraKind === "manual" ? t("人员姓名", "Person name") : t("岗位占位名称", "Position name")}
            <input name="name" autoFocus required maxLength={80} defaultValue={editingPerson ? active.extraPeople?.[editingPerson]?.name : ""} />
          </label>
          {editingPerson && <label>{t("资源类型", "Resource type")}<Select name="kind" defaultValue={extraKind}>
            <option value="manual">{kindLabel("manual")}</option>
            <option value="vacancy">{kindLabel("vacancy")}</option>
          </Select></label>}
          <label>{t("岗位", "Role")}<Select name="role" required defaultValue={editingPerson ? active.roles?.[editingPerson] ?? "" : ""}>

            <option value="" disabled>{t("选择岗位", "Choose role")}</option>
            {resourceRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
          </Select></label>
          <button className="button primary" type="submit" disabled={saving}>{editingPerson ? t("保存修改", "Save changes") : t("保存并加入", "Save and add")}</button>
          <button className="button" type="button" disabled={saving} onClick={() => { setExtraKind(null); setEditingPerson(null); }}>{t("取消", "Cancel")}</button>
        </form>}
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
        <fieldset className="resource-pool" disabled={!onSave || saving}>
          <legend className="sr-only">{t("资源成员", "Pool members")}</legend>
          <div className="resource-pool-row resource-pool-head" aria-hidden="true">
            <span>{t("人员", "Person")}</span>
            <span>{t("岗位", "Role")}</span>
            <span>{t("可投入比例", "Availability")}</span>
          </div>
          {filteredPoolMembers.length === 0 && <p role="status">{t("没有匹配的资源成员", "No matching pool members")}</p>}
          {filteredPoolMembers.map(({ id, name }) => {
            const availability = active.availability?.[id] ?? 100;
            const excluded = !!active.excludedMembers?.includes(id);
            const archived = excluded || !!active.extraPeople?.[id]?.archived;
            const canRemove = !!active.extraPeople?.[id] || excluded || !!active.roles?.[id] || active.availability?.[id] !== undefined;
            return <div className="resource-pool-row" key={id}>
              <span className="resource-pool-name" title={name}>{name}
                {active.extraPeople?.[id] && <small> · {kindLabel(active.extraPeople[id].kind)}
                  {active.extraPeople[id].archived && ` · ${t("已归档", "Archived")}`}
                </small>}
                {active.departures?.[id] && <small>{t("最后工作日", "Last working day")} {active.departures[id].lastDay}</small>}
                {excluded && <small> · {t("已移出资源池", "Outside the pool")}</small>}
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
              {(onDeparture || (onManagePerson && canRemove)) && <span className="resource-pool-actions">
                {onDeparture && active.extraPeople?.[id]?.kind !== "vacancy" && <button type="button" className="icon-button"
                  aria-label={t(`设置 ${name} 离职日期`, `Set departure date for ${name}`)} title={t("设置离职日期", "Set departure date")}
                  onClick={() => { setExtraKind(null); setEditingPerson(null); setDeparturePerson(id); }}><CalendarBlank size={16} aria-hidden /></button>}
                {onManagePerson && active.extraPeople?.[id] && <button type="button" className="icon-button" aria-label={t(`编辑 ${name}`, `Edit ${name}`)}
                  onClick={() => { setDeparturePerson(null); setEditingPerson(id); setExtraKind(active.extraPeople![id].kind); }} title={t("编辑", "Edit")}><PencilSimple size={16} aria-hidden /></button>}
                {onManagePerson && canRemove && <button type="button" className="icon-button" aria-label={archived ? t(`恢复 ${name}`, `Restore ${name}`) : t(`移除 ${name}`, `Remove ${name}`)}
                  title={archived ? t("恢复", "Restore") : t("移除", "Remove")} onClick={() => void changePoolPerson(id, archived)}>
                  {archived ? <ArrowCounterClockwise size={16} aria-hidden /> : <UserMinus size={16} aria-hidden />}
                </button>}
              </span>}
            </div>;
          })}
        </fieldset>
      </Modal>
    </section>
  );
}
