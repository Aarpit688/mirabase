/**
 * The Office viewer and its library load only when a Word, PowerPoint or Excel file is opened (`pages/files/ContentTab.tsx`).
 * When its code cannot be loaded (an asset gone after an upgrade while the page was open, a dropped connection), the
 * file's text is shown instead of the error reaching the page. `load` is a seam for tests.
 */
type OfficeViewer = typeof import("./office/OfficeView.tsx").OfficeView

export const officeViewLoader = { load: (): Promise<OfficeViewer> => import("./office/OfficeView.tsx").then((module) => module.OfficeView) }
