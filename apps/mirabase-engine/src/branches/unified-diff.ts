/**
 * Unified diff, for people and agents only. Merge does not use it: merge replaces whole files by path and does no
 * three-way content merge.
 *
 * Greedy Myers algorithm after trimming the common prefix and suffix. It is bounded because the diff runs on the
 * request path and O(ND) is quadratic for two large files that differ on every line. Over budget it returns undefined;
 * the caller reports that no diff is given and still returns the path-level changes.
 */
export const MAX_DIFF_LINES = 20_000
const MAX_EDIT_DISTANCE = 2_000
const CONTEXT_LINES = 3

type Op = { readonly kind: "same" | "del" | "add"; readonly line: string }

function splitLines(text: string): string[] {
  if (text === "") return []
  const lines = text.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines
}

/** Each step keeps a snapshot of V for backtracking, which takes O(D²) memory, so the edit distance is capped. */
function myers(a: readonly string[], b: readonly string[]): readonly Op[] | undefined {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, MAX_EDIT_DISTANCE)
  const offset = max + 1
  let v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice())
    const next = v.slice()
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))
      let x = down ? v[offset + k + 1] ?? 0 : (v[offset + k - 1] ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      next[offset + k] = x
      if (x >= n && y >= m) return backtrack(a, b, trace, { d, offset })
    }
    v = next
  }
  return undefined
}

function backtrack(
  a: readonly string[],
  b: readonly string[],
  trace: readonly Int32Array[],
  end: { readonly d: number; readonly offset: number },
): readonly Op[] {
  const { offset } = end
  const ops: Op[] = []
  let x = a.length
  let y = b.length
  for (let d = end.d; d > 0; d -= 1) {
    const v = trace[d] ?? new Int32Array(0)
    const k = x - y
    const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))
    const previousK = down ? k + 1 : k - 1
    const previousX = v[offset + previousK] ?? 0
    const previousY = previousX - previousK
    while (x > previousX && y > previousY) {
      x -= 1
      y -= 1
      ops.push({ kind: "same", line: a[x] ?? "" })
    }
    if (down) {
      y -= 1
      ops.push({ kind: "add", line: b[y] ?? "" })
    } else {
      x -= 1
      ops.push({ kind: "del", line: a[x] ?? "" })
    }
  }
  while (x > 0 && y > 0) {
    x -= 1
    y -= 1
    ops.push({ kind: "same", line: a[x] ?? "" })
  }
  return ops.reverse()
}

function hunkRange(start: number, count: number): string {
  if (count === 0) return `${String(start)},0`
  return count === 1 ? String(start + 1) : `${String(start + 1)},${String(count)}`
}

const MARK = { same: " ", del: "-", add: "+" } as const

function renderHunks(ops: readonly Op[], start: { readonly old: number; readonly new: number }): string[] {
  const changed = ops.flatMap((op, index) => (op.kind === "same" ? [] : [index]))
  const output: string[] = []
  let cursor = 0
  while (cursor < changed.length) {
    const first = changed[cursor] ?? 0
    let last = first
    cursor += 1
    while (cursor < changed.length && (changed[cursor] ?? 0) - last <= CONTEXT_LINES * 2) {
      last = changed[cursor] ?? last
      cursor += 1
    }
    const from = Math.max(0, first - CONTEXT_LINES)
    const to = Math.min(ops.length, last + CONTEXT_LINES + 1)
    let oldLine = start.old
    let newLine = start.new
    for (const op of ops.slice(0, from)) {
      if (op.kind !== "add") oldLine += 1
      if (op.kind !== "del") newLine += 1
    }
    const hunk = ops.slice(from, to)
    const oldCount = hunk.filter((op) => op.kind !== "add").length
    const newCount = hunk.filter((op) => op.kind !== "del").length
    output.push(`@@ -${hunkRange(oldLine, oldCount)} +${hunkRange(newLine, newCount)} @@`)
    for (const op of hunk) output.push(`${MARK[op.kind]}${op.line}`)
  }
  return output
}

/**
 * The edit distance of `a` and `b` by the forward pass of Myers, with no trace kept (O(max) memory): what the counts
 * of `lineChanges` need. Undefined beyond `MAX_EDIT_DISTANCE`.
 */
function editDistance(a: readonly string[], b: readonly string[]): number | undefined {
  const max = Math.min(a.length + b.length, MAX_EDIT_DISTANCE)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))
      let x = down ? v[offset + k + 1] ?? 0 : (v[offset + k - 1] ?? 0) + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= a.length && y >= b.length) return d
    }
  }
  return undefined
}

/**
 * The lines a unified diff of the two texts marks with `+` and `-`, without building it: the counts a new version
 * records (`entries/version-edit.ts`). Within the same budget as `unifiedDiff` the counts are those of a shortest
 * diff. Beyond it (more than `MAX_DIFF_LINES` changed lines, or an edit distance over the cap) there are no counts:
 * the whole block between the first and the last change would be the only figure, and a few scattered edits in a long
 * file would read as a rewrite of all of it. Lines only added or only removed are counted exactly at any size.
 */
export function lineChanges(before: string, after: string): { readonly added: number; readonly removed: number } | undefined {
  const a = splitLines(before)
  const b = splitLines(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1
  const removedBlock = a.slice(head, a.length - tail)
  const addedBlock = b.slice(head, b.length - tail)
  const whole = { added: addedBlock.length, removed: removedBlock.length }
  if (removedBlock.length === 0 || addedBlock.length === 0) return whole
  if (removedBlock.length > MAX_DIFF_LINES || addedBlock.length > MAX_DIFF_LINES) return undefined
  const distance = editDistance(removedBlock, addedBlock)
  if (distance === undefined) return undefined
  // A shortest script of `distance` steps: additions minus removals is the change in length.
  const grown = addedBlock.length - removedBlock.length
  return { added: (distance + grown) / 2, removed: (distance - grown) / 2 }
}

/**
 * Unified diff of two texts; `label` holds the paths. Returns an empty string for identical content and undefined over
 * budget. A difference in the trailing newline is not marked, because the comparison is by line.
 */
export function unifiedDiff(before: string, after: string, label: { readonly before: string; readonly after: string }): string | undefined {
  const a = splitLines(before)
  const b = splitLines(after)
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return undefined
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1
  if (head === a.length && head === b.length) return ""
  const ops = myers(a.slice(head, a.length - tail), b.slice(head, b.length - tail))
  if (ops === undefined) return undefined
  const context: Op[] = [
    ...a.slice(Math.max(0, head - CONTEXT_LINES), head).map((line): Op => ({ kind: "same", line })),
    ...ops,
    ...a.slice(a.length - tail, a.length - tail + CONTEXT_LINES).map((line): Op => ({ kind: "same", line })),
  ]
  const skipped = Math.max(0, head - CONTEXT_LINES)
  return [`--- ${label.before}`, `+++ ${label.after}`, ...renderHunks(context, { old: skipped, new: skipped })].join("\n") + "\n"
}
