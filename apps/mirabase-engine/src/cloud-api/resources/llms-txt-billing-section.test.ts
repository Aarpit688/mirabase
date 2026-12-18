import { expect, test } from "vitest"

import { developerLlmsTxt, LLMS_TXT_BILLING, type DeveloperLlmsTxtFeatures } from "./developer-discovery-routes.js"

// The prepaid-token section of `/llms.txt`: the generic one, or the text of the extension that installs the billing
// routes (`HostedExtension.llmsTxtBilling`, passed as `billingSection`).

const OFF: DeveloperLlmsTxtFeatures = { memoryDreaming: false, accountApproval: undefined, memoryEvidence: false }
const URLS = { baseUrl: undefined }
const SECTION = "\n## Prepaid tokens\n\nThe section of this deployment.\n"

test("without prepaid tokens there is no billing section, whatever text was supplied", () => {
  const plain = developerLlmsTxt(OFF, URLS)
  expect(plain).not.toContain("## Prepaid tokens")
  expect(developerLlmsTxt({ ...OFF, billingSection: SECTION }, URLS)).toBe(plain)
})

test("with prepaid tokens the generic section is used unless the extension supplies its own", () => {
  const plain = developerLlmsTxt(OFF, URLS)
  expect(developerLlmsTxt({ ...OFF, billing: {} }, URLS)).toBe(plain + LLMS_TXT_BILLING)
  expect(developerLlmsTxt({ ...OFF, billing: {}, billingSection: SECTION }, URLS)).toBe(plain + SECTION)
})
