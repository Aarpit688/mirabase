/**
 * The last step of both panels: the variable, the first call in three languages, and `Waiting for the first request …`.
 * The calls name the Space the key reaches; a key that cannot write is not given a call that writes.
 */
import { useState } from "react"

import { useStrings } from "../../i18n.ts"
import { firstRunSnippets, LANGUAGES, LAUNCH_NOTE_PATH, quickstartSteps, type Language } from "../../snippets.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { NamedCode, Code, Step, WaitForKey } from "./connect-parts.tsx"
import { CONNECT_STRINGS } from "./connect.strings.ts"
import type { FirstCallProps } from "./contract.ts"

const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { curl: "curl", typescript: "TypeScript", python: "Python" }

export function FirstCall({ api, apiUrl, spaceId, keyId, token, onOpenAgent, canRead = true, canWrite = true }: FirstCallProps & {
  /** The key may read the Space; without it the call only says what the key may do. */
  readonly canRead?: boolean
  readonly canWrite?: boolean
}) {
  const s = useStrings(CONNECT_STRINGS)
  const [language, setLanguage] = useState<Language>("curl")
  const input = { apiUrl, spaceId: spaceId ?? "" }
  const steps = quickstartSteps({ ...input, ...(token === undefined ? {} : { token }) })
  // The key is in the variable of step 1: no snippet carries it again. curl needs no export line of its own then.
  const snippets = firstRunSnippets(input)
  const whoami = language === "curl" ? snippets.call.curl.split("\n").slice(1).join("\n") : snippets.call[language]
  const here = spaceId !== undefined
  return (
    <>
      <Step n={1} title={s("call.variable")} copy={steps.setup}><Code code={steps.setup} label={s("call.variable")} /></Step>
      <Step n={2} title={s("call.first")}>
        <RadioGroup<Language> label={s("call.language")} value={language} onChange={setLanguage} options={LANGUAGES.map((id) => ({ id, label: LANGUAGE_NAMES[id] }))} />
        {here && canWrite && <NamedCode label={s("call.write", { path: LAUNCH_NOTE_PATH })} code={language === "curl" ? steps.write : snippets.write[language]} />}
        {here && canRead && <NamedCode label={s("call.context")} code={language === "curl" ? steps.context : snippets.context[language]} />}
        {!(here && (canRead || canWrite)) && <NamedCode label={s("call.whoami")} code={whoami} />}
        {!here && <p className="x-con-text">{s("call.noSpace")}</p>}
      </Step>
      <Step n={3} title={s("step.first")}><WaitForKey api={api} keyId={keyId} onOpenAgent={onOpenAgent} /></Step>
    </>
  )
}
