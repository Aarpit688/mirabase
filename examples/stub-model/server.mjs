#!/usr/bin/env node
// A stand-in for an OpenAI-compatible chat model, for running the examples against `pnpm dev:stack` without a model
// key. It is not a language model: it quotes the sentence of the evidence or context that shares the most words with
// the question, cited; classification calls a user's conversation personal; memory distillation keeps every user
// sentence as a fact; other JSON requests get `{}`. Nothing leaves the machine.
//
//   node examples/stub-model/server.mjs            # listens on 127.0.0.1:4414 (STUB_MODEL_HOST, STUB_MODEL_PORT)
//
// STUB_MODEL_DOCUMENTS=on also treats saved files as the user's own notes: classification calls them personal and
// distillation keeps the first few prose sentences of a file as facts (code, tables, links and numbers are skipped).
// The starter deployment (compose.quickstart.yml) turns it on so that memories extracted from a file can be shown
// without a model. It cannot tell what is worth remembering: connect a real model before importing your own files.
//
// Point the engine at it in the core checkout's `.env.dev`:
//   LLM_BASE_URL=http://127.0.0.1:4414/v1
//   LLM_MODEL=stub-answer
//   LLM_API_KEY=stub-not-a-secret
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.STUB_MODEL_PORT ?? 4414);
const host = process.env.STUB_MODEL_HOST ?? "127.0.0.1";
const documents = process.env.STUB_MODEL_DOCUMENTS === "on";
const log = process.env.STUB_MODEL_LOG;

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === "string" ? part : (part?.text ?? ""))).join("");
  return "";
}

/** Lower-cased words with a crude stem (abstaining, abstain -> abstain), so a question matches its evidence. */
const stem = (word) => word.replace(/(ing|ed|es|s)$/u, "") || word;
const words = (value) => new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
const META = /^(时间|来源|归因|状态|可信度|Time|Source|Attribution)[：:]/u;
const STOP = new Set("a an the and or but of to in on at for with by is are was were be i you we it my me do does what which who when where how should can".split(" "));

/** The sentence of these `[cN]` blocks that shares the most words with `question`, cited, or undefined. */
function bestSentence(blocks, question) {
  const asked = [...words(question)].filter((word) => !STOP.has(word));
  let best = { score: 0, text: undefined };
  for (const [id, body] of blocks) {
    const passage = body
      .split("\n")
      .filter((line) => !META.test(line.trim()))
      .map((line) => line.replace(/^\[[^\]\n]*\] (user|assistant): /u, ""))
      .join("\n");
    for (const sentence of passage.split(/(?<=[.!?。！？])\s+|\n+/u)) {
      const clean = sentence.replace(/^[\s>#*-]+/u, "").trim();
      if (clean === "") continue;
      const have = words(clean);
      const score = asked.filter((word) => have.has(word)).length;
      if (score > best.score) best = { score, text: `${clean.slice(0, 240)} [${id}]` };
    }
  }
  return best.text;
}

/** `[cN] header` blocks in a text, each with the lines under it. */
function blocksOf(text) {
  return [...text.matchAll(/^\[(c\d+)\][^\n]*\n([\s\S]*?)(?=^\[c\d+\]|^\S+：\s*$|^问题：|^Question:|^<\/mirabase_context>|(?![\s\S]))/gmu)].map(
    ([, id, body]) => [id, body],
  );
}

/**
 * Memory distillation: one fact per thing a user said in the batch, quoted verbatim, so the per-user memory example
 * has memories to show. A real model decides what is worth remembering; this one keeps every user sentence.
 */
function distill(prompt) {
  const facts = [];
  for (const line of prompt.split("\n")) {
    if (!line.startsWith("{") || !line.includes('"id"')) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const date = String(event.capturedAt ?? "").slice(0, 10).replaceAll("-", "");
    const said = [...String(event.text ?? "").matchAll(/\] user: ([^\n]+)/gu)];
    if (said.length === 0 && documents) {
      facts.push(...documentFacts(event, date));
      continue;
    }
    for (const match of said) {
      const sentence = match[1].trim().slice(0, 300);
      if (sentence === "") continue;
      const slug = createHash("sha1").update(`${event.id}:${sentence}`).digest("hex").slice(0, 10);
      facts.push({
        id: `fact_${date}_preference_${slug}`,
        kind: "preference",
        statement: `The user said: ${sentence}`,
        status: "active",
        reviewState: "none",
        sources: [{ rawEventId: event.id, quote: sentence }],
      });
    }
  }
  return JSON.stringify({ memoryFacts: facts, episodeRelations: [] });
}

/** How many sentences of one file become facts. A real model picks what is worth remembering; this one cannot. */
const DOCUMENT_FACT_LIMIT = 5;

/**
 * Whether a line of a file reads as a sentence of prose. Code, configuration, tables, links, identifiers and numbers
 * (a phone number, a hash, a path) are not: kept as "memories" they bury the few lines that say something.
 */
