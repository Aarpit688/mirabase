import type { AnswerProvider } from "../adapters/llm.js"

/**
 * An answer model that is configured (it does not set `configured: false`), for suites that check what a deployment with
 * a model lists and says. Without one the engine of a test fixture is the no-op provider, and `mira.answer` is neither
 * listed nor mentioned (`answerUnavailable`).
 */
export const CONFIGURED_ANSWERER: AnswerProvider = {
  async generateAnswer() {
    return { kind: "generated", answer: "stub answer" }
  },
}
