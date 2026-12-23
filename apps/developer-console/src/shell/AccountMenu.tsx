/**
 * The account at the foot of the sidebar: who is signed in, the theme (Light, Dark, System), the language,
 * `Show setup steps` and Sign out. `AccountMenu` is the button with its menu; `AccountChoices` is the same content
 * for the phone menu, where it stands open in the sheet.
 */
import { edition } from "#edition"
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"

import type { Session } from "../api.ts"
import { chooseTheme, onColorSchemeChange, readThemeChoice, type ThemeChoice } from "../color-scheme.ts"
import { setGuideHidden, useGuideStatus } from "../guide-store.ts"
import { htmlLang, LANGUAGE_NAMES, LANGUAGES, useI18n, useStrings, type Language } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import { followLink } from "../x/open.ts"
import { initialOf, movedIndex, NavIcon, usePopover, type NavMode } from "./sidebar.ts"
import { FRAME_STRINGS } from "./strings.ts"

const THEMES: readonly ThemeChoice[] = ["light", "dark", "system"]

/** Right and Left move like Down and Up: the choices stand side by side. */
const downUp = (key: string): string => (key === "ArrowRight" ? "ArrowDown" : key === "ArrowLeft" ? "ArrowUp" : key)

/** The name the account goes by here: the e-mail, else what the edition calls it (the local engine's address). */
export function accountName(session: Pick<Session, "email">, fallback: string): string {
  return session.email ?? edition.accountLabel ?? fallback
}

/** The stored theme choice, drawn again when anything changes it (this menu, the palette, another tab's reload). */
function useThemeChoice(): readonly [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice)
  useEffect(() => onColorSchemeChange(() => { setChoice(readThemeChoice()) }), [])
  return [choice, (next) => { chooseTheme(next); setChoice(next) }]
}

/**
 * The choices of the account. As a menu (`menu`), every control is a menu item: the arrow keys, Home and End move
 * through them and Tab leaves. In the phone sheet the theme and the language are radio groups with one tab stop each:
 * the arrows move inside the group and Enter or Space chooses, since a language closes the sheet.
 * `onDone` is called by a choice that closes the menu (a language, the setup steps, Sign out).
 */
export function AccountChoices({ session, menu, onSignOut, onDone }: {
  readonly session: Session
  readonly menu: boolean
  readonly onSignOut: () => void
  readonly onDone?: () => void
}) {
  const { t, language, setLanguage } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const [theme, setTheme] = useThemeChoice()
  // The row exists where the edition has its own setup steps, or once Home has published the state of the shared ones.
  const guide = useGuideStatus()
  const setup = edition.HomeSetup !== undefined || guide !== undefined
  const themeId = useId()
  const languageId = useId()
  const radio = menu ? "menuitemradio" : "radio"
  const item = menu ? "menuitem" : undefined
  const stop = menu ? -1 : 0
  const radioStop = (chosen: boolean) => (menu || !chosen ? -1 : 0)
  const onRadioKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (menu || event.metaKey || event.ctrlKey || event.altKey) return
    const all = [...event.currentTarget.querySelectorAll("button")]
    const next = movedIndex(downUp(event.key), all.indexOf(document.activeElement as HTMLButtonElement), all.length)
    if (next === undefined) return
    event.preventDefault()
    all[next]?.focus()
  }
  return (
    <>
      <div className="x-acct-who">
        {session.team_name !== undefined && <p>{session.team_name} · {t(`role.${session.role}`)}</p>}
        <p className="x-acct-mail">{accountName(session, s("account.local"))}</p>
      </div>
      <div className="x-pop-head" role="group" aria-labelledby={themeId}>
        <span className="x-pop-label" id={themeId}>{s("account.theme")}</span>
        <div className="x-choice" role={menu ? undefined : "radiogroup"} aria-labelledby={menu ? undefined : themeId} onKeyDown={onRadioKey}>
          {THEMES.map((each) => (
            <button key={each} type="button" role={radio} tabIndex={radioStop(theme === each)} aria-checked={theme === each} data-theme-choice={each} onClick={() => { setTheme(each) }}>
              {s(`account.theme.${each}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="x-pop-head" role="group" aria-labelledby={languageId}>
        <span className="x-pop-label" id={languageId}>{s("account.language")}</span>
        <div className="x-choice" role={menu ? undefined : "radiogroup"} aria-labelledby={menu ? undefined : languageId} onKeyDown={onRadioKey}>
          {LANGUAGES.map((each: Language) => (
            // The current language is passed on too: it takes back a choice whose messages are still being read.
            <button key={each} type="button" role={radio} tabIndex={radioStop(language === each)} aria-checked={language === each} lang={htmlLang(each)} onClick={() => { onDone?.(); setLanguage(each) }}>
              {LANGUAGE_NAMES[each]}
            </button>
          ))}
        </div>
      </div>
      {setup && (
        <button
          type="button" className="x-pop-row" role={item} tabIndex={stop} data-testid="show-setup"
          onClick={() => { onDone?.(); setGuideHidden(browserStorage(), false); followLink("/") }}
        >
          <span className="x-pop-row-text">{s("account.setup")}</span>
        </button>
      )}
      {edition.signOut && (
        <button type="button" className="x-pop-row" role={item} tabIndex={stop} onClick={() => { onDone?.(); onSignOut() }}>
          <span className="x-pop-row-text">{t("nav.signout")}</span>
        </button>
      )}
    </>
  )
}

export function AccountMenu({ session, mode, onSignOut }: { readonly session: Session; readonly mode: NavMode; readonly onSignOut: () => void }) {
  const s = useStrings(FRAME_STRINGS)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }
  const root = usePopover<HTMLDivElement>(open, close)
  const stops = (): HTMLElement[] => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])]
  // Opened: the focus starts on the theme in force.
  useEffect(() => { if (open) (list.current?.querySelector<HTMLElement>('[data-theme-choice][aria-checked="true"]') ?? stops()[0])?.focus() }, [open])
  useEffect(() => { setOpen(false) }, [mode])
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = stops()
    const next = movedIndex(downUp(event.key), all.indexOf(document.activeElement as HTMLElement), all.length)
    if (next === undefined) return
    event.preventDefault()
    all[next]?.focus()
  }
  const name = accountName(session, s("account.local"))
  return (
    <div ref={root} className="x-acct">
      <button
        ref={button} type="button" className="x-acct-button" data-short={s("short.account")} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-label={`${s("account.menu")}: ${name}`} title={name}
        onClick={() => { setOpen((now) => !now) }}
        onKeyDown={(event) => { if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !open) { event.preventDefault(); setOpen(true) } }}
      >
        <span className="x-swatch" data-outline="true" aria-hidden="true">{initialOf(name)}</span>
        <span className="x-acct-name">{name}</span>
        <NavIcon name="down" size={12} />
      </button>
      {open && (
        <div ref={list} id={id} className="x-pop x-acct-pop" role="menu" aria-label={s("account.menu")} onKeyDown={onMenuKey} data-testid="account-menu">
          <AccountChoices session={session} menu onSignOut={onSignOut} onDone={() => { close(true) }} />
        </div>
      )}
    </div>
  )
}
