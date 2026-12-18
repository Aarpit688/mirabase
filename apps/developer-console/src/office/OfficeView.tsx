/**
 * A Word, PowerPoint or Excel file drawn in the preview (`office-runtime.ts`), with a small bar: the previous and next
 * page, slide or sheet, where the reader is, and zoom for documents and slides. Loaded lazily by `file-preview.tsx`,
 * so neither this nor the library is in the main bundle. The viewer is taken down when the file or version changes or
 * the preview closes, also when that happens while it is still opening.
 */
import { useEffect, useRef, useState } from "react"

import { useI18n, type MessageKey } from "../i18n.ts"
import type { OfficeFormat } from "./office-format.ts"
import { officeRuntime, type OfficeViewer } from "./office-runtime.ts"

const UNIT: Readonly<Record<OfficeFormat, { readonly previous: MessageKey; readonly next: MessageKey; readonly position: MessageKey }>> = {
  docx: { previous: "preview.office.previousPage", next: "preview.office.nextPage", position: "preview.office.page" },
  pptx: { previous: "preview.office.previousSlide", next: "preview.office.nextSlide", position: "preview.office.slide" },
  xlsx: { previous: "preview.office.previousSheet", next: "preview.office.nextSheet", position: "preview.office.sheet" },
}

export function OfficeView({ format, bytes, name, onFailed }: {
  readonly format: OfficeFormat
  /** The original file; copied before it is handed over, since the library may take the buffer. */
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly name: string
  readonly onFailed: (error: unknown) => void
}) {
  const { t } = useI18n()
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<OfficeViewer | undefined>(undefined)
  const [position, setPosition] = useState<{ readonly index: number; readonly total: number } | undefined>(undefined)
  useEffect(() => {
    const container = host.current
    if (container === null) return
    let live = true
    setPosition(undefined)
    officeRuntime.open(container, format, bytes.slice().buffer, (index, total) => { if (live) setPosition({ index, total }) }).then(
      (opened) => {
        if (!live) { opened.destroy(); return }
        viewer.current = opened
      },
      (caught: unknown) => { if (live) onFailed(caught) },
    )
    return () => {
      live = false
      viewer.current?.destroy()
      viewer.current = undefined
      container.replaceChildren()
    }
  }, [format, bytes, onFailed])
  const unit = UNIT[format]
  const go = (index: number) => {
    if (position === undefined) return
    viewer.current?.goTo(index)
    // A spreadsheet reports its sheet back; a scroll viewer reports the page once it has scrolled. Either way the bar
    // moves at once.
    setPosition({ index, total: position.total })
  }
  return (
    <div className="stack office">
      <div className="row office-bar" role="toolbar" aria-label={t("preview.office.tools")}>
        <button type="button" className="button button-small button-quiet" disabled={position === undefined || position.index <= 0} onClick={() => { go((position?.index ?? 0) - 1) }}>{t(unit.previous)}</button>
        <span className="small muted" role="status" aria-live="polite">
          {position === undefined ? t("common.loading") : t(unit.position, { n: position.index + 1, total: position.total })}
        </span>
        <button type="button" className="button button-small button-quiet" disabled={position === undefined || position.index >= position.total - 1} onClick={() => { go((position?.index ?? 0) + 1) }}>{t(unit.next)}</button>
        {format !== "xlsx" && (
          <span className="row office-zoom">
            <button type="button" className="button button-small button-quiet" aria-label={t("preview.office.zoomOut")} disabled={position === undefined} onClick={() => { viewer.current?.zoom("out") }}>−</button>
            <button type="button" className="button button-small button-quiet" aria-label={t("preview.office.zoomIn")} disabled={position === undefined} onClick={() => { viewer.current?.zoom("in") }}>+</button>
            <button type="button" className="button button-small button-quiet" disabled={position === undefined} onClick={() => { viewer.current?.zoom("fit") }}>{t("preview.office.fitWidth")}</button>
          </span>
        )}
      </div>
      <div ref={host} className="office-view" data-format={format} role="document" aria-label={name} />
    </div>
  )
}
