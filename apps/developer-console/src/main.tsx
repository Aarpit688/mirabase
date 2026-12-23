import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { edition } from "#edition"
import { App } from "./App.tsx"
import { installCursorFeedback } from "./cursor-feedback.ts"
import { initialLanguage, languageReady, loadLanguage, type Language } from "./i18n.ts"
import { installPress } from "./press.ts"
import "./styles.css"
import "./modules/modules.css"
import "./observe/observe.css"
import "./x/x.css"
import "./shell/frame.css"
import "./shell/palette.css"
import "./shell/touch.css"
import "./cursor.css"

// The edition may send the page elsewhere first (the hosted console's old host name); then nothing is rendered.
if (edition.start()) {
  const root = document.getElementById("root")
  if (root === null) throw new Error("missing #root")
  installPress()
  installCursorFeedback()
  const language = initialLanguage()
  const render = (start: Language) => { createRoot(root).render(<StrictMode><App language={start} /></StrictMode>) }
  // English is in this script and is drawn at once. Chinese and Spanish are a file of their own (`locales/`): it is
  // asked for now and the first render waits for it, so the console never shows English first and then changes. A
  // file that cannot be read opens the console in English; the stored choice stays, for the next visit.
  if (languageReady(language)) render(language)
  else void loadLanguage(language).then((ready) => { render(ready ? language : "en") })
}
