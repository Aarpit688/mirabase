/** Matches what `formatAmlTime(…, true)` writes, plus the form for an unknown time. Only at the start of a line. */
const TURN_STAMP = /^\[(?:\d{4}-\d{2}-\d{2} \((?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\) \d{2}:\d{2}|message time unknown)\] /u

/**
 * Omits a timestamp identical to the previous message's in the same item. Messages are separated by blank lines; blank
 * lines inside a message are unaffected because the next line does not start with a timestamp.
 */
export function foldRepeatedTurnStamps(text: string): string {
  let previous: string | undefined
  return text.split("\n").map((line) => {
    const stamp = TURN_STAMP.exec(line)?.[0]
    if (stamp === undefined) return line
    if (stamp === previous) return line.slice(stamp.length)
    previous = stamp
    return line
  }).join("\n")
}
