import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { expect, test } from "vitest"

import { createDeveloperSpecReader } from "../cloud-api/resources/developer-discovery-routes.js"
import { MIRABASE_DEVELOPER_PUBLIC_SPEC_SHA256, MIRABASE_DEVELOPER_SPEC_SHA256 } from "../version.js"

// `GET /v2/openapi.yaml` serves the public developer document only while its bytes match the digest in `version.ts`,
// and answers 503 otherwise. Regenerating the document (a TypeSpec upgrade is enough) without updating the two
// literals by hand leaves the route unavailable with every other test still green, so this pins both digests to the
// committed files and reads the document through the same reader the route uses.

const DEVELOPER_SPEC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../schema/tsp-output/developer")

function sha256Of(file: string): string {
  return createHash("sha256").update(readFileSync(resolve(DEVELOPER_SPEC_DIR, file))).digest("hex")
}

test("version.ts pins the digests of the committed developer documents", () => {
  expect(MIRABASE_DEVELOPER_SPEC_SHA256).toBe(sha256Of("openapi.yaml"))
  expect(MIRABASE_DEVELOPER_PUBLIC_SPEC_SHA256).toBe(sha256Of("openapi.public.yaml"))
})

test("the reader behind GET /v2/openapi.yaml serves the public developer document", async () => {
  const served = await createDeveloperSpecReader()()
  expect(served).toBe(readFileSync(resolve(DEVELOPER_SPEC_DIR, "openapi.public.yaml"), "utf8"))
})

test("a document whose digest does not match is refused with 503", async () => {
  const locations = [pathToFileURL(resolve(DEVELOPER_SPEC_DIR, "openapi.public.yaml"))]
  await expect(createDeveloperSpecReader(locations, "0".repeat(64))()).rejects.toMatchObject({ code: "spec_unavailable", status: 503 })
})
