/**
 * Where the console opens things, in one place the engine's MCP text can use without importing the console app
 * (`apps/developer-console` is a standalone package). `console-links.test.ts` reads the console's own `routes.ts` and
 * `redirects.test.ts` and fails when this file and the console disagree, so a link an agent hands to a person always
 * lands on a real page.
 */

/** The pages of the console (`apps/developer-console/src/routes.ts`). Which of them an edition has is its own choice. */
export const CONSOLE_ROUTE_PATHS = [
  "/", "/files", "/knowledge", "/memory", "/context", "/agents", "/activity", "/reviews", "/spaces", "/team",
  "/usage", "/billing",
] as const
export type ConsoleRoutePath = (typeof CONSOLE_ROUTE_PATHS)[number]
/** A page, or one view of it: `/activity?view=queue`. */
export type ConsoleLink = ConsoleRoutePath | `${ConsoleRoutePath}?${string}`

/** A record the console can open: a file on the Files page, a memory on the Memory page. */
export type RecordRef = { readonly kind: "file" | "memory"; readonly id: string }

/** `memory:<id>` / `file:<id>`: the value of `?select=`. */
export function recordParam(ref: RecordRef): string {
  return `${ref.kind}:${ref.id}`
}

/** The record in a `?select=` value; anything else is no record. */
export function parseRecordParam(value: string | null | undefined): RecordRef | undefined {
  if (value === null || value === undefined) return undefined
  const at = value.indexOf(":")
  if (at < 0) return undefined
  const kind = value.slice(0, at)
  const id = value.slice(at + 1)
  if ((kind !== "file" && kind !== "memory") || id === "") return undefined
  return { kind, id }
}

/** Where a record opens: its page, with the detail card of that record open. */
export function recordHref(ref: RecordRef): string {
  const page = ref.kind === "file" ? "/files" : "/memory"
  return `${page}?select=${encodeURIComponent(recordParam(ref))}`
}

/**
 * The console page a link opens. Like the console's own router, an address that is no page falls back to `/`, so a
 * test that wants a real page asserts `routeOf(link) !== "/"` (or that the link is the Overview itself).
 */
export function routeOf(link: string): ConsoleRoutePath {
  let pathname: string
  try {
    pathname = new URL(link, "https://console.invalid").pathname
  } catch {
    return "/"
  }
  return CONSOLE_ROUTE_PATHS.find((path) => path === pathname) ?? "/"
}
