export type ConsoleTheme = "dark" | "light"

export const THEME_STORAGE_KEY = "mirabase-console-theme"
export const THEME_CHANGE_EVENT = "mirabase-console-theme-change"

export function readTheme(): ConsoleTheme {
  if (typeof document !== "undefined") {
    const attr = document.documentElement?.dataset?.theme
    if (attr === "light" || attr === "dark") return attr
  }
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark"
  } catch {
    return "dark"
  }
}

export function applyTheme(theme: ConsoleTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta !== null) meta.setAttribute("content", theme === "light" ? "#f4f4f1" : "#111112")
  }
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage unavailable; keep theme for this session.
  }
  if (typeof window !== "undefined" && typeof Event === "function") {
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
  }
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
