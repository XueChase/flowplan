"use client";

import { ArrowSquareOut, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { useLocale } from "./i18n";
import { SettingGroup } from "./settings-ui";
import styles from "./holiday-calendar-settings.module.css";
import { useUserSettings } from "./settings/user-context";

export function HolidayCalendarSettings() {
  const { boot, mutate } = useUserSettings();
  const locale = useLocale();
  const t = (zh: string, en: string) => locale === "zh" || locale === "zh-Hant" ? zh : en;
  const calendars = boot.instance?.holidayCalendars ?? [];
  const currentYear = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" }).format());
  const [year, setYear] = useState(String(currentYear));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const canSync = boot.user.isAdmin && !boot.user.demo;
  const yearNumber = Number(year);
  const valid = Number.isInteger(yearNumber) && yearNumber >= 2007 && yearNumber <= 9998;
  return (
    <SettingGroup id="holiday-calendar" title={t("节假日同步", "Holiday calendar sync")}>
      <div className={styles.toolbar}>
        <div>
          <div className={styles.calendarName}>{t("中国大陆工作日历", "Mainland China work calendar")}</div>
          <p>{t("用于计算资源计划工时，按年保存。", "Used to calculate resource plan hours and saved by year.")}</p>
        </div>
        {canSync ? <form className={styles.sync} onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !valid) return;
          setBusy(true);
          setMessage(null);
          try {
            await mutate({ action: "admin.holidayCalendar.sync", year: yearNumber });
            setMessage({ text: t(`${yearNumber} 年已同步`, `Synced ${yearNumber}`), error: false });
          } catch {
            setMessage({ text: t(`暂未取得 ${yearNumber} 年完整日历`, `No complete calendar retrieved for ${yearNumber}`), error: true });
          } finally {
            setBusy(false);
          }
        }}>
          <div className={styles.controls}>
            <input type="number" min={2007} max={9998} step={1} required value={year}
              aria-label={t("要同步的年份", "Year to sync")} onChange={(event) => {
                setYear(event.target.value);
                setMessage(null);
              }} disabled={busy} />
            <button type="submit" className="button primary" disabled={busy || !valid}>{busy ? t("同步中…", "Syncing…") : t("同步日历", "Sync calendar")}</button>
          </div>
          <div role="status" className={message?.error ? styles.failure : styles.status}>
            {message && <>{message.error ? <WarningCircle size={15} /> : <CheckCircle size={15} />}{message.text}</>}
          </div>
        </form> : <small>{t("由实例管理员同步", "Synced by instance administrators")}</small>}
      </div>
      {calendars.length > 0 && <ul className={styles.archive} aria-label={t("已保存的日历", "Saved calendars")}>
        {calendars.map(({ year, days, syncedAt, papers }) => {
          const free = days.filter((day) => day.isOffDay).length;
          return <li key={year} className={styles.record}>
            <strong>{year}</strong>
            <span>{t(`${free} 天放假 · ${days.length - free} 天补班`, `${free} days off · ${days.length - free} make-up workdays`)}</span>
            {syncedAt ? <time dateTime={syncedAt}>{t(`已同步 ${new Date(syncedAt).toLocaleDateString(locale)}`, `Synced ${new Date(syncedAt).toLocaleDateString(locale)}`)}</time> : <span>{t("内置快照", "Bundled snapshot")}</span>}
            {papers[0] ? <a href={papers[0]} target="_blank" rel="noopener" aria-label={t(`查看 ${year} 年公告`, `View ${year} notice`)}>{t("查看公告", "View notice")}<ArrowSquareOut size={14} /></a> : <span />}
          </li>;
        })}
      </ul>}
    </SettingGroup>
  );
}
