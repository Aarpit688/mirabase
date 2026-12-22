import { edition } from "#edition"
import { addsContent } from "../../edition/types.ts"
import { useI18n } from "../../i18n.ts"
import { StateBlock } from "../../ui.tsx"
import { NextLink } from "./AppLink.tsx"

/**
 * The one state every page shows for a Space with nothing in it (Files, Knowledge, Memory, Context, Tasks, Request logs),
 * drawn as the console's state block: what is the case on this page (`title`, for example "No files in this Space"), an
 * optional `lead`, how content gets in, and one next step, the same on every page: the first-run block of the Overview
 * (`/?start=add`), where content is added and asked about. A person who opens the empty pages one after another is sent
 * to one place, not to a key form here and a set of commands there.
 *
 * `adds` is whether this console adds content itself (`addsContent`); where it does not, the next step is connecting the
 * agent that will. On Files (`here="files"`) the upload bar is right above this block, so there is no second action. A
 * Member does not add content to the Space, so they are told whom to ask.
 */
export function GetStartedEmpty({ title, lead, manages = true, adds = addsContent(edition), here = "other" }: {
  readonly title?: string | undefined
  readonly lead?: string | undefined
  readonly manages?: boolean
  readonly adds?: boolean
  readonly here?: "files" | "other"
}) {
  const { t } = useI18n()
  const note = t(!manages ? "empty.member" : !adds ? "empty.agentNote" : here === "files" ? "empty.uploadNote" : "empty.addNote")
  const action = manages && !(adds && here === "files")
    ? <NextLink href={adds ? "/?start=add" : "/?start=connect"}>{t(adds ? "guide.add.title" : "guide.connect.title")}</NextLink>
    : undefined
  return (
    <StateBlock className="get-started-empty" title={title ?? t("empty.title")} action={action}>
      {lead !== undefined && <>{lead}<br /></>}
      {note}
    </StateBlock>
  )
}
