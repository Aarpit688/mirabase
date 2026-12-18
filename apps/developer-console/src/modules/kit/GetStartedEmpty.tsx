import { edition } from "#edition"
import { useI18n } from "../../i18n.ts"
import { StateBlock } from "../../ui.tsx"
import { NextLink } from "./AppLink.tsx"

/**
 * The one empty state of the data pages (Files, Knowledge, Memory), drawn as the console's state block: what is the
 * case on this page (`title`, for example "No files in this Space"), an optional `lead`, how content gets in on this
 * edition, and one next step as a named link. It replaces three dead ends (a link to Quickstart, a disabled upload, a
 * pointer back to Files). A Member does not add content to the Space, so they are told whom to ask.
 *
 * `uploads` is whether this console uploads files itself (`edition.fileWrites`); Mirabase Cloud's session cannot.
 *
 * The next step depends on the edition. One that supplies its own onboarding (`onboarding`) opens it at "Write a file".
 * One without it uploads on the Files page: there (`here="files"`) the upload bar is right above this block, so there is
 * no second action, and on Memory and Knowledge the link goes to Files. Never a link back to the page it is on.
 */
export function GetStartedEmpty({ title, lead, manages = true, uploads = edition.fileWrites, onboarding = edition.Onboarding !== undefined, here = "other" }: {
  readonly title?: string | undefined
  readonly lead?: string | undefined
  readonly manages?: boolean
  readonly uploads?: boolean
  readonly onboarding?: boolean
  readonly here?: "files" | "other"
}) {
  const { t } = useI18n()
  const note = t(manages ? (uploads ? (here === "files" ? "empty.uploadNote" : "empty.uploadNoteElsewhere") : "empty.cloudNote") : "empty.member")
  const action = manages && (onboarding || here === "other")
    ? <NextLink href={onboarding ? "/?start=add" : "/files"}>{t(onboarding ? "onboard.write" : "empty.uploadFiles")}</NextLink>
    : undefined
  return (
    <StateBlock className="get-started-empty" title={title ?? t("empty.title")} action={action}>
      {lead !== undefined && <>{lead}<br /></>}
      {note}
    </StateBlock>
  )
}
