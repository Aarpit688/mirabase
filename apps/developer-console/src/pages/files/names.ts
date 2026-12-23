/**
 * Names a person reads in a file's inspector in place of machine strings: the client that wrote or read a file
 * (`claude-code` as its product's name, said once) and the format of a file (`text/markdown` as Markdown).
 */
import { clientOfName, connectClient, localText } from "../../connect-clients.ts"
import { lookup, type Language } from "../../i18n.ts"

/**
 * The name of a client: the product behind a client name the console knows (`claude-code`, `cursor-vscode`), else the
 * words for a client code of the request log (`sdk-python` as Python SDK); nothing for a name it does not know.
 */
export function clientLabel(client: string | undefined, language: Language): string | undefined {
  if (client === undefined) return undefined
  const id = clientOfName(client)
  if (id !== undefined) return localText(connectClient(id).name, language)
  const words = lookup(language, `kn.client.${client}`, "")
  return words === "" ? undefined : words
}

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/gu, "")

/**
 * Who wrote or read: the client's product name, with the key's or connection's name in front only when that name
 * says something else. A generated name (`Agent · claude-code · 2026-12-01`) repeats the client, so it is left out.
 */
export function whoText(by: string | undefined, client: string | undefined, language: Language): string | undefined {
  const label = clientLabel(client, language) ?? client
  if (label === undefined) return by
  if (by === undefined || by === label) return label
  const said = slug(by)
  const repeats = said.includes(slug(label)) || (client !== undefined && said.includes(slug(client)))
  return repeats ? label : `${by} · ${label}`
}

const FORMATS: Readonly<Record<string, string>> = {
  "text/markdown": "Markdown", "text/csv": "CSV", "text/tab-separated-values": "TSV", "text/html": "HTML", "application/json": "JSON",
  "application/pdf": "PDF", "application/xml": "XML", "text/xml": "XML", "application/x-yaml": "YAML", "text/yaml": "YAML",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word", "application/msword": "Word",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel", "application/vnd.ms-excel": "Excel",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint", "application/vnd.ms-powerpoint": "PowerPoint",
  "image/png": "PNG", "image/jpeg": "JPEG", "image/gif": "GIF", "image/webp": "WebP", "image/svg+xml": "SVG",
  "audio/mpeg": "MP3", "audio/wav": "WAV", "video/mp4": "MP4", "video/quicktime": "QuickTime",
}

/** The format of a file as its name: by media type, else the extension in capitals, else the media type itself. */
export function formatName(mediaType: string, path: string): string {
  const known = FORMATS[mediaType.split(";")[0]?.trim().toLowerCase() ?? ""]
  if (known !== undefined) return known
  const extension = /\.([a-z0-9]{1,5})$/iu.exec(path)?.[1]
  return extension === undefined || mediaType === "text/plain" ? mediaType : extension.toUpperCase()
}
