/** The memory graph's own texts, in English, Chinese and Spanish: what a screen reader hears of the canvas. */
import type { StringTables } from "./i18n.ts"

const en = {
  "label": "Memory graph: {m} {m|memory|memories}, {f} {f|file|files}",
  "keys": "Arrow keys move between nodes. Enter opens the node. Plus and minus zoom, 0 fits the graph. Escape clears the selection.",
  "node.memory": "Memory",
  "node.file": "File, {n} {n|memory|memories}",
  "loading": "Loading graph…",
}

export type GraphKey = keyof typeof en

const zh: Record<GraphKey, string> = {
  "label": "记忆图谱：{m} 条记忆，{f} 个文件",
  "keys": "方向键在节点间移动。回车打开节点。加号和减号缩放，0 适应窗口。Esc 取消选中。",
  "node.memory": "记忆",
  "node.file": "文件，{n} 条记忆",
  "loading": "正在加载图谱…",
}

const es: Record<GraphKey, string> = {
  "label": "Grafo de memoria: {m} {m|memoria|memorias}, {f} {f|archivo|archivos}",
  "keys": "Las flechas mueven entre nodos. Intro abre el nodo. Más y menos cambian el zoom, 0 ajusta el grafo. Escape quita la selección.",
  "node.memory": "Memoria",
  "node.file": "Archivo, {n} {n|memoria|memorias}",
  "loading": "Cargando el grafo…",
}

export const GRAPH_STRINGS: StringTables<GraphKey> = { en, zh, es }
