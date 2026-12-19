import { Mirabase } from "@mirabase/sdk";
import { expect, test } from "vitest";
import type { Target } from "../src/index.js";

test("the SDK client is a Target without a cast (checked by pnpm typecheck)", () => {
  const target: Target = new Mirabase({ baseUrl: "http://127.0.0.1:9", apiKey: "test-only", maxRetries: 0 });
  expect(typeof target.memories.create).toBe("function");
  expect(typeof target.memories.correct).toBe("function");
  expect(typeof target.entries.update).toBe("function");
});
