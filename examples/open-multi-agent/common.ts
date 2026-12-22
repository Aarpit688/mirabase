// What the three processes have in common: the store, a model that needs no key, and two small helpers.
import { setTimeout as sleep } from "node:timers/promises";

import { Mirabase } from "@mirabase/sdk/developer";
import type { LLMAdapter, LLMMessage, LLMResponse } from "@open-multi-agent/core";

import { MirabaseStore } from "./mirabase-store.ts";

/** The first argument of every script. Processes that get the same name work on the same run. */
export const run = process.argv[2];
if (!run) throw new Error("Pass the name of the run, for example: node writer.ts demo-1");

/** The example has a Space of its own, created on first use. */
const client = await new Mirabase().spaceFor("example-open-multi-agent", { name: "Example: Open Multi-Agent" });
export const store = new MirabaseStore({ client, root: `/open-multi-agent/${run}` });

/** Prints a line of the story with the process it happened in. */
export function say(who: string, what: string): void {
  console.log(`${who.padEnd(10)} (process ${process.pid})  ${what}`);
}

/** Looks once a second until there is something to return. */
export async function until<T>(look: () => Promise<T | undefined>): Promise<T> {
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    await sleep(1000);
  }
}

/** A scripted model: `reply` computes the answer from the last message. Replace it with a provider and a model name. */
export function scripted(reply: (last: LLMMessage["content"][number]) => LLMResponse["content"][number]): LLMAdapter {
  return {
    name: "scripted",
    async chat(messages, { model }) {
      const content = reply(messages.at(-1)!.content.at(-1)!);
      return {
        id: "scripted",
        model,
        content: [content],
        stop_reason: content.type === "tool_use" ? "tool_use" : "end_turn",
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    },
    async *stream() {
      yield { type: "done", data: {} };
    },
  };
}