export function isProse(sentence) {
  if (sentence.length < 12 || sentence.length > 300) return false;
  if (/[{}<>;=`|\\]|\(\)|=>|::|\/\/|^[$#@%!]/u.test(sentence)) return false;
  const solid = sentence.replace(/\s/gu, "");
  const letters = (solid.match(/\p{L}/gu) ?? []).length;
  const digits = (solid.match(/\p{N}/gu) ?? []).length;
  if (letters < solid.length * 0.7 || digits > solid.length * 0.15) return false;
  // Three words, or a run of script written without spaces (Chinese, Japanese).
  const spaced = sentence.split(/\s+/u).filter((word) => /\p{L}/u.test(word)).length;
  const unspaced = (sentence.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length;
  return spaced >= 3 || unspaced >= 8;
}

/** The text of a file without what is never prose: front matter, fenced code, headings. */
function proseLines(text) {
  const lines = String(text ?? "").split("\n");
  const kept = [];
  let fence = false;
  let frontMatter = lines[0]?.trim() === "---";
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (frontMatter) {
      if (index > 0 && trimmed === "---") frontMatter = false;
      continue;
    }
    if (/^(```|~~~)/u.test(trimmed)) {
      fence = !fence;
      continue;
    }
    if (fence || trimmed.startsWith("#")) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

/**
 * STUB_MODEL_DOCUMENTS=on: the first few prose sentences of a file, each quoted verbatim as a fact. Enough to show
 * that a memory points at the version of the file it came from; not a judgement of what the file says.
 */
function documentFacts(event, date) {
  const facts = [];
  const sentences = proseLines(event.text)
    .split(/(?<=[.!?。！？])\s+|\n+/u)
    .map((sentence) => sentence.replace(/^[\s>*-]+/u, "").replace(/^\d+[.)]\s+/u, "").trim())
    .filter(isProse);
  for (const sentence of sentences.slice(0, DOCUMENT_FACT_LIMIT)) {
    const quote = sentence;
    const slug = createHash("sha1").update(`${event.id}:${quote}`).digest("hex").slice(0, 10);
    facts.push({
      id: `fact_${date}_note_${slug}`,
      // What a file says is `summary` in the engine's kinds; `preference` is how the user wants things done.
      kind: "summary",
      statement: quote,
      status: "active",
      reviewState: "none",
      sources: [{ rawEventId: event.id, quote }],
    });
  }
  return facts;
}

/**
 * Classification: a user's own conversation is personal (so memories are distilled from it), anything else is
 * external material. A real model reads the content; this one only looks at the source type.
 */
function classify(prompt) {
  const tags = [];
  for (const line of prompt.split("\n")) {
    if (!line.startsWith("{") || !line.includes('"id"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const conversation = String(record.sourceType ?? "").includes("conversation") || documents;
    tags.push({
      rawEventId: record.id,
      collection: "notes",
      topics: [],
      contentRole: conversation ? "authored" : "consumed",
      userRelation: conversation ? "personal" : "external",
      relationReason: conversation ? "stub: a conversation with the user" : "stub: saved material",
      confidence: 0.6,
      readingSuitability: conversation ? "not_readable" : "uncertain",
    });
  }
  return JSON.stringify({ tags });
}

/** The context at the end of a message. */
const CONTEXT = /<mirabase_context>\n(?:(?!<mirabase_context>)[\s\S])*<\/mirabase_context>\s*$/u;

/**
 * The reply the stub gives to one chat request:
 * - a Mirabase answer request (the last message lists evidence as `[cN]` blocks and asks a question): the evidence
 *   sentence that shares the most words with the question, cited;
 * - a chat request with Mirabase context (`<mirabase_context>`, from a memory integration, at the end of the user
 *   messages or in a system message): the same, from the context, or a plain "nothing yet" when the context does not
 *   touch the question;
 * - memory distillation (the prompt asks for `memoryFacts`): see `distill`;
 * - classification (the prompt asks for `tags` with `userRelation`): see `classify`;
 * - anything else that wants JSON (classification): `{}`.
 */
export function reply(messages, body = {}) {
  const all = messages.map((message) => text(message.content));
  const last = all.at(-1) ?? "";
  const wantsJson = body.response_format !== undefined || /\bjson\b/iu.test(all[0]?.slice(0, 2000) ?? "");
  // In an answer request the question comes last; context that a memory integration added ends its message.
  const evidence = CONTEXT.test(last) ? [] : blocksOf(last);
  if (evidence.length > 0) {
    const question = last.match(/(?:问题：|Question:)([\s\S]*)$/u)?.[1] ?? last;
    const first = evidence[0][1].split("\n").find((line) => line.trim() !== "" && !META.test(line.trim()) && !line.startsWith("#"));
    return bestSentence(evidence, question) ?? `${(first ?? "").trim().slice(0, 240)} [${evidence[0][0]}]`;
  }
  if (all[0]?.includes('"memoryFacts"') === true) return distill(last);
  if (all[0]?.includes('"userRelation"') === true && all[0].includes('"tags"')) return classify(last);
  if (wantsJson) return "{}";
  const userTurns = messages.filter((message) => message.role === "user").map((message) => text(message.content));
  const question = (userTurns.at(-1) ?? last).replace(CONTEXT, "");
  // The newest context first: of two sentences that fit equally well, it has the one to quote.
  const context = all.flatMap((value) => CONTEXT.exec(value)?.[0] ?? []).reverse();
  const found = bestSentence(context.flatMap(blocksOf), question);
  if (found !== undefined) return `From your notes: ${found}`;
  return "I have nothing on that yet.";
}

createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) {
      response.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const content = reply(messages, body);
    if (log) appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), messages, content })}\n`);
    const base = { id: "chatcmpl-stub", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: body.model ?? "stub" };
    if (body.stream === true) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      for (const piece of content.match(/.{1,24}/gsu) ?? []) {
        response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
      }
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      response.end("data: [DONE]\n\n");
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      ...base,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    }));
  });
}).listen(port, host, () => console.log(`stub model on http://${host}:${port}/v1 (not a real model)`));
