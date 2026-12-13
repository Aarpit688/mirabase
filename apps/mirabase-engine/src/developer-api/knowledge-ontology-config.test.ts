import { expect, test } from "vitest"

import { knowledgeOntologyMode } from "./knowledge-ontology-config.js"

test("the ontology switch is off by default, read only with the developer API on, and refuses a wrong value", () => {
  expect(knowledgeOntologyMode({})).toBe("off")
  expect(knowledgeOntologyMode({ MIRABASE_KNOWLEDGE_ONTOLOGY: "on" })).toBe("off")
  expect(knowledgeOntologyMode({ MIRABASE_KNOWLEDGE_ONTOLOGY: "nonsense" })).toBe("off")
  // The knowledge layer must be on too: without it every value is off, but a wrong value still fails at startup.
  const apiOnly = { MIRABASE_DEVELOPER_API: "on" }
  expect(knowledgeOntologyMode({ ...apiOnly, MIRABASE_KNOWLEDGE_ONTOLOGY: "on" })).toBe("off")
  expect(knowledgeOntologyMode({ ...apiOnly, MIRABASE_KNOWLEDGE_ONTOLOGY: "shadow", MIRABASE_KNOWLEDGE_MAP: "off" })).toBe("off")
  expect(() => knowledgeOntologyMode({ ...apiOnly, MIRABASE_KNOWLEDGE_ONTOLOGY: "yes" })).toThrow(/^MIRABASE_KNOWLEDGE_ONTOLOGY is invalid/u)
  const api = { MIRABASE_DEVELOPER_API: "on", MIRABASE_KNOWLEDGE_MAP: "on" }
  expect(knowledgeOntologyMode(api)).toBe("off")
  expect(knowledgeOntologyMode({ ...api, MIRABASE_KNOWLEDGE_ONTOLOGY: " Shadow " })).toBe("shadow")
  expect(knowledgeOntologyMode({ ...api, MIRABASE_KNOWLEDGE_ONTOLOGY: "on" })).toBe("on")
  expect(() => knowledgeOntologyMode({ ...api, MIRABASE_KNOWLEDGE_ONTOLOGY: "yes" })).toThrow(/^MIRABASE_KNOWLEDGE_ONTOLOGY is invalid/u)
})
