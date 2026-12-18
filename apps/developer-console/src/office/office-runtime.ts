/**
 * Drawing a Word, PowerPoint or Excel file in the browser, with `@silurus/ooxml` (MIT): a Rust/WASM parser in a worker
 * and a canvas renderer. The library is loaded only here, by format, with a dynamic import, so the console's main
 * bundle does not carry it; its WASM files are separate assets fetched when a document is first opened.
 *
 * The bytes are the original the console read (`view=raw`); nothing leaves the browser. Web fonts are not fetched
 * (`useGoogleFonts: false`), and the archive limits and a time limit for each request to the parser's worker are set
 * here rather than left to the library's defaults. Links in a document open in a new tab, limited by the library to
 * http, https, mailto and tel, without an opener.
 *
 * `officeRuntime.open` is a seam for tests: the DOM tests replace it, since happy-dom has no canvas or WASM.
 */
import type { OfficeFormat } from "./office-format.ts"

export type OfficeZoom = "in" | "out" | "fit"

/** A document drawn into a container: move to a page, slide or sheet; zoom (not for spreadsheets); take it down. */
export type OfficeViewer = {
  readonly goTo: (index: number) => void
  readonly zoom: (step: OfficeZoom) => void
  readonly destroy: () => void
}

/** Where the reader is: the page, slide or sheet at the top (from 0), of how many. */
export type OfficePosition = (index: number, total: number) => void

export type OfficeOpen = (container: HTMLElement, format: OfficeFormat, bytes: ArrayBuffer, onPosition: OfficePosition) => Promise<OfficeViewer>

const MIB = 1024 * 1024

/** What one archive may hold once inflated: a guard against a zip bomb, set explicitly. */
export const OFFICE_RESOURCE_LIMITS = { maxArchiveEntryBytes: 128 * MIB, maxTotalInflatedBytes: 256 * MIB, maxArchiveEntries: 4096 } as const

/**
 * How long one request to the parser's worker may take. The library sets no limit by default, so a file that hangs the
 * parser would leave the preview loading forever; past this the load fails and the file's extracted text is shown.
 */
export const OFFICE_WORKER_TIMEOUT_MS = 30_000

const LOAD = { useGoogleFonts: false, resourceLimits: OFFICE_RESOURCE_LIMITS, workerTimeoutMs: OFFICE_WORKER_TIMEOUT_MS } as const
const SCROLL = { ...LOAD, background: "transparent", gap: 24, paddingTop: 24, enableTextSelection: true, refitOnResize: true } as const

type Loadable = { load: (source: ArrayBuffer) => Promise<void>; destroy: () => void }

/** Loads the bytes; a viewer that fails to load is taken down before the error goes on. */
async function loaded<T extends Loadable>(viewer: T, bytes: ArrayBuffer): Promise<T> {
  try {
    await viewer.load(bytes)
    return viewer
  } catch (caught) {
    viewer.destroy()
    throw caught
  }
}

const openWithOoxml: OfficeOpen = async (container, format, bytes, onPosition) => {
  if (format === "xlsx") {
    const { XlsxViewer } = await import("@silurus/ooxml/xlsx")
    const viewer = await loaded(new XlsxViewer(container, { ...LOAD, onSheetChange: onPosition }), bytes)
    onPosition(viewer.sheetIndex, viewer.sheetCount)
    return {
      goTo: (index) => { viewer.goToSheet(index).catch(() => undefined) },
      zoom: () => undefined,
      destroy: () => { viewer.destroy() },
    }
  }
  if (format === "pptx") {
    const { PptxScrollViewer } = await import("@silurus/ooxml/pptx")
    const viewer = await loaded(new PptxScrollViewer(container, { ...SCROLL, onVisibleSlideChange: (top, total) => { onPosition(top, total) } }), bytes)
    onPosition(0, viewer.slideCount)
    return {
      goTo: (index) => { viewer.scrollToSlide(index, { behavior: "auto" }) },
      zoom: (step) => { if (step === "in") viewer.zoomIn(); else if (step === "out") viewer.zoomOut(); else viewer.fitWidth() },
      destroy: () => { viewer.destroy() },
    }
  }
  const { DocxScrollViewer } = await import("@silurus/ooxml/docx")
  const viewer = await loaded(new DocxScrollViewer(container, { ...SCROLL, onVisiblePageChange: (top, total) => { onPosition(top, total) } }), bytes)
  onPosition(0, viewer.pageCount)
  return {
    goTo: (index) => { viewer.scrollToPage(index, { behavior: "auto" }) },
    zoom: (step) => { if (step === "in") viewer.zoomIn(); else if (step === "out") viewer.zoomOut(); else viewer.fitWidth() },
    destroy: () => { viewer.destroy() },
  }
}

export const officeRuntime: { open: OfficeOpen } = { open: openWithOoxml }
