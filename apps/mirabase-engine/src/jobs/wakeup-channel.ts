/**
 * The cross-process half of the "new work" signal: PostgreSQL `LISTEN` / `NOTIFY`.
 *
 * Enqueueing may happen in a receiving process and claiming in a worker process (`MIRABASE_ROLE`). The in-process
 * signal (`wakeup.ts`) does not reach the other process, so without this channel the first claim of every new entry
 * waits a full idle backoff, with no error anywhere.
 *
 * The sender already writes to the database: `pg_notify` runs in the same transaction and connection as the job INSERT,
 * and PostgreSQL delivers a notification only at COMMIT and never after a rollback.
 *
 * Notifications are not durable, not queued and not resent. Everything sent while the listener is disconnected is lost,
 * and a full `NOTIFY` queue is an error. Polling is therefore the baseline, not a backup; a notification only shortens
 * the delay. Do not remove polling: a lost notification would then leave content unprocessed forever.
 *
 * For the same reason the queue must be checked once after every (re)subscription.
 */

import type { NotificationConnection } from "../db/db-pg.js"
import type { Queryable } from "@mirabase/database"
import { startPgChannelListener, type PgChannelListener } from "../db/channel-listener.js"

/**
 * Channel name. There is one channel for the whole database, not one per tenant or stage: the payload means "look at
 * the queue", and the claim (`claimNextJob`) is cross-tenant anyway. With per-tenant channels a worker would need to
 * know the tenants before subscribing, which is what the queue tells it.
 */
export const JOB_READY_CHANNEL = "mirabase_job_ready"

/**
 * The payload is empty on purpose. PostgreSQL then folds duplicate notifications within one transaction into one, and
 * no user data enters the notification queue, which every connection of the database can listen to.
 */
const NOTIFY_JOB_READY_SQL = `SELECT pg_notify('${JOB_READY_CHANNEL}', '')`

/**
 * Tells other processes that the queue has new work.
 *
 * It must use the same handle as the job row write. Enqueueing almost always runs in a transaction, and a notification
 * sent in that transaction is delivered at COMMIT, so it never arrives before the job is visible. Another connection
 * would lose that property.
 *
 * The cost: a failing `pg_notify` rolls back the enqueue. It fails only when the asynchronous notification queue is
 * full, which means a listener stopped consuming long ago and the database is already unhealthy; failing loudly is
 * better then.
 */
export async function notifyJobReady(db: Queryable): Promise<void> {
  await db.query(NOTIFY_JOB_READY_SQL)
}

export type JobReadyListener = PgChannelListener

export type JobReadyListenerOptions = {
  readonly connect: () => Promise<NotificationConnection>
  /** Called on each notification and after every resubscription. In production this is `wakeIdleWorkers`. */
  readonly onJobReady: () => void
  readonly reconnectFloorMs?: number
  readonly reconnectCeilingMs?: number
}

export function startJobReadyListener(options: JobReadyListenerOptions): JobReadyListener {
  const { onJobReady, ...connection } = options
  return startPgChannelListener({
    ...connection,
    channel: JOB_READY_CHANNEL,
    logPrefix: "worker.job_notify",
    onMessage: () => onJobReady(),
    onSubscribed: onJobReady,
  })
}
