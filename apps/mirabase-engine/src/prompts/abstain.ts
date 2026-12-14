// The abstain sentence: a protocol between the engine and the answering model, and a wire value for clients.
//
// The answer prompts tell the model to output this sentence when evidence is insufficient; the answer paths match on
// it to clear citations and report `abstained`. Both sides must use the same string constant, or abstentions are
// silently treated as normal answers.
//
// This module has no dependencies so that every layer can import it, including adapters, which do not import the
// contract modules.
//
// With `MIRABASE_RERANK_MIN_SCORE=off` a non-empty library always yields candidates, so abstaining depends entirely on
// this protocol.

export const ABSTAIN_MARKER = "暂时没有这个问题的答案"

export const ABSTAIN_ANSWER = `知识库里${ABSTAIN_MARKER}。`

// The developer API's abstain token. `ABSTAIN_ANSWER` is the App's Chinese sentence with the App's guidance
// ("save related content, rephrase, or turn on web search"); told to print it, an English answer could end in Chinese,
// and a partial answer ending with it was not an abstain and reached the developer as mixed-language text. On `/v2`
// the model prints this token instead (`SYSTEM_PROMPT_DEVELOPER`), the server recognizes it and strips it, and the
// developer sees `status: "abstained"` with `answer: ""`, or the partial answer without the token.
export const DEVELOPER_ABSTAIN_SENTINEL = "<<NO_ANSWER>>"
