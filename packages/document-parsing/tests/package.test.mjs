import { test } from "node:test";
import assert from "node:assert/strict";
test("compiled public entry resolves and deep imports fail", async () => {
  const api = await import("@mirabase/document-parsing");
  assert.deepEqual(Object.keys(api).sort(), ["ArgvProcessError", "MAX_OCR_LINES", "MAX_OCR_PAGES", "MAX_POSITIONAL_META_ENTRIES", "PARSER_VERSION", "ParsingNotConfiguredError", "PermanentProcessingError", "assembleAudio", "assembleOcr", "audioSegmentsMeta", "createMediaParsers", "createPdfTextExtractor", "createRecognitionReader", "createSpatialOcrExtractor", "createSpeechProcessor", "decodeTextBytes", "decodeTextFile", "detectBinarySignature", "emptyFileDocument", "firstLineTitle", "foldCjkRadicals", "noRecallableDocument", "normalizeDocumentText", "ocrRegionsMeta", "runHostCommand", "startsWithBytes", "toPagedBlock"]);
  for (const path of ["src/domain/chunk.ts", "dist/domain/chunk.js", "package.json"]) {
    await assert.rejects(import(`@mirabase/document-parsing/${path}`), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
  }
});
