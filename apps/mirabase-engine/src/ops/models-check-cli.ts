/**
 * Checks the models this engine is configured with (`ops/models-check.ts`), from inside its environment.
 *
 * Exit code 1 when a configured model fails a call; a slot that is off, and a warning, are not failures. `--deep`
 * sends two longer calls per endpoint and one image to the OCR provider, which a paid provider bills.
 */

import { safeErrorText } from "../observability/redaction.js"
import { checkModels, formatModelRows, parseModelsCheckArgs } from "./models-check.js"

const usage = `Usage:
  node dist/ops/models-check-cli.js           Print a table of model checks
  node dist/ops/models-check-cli.js --deep    Also test summaries, distillation and OCR (may incur charges)
  node dist/ops/models-check-cli.js --json    Print the rows as one JSON line
  node dist/ops/models-check-cli.js --help    Show this help without calling models (also -h)`

try {
  const { deep, json, help } = parseModelsCheckArgs(process.argv.slice(2))
  if (help) {
    console.log(usage)
  } else {
    const rows = await checkModels(process.env, {}, { deep })
    console.log(json ? JSON.stringify(rows) : formatModelRows(rows))
    if (rows.some((row) => row.status === "failed")) process.exitCode = 1
  }
} catch (error) {
  console.error("models check failed:", safeErrorText(error))
  process.exitCode = 1
}
