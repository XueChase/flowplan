"use client";
import { formatDateTime } from "@/lib/clock";
import { type ReactNode } from "react";
import { ArrowCircleUp, ArrowSquareOut, Gift } from "@phosphor-icons/react";
import { openWhatsNew } from "@/lib/update-notes-client";
import { GITHUB_URL, LICENSE_URL } from "@/lib/about";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../../i18n";
import { SettingGroup, SettingRow, StatusBadge } from "../../settings-ui";
import { useUserSettings } from "../user-context";
import { DiagnosticsCopy } from "../diagnostics-copy";

function External({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  const t = useT();
  return (
    <a className="about-link" href={href} target="_blank" rel="noopener" aria-label={label ? `${label} (${t("öffnet in neuem Tab", "opens in a new tab")})` : undefined}>
      <span>{children}</span>
      <ArrowSquareOut size={14} aria-hidden />
    </a>
  );
}

// "https://github.com/a/b" → "github.com/a/b"
const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export default function AboutSection() {
  const t = useT();
  const { boot } = useUserSettings();
  const about = boot.instance?.about;
  const source = about?.sourceUrl || GITHUB_URL;
  const channel = about?.channel === "beta" ? t("Beta", "Beta") : about?.channel === "release" ? t("Release", "Release") : "";
  return (
    <>
      <SettingGroup id="version" title={t("Version", "Version")}>
        <SettingRow
          label={t("Laufende Version", "Running version")}
          description={about?.builtAt ? t(`Gebaut am ${formatDateTime(new Date(about.builtAt), LOCALE_TAG)}`, `Built on ${formatDateTime(new Date(about.builtAt), LOCALE_TAG)}`) : undefined}
        >
          <span className="about-version">
            <strong>{about?.version ? `Aboard ${about.version}` : t("Version unbekannt", "Version unknown")}</strong>
            {channel && (
              <StatusBadge tone={about?.channel === "beta" ? "warn" : "ok"} title={about?.channel === "beta" ? t("Vorabversion (Docker-Tag :beta)", "Pre-release (Docker tag :beta)") : t("Veröffentlichte Version", "Published release")}>
                {channel}
              </StatusBadge>
            )}
            {about?.commit &&
              (about.commitUrl ? (
                <a href={about.commitUrl} target="_blank" rel="noopener" title={t(`Commit ${about.commit} auf GitHub ansehen`, `View commit ${about.commit} on GitHub`)}>
                  <code>{about.commit.slice(0, 7)}</code>
                </a>
              ) : (
                <code title={t(`Commit ${about.commit}`, `Commit ${about.commit}`)}>{about.commit.slice(0, 7)}</code>
              ))}
          </span>
        </SettingRow>
        {/* "Für Bug-Report kopieren" (#630): installation details in one line. */}
        <DiagnosticsCopy anchor="bug-report" backend={about?.diagnostics} />
        {/* "Was ist neu" (#223): the release notes bundled with this version. */}
        <SettingRow anchor="whats-new" label={t("Was ist neu", "What’s new")} description={t("Die Versionshinweise der letzten Versionen.", "The release notes of the latest versions.")}>
          <button type="button" className="button" onClick={openWhatsNew}>
            <Gift size={16} aria-hidden="true" />
            {t("Was ist neu anzeigen", "Show what’s new")}
          </button>
        </SettingRow>
        {about?.update && (
          <div className="callout about-update" role="status">
            <ArrowCircleUp size={18} aria-hidden />
            <span>{t(`Flowplan ${about.update.latest} ist verfügbar.`, `Flowplan ${about.update.latest} is available.`)}</span>
            <a href="#settings/instance/general">{t("Zur Instanz", "Go to the instance")}</a>
          </div>
        )}
      </SettingGroup>
      <SettingGroup id="licence" title={t("Lizenz & Quellcode", "Licence & source code")}>
        <SettingRow
          // A non-breaking hyphen: "AGPL-3.0" stays on one line on phones.
          label={t("Aboard basiert auf Flowplan und steht unter der GNU AGPL‑3.0", "Aboard is based on Flowplan and licensed under the GNU AGPL‑3.0")}
          description={t(
            "Du darfst Flowplan nutzen, verändern und weitergeben. Wer eine veränderte Fassung für andere betreibt, stellt ihnen deren Quellcode bereit.",
            "You may use, change and share Flowplan. Whoever runs a changed version for others offers them its source code.",
          )}
        >
          <External href={LICENSE_URL} label={t("Lizenztext", "Licence text")}>
            {t("Lizenztext", "Licence text")}
          </External>
        </SettingRow>
        <SettingRow
          anchor="source"
          label={t("Quellcode", "Source code")}
          description={about?.customSource ? t("Der Quellcode des Codes, der auf dieser Instanz läuft.", "The source of the code running on this instance.") : t("Der Quellcode von Flowplan auf GitHub.", "Flowplan’s source code on GitHub.")}
        >
          <External href={source} label={t("Quellcode", "Source code")}>
            <span className="about-url">{shortUrl(source)}</span>
          </External>
        </SettingRow>
        <p className="about-copyright">{t("© Yannic Schuller und Mitwirkende", "© Yannic Schuller and contributors")}</p>
      </SettingGroup>
    </>
  );
}
