import { useEffect, useId, useMemo, useRef, useState } from "react"

import { readTheme, toggleTheme } from "../color-scheme.ts"
import { guideStatus, setGuideHidden } from "../guide-store.ts"
import { LANGUAGE_SWITCH_SHOWN, useI18n } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import type { ROUTES, RoutePath } from "../routes.ts"
import { docsUrl } from "../ui.tsx"
import { filterPaletteItems, type PaletteItem } from "./palette.ts"

export function CommandPalette({ open, onClose, routes, current, go, apple, canToggleSidebar, onToggleSidebar }: {
  readonly open: boolean
  readonly onClose: () => void
  readonly routes: readonly (typeof ROUTES)[number][]
  readonly current: RoutePath
  readonly go: (path: RoutePath) => void
  readonly apple: boolean
  readonly canToggleSidebar: boolean
  readonly onToggleSidebar: () => void
}) {
  const { t, language, toggle: toggleLanguage } = useI18n()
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
    const pages: PaletteItem[] = routes.map((item) => ({
      id: `route:${item.path}`,
      group: t(item.group),
      label: t(item.label),
      meta: item.path === current ? t("cmd.current") : item.path,
      keywords: `${item.path} ${item.label}`,
      current: item.path === current,
      run: () => {
        onClose()
        if (item.path !== current) go(item.path)
      },
    }))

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
      ...(guideStatus() !== undefined ? [{
        id: "action:guide",
        group: actionsGroup,
        label: t("cmd.showGuide"),
        keywords: "get started checklist guide onboarding setup 开始使用 清单 引导",
        run: () => {
          setGuideHidden(browserStorage(), false)
          onClose()
          go("/")
        },
      }] : []),
      {
        id: "action:docs",
        group: actionsGroup,
        label: t("cmd.openDocs"),
        meta: "↗",
        keywords: "docs documentation api reference 文档",
        run: () => {
          onClose()
          window.open(docsUrl(language), "_blank", "noopener,noreferrer")
        },
      },
      ...(LANGUAGE_SWITCH_SHOWN ? [{
        id: "action:language",
        group: actionsGroup,
        label: t("nav.language"),
        keywords: "language english chinese locale 语言 中文",
        run: () => {
          toggleLanguage()
          onClose()
        },
      }] : []),
    ]
    return [...pages, ...actions]
  }, [routes, current, go, onClose, apple, canToggleSidebar, onToggleSidebar, t, language, toggleLanguage])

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
                  <span className="cmd-label">{item.label}</span>
                  {item.meta !== undefined && <span className="cmd-meta">{item.meta}</span>}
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
