"use client";
// Feedback entries for the phone's “More” sheet and the command palette.
import { Bug, ChatsCircle, Lightbulb, type Icon } from "@phosphor-icons/react";
import { bugReportUrl, DISCORD_URL, feedbackFormUrl, ideaUrl, type FeedbackContext, type FeedbackView } from "@/lib/feedback";
import { useT } from "./i18n";
import { showNotice } from "./ui";

type T = (de: string, en: string) => string;
export type FeedbackEntry = {
  id: "bug" | "idea" | "discord";
  label: string;
  // Words the command palette finds it by.
  keywords: string;
  icon: Icon;
  // An address (`external`: another site, opened in a new tab), or – for a
  // form this person may not fill in – a message instead.
  href?: string;
  external?: boolean;
  onSelect?: () => void;
};

// The Feedback entries for what the instance chose. `context` is read when
// the entries are built (at opening), so the kind of page is current.
export function feedbackEntries(view: FeedbackView | undefined, context: () => FeedbackContext, t: T): FeedbackEntry[] {
  const target = view ?? { target: "github" as const };
  if (target.target === "off") return [];
  const bug = { id: "bug" as const, label: t("Fehler melden", "Report a bug"), keywords: t("feedback bug fehler problem melden issue", "feedback bug fehler problem report issue"), icon: Bug };
  const idea = {
    id: "idea" as const,
    label: t("Idee vorschlagen", "Suggest an idea"),
    keywords: t("feedback idee vorschlag wunsch funktion feature", "feedback idee idea suggestion wish feature request"),
    icon: Lightbulb,
  };
  if (target.target === "form") {
    const token = target.token;
    if (!token) {
      const refuse = () =>
        showNotice(
          t(
            "Das Feedback-Formular dieser Instanz ist für dich nicht freigegeben. Wende dich an die Administration.",
            "This instance’s feedback form is not shared with you. Please contact the administration.",
          ),
        );
      return [
        { ...bug, onSelect: refuse },
        { ...idea, onSelect: refuse },
      ];
    }
    const c = context();
    return [
      { ...bug, href: feedbackFormUrl(token, "bug", c) },
      { ...idea, href: feedbackFormUrl(token, "idea", c) },
    ];
  }
  const c = context();
  return [
    { ...bug, href: bugReportUrl(c), external: true },
    { ...idea, href: ideaUrl(c), external: true },
    {
      id: "discord",
      label: t("Im Discord fragen", "Ask in Discord"),
      keywords: t("feedback discord community frage hilfe chat", "feedback discord community question help chat"),
      icon: ChatsCircle,
      href: DISCORD_URL,
      external: true,
    },
  ];
}

// What a palette command or a button does with an entry.
export function openFeedbackEntry(entry: FeedbackEntry) {
  if (entry.onSelect) return entry.onSelect();
  if (!entry.href) return;
  if (entry.external) window.open(entry.href, "_blank", "noopener");
  else location.href = entry.href;
}

const linkProps = (entry: FeedbackEntry) => (entry.external ? { target: "_blank", rel: "noopener" } : {});

// The Feedback part of the phone's "Mehr" sheet, below the places.
export function FeedbackSheetPart({ entries, onChosen }: { entries: FeedbackEntry[]; onChosen: () => void }) {
  const t = useT();
  if (!entries.length) return null;
  return (
    <section className="sidebar-more-account sidebar-more-feedback" aria-label={t("Feedback", "Feedback")}>
      <h3 className="sidebar-more-heading">{t("Feedback", "Feedback")}</h3>
      <ul className="sidebar-more-account-list">
        {entries.map((entry) => (
          <li key={entry.id}>
            {entry.href ? (
              <a href={entry.href} data-feedback={entry.id} {...linkProps(entry)} onClick={onChosen}>
                <entry.icon size={22} aria-hidden />
                <span>{entry.label}</span>
              </a>
            ) : (
              <button
                type="button"
                data-feedback={entry.id}
                onClick={() => {
                  onChosen();
                  entry.onSelect?.();
                }}
              >
                <entry.icon size={22} aria-hidden />
                <span>{entry.label}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
