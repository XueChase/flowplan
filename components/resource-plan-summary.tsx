"use client";

import { useMemo, useState } from "react";
import { CaretLeft, CaretRight, Check, Plus, X } from "@phosphor-icons/react";
import { annualResourcePlan, defaultResourceMix, monthlyAllocationKey, monthlyAllocations, resourcePlanMonth, resourceRoles, type ResourceMonthAllocation, type ResourcePlanSettings, type ResourceRole } from "@/lib/resource-plan";
import type { HolidayCalendarYear } from "@/lib/holiday-calendar-schema";
import type { Row, User } from "@/lib/types";
import { Avatar, Modal } from "./ui";
import { useLocale, useT } from "./i18n";

const resourcePersonDragType = "application/x-aboard-resource-person";

const roleNames = {
  pm: ["项目经理（PM）", "Project manager (PM)"],
  ba: ["业务分析（BA）", "Business analyst (BA)"],
  architecture: ["架构", "Architecture"],
  ui: ["UI 设计", "UI design"],
  development: ["开发", "Development"],
  qa: ["测试", "QA"],
} as const;

export function ResourcePlanSummary({ rows, allRows, holidayCalendars, year, onYear, members, settings, paged, onSave, onAllocate, onTimeline }: {
  rows: Row[];
  allRows: Row[];
  holidayCalendars?: HolidayCalendarYear[];
  year: number;
  onYear: (year: number) => void;
  members: Pick<User, "id" | "name">[];
  settings: ResourcePlanSettings;
  paged: boolean;
  onSave?: (settings: ResourcePlanSettings) => Promise<boolean>;
  onAllocate?: (allocation: ResourceMonthAllocation) => Promise<boolean>;
  onTimeline?: () => Promise<unknown> | void;
}) {
  const tr = useT();
  const locale = useLocale();
  const t = (zh: string, en: string) => locale === "zh" || locale === "zh-Hant" ? zh : tr(en, en);
  const [yearWindow, setYearWindow] = useState(year - 1);
  const [perspective, setPerspective] = useState<"people" | "projects">("projects");
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [dragPerson, setDragPerson] = useState<string | null>(null);
  const [entry, setEntry] = useState<(Omit<ResourceMonthAllocation, "hours"> & { hours: string }) | null>(null);
  const [allocationSaving, setAllocationSaving] = useState(false);
  const [projectDraft, setProjectDraft] = useState<string | null>(null);
  const [projectSaving, setProjectSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<ResourcePlanSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const active = draft ?? settings;
  const mix = active.mix ?? defaultResourceMix;
  const total = Object.values(mix).reduce((sum, value) => sum + value, 0);
  const roleLabel = (role: ResourceRole) => t(roleNames[role][0], roleNames[role][1]);
  const result = useMemo(() => annualResourcePlan(rows, year, settings.roles, holidayCalendars), [rows, year, settings.roles, holidayCalendars]);
  const hasHolidayCalendar = holidayCalendars?.some((calendar) => calendar.year === year);
  const savedMix = settings.mix ?? defaultResourceMix;
  const byName = new Map(members.map((member) => [member.id, member.name]));
  const resourceMembers = members.filter(({ id }) => settings.roles?.[id] || settings.availability?.[id] !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  const personName = (id: string) => byName.get(id) ?? t("未知成员", "Unknown member");
  const people = [...result.people].sort(([a], [b]) => personName(a).localeCompare(personName(b)));
  const projectNames = [...new Set([
    ...(settings.projects ?? []),
    ...allRows.map(({ cells }) => typeof cells.title === "string" ? cells.title.trim() : "").filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, locale));
  const projects = projectNames.map((name) => [name, result.projects.get(name)] as const);
  const directAllocations = useMemo(() => monthlyAllocations(allRows, year), [allRows, year]);
  const monthlyStarts = Array.from({ length: 12 }, (_, month) => resourcePlanMonth(year, month).start);
  const chooseCell = (project: string, month: number, person: string) => {
    if (allocationSaving || !onAllocate || !byName.has(person)) return;
    const target = { project, month, person, year };
    const stored = directAllocations.get(monthlyAllocationKey(project, person, monthlyStarts[month]));
    setEntry({ ...target, hours: typeof stored?.cells.hours === "number" ? String(stored.cells.hours) : "" });
    setSelectedPerson(null);
    setDragPerson(null);
  };
  const projectTotals = result.capacity.map((capacity, month) => {
    const hours = projects.reduce((sum, [, months]) => sum + (months?.[month].hours ?? 0), 0);
    const headcount = people.filter(([, months]) => months[month].hours > 0).length;
    return { hours, headcount, fte: hours / capacity };
  });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const fmt = (value: number) => number.format(value);
  const firstYear = Math.min(year, Math.max(year - 2, yearWindow));
  const selectYear = (nextYear: number) => {
    setYearWindow(Math.min(nextYear, Math.max(nextYear - 2, firstYear)));
    setEntry(null);
    setSelectedPerson(null);
    onYear(nextYear);
  };
  const monthFormat = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });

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
          <div className="resource-plan-avatars" role="group" aria-label={t("已配置的资源池成员", "Configured pool members")}>
            {resourceMembers.map(({ id, name }) => {
              const role = settings.roles?.[id];
              const caption = [name, role && roleLabel(role), `${settings.availability?.[id] ?? 100}%`].filter(Boolean).join(" · ");
              return onAllocate
                ? <button key={id} type="button" title={caption} draggable
                    aria-label={t(`选择 ${name}`, `Select ${name}`)}
                    aria-pressed={selectedPerson === id}
                    onClick={() => {
                      if (allocationSaving) return;
                      setEntry(null);
                      setPerspective("projects");
                      setSelectedPerson(selectedPerson === id ? null : id);
                    }}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(resourcePersonDragType, id);
                      event.dataTransfer.effectAllowed = "copy";
                      setDragPerson(id);
                      setPerspective("projects");
                    }}
                    onDragEnd={() => setDragPerson(null)}>
                    <Avatar name={name} userId={id} small />
                  </button>
                : <span key={id} title={caption}><Avatar name={name} userId={id} small /></span>;
            })}
          </div>
        )}
        <div className="resource-plan-controls">
          {onSave && perspective === "projects" && <button className="button" type="button" onClick={() => setProjectDraft("")}>
            <Plus size={15} aria-hidden="true" />{t("新建项目", "New project")}
          </button>}
          {onTimeline && <button className="button" type="button" onClick={() => void onTimeline()}>{t("排期时间轴", "Schedule")}</button>}
          <button className="button" type="button" onClick={() => setSettingsOpen(true)}>{t("资源池", "Resource pool")}</button>
          <div role="group" aria-label={t("统计视角", "Summary perspective")}>
            <button className="button" type="button" aria-pressed={perspective === "people"} onClick={() => setPerspective("people")}>{t("人员视角", "People")}</button>
            <button className="button" type="button" aria-pressed={perspective === "projects"} onClick={() => setPerspective("projects")}>{t("项目视角", "Projects")}</button>
          </div>
        </div>
      </div>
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
      {paged ? <p role="status">{t("该表已启用分页，年度统计需要完整记录。", "Annual totals require all records. This database uses paged rows.")}</p> : (
        <div className="resource-plan-scroll" tabIndex={0} role="region" aria-label={t("月度统计表", "Monthly totals")}>
          <table>
            <thead>
              <tr>
                <th scope="col">{perspective === "people" ? t("人员", "Person") : t("项目", "Project")}</th>
                {result.capacity.map((capacity, month) => <th key={month} scope="col" title={`${fmt(capacity)} h`}>{monthFormat.format(new Date(Date.UTC(2020, month, 1)))}</th>)}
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
                const personMonths = months?.reduce((sum, month, i) => sum + month.hours / result.capacity[i], 0) ?? 0;
                return <tr key={project}>
                  <th scope="row">{project}</th>
                  {result.capacity.map((capacity, month) => {
                    const point = months?.[month];
                    const hours = point?.hours ?? 0;
                    const roleHours = point?.roleHours ?? new Map<ResourceRole, number>();
                    const cellEntry = entry?.project === project && entry.month === month && entry.year === year ? entry : null;
                    const monthName = monthFormat.format(new Date(Date.UTC(2020, month, 1)));
                    const differences = hours ? resourceRoles.filter((role) => {
                      const actual = (roleHours.get(role) ?? 0) / hours * 100;
                      return (savedMix[role] > 0 && actual === 0) || Math.abs(actual - savedMix[role]) > 1;
                    }) : [];
                    const unknown = hours - [...roleHours.values()].reduce((sum, value) => sum + value, 0) > 0.001;
                    const warning = unknown || differences.length > 0;
                    return <td key={month} className="resource-project-month" data-droppable={!!dragPerson || undefined}
                      data-tone={hours ? warning ? "warn" : "ok" : undefined}
                      onDragOver={(event) => {
                        if (!onAllocate || allocationSaving || !event.dataTransfer.types.includes(resourcePersonDragType)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(event) => {
                        if (!onAllocate || !event.dataTransfer.types.includes(resourcePersonDragType)) return;
                        event.preventDefault();
                        chooseCell(project, month, event.dataTransfer.getData(resourcePersonDragType));
                      }}>
                      {hours ? <><strong>{fmt(hours / capacity)} FTE</strong><small>{point?.people.size} {t("人", "people")} · {fmt(hours)} h</small>
                        {warning && <details><summary>{t("配比偏差", "Role variance")}</summary>
                          {unknown && <small>{t("有人员未设置岗位", "Some people have no role")}</small>}
                          {differences.map((role) => <small key={role}>{roleLabel(role)} {fmt((roleHours.get(role) ?? 0) / hours * 100)}% / {savedMix[role]}%</small>)}
                        </details>}
                      </> : !selectedPerson && !cellEntry && "—"}
                      {selectedPerson && onAllocate && <button type="button" className="resource-project-slot"
                        aria-label={t(`安排到 ${project} ${monthName}`, `Allocate to ${project}, ${monthName}`)}
                        onClick={() => chooseCell(project, month, selectedPerson)}><Plus size={14} aria-hidden="true" /></button>}
                      {point?.people.size ? <div className="resource-project-people">
                        {[...point.people].map((person) => {
                          const allocation = directAllocations.get(monthlyAllocationKey(project, person, monthlyStarts[month]));
                          const name = personName(person);
                          return onAllocate && allocation && byName.has(person)
                            ? <button key={person} type="button" title={`${name} · ${allocation.cells.hours} h`} className="resource-project-slot resource-project-member"
                                aria-label={t(`调整 ${name} 的工时`, `Edit hours for ${name}`)}
                                onClick={() => chooseCell(project, month, person)}>
                                <Avatar name={name} userId={person} small />
                                {typeof allocation.cells.hours === "number" && <span>{fmt(allocation.cells.hours)} h</span>}
                              </button>
                            : <Avatar key={person} name={name} userId={person} small />;
                        })}
                      </div> : null}
                      {cellEntry && onAllocate && <form className="resource-project-hours" onSubmit={async (event) => {
                        event.preventDefault();
                        const value = Number(cellEntry.hours);
                        if (allocationSaving || !Number.isFinite(value) || value <= 0) return;
                        setAllocationSaving(true);
                        try {
                          if (await onAllocate({ ...cellEntry, hours: value })) setEntry(null);
                        } finally {
                          setAllocationSaving(false);
                        }
                      }}>
                        <label>{personName(cellEntry.person)}
                          <input type="number" autoFocus required min="0.01" step="0.01" placeholder={t("小时", "Hours")}
                            aria-label={t("本月工时", "Hours this month")} value={cellEntry.hours} disabled={allocationSaving}
                            onChange={(event) => setEntry({ ...cellEntry, hours: event.target.value })} />
                        </label>
                        <div>
                          <button type="submit" className="resource-project-slot" aria-label={t("保存工时", "Save hours")} disabled={allocationSaving}><Check size={15} /></button>
                          <button type="button" className="resource-project-slot" aria-label={t("取消", "Cancel")} disabled={allocationSaving} onClick={() => setEntry(null)}><X size={15} /></button>
                        </div>
                      </form>}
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
                {projectTotals.map(({ hours, headcount, fte }, month) => <td key={month}>
                  {hours ? <><strong>{fmt(fte)} FTE</strong><small>{headcount} {t("人", "people")} · {fmt(hours)} h</small></> : "—"}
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
      {perspective === "projects" && <p>{t("1 FTE 等于当月一人全职容量。岗位配比偏差超过 1 个百分点、缺少目标岗位或人员未设岗位时以橙色提示。", "1 FTE is one person's full monthly capacity. Amber marks role deviations over 1 percentage point, missing target roles or unassigned roles.")}</p>}
      <Modal open={settingsOpen} sheet title={t("资源池", "Resource pool")} onClose={() => {
        if (!saving) {
          setDraft(null);
          setSettingsOpen(false);
        }
      }}>
        <fieldset className="resource-pool" disabled={!onSave || saving}>
          <legend>{t("工作区成员", "Workspace members")} · {members.length}</legend>
          <div className="resource-pool-row resource-pool-head" aria-hidden="true">
            <span>{t("人员", "Person")}</span>
            <span>{t("岗位", "Role")}</span>
            <span>{t("可投入比例", "Availability")}</span>
          </div>
          {[...members].sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) => {
            const availability = active.availability?.[id] ?? 100;
            return <div className="resource-pool-row" key={id}>
              <span className="resource-pool-name" title={name}>{name}</span>
              <select aria-label={t(`${name} 的岗位`, `Role for ${name}`)} value={active.roles?.[id] ?? ""} onChange={(event) => {
                const roles = { ...active.roles };
                const next = resourceRoles.find((role) => role === event.target.value);
                if (next) roles[id] = next;
                else delete roles[id];
                setDraft({ ...active, roles });
              }}>
                <option value="">{t("未设置", "Not set")}</option>
                {resourceRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
              </select>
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
          <button type="button" className="button primary" disabled={saving || !draft} onClick={async () => {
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
          <button type="button" className="button" disabled={saving} onClick={() => { setDraft(null); setSettingsOpen(false); }}>{t("取消", "Cancel")}</button>
        </div>}
      </Modal>
    </section>
  );
}
