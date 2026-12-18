/**
 * 删除的规则和步骤：哪些人能删、一次删几个、删大目录怎么分批、撤销时怎么一次恢复回来。
 *
 * 这里只有纯函数和可替换请求的执行器，界面在 `pages/DataView.tsx`、`pages/Trash.tsx`，测试直接调这里。
 */
import { ApiError, type Capability, type Job, type Space, type TreeOperation, type TreeResult } from "./api.ts"
import type { MessageKey } from "./i18n.ts"
import type { TreeItem } from "./space-data.ts"

// ---- 谁能做什么 ----

/**
 * 每个动作要么能做（`undefined`），要么给一句为什么不能。和服务端判的一样：
 * 进废纸篓、恢复、重新处理要 `knowledge:write` 且在这个 Space 里不是只读；彻底删除、清空废纸篓、删 Space 要
 * `knowledge:manage` 且是 Space 的主人；默认 Space 删不了。能力读不到时（旧部署、网络）不拦，交给服务端判。
 */
export type Permissions = {
  readonly trash: MessageKey | undefined
  readonly purge: MessageKey | undefined
  readonly deleteSpace: MessageKey | undefined
}

export function permissionsFor(capabilities: readonly Capability[] | undefined, space: Pick<Space, "access_role" | "is_default"> | undefined): Permissions {
  const role = space?.access_role
  const has = (capability: Capability): boolean => capabilities === undefined || capabilities.includes(capability)
  const trash = !has("knowledge:write") ? "perm.needWrite" : role === "viewer" ? "perm.viewer" : undefined
  const purge = !has("knowledge:manage") ? "perm.needManage" : role !== undefined && role !== "owner" ? "perm.notOwner" : undefined
  return {
    trash,
    purge,
    deleteSpace: purge ?? (space?.is_default === true ? "perm.defaultSpace" : undefined),
  }
}

// ---- 删什么：选中的文件和目录变成一组路径操作 ----

export type DeleteTarget = { readonly kind: "file"; readonly path: string } | { readonly kind: "dir"; readonly path: string }

/** 计划里的一项：它自己和下面一共几个节点、几个文件。 */
export type PlannedTarget = DeleteTarget & { readonly nodes: number; readonly files: number }

export type DeletePlan = {
  /** 去掉了落在选中目录下面的那些：目录删了，它们跟着走。 */
  readonly targets: readonly PlannedTarget[]
  /** 一共会进废纸篓的文件数，确认时说给用户听。 */
  readonly files: number
  /** 一共动到的节点（文件加目录），决定能不能一次同步做完。 */
  readonly nodes: number
}

/** 一次请求同步删的上限：200 条操作、200 个节点（规格 `tree/operations`）。 */
export const SYNC_LIMIT = 200

const under = (path: string, folder: string): boolean => path.startsWith(`${folder}/`)

/** `tree` 是这个 Space 的目录树（或这些目录下面完整的子树）。 */
export function planDelete(selected: readonly DeleteTarget[], tree: readonly Pick<TreeItem, "path" | "kind">[]): DeletePlan {
  const folders = selected.filter((target) => target.kind === "dir").map((target) => target.path)
  const seen = new Set<string>()
  const targets = selected.filter((target) => {
    if (seen.has(target.path) || folders.some((folder) => under(target.path, folder))) return false
    seen.add(target.path)
    return true
  }).map((target): PlannedTarget => {
    if (target.kind === "file") return { ...target, nodes: 1, files: 1 }
    const inside = tree.filter((item) => under(item.path, target.path))
    return { ...target, nodes: inside.length + 1, files: inside.filter((item) => item.kind !== "dir").length }
  })
  return {
    targets,
    files: targets.reduce((sum, target) => sum + target.files, 0),
    nodes: targets.reduce((sum, target) => sum + target.nodes, 0),
  }
}

/**
 * 分成几次请求：能一次同步做完就一次（原子，撤销是一个批次）；做不完时每个目录单独一次（超过上限的那次成了
 * 任务），文件每 200 个一次。
 */
export function deleteRequests(plan: DeletePlan): readonly (readonly TreeOperation[])[] {
  const operations = plan.targets.map((target): TreeOperation => (target.kind === "dir"
    ? { op: "delete", path: target.path, recursive: true }
    : { op: "delete", path: target.path }))
  if (operations.length <= SYNC_LIMIT && plan.nodes <= SYNC_LIMIT) return operations.length === 0 ? [] : [operations]
  const folders = operations.filter((operation) => operation.op === "delete" && operation.recursive === true).map((operation) => [operation])
  const files = operations.filter((operation) => !(operation.op === "delete" && operation.recursive === true))
  const chunks: TreeOperation[][] = []
  for (let at = 0; at < files.length; at += SYNC_LIMIT) chunks.push(files.slice(at, at + SYNC_LIMIT))
  return [...folders, ...chunks]
}

// ---- 执行：发请求、等任务、记下撤销要用的批次 ----

/** 撤销一次删除要的东西：按批次恢复的，和按 id 恢复的（没有路径的 Entry，或从详情里删的那一个）。 */
export type UndoToken = { readonly batches: readonly string[]; readonly entries: readonly string[]; readonly files: number }

export type DeletionApi = {
  readonly treeOperations: (spaceId: string, operations: readonly TreeOperation[], async?: boolean) => Promise<TreeResult>
  readonly job: (id: string) => Promise<Job>
  readonly trashEntry: (id: string) => Promise<void>
  readonly restoreEntry: (id: string) => Promise<unknown>
}

