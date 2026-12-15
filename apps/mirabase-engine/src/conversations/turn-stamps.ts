/** The message head written by `renderConversation`, including its marker for an unknown time. */
export const TURN_STAMP = /^\[(?:\d{4}-\d{2}-\d{2} \((?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\) \d{2}:\d{2}|message time unknown)\] /u

// Backtick fences cannot have a backtick in the info string.
const FENCE = /^ {0,3}(`{3,}(?=[^`\r\n]*(?:[\r\n]|$))|~{3,})/u

/** A closing fence uses the opening character at least as many times, with no other text. */
export function fenceMarker(line: string, opening?: string): string | undefined {
  // MessageSchema allows up to 128 characters in the speaker name, including colons.
  const body = opening === undefined && TURN_STAMP.test(line)
    ? line.replace(TURN_STAMP, "").replace(/^[^\r\n]{1,128}?: /u, "") : line
  const marker = FENCE.exec(body)?.[1]
  if (opening === undefined) return marker
  return marker?.startsWith(opening) && line.trim() === marker ? marker : undefined
}

/**
 * The marker each line opens or closes a fence with, else undefined. An opening line counts only when a closing line
 * for it follows: a fence left open, or a closing line whose opening was cut off, is text and cannot hide the messages
 * after it.
 */
export function fenceLines(lines: readonly string[]): readonly (string | undefined)[] {
  const closers = new Map<string, readonly number[]>()
  const closerAfter = (opening: string, at: number): number | undefined => {
    let found = closers.get(opening)
    if (found === undefined) {
      found = lines.flatMap((line, index) => fenceMarker(line, opening) === undefined ? [] : [index])
      closers.set(opening, found)
    }
    let low = 0
    let high = found.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if ((found[mid] ?? Infinity) <= at) low = mid + 1
      else high = mid
    }
    return found[low]
  }
  const marks: (string | undefined)[] = lines.map(() => undefined)
  for (let at = 0; at < lines.length; at += 1) {
    const opening = fenceMarker(lines[at] ?? "")
    const close = opening === undefined ? undefined : closerAfter(opening, at)
    if (opening === undefined || close === undefined) continue
    marks[at] = opening
    marks[close] = opening
    at = close
  }
  return marks
}

/** Fenced examples keep their text and cannot set the time of the surrounding conversation. */
export function mapLinesOutsideFences(text: string, transform: (line: string) => string): string {
  const marks = fenceLines(text.match(/[^\r\n]+/gu) ?? [])
  let fence: string | undefined
  let index = 0
  return text.replace(/[^\r\n]+/gu, (line) => {
    const marker = marks[index]
    index += 1
    if (marker === undefined) return fence === undefined ? transform(line) : line
    fence = fence === undefined ? marker : undefined
    // A message can open with a fence. Its time still belongs to the conversation.
    return line.replace(TURN_STAMP, transform)
  })
}

/**
 * Omits a timestamp identical to the previous message's in the same item. Messages are separated by blank lines; blank
 * lines inside a message are unaffected because the next line does not start with a timestamp.
 */
export function foldRepeatedTurnStamps(text: string): string {
  if (!text.includes("] ")) return text
  let previous: string | undefined
  return mapLinesOutsideFences(text, (line) => {
    const stamp = TURN_STAMP.exec(line)?.[0]
    if (stamp === undefined) return line
    if (stamp === previous) return line.slice(stamp.length)
    previous = stamp
    return line
  })
}
