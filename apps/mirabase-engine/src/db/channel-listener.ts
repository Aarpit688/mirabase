import { log } from "../observability/logger.js"
import type { NotificationConnection } from "./db-pg.js"

export type PgChannelListener = {
  /** Idempotent. The listener connection is closed when it resolves. */
  readonly stop: () => Promise<void>
}

/**
 * Floor and cap of the reconnect backoff. A drop is usually the network or a server restart, so second-scale retries
 * are enough.
 */
const RECONNECT_FLOOR_MS = 500
const RECONNECT_CEILING_MS = 30_000

export type PgChannelListenerOptions = {
  readonly channel: string
  /** Called on every (re)connect. Injected, so this layer does not depend on `pg`. */
  readonly connect: () => Promise<NotificationConnection>
  readonly onMessage: (payload: string) => void
  /** Called after every (re)subscription: notifications sent while disconnected are lost. */
  readonly onSubscribed: () => void
  /** Prefix of the log event names: `<prefix>_subscribed`, `<prefix>_dropped`, `<prefix>_connect_failed`. */
  readonly logPrefix: string
  readonly reconnectFloorMs?: number
  readonly reconnectCeilingMs?: number
}

/**
 * Subscribes to a channel and reconnects when the connection drops.
 *
 * The loop never fails: it retries with backoff and does not throw. The channel only affects latency, so it must not
 * keep the process from starting or make it exit. A persistent failure shows in the log as `<prefix>_connect_failed`.
 */
export function startPgChannelListener(options: PgChannelListenerOptions): PgChannelListener {
  const { channel, logPrefix } = options
  const floorMs = options.reconnectFloorMs ?? RECONNECT_FLOOR_MS
  const ceilingMs = Math.max(floorMs, options.reconnectCeilingMs ?? RECONNECT_CEILING_MS)

  let running = true
  let active: NotificationConnection | undefined
  let cancelWait: (() => void) | undefined

  // Shutdown must not wait out a reconnect backoff.
  const wait = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        cancelWait = undefined
        resolve()
      }, ms)
      timer.unref?.()
      cancelWait = () => {
        clearTimeout(timer)
        cancelWait = undefined
        resolve()
      }
    })

  const runOnce = async (): Promise<void> => {
    const connection = await options.connect()
    active = connection
    try {
      if (!running) return
      // The close handler must be attached before `listen`: the subscription itself can hit a dropped connection, and a
      // late handler would leave the loop on a promise that never resolves.
      const dropped = new Promise<void>((resolve) => {
        connection.onClosed(resolve)
      })
      await connection.listen(channel, options.onMessage)
      log.info(`${logPrefix}_subscribed`, { channel })
      // Resync after every successful subscription to cover notifications missed during the gap.
      options.onSubscribed()
      await dropped
      if (running) log.error(`${logPrefix}_dropped`, { channel })
    } finally {
      active = undefined
      await connection.close()
    }
  }

  const loop = (async (): Promise<void> => {
    let delay = floorMs
    while (running) {
      try {
        await runOnce()
        delay = floorMs
      } catch (error) {
        if (running) log.error(`${logPrefix}_connect_failed`, undefined, error)
      }
      if (!running) return
      await wait(delay)
      delay = Math.min(delay * 2, ceilingMs)
    }
  })()

  let stopped: Promise<void> | undefined
  return {
    stop() {
      stopped ??= (async () => {
        running = false
        cancelWait?.()
        // Closing the active connection settles `dropped`, which lets the loop reach `!running`.
        await active?.close()
        await loop
      })()
      return stopped
    },
  }
}
