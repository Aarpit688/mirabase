/**
 * Paper is white whatever the screen is: a page printed from the dark theme would come out in pale grey, since the
 * browser leaves the backgrounds away and keeps the light text. The light theme is drawn while the page is printed;
 * the person's choice is neither changed nor announced.
 */
export function printLight(): () => void {
  const root = document.documentElement
  let before: string | undefined
  const start = () => {
    if (root.dataset.theme === "light") return
    before = root.dataset.theme ?? ""
    root.dataset.theme = "light"
  }
  const end = () => {
    if (before === undefined) return
    if (before === "") delete root.dataset.theme
    else root.dataset.theme = before
    before = undefined
  }
  window.addEventListener("beforeprint", start)
  window.addEventListener("afterprint", end)
  return () => {
    end()
    window.removeEventListener("beforeprint", start)
    window.removeEventListener("afterprint", end)
  }
}
