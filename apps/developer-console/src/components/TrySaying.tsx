import { useI18n } from "../i18n.ts"
import { CopyButton } from "../ui.tsx"
import { TRY_EMPTY_FOLLOWUP, tryLines } from "./try-saying.ts"

/**
 * "Try saying": what to say to a connected AI tool, bilingual with a copy button per line. On an empty library only the
 * lines that work with nothing saved are shown, and the followup says what to ask once something is.
 */
export function TrySaying({ empty, canWrite = true }: { readonly empty: boolean; readonly canWrite?: boolean }) {
  const { t, language } = useI18n()
  const lines = tryLines({ empty, canWrite })
  if (lines.length === 0) return null
  return (
    <section className="try-saying" aria-label={t("try.title")}>
      <h3 className="try-title">{t("try.title")}</h3>
      <p className="muted small">{empty ? t("try.empty") : t("try.lead")}</p>
      <ul className="try-lines">
        {lines.map((line) => (
          <li key={line.en}>
            <q lang={language === "zh" ? "zh" : "en"}>{line[language]}</q>
            <CopyButton value={line[language]} label={t("try.copy")} />
          </li>
        ))}
      </ul>
      {empty && <p className="muted small">{TRY_EMPTY_FOLLOWUP[language]}</p>}
    </section>
  )
}
