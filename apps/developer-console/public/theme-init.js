// Applies the saved theme before the first paint. It is a file of its own, not an inline script, because the console's
// Content-Security-Policy allows script from its own origin only.
;(function () {
  try {
    var saved = localStorage.getItem("mirabase-console-theme")
    var system = saved === "system" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches
    var theme = saved === "light" || system ? "light" : "dark"
    document.documentElement.dataset.theme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute("content", theme === "light" ? "#f4f4f1" : "#111112")
  } catch (_) {}
})()
