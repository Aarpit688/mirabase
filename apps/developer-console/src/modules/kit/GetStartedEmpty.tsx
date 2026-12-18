import { edition } from "#edition"
import { useI18n } from "../../i18n.ts"
import { AppLink } from "./AppLink.tsx"

/**
 * The one empty state of the data pages (Files, Knowledge, Memory): what this page will hold, how content gets in on this
 * edition, and the one action. It replaces three dead ends (a link to Quickstart, a disabled upload, a pointer back to
 * Files). A Member cannot connect a tool or add content, so they are told whom to ask.
 *
 * `uploads` is whether this console uploads files itself (`edition.fileWrites`); Mirabase Cloud's session cannot.
 *
 * The action depends on the edition. One that supplies its own onboarding (`onboarding`) opens it at "add content". One
 * without it adds content on the Files page: there (`here="files"`) the upload bar is right above this block, so there
 * is no second button, and on Memory and Knowledge the button goes to Files. Never a link back to the page it is on.
 */
export function GetStartedEmpty({ lead, manages = true, uploads = edition.fileWrites, onboarding = edition.Onboarding !== undefined, here = "other" }: {
  readonly lead?: string | undefined
  readonly manages?: boolean
  readonly uploads?: boolean
  readonly onboarding?: boolean
  readonly here?: "files" | "other"
}) {
  const { t } = useI18n()
  return (
    <div className="board-empty lens-empty get-started-empty">
      <p className="lens-lead">{t("empty.title")}</p>
      {lead !== undefined && <p className="muted">{lead}</p>}
      <p className="muted">{t(manages ? (uploads ? (here === "files" ? "empty.uploadNote" : "empty.uploadNoteElsewhere") : "empty.cloudNote") : "empty.member")}</p>
      {manages && (onboarding || here === "other") && (
        <div className="row">
          <AppLink href={onboarding ? "/?start=add" : "/files"} className="button button-primary">{t("empty.add")}</AppLink>
        </div>
      )}
    </div>
  )
}