export type Progress = { readonly done: number; readonly total: number }

export type RunOptions = {
  readonly onProgress?: (progress: Progress) => void
  /** 两次问任务之间等多久。规格说一两秒问一次；测试里传 0。 */
  readonly pollMs?: number
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

/** 等一个任务做完。失败时照样把做到一半的批次交回来（规格：失败的删除任务留着它删掉的，按批次能恢复）。 */
export async function settleJob(api: Pick<DeletionApi, "job">, jobId: string, options: RunOptions & { readonly base?: number; readonly total?: number } = {}): Promise<{ readonly job: Job; readonly batch?: string }> {
  for (;;) {
    const job = await api.job(jobId)
    const done = job.progress?.done ?? 0
    if (options.total !== undefined) options.onProgress?.({ done: (options.base ?? 0) + Math.min(done, job.progress?.total ?? done), total: options.total })
    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
      const batch = job.result?.delete_batch_id
      return { job, ...(batch === undefined ? {} : { batch }) }
    }
    await wait(options.pollMs ?? 1500)
  }
}

export class PartialDeletion extends Error {
  override readonly name = "PartialDeletion"
  readonly undo: UndoToken
  readonly cause: unknown

  constructor(undo: UndoToken, cause: unknown) {
    super("deletion stopped part of the way")
    this.undo = undo
    this.cause = cause
  }
}

/**
 * 按计划把路径删进废纸篓。一次请求一个批次；中途失败时抛 `PartialDeletion`，带着已经删掉的那几批，界面照样给撤销。
 */
export async function runDelete(api: DeletionApi, spaceId: string, plan: DeletePlan, options: RunOptions = {}): Promise<UndoToken> {
  const requests = deleteRequests(plan)
  const weight = new Map(plan.targets.map((target) => [target.path, target.nodes]))
  const batches: string[] = []
  const total = plan.nodes
  let done = 0
  options.onProgress?.({ done, total })
  try {
    for (const operations of requests) {
      const nodes = operations.reduce((sum, operation) => sum + (operation.op === "delete" ? weight.get(operation.path) ?? 1 : 1), 0)
      const result = await api.treeOperations(spaceId, operations, operations.length === 1)
      if ("job_id" in result) {
        const settled = await settleJob(api, result.job_id, { ...options, base: done, total })
        if (settled.batch !== undefined) batches.push(settled.batch)
        if (settled.job.status !== "succeeded") {
          throw new ApiError(500, settled.job.error?.code ?? "job_failed", settled.job.error?.message ?? "the delete job did not finish")
        }
      } else if (result.delete_batch_id !== undefined) {
        batches.push(result.delete_batch_id)
      }
      done += nodes
      options.onProgress?.({ done: Math.min(done, total), total })
    }
  } catch (caught) {
    if (batches.length > 0) throw new PartialDeletion({ batches, entries: [], files: plan.files }, caught)
    throw caught
  }
  return { batches, entries: [], files: plan.files }
}

/** 撤销：每个批次一次恢复（大的成了任务就等它），按 id 删的逐个恢复。 */
export async function runUndo(api: DeletionApi, spaceId: string, undo: UndoToken, options: RunOptions = {}): Promise<void> {
  for (const batch of undo.batches) {
    const result = await api.treeOperations(spaceId, [{ op: "restore", delete_batch_id: batch }], true)
    if ("job_id" in result) {
      const settled = await settleJob(api, result.job_id, options)
      if (settled.job.status !== "succeeded") {
        throw new ApiError(500, settled.job.error?.code ?? "job_failed", settled.job.error?.message ?? "the restore job did not finish")
      }
    }
  }
  for (const id of undo.entries) await api.restoreEntry(id)
}

/**
 * 对一组 id 逐个做同一件事（恢复、彻底删除），一个失败不影响别的。回做成了几个、哪几个没成和第一个错误。
 */
export async function forEachEntry(ids: readonly string[], act: (id: string) => Promise<unknown>, onProgress?: (progress: Progress) => void): Promise<{ readonly done: readonly string[]; readonly failed: readonly { readonly id: string; readonly error: unknown }[] }> {
  const done: string[] = []
  const failed: { id: string; error: unknown }[] = []
  for (const id of ids) {
    try {
      await act(id)
      done.push(id)
    } catch (error) {
      failed.push({ id, error })
    }
    onProgress?.({ done: done.length + failed.length, total: ids.length })
  }
  return { done, failed }
}

// ---- 多选：键盘和鼠标都能用 ----

/**
 * 点一下切换这一行；按住 Shift 时把上一次点的那一行到这一行之间全部设成这一行的新状态（和文件管理器一样）。
 * `order` 是界面上从上到下的顺序。
 */
export function toggleSelection(selected: ReadonlySet<string>, order: readonly string[], key: string, anchor: string | undefined, range: boolean): ReadonlySet<string> {
  const next = new Set(selected)
  const on = !selected.has(key)
  const from = anchor === undefined ? -1 : order.indexOf(anchor)
  const to = order.indexOf(key)
  if (range && from >= 0 && to >= 0) {
    for (const item of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      if (on) next.add(item)
      else next.delete(item)
    }
    return next
  }
  if (on) next.add(key)
  else next.delete(key)
  return next
}
