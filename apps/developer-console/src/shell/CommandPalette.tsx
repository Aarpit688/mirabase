import { useEffect, useId, useMemo, useRef, useState } from "react"

import { readTheme, toggleTheme } from "../color-scheme.ts"
import { edition } from "#edition"
import { guideStatus, setGuideHidden } from "../guide-store.ts"
import { htmlLang, LANGUAGE_NAMES, LANGUAGES, translator, useI18n, type Language } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import type { ROUTES, RoutePath } from "../routes.ts"
import { docsUrl, siteUrl } from "../ui.tsx"
import { showSetupChecklist } from "../modules/checklist/Checklist.tsx"
import { filterPaletteItems, type PaletteItem } from "./palette.ts"

/** Other names a language is searched by, besides its own name (the label). */
const LANGUAGE_KEYWORDS: Readonly<Record<Language, string>> = {
  en: "en english inglés 英文 英语",
  zh: "zh chinese chino 中文 汉语",
  es: "es spanish español espanol 西班牙语",
}

export function CommandPalette({ open, onClose, routes, current, go, apple, canToggleSidebar, onToggleSidebar }: {
  readonly open: boolean
  readonly onClose: () => void
  readonly routes: readonly (typeof ROUTES)[number][]
  readonly current: RoutePath | undefined
  readonly go: (path: RoutePath) => void
  readonly apple: boolean
  readonly canToggleSidebar: boolean
  readonly onToggleSidebar: () => void
}) {
  const { t, language, setLanguage } = useI18n()
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const listId = useId()

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setQuery("")
      setActiveIndex(0)
      requestAnimationFrame(() => { inputRef.current?.focus() })
    } else if (returnFocus.current !== null) {
      const target = returnFocus.current
      returnFocus.current = null
      target.focus()
    }
  }, [open])

  const items = useMemo<readonly PaletteItem[]>(() => {
    // Rows match the label in this language and in English, and synonyms (`routes.ts`); never message keys or paths.
    const english = translator("en")
    const pages: PaletteItem[] = routes.map((item) => {
      const label = edition.navLabels?.[item.path] ?? item.label
      return {
      id: `route:${item.path}`,
      group: t(item.group),
      label: t(label),
      meta: t(edition.purposes?.[item.path] ?? item.purpose),
      keywords: `${english(label)} ${item.keywords}`,
      current: item.path === current,
      run: () => {
        onClose()
        if (item.path !== current) go(item.path)
      },
    }
    })
    const open = (url: string) => () => {
      onClose()
      window.open(url, "_blank", "noopener,noreferrer")
    }

    const actionsGroup = t("cmd.actions")
    const isDark = readTheme() === "dark"
    const actions: PaletteItem[] = [
      {
        id: "action:theme",
        group: actionsGroup,
        label: isDark ? t("nav.themeLight") : t("nav.themeDark"),
        keywords: "theme dark light mode appearance 主题 深色 浅色",
        run: () => {
          toggleTheme()
          onClose()
        },
      },
      ...(canToggleSidebar ? [{
        id: "action:sidebar",
        group: actionsGroup,
        label: t("cmd.toggleSidebar"),
        meta: apple ? "⌘\\" : "Ctrl+\\",
        keywords: "sidebar navigation collapse expand 侧栏 导航",
        run: () => {
          onToggleSidebar()
          onClose()
        },
      }] : []),
      { id: "action:docs", group: actionsGroup, label: t("cmd.openDocs"), meta: "↗", keywords: "docs documentation api reference help 文档 帮助", run: open(docsUrl(language)) },
      { id: "action:glossary", group: actionsGroup, label: t("cmd.glossary"), meta: "↗", keywords: "glossary terms definitions words 术语 定义", run: open(docsUrl(language, "/glossary")) },
      { id: "action:support", group: actionsGroup, label: t("cmd.support"), meta: "↗", keywords: "support contact help email 支持 联系 帮助", run: open(docsUrl(language, "/contact")) },
      { id: "action:website", group: actionsGroup, label: t("site.website"), meta: "↗", keywords: "website home mirabase.io 官网", run: open(siteUrl(language)) },
      // Brings back the Overview's get-started checklist after "Hide checklist": in an edition that draws one, or once the
      // Overview has published a guide for this person. Both ways of hiding it are undone.
      ...(edition.Onboarding !== undefined || guideStatus() !== undefined ? [{
        id: "action:checklist",
        group: actionsGroup,
        label: t("onboard.showChecklist"),
        keywords: "setup checklist get started guide onboarding 上手 开始使用 清单 引导",
        run: () => {
          setGuideHidden(browserStorage(), false)
          showSetupChecklist()
          onClose()
          if (current !== "/") go("/")
        },
      }] : []),
      // One row per language, named in its own language; found by "language", "idioma" or "语言" in any of them.
      ...LANGUAGES.map((each): PaletteItem => ({
        id: `action:language:${each}`,
        group: actionsGroup,
        label: LANGUAGE_NAMES[each],
        lang: htmlLang(each),
        meta: t("nav.languageMenu"),
        keywords: `language idioma locale 语言 ${LANGUAGE_KEYWORDS[each]}`,
        current: each === language,
        run: () => {
          setLanguage(each)
          onClose()
        },
      })),
    ]
    return [...pages, ...actions]
  }, [routes, current, go, onClose, apple, canToggleSidebar, onToggleSidebar, t, language, setLanguage])

  const filtered = useMemo(() => filterPaletteItems(items, query), [items, query])
  const safeIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1)

  if (!open) return null

  return (
    <div
      className="cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("cmd.open")}
      data-command-palette
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="cmd-panel">
        <div className="cmd-head">
          <input
            ref={inputRef}
            type="search"
            className="cmd-input"
            placeholder={t("cmd.placeholder")}
            value={query}
            aria-label={t("cmd.open")}
            aria-controls={listId}
            aria-activedescendant={filtered[safeIndex] !== undefined ? `${listId}-${String(safeIndex)}` : undefined}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                onClose()
              } else if (event.key === "ArrowDown" && filtered.length > 0) {
                event.preventDefault()
                setActiveIndex((index) => (index + 1) % filtered.length)
              } else if (event.key === "ArrowUp" && filtered.length > 0) {
                event.preventDefault()
                setActiveIndex((index) => (index - 1 + filtered.length) % filtered.length)
              } else if (event.key === "Enter" && filtered[safeIndex] !== undefined) {
                event.preventDefault()
                filtered[safeIndex].run()
              }
            }}
          />
          <button type="button" className="cmd-esc" onClick={onClose} aria-label={t("common.close")}>ESC</button>
        </div>

        <ul id={listId} role="listbox" className="cmd-list">
          {filtered.length === 0 ? (
            <li className="cmd-empty">{t("cmd.empty")}</li>
          ) : (
            filtered.map((item, index) => (
              <li
                key={item.id}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={index === safeIndex}
                className="cmd-row"
                onMouseEnter={() => { setActiveIndex(index) }}
              >
                <button
                  type="button"
                  className="cmd-item"
                  data-active={index === safeIndex ? "true" : undefined}
                  onClick={item.run}
                >
                  <span className="cmd-group">/ {item.group}</span>
                  <span className="cmd-text">
                    <span className="cmd-label" lang={item.lang}>{item.label}</span>
                    {item.meta !== undefined && <span className="cmd-meta">{item.meta}</span>}
                  </span>
                  {item.current === true && <span className="cmd-current">{t("cmd.current")}</span>}
                </button>
              </li>
            ))
          )}
        </ul>

        <div className="cmd-foot">
          <span>{t("cmd.hint")}</span>
        </div>
      </div>
    </div>
  )
}
