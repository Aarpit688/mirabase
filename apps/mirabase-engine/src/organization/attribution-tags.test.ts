import { expect, test } from "vitest"

import { hashBytes, hashParts } from "../processing-contracts/hashing.js"
import { attributionTagsCurrentParams, attributionTagsCurrentSql } from "./attribution-tags.js"
import { CLASSIFICATION_KEY_PREFIX } from "./classification.js"

test("the SQL fingerprint prefix matches the classifier's framed digest after existing parameters", () => {
  const params: unknown[] = ["tenant", "entry"]
  const slots = attributionTagsCurrentParams(params)
  expect(slots).toEqual({ markerPrefixParam: "$3", fingerprintFrameParam: "$4" })
  expect(params[2]).toBe(CLASSIFICATION_KEY_PREFIX)
  const sql = attributionTagsCurrentSql({ ...slots, tags: "t", entry: "e", version: "v", document: "d" })
  expect(sql).toContain("marker.key = $3 || e.id")
  expect(sql).toContain("$4 || octet_length(COALESCE(d.content, ''))")
  for (const text of ["", "中文;:", "release 🗓"]) {
    const sqlFrame = `${String(params[3])}${Buffer.byteLength(text, "utf8")}:${text};`
    expect(hashBytes(sqlFrame)).toBe(hashParts(["auto-classify-v1", CLASSIFICATION_KEY_PREFIX, text]))
  }
})
