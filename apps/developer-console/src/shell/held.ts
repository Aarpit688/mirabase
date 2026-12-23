/**
 * Held decisions. Confirm, Reject and Correct of a memory cannot be taken back on the server, so the console marks
 * the row at once and sends the call a moment later: after 8 s, when the next decision is made, when the person moves
 * to another page or Space or signs out, and when the tab goes away (`pagehide`, with `keepalive`). Until then
 * `undoHeld` cancels it and nothing was sent. One call is held at a time; a batch is one call. No notice is shown for
 * a held call: the row says it (`useSettled`) and carries the Undo, and the frame says it to a screen reader
 * (`onDecision`).
 *
 * Once nothing is held or on its way, `onSettled` tells what was sent and what failed, so the lists and counts are
 * read again once, not once per decision.
 */
import { useSyncExternalStore } from "react"

import type { Held } from "../x/types.ts"
import { notify } from "./notice-store.ts"

export type { Held } from "../x/types.ts"

export const HELD_MS = 8000

let waiting: { readonly held: Held; readonly timer: ReturnType<typeof setTimeout> } | undefined
const sending = new Set<Promise<void>>()
const listeners = new Set<() => void>()
let ids: ReadonlySet<string> = new Set()
let watching = false
let place = ""

/**
 * What a row shows of a decision made on this page: still `held` (Undo), `sent`, or `failed` (the record is as before).
 * `newText` is the text of a correction.
 */
export type Settled = { readonly verb: string | undefined; readonly state: "held" | "sent" | "failed"; readonly newText?: string }
let settled: ReadonlyMap<string, Settled> = new Map()
/** Counts the moves to another page or Space: a call held before the move marks no row after it. */
let era = 0
const eras = new WeakMap<Held, number>()

/** A decision that reached the server, or that the server (or the network) refused. */
export type SettledCall = { readonly ids: readonly string[]; readonly verb: string | undefined; readonly state: "sent" | "failed" }
let finished: readonly SettledCall[] = []
/** Counts the sign-outs: a call still on its way then answers nobody. */
let person = 0
const settleListeners = new Set<(calls: readonly SettledCall[]) => void>()
const decisionListeners = new Set<(held: Held, state: "held" | "undone") => void>()

function settle(held: Held, state: Settled["state"] | undefined): void {
  if (eras.get(held) !== era) return
  const next = new Map(settled)
  for (const id of idsOf(held)) {
    if (state === undefined) next.delete(id)
    else next.set(id, { verb: held.verb, state, ...(held.newText === undefined ? {} : { newText: held.newText }) })
  }
  settled = next
}

function tell(): void {
  ids = new Set(waiting === undefined ? [] : idsOf(waiting.held))
  for (const listener of listeners) listener()
}

/** The record ids a held call settles: `ids`, or the part of `id` after its kind. */
function idsOf(held: Held): readonly string[] {
  return held.ids ?? [held.id.slice(held.id.indexOf(":") + 1)]
}

/** Tells the calls that ended, once nothing is held or on its way: a run of decisions is one reading again. */
function report(): void {
  if (finished.length === 0 || waiting !== undefined || sending.size > 0) return
  const calls = finished
  finished = []
  for (const listener of [...settleListeners]) listener(calls)
}

function send(held: Held, keepalive: boolean): Promise<void> {
  const mine = person
  const end = (state: SettledCall["state"]) => {
    if (mine !== person) return
    settle(held, state)
    finished = [...finished, { ids: idsOf(held), verb: held.verb, state }]
    tell()
  }
  const call = Promise.resolve()
    .then(() => held.send(keepalive ? { keepalive: true } : undefined))
    .then(() => { end("sent") }, (error: unknown) => {
      end("failed")
      if (mine !== person) return
      if (held.failed !== undefined) held.failed(error)
      else notify({ tone: "bad", text: error instanceof Error && error.message !== "" ? `${held.label}: ${error.message}` : held.label })
    })
    .finally(() => { if (sending.delete(call)) report() })
  sending.add(call)
  return call
}

