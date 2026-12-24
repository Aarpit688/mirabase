/** What the views of Activity share: the switch between them, and the words for a time. */
import { edition } from "#edition"
import { localeOf, useI18n, useStrings, type Language } from "../../i18n.ts"
import { setAddress } from "../../x/open.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { nearDay } from "./activity-model.ts"
import { ACTIVITY_VIEWS, type ActivityView } from "./address.ts"
import { ACTIVITY_STRINGS } from "./strings.ts"

/** Whether this edition has a processing queue to show. */
export const hasQueue = (): boolean => edition.processingQueue === true

/** The filters stay in the address, for the way back to the requests. */
export function ViewSwitch({ view }: { readonly view: ActivityView }) {
  const s = useStrings(ACTIVITY_STRINGS)
  const views = ACTIVITY_VIEWS.filter((one) => one !== "queue" || hasQueue())
  return <RadioGroup label={s("view")} options={views.map((id) => ({ id, label: s(`view.${id}`) }))} value={view} onChange={(next) => { setAddress({ view: next === "requests" ? undefined : next, open: undefined, tab: undefined }) }} />
}

/** `10:44:12`: the day stands in the heading above the rows. */
export const clockText = (at: string, language: Language): string =>
  new Date(at).toLocaleTimeString(localeOf(language), { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })

/** The date and the time to the second, for the inspector. */
export function momentText(at: string, language: Language): string {
  const date = new Date(at)
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" } as const
  return date.toLocaleString(localeOf(language), { ...year, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
}

/** `Today, Tue, Dec 22`, `Yesterday, …`, or the date alone. */
export function useDayLabel(): (at: string) => string {
  const s = useStrings(ACTIVITY_STRINGS)
  const { language } = useI18n()
  return (at) => {
    const date = new Date(at)
    const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" } as const
    const text = date.toLocaleDateString(localeOf(language), { ...year, weekday: "short", month: "short", day: "numeric" })
    const near = nearDay(at, Date.now())
    return near === undefined ? text : s(near, { date: text })
  }
}

/** The boxes that scroll the rows: the list's own, and the page's column around it, whichever is in use. */
function scrollers(box: HTMLElement | null): readonly Element[] {
  const found: Element[] = []
  for (let node: Element | null = box?.querySelector(".x-list-scroll") ?? box; node !== null; node = node.parentElement) found.push(node)
  return found
}
/** Within a few pixels of the top: new rows may be put in without moving what is being read. */
export const isAtTop = (box: HTMLElement | null): boolean => scrollers(box).every((node) => node.scrollTop < 8)
export const toTop = (box: HTMLElement | null): void => { for (const node of scrollers(box)) if (node.scrollTop > 0) node.scrollTop = 0 }
