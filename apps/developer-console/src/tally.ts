/**
 * 一个计数是不是总数。
 *
 * Space 没有文件数上限（只有每个 Space 10 GiB 的存储上限）。所以界面上的数要么是总数，要么明说“至少这么多”：
 * 总数来自服务端的汇总（处理进度）或已经读完的列表；列表还没读完时只能写成 `300+`，不能写成一个看着像总数的 300。
 */

import { localeOf, type Language } from "./i18n.ts"

export type Tally = { readonly n: number; readonly exact: boolean }

export const exactly = (n: number): Tally => ({ n, exact: true })
export const atLeast = (n: number): Tally => ({ n, exact: false })

/** 数完了就是总数，没数完就是下限。 */
export function tallyOf(n: number, complete: boolean): Tally {
  return complete ? exactly(n) : atLeast(n)
}

/** `1,234` or `300+`, grouped as the interface language writes numbers (`1.234` in Spanish). */
export function tallyText(tally: Tally, language: Language): string {
  return `${tally.n.toLocaleString(localeOf(language))}${tally.exact ? "" : "+"}`
}

export function addTallies(...tallies: readonly Tally[]): Tally {
  return { n: tallies.reduce((sum, tally) => sum + tally.n, 0), exact: tallies.every((tally) => tally.exact) }
}