function take(): Held | undefined {
  if (waiting === undefined) return undefined
  const { held, timer } = waiting
  clearTimeout(timer)
  waiting = undefined
  tell()
  return held
}

/** Where the person is: the page and the Space. A move to another one sends what is held. */
function placeNow(): string {
  return typeof location === "undefined" ? "" : `${location.pathname}?${new URLSearchParams(location.search).get("space") ?? ""}`
}

function watch(): void {
  if (watching || typeof addEventListener !== "function") return
  watching = true
  place = placeNow()
  addEventListener("pagehide", () => {
    const held = take()
    if (held !== undefined) void send(held, true)
  })
  addEventListener("popstate", () => {
    const now = placeNow()
    if (now === place) return
    place = now
    // Another page or Space: what was held is sent, and the rows that showed it are gone.
    void flushHeld()
    era += 1
    settled = new Map()
    tell()
  })
}

/** Holds a call. The one held before it is sent now. */
export function hold(held: Held): void {
  watch()
  place = placeNow()
  const before = take()
  if (before !== undefined) void send(before, false)
  const timer = setTimeout(() => {
    if (waiting?.held !== held) return
    take()
    void send(held, false)
  }, HELD_MS)
  waiting = { held, timer }
  eras.set(held, era)
  settle(held, "held")
  tell()
  for (const listener of [...decisionListeners]) listener(held, "held")
}

/** Takes a held call back. True when it was not sent yet: nothing reached the server. */
export function undoHeld(id: string): boolean {
  if (waiting === undefined || (waiting.held.id !== id && !idsOf(waiting.held).includes(id))) return false
  const held = take()
  if (held === undefined) return false
  settle(held, undefined)
  tell()
  for (const listener of [...decisionListeners]) listener(held, "undone")
  // Decisions sent before this one was made waited for it: their lists can be read again now.
  report()
  return true
}

/** Sends what is held now and waits for every call on its way. */
export async function flushHeld(): Promise<void> {
  const held = take()
  if (held !== undefined) void send(held, false)
  await Promise.allSettled([...sending])
}

/**
 * Sign-out or another account: nothing of the last one stays. Send what is held first (`flushHeld`); a call still
 * held here is dropped, never sent with the next person's session.
 */
export function resetHeld(): void {
  if (waiting !== undefined) clearTimeout(waiting.timer)
  waiting = undefined
  era += 1
  person += 1
  settled = new Map()
  finished = []
  sending.clear()
  tell()
}

/** The call that is held and not sent, if any. */
export function heldNow(): Held | undefined {
  return waiting?.held
}

/**
 * Hears the decisions that were sent or failed, all of them at once, when none is held or on its way any more: read
 * the lists and the counts again here. Returns the function that stops it.
 */
export function onSettled(listener: (calls: readonly SettledCall[]) => void): () => void {
  settleListeners.add(listener)
  return () => { settleListeners.delete(listener) }
}

/** Hears a decision as it is made and as it is taken back, for the frame's live region. */
export function onDecision(listener: (held: Held, state: "held" | "undone") => void): () => void {
  decisionListeners.add(listener)
  return () => { decisionListeners.delete(listener) }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const NONE: ReadonlySet<string> = new Set()

/** The record ids whose decision is held and can still be undone; a row draws `Undo` while its id is here. */
export function useHeldIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => ids, () => NONE)
}

const NO_SETTLED: ReadonlyMap<string, Settled> = new Map()

/** The decisions made since the person came to this page and Space, by record id, for `settledNow` and tests. */
export function settledNow(): ReadonlyMap<string, Settled> {
  return settled
}

/**
 * The rows to draw settled, by record id: which decision (`verb`) and whether it is still held, sent, or failed. An
 * undone decision is not here; the map empties when the page or the Space changes.
 */
export function useSettled(): ReadonlyMap<string, Settled> {
  return useSyncExternalStore(subscribe, () => settled, () => NO_SETTLED)
}
