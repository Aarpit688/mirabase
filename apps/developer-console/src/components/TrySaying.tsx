import { useI18n } from "../i18n.ts"
import { CopyButton } from "../ui.tsx"
import { TRY_EMPTY_FOLLOWUP, tryLines, tryText } from "./try-saying.ts"

/**
 * "Try saying": what to say to a connected AI tool, in the interface language with a copy button per line. On an empty library only the
 * lines that work with nothing saved are shown, and the followup says what to ask once something is.
 */
export function TrySaying({ empty, canWrite = true }: { readonly empty: boolean; readonly canWrite?: boolean }) {
  const { t, language } = useI18n()
  const lines = tryLines({ empty, canWrite })
  const followup = tryText(TRY_EMPTY_FOLLOWUP, language)
  if (lines.length === 0) return null
  return (
    <section className="try-saying" aria-label={t("try.title")}>
      <h3 className="try-title">{t("try.title")}</h3>
      <p className="muted small">{empty ? t("try.empty") : t("try.lead")}</p>
      <ul className="try-lines">
        {lines.map((line) => {
          const { text, lang } = tryText(line, language)
          return (
            <li key={line.en}>
              <q lang={lang}>{text}</q>
              <CopyButton value={text} label={t("try.copy")} />
            </li>
          )
        })}
      </ul>
      {empty && <p className="muted small" lang={followup.lang}>{followup.text}</p>}
    </section>
  )
}
