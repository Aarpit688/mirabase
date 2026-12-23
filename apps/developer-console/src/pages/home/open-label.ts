/**
 * What a link to another page is called on Home: `Open` and the page's own name, the one the sidebar writes, so a
 * link never promises a page by a name the console does not use (`Open API keys`, `Open Request logs`).
 */
import { useCallback } from "react"

import { edition } from "#edition"
import { useI18n, useStrings } from "../../i18n.ts"
import { placePath, routeEntry, routeOf, type Place } from "../../routes.ts"
import { HOME_STRINGS } from "./strings.ts"

export function useOpenLabel(): (place: Place | "reviews") => string {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  return useCallback((place) => {
    const path = place === "reviews" ? "/reviews" as const : routeOf(placePath(place))
    const page = t(edition.navLabels?.[path] ?? routeEntry(path).label)
    // Chinese sets a space between its own characters and a Latin word, and none between two of its own.
    return s("home.open", { page: language === "zh" && /^[\u0021-\u007e]/u.test(page) ? ` ${page}` : page })
  }, [t, s, language])
}
