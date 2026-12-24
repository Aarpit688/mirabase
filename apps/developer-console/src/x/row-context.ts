import { createContext } from "react"

/**
 * True inside a row of a list or a card of a wall: the row is the one tab stop, so a link in it (a source stamp) is
 * reached with the pointer or from the record's inspector, not with Tab.
 */
export const InRow = createContext(false)
