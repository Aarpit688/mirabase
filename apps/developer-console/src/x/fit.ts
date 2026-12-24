/**
 * How wide a text is and how many controls fit a box, without a layout engine. The browser measures the real boxes
 * (`VerbButtons`); these functions are what it falls back to before the first layout, and what the tests assert on,
 * since a DOM without layout answers 0 for every width.
 *
 * The advances are those of the console's two faces, Geist at weight 500 and Geist Mono, in thousandths of the font
 * size, measured in a browser from the files in `public/fonts`. Kerning is left out, so a width is never too small.
 */

/** Geist 500: the advance of U+0020 to U+007E, in that order. */
const ASCII: readonly number[] = [
  243, 228, 361, 515, 643, 810, 649, 186, 290, 290, 427, 562, 213, 418, 213, 494, 673, 406, 630, 625, 629, 641, 604, 531, 624, 606, 302, 302,
  546, 544, 546, 570, 925, 689, 688, 713, 701, 609, 595, 713, 716, 280, 607, 656, 583, 890, 745, 751, 657, 745, 680, 654, 568, 694, 688, 968,
  633, 594, 561, 361, 470, 361, 438, 558, 258, 565, 608, 563, 608, 576, 412, 607, 591, 256, 284, 609, 282, 885, 591, 588, 608, 608, 394, 537,
  410, 586, 560, 829, 607, 553, 552, 395, 274, 395, 523,
]

/** Geist 500: the letters and signs beyond ASCII that the interface writes in English and Spanish. */
const OTHER: Readonly<Record<string, number>> = {
  "¡": 228, "·": 213, "¿": 570, "Á": 689, "É": 609, "Í": 280, "Ñ": 745, "Ó": 751, "×": 515, "Ú": 694, "Ü": 694, "á": 565, "é": 576, "í": 256,
  "ñ": 591, "ó": 588, "ú": 586, "ü": 586, "–": 592, "—": 908, "‘": 218, "’": 218, "“": 399, "”": 399, "…": 612, "‹": 348, "›": 348,
  "←": 798, "↑": 710, "→": 798, "↓": 710, "↵": 662, "⌘": 928,
}

/** Every character of Geist Mono. */
const MONO = 600

/** A character the table does not hold: a full square for wide scripts (Chinese falls to the system face), else the widest letter. */
function unknown(char: string): number {
  const code = char.codePointAt(0) ?? 0
  return code >= 0x2e80 ? 1000 : 968
}

export type Face = "body" | "mono"

export type TextStyle = {
  /** `mono` is the face of buttons, labels and paths. */
  readonly face?: Face
  /** Letter spacing in em (`0.035` on a button). */
  readonly spacing?: number
  /** The text is drawn in capitals (`text-transform: uppercase`). */
  readonly upper?: boolean
}

/**
 * The width of one line of text at a font size, in px, rounded up. Never smaller than what the browser draws for the
 * characters the table holds.
 */
export function textWidth(text: string, px: number, style: TextStyle = {}): number {
  const shown = style.upper === true ? text.toUpperCase() : text
  let units = 0
  let count = 0
  for (const char of shown) {
    count += 1
    const code = char.codePointAt(0) ?? 0
    if (style.face === "mono") units += code >= 0x2e80 ? 1000 : MONO
    else units += code >= 32 && code < 127 ? ASCII[code - 32] ?? 968 : OTHER[char] ?? unknown(char)
  }
  return Math.ceil((units / 1000 + count * (style.spacing ?? 0)) * px)
}

/** The outlined button of the parts: 11 px mono capitals, 10 px of padding and a 1 px border on each side. */
export function buttonWidth(label: string): number {
  return textWidth(label, 11, { face: "mono", spacing: 0.035, upper: true }) + 22
}

/** A chip of the filter bar: 12 px text, 8 px of padding and a 1 px border on each side; `extra` is a dot or a count with its gap. */
export function chipWidth(label: string, extra = 0): number {
  return textWidth(label, 12) + 18 + extra
}

/**
 * How many of the first controls fit a box beside a menu that is always drawn: the count `n` such that the first `n`
 * widths, the gaps between them and the gap before the menu stay within `box - menu`. When every control fits, the
 * menu still keeps its place (it is drawn disabled), so the answer does not depend on whether it has items.
 */
export function fitCount(widths: readonly number[], box: number, gap: number, menu: number): number {
  let used = menu
  let count = 0
  for (const width of widths) {
    used += width + gap
    if (used > box) break
    count += 1
  }
  return count
}

/** The gap between two verb buttons, and the box of the `...` menu at the end of their row (`x.css`). */
export const VERB_GAP = 6
export const VERB_MENU = 28
/**
 * The room for the verbs before their box is measured: the foot of the 420 px inspector (its border and its padding
 * taken off), and the selection bar of the narrowest main.
 */
export const VERB_BOX = { foot: 395, bulk: 520, menu: 0 } as const

/** The width a verb takes as a button: its label, and the reason beside it when it cannot run now. */
export function verbWidth(label: string, reason?: string): number {
  return buttonWidth(label) + (reason === undefined ? 0 : VERB_GAP + textWidth(reason, 12))
}

/** How many of a row of verbs are buttons in a box; the rest are in the menu, which always has its place. */
export function verbFit(labels: readonly string[], box: number): number {
  return fitCount(labels.map((label) => verbWidth(label)), box, VERB_GAP, VERB_MENU)
}

/**
 * The buttons of an inspector's foot, as indexes into its verbs. Every verb that can run is a button, whatever the
 * language. A verb that cannot run now is one too when its reason fits beside it; else it goes to the menu and the
 * verbs after it keep their place.
 */
export function footFit(verbs: readonly { readonly label: string; readonly reason?: string | undefined }[], box: number): readonly number[] {
  let used = VERB_MENU + verbs.filter((verb) => verb.reason === undefined).reduce((sum, verb) => sum + buttonWidth(verb.label) + VERB_GAP, 0)
  const out: number[] = []
  verbs.forEach((verb, index) => {
    if (verb.reason !== undefined) {
      const wide = verbWidth(verb.label, verb.reason) + VERB_GAP
      if (used + wide > box) return
      used += wide
    }
    out.push(index)
  })
  return out
}
