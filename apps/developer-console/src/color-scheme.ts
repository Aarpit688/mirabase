export type ConsoleTheme = "dark" | "light"

export const THEME_STORAGE_KEY = "mirabase-console-theme"
export const THEME_CHANGE_EVENT = "mirabase-console-theme-change"

export function readTheme(): ConsoleTheme {
  if (typeof document !== "undefined") {
    const attr = document.documentElement?.dataset?.theme
    if (attr === "light" || attr === "dark") return attr
  }
  try {
    const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_STORAGE_KEY)
    return stored === "system" ? systemTheme() : stored === "light" ? "light" : "dark"
  } catch {
    return "dark"
  }
}

/** Draws a theme: the attribute the style sheet reads and the browser's bar colour. */
function paint(theme: ConsoleTheme): void {
  if (typeof document === "undefined") return
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta !== null) meta.setAttribute("content", theme === "light" ? "#f4f4f1" : "#111112")
}

function store(value: ThemeChoice): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(THEME_STORAGE_KEY, value)
  } catch {
    // Storage unavailable; keep theme for this session.
  }
}

function announce(): void {
  if (typeof window !== "undefined" && typeof Event === "function") window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
}

export function applyTheme(theme: ConsoleTheme): void {
  paint(theme)
  store(theme)
  announce()
}

/**
 * What the account menu offers: a theme, or the system's. `system` is stored as such and follows the system setting;
 * with nothing stored the console stays dark, as before.
 */
export type ThemeChoice = ConsoleTheme | "system"

function systemTheme(): ConsoleTheme {
  try {
    return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
  } catch {
    return "dark"
  }
}

/** The stored choice; `dark` when nothing is stored. */
export function readThemeChoice(): ThemeChoice {
  try {
    const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_STORAGE_KEY)
    return stored === "light" || stored === "system" ? stored : "dark"
  } catch {
    return "dark"
  }
}

/**
 * Applies a choice and stores it. `system` draws the system's theme now; call it again when the system setting
 * changes (`onColorSchemeChange`) while `readThemeChoice()` is `system`.
 */
export function chooseTheme(choice: ThemeChoice): void {
  if (choice !== "system") { applyTheme(choice); return }
  // Stored before the change is announced: a listener that reads the choice must find `system`, not the theme drawn.
  paint(systemTheme())
  store("system")
  announce()
}

/** The theme the system asks for now: what `system` draws. */
export function systemThemeNow(): ConsoleTheme {
  return systemTheme()
}

export function toggleTheme(): ConsoleTheme {
  const next: ConsoleTheme = readTheme() === "dark" ? "light" : "dark"
  applyTheme(next)
  return next
}

/**
 * 系统在浅色和深色之间切换，或用户手动切换控制台主题时调一次 `apply`。样式表里的变量会自己跟着换，
 * 但画在 canvas 上的东西只在读变量的那一刻取色，要自己再读一遍。返回取消监听的函数；没有 `matchMedia` 的环境里也能安全工作。
 */
export function onColorSchemeChange(
  apply: () => void,
  match: ((query: string) => Pick<MediaQueryList, "addEventListener" | "removeEventListener">) | undefined =
    typeof matchMedia === "function" ? matchMedia : undefined,
): () => void {
  const listener = (): void => { apply() }
  const cleanups: (() => void)[] = []

  if (match !== undefined) {
    try {
      const query = match("(prefers-color-scheme: dark)")
      query.addEventListener("change", listener)
      cleanups.push(() => { query.removeEventListener("change", listener) })
    } catch {
      // Unsupported media query environment.
    }
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(THEME_CHANGE_EVENT, listener)
    cleanups.push(() => { window.removeEventListener(THEME_CHANGE_EVENT, listener) })
  }

  return () => {
    for (const stop of cleanups) stop()
  }
}
