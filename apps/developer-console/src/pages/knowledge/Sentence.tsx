import { kindLabel } from "../../board.tsx"
import type { Language } from "../../i18n.ts"
import { figureParts, kindFallback } from "./wall-model.ts"

/** The label of a fact's kind: the interface's word for it, else the service's own name made readable. */
export function kindText(kind: string, language: Language): string {
  const label = kindLabel(kind, language)
  return label === kind ? kindFallback(kind) : label
}

/** A fact's sentence with its figures bold: the value is what the eye looks for. */
export function Sentence({ text }: { readonly text: string }) {
  return <>{figureParts(text).map((part, index) => (part.figure ? <b key={index}>{part.text}</b> : part.text))}</>
}
