/**
 * The words of the shared parts that are not in the frame's table: the state marks, the results of copying, the
 * sentence for a verb that failed, the file a statement came from, the pickers of a filter bar.
 */
import { stringsOf, type Language } from "../i18n.ts"

const en = {
  "state.review": "To review",
  "state.replaced": "Replaced",
  "state.rejected": "Rejected",
  "state.failed": "Failed",
  "state.processing": "Processing",
  "copied.path": "Path copied",
  "copied.id": "ID copied",
  "copied.link": "Link copied",
  "copied.request": "Request copied",
  "copied.text": "Copied",
  "copy.failed": "The browser did not allow copying.",
  "couldNot": "Could not {what}. {why}",
  "came.open": "Open file",
  "pick.any": "Any",
  "pick.remove": "Remove filter {name}",
}

export type XKey = keyof typeof en

export const X_STRINGS: Readonly<Record<Language, Readonly<Record<XKey, string>>>> = {
  en,
  zh: {
    "state.review": "待审核",
    "state.replaced": "已被取代",
    "state.rejected": "已否决",
    "state.failed": "失败",
    "state.processing": "处理中",
    "copied.path": "已复制路径",
    "copied.id": "已复制 ID",
    "copied.link": "已复制链接",
    "copied.request": "已复制请求",
    "copied.text": "已复制",
    "copy.failed": "浏览器不允许复制。",
    "couldNot": "未能{what}。{why}",
    "came.open": "打开文件",
    "pick.any": "不限",
    "pick.remove": "移除筛选条件 {name}",
  },
  es: {
    "state.review": "Por revisar",
    "state.replaced": "Reemplazada",
    "state.rejected": "Rechazada",
    "state.failed": "Con error",
    "state.processing": "En proceso",
    "copied.path": "Ruta copiada",
    "copied.id": "ID copiado",
    "copied.link": "Enlace copiado",
    "copied.request": "Solicitud copiada",
    "copied.text": "Copiado",
    "copy.failed": "El navegador no permitió copiar.",
    "couldNot": "No se pudo {what}. {why}",
    "came.open": "Abrir archivo",
    "pick.any": "Cualquiera",
    "pick.remove": "Quitar el filtro {name}",
  },
}

/** `xText(language)("copied.path")`: the shared parts' own words outside a component. */
export const xText = stringsOf(X_STRINGS)
