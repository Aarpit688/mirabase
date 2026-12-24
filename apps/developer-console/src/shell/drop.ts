/**
 * Adding files by dropping them, and who may add them where. Shared by the Files page, Home's drop area and the pages
 * of today (`file-writes.tsx` re-exports these).
 */
import { useRef, useState, type DragEvent } from "react"

import type { Capability, Space } from "../api.ts"
import type { MessageKey } from "../i18n.ts"
import { isWithin } from "../upload.ts"

/**
 * Why the console cannot add files in `folder` of this Space, or `undefined` when it can. `adds`: whether this console
 * adds content at all (`addsContent`). Capabilities not read yet count as allowed (the server still decides), the same as
 * the delete buttons (`permissionsFor`).
 */
export function writeReason(
  adds: boolean, capabilities: readonly Capability[] | undefined,
  space: Pick<Space, "access_role" | "write_root"> | undefined, folder: string,
): MessageKey | undefined {
  if (!adds) return "perm.fileWritesKey"
  if (capabilities !== undefined && !capabilities.includes("knowledge:write")) return "perm.needWrite"
  if (space?.access_role === "viewer") return "perm.viewer"
  if (space?.write_root !== undefined && !isWithin(folder, space.write_root)) return "perm.outsideWriteRoot"
  return undefined
}

/** The folder a drop lands in: the folder row it was dropped on, the folder of the file row, else the current folder. */
export function dropFolderOf(target: EventTarget | null, fallback: string): string {
  const element = target instanceof Element ? target.closest("[data-drop-folder]") : null
  return element?.getAttribute("data-drop-folder") ?? fallback
}

type DroppedEntry = { readonly isDirectory: boolean }
type DroppedItem = { readonly kind: string; getAsFile(): File | null; webkitGetAsEntry?: () => DroppedEntry | null }

/** The files of a drop. Folders are left out (and counted): their contents would need a walk the browser does not give for all of them. */
export function droppedFiles(transfer: { readonly items?: ArrayLike<DroppedItem>; readonly files: ArrayLike<File> }): { readonly files: readonly File[]; readonly folders: number } {
  const items = transfer.items === undefined ? [] : Array.from(transfer.items)
  if (items.length === 0) return { files: Array.from(transfer.files), folders: 0 }
  const files: File[] = []
  let folders = 0
  for (const item of items) {
    if (item.kind !== "file") continue
    if (item.webkitGetAsEntry?.()?.isDirectory === true) {
      folders += 1
      continue
    }
    const file = item.getAsFile()
    if (file !== null) files.push(file)
  }
  return { files, folders }
}

/**
 * Handlers that make an area take dropped files. `over` is the folder the files would land in while something is
 * dragged over it, `undefined` otherwise; only drags that carry files count (dragging text or a row does nothing).
 */
export function useDropZone(
  enabled: boolean,
  folder: string,
  onDrop: (files: readonly File[], folder: string, folders: number) => void,
  /** Writes are off here: a dropped file is refused with this call (and still kept from replacing the console tab). */
  refused?: () => void,
) {
  const [over, setOver] = useState<string | undefined>(undefined)
  const depth = useRef(0)
  const carriesFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes("Files")
  const reset = () => { depth.current = 0; setOver(undefined) }
  return {
    over,
    handlers: enabled
      ? {
        onDragEnter: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          depth.current += 1
          setOver(dropFolderOf(event.target, folder))
        },
        onDragOver: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
          const landing = dropFolderOf(event.target, folder)
          setOver((current) => (current === landing ? current : landing))
        },
        onDragLeave: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          depth.current = Math.max(0, depth.current - 1)
          if (depth.current === 0) setOver(undefined)
        },
        onDrop: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          const landing = dropFolderOf(event.target, folder)
          reset()
          const { files, folders } = droppedFiles(event.dataTransfer)
          onDrop(files, landing, folders)
        },
      }
      // The browser opens a file dropped on a page and replaces the console with it. Always take the drop, then say why not.
      : refused === undefined
        ? {}
        : {
          onDragOver: (event: DragEvent) => {
            if (!carriesFiles(event)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "none"
          },
          onDrop: (event: DragEvent) => {
            if (!carriesFiles(event)) return
            event.preventDefault()
            refused()
          },
        },
  }
}
