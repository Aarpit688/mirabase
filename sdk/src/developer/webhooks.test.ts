import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { verifyStandardWebhook, verifyWebhookSignature } from "./webhooks.js";

interface MirabaseVectorFile {
  readonly defaults: {
    readonly secret: string;
    readonly body: string;
    readonly nowSeconds: number;
    readonly toleranceSeconds: number;
  };
  readonly cases: ReadonlyArray<{
    readonly name: string;
    readonly header: string;
    readonly expected: boolean;
    readonly secret?: string;
    readonly body?: string;
    readonly nowSeconds?: number;
    readonly toleranceSeconds?: number;
  }>;
}

interface StandardVectorFile {
  readonly defaults: {
    readonly body: string;
    readonly nowSeconds: number;
    readonly toleranceSeconds: number;
    readonly headers: Readonly<Record<string, string>>;
  };
  readonly cases: ReadonlyArray<{
    readonly name: string;
    readonly secret: string;
    readonly signature: string;
    readonly expected: boolean;
  }>;
}

const mirabaseVectors = JSON.parse(
  readFileSync(new URL("../../test-vectors/webhooks/mirabase-signature.json", import.meta.url), "utf8"),
) as MirabaseVectorFile;

const standardVectors = JSON.parse(
  readFileSync(new URL("../../test-vectors/webhooks/standard-webhooks.json", import.meta.url), "utf8"),
) as StandardVectorFile;

describe("shared webhook signature vectors", () => {
  test.each(mirabaseVectors.cases)("$name", async (c) => {
    const ok = await verifyWebhookSignature({
      secret: c.secret ?? mirabaseVectors.defaults.secret,
      header: c.header,
      body: c.body ?? mirabaseVectors.defaults.body,
      nowSeconds: c.nowSeconds ?? mirabaseVectors.defaults.nowSeconds,
      toleranceSeconds: c.toleranceSeconds ?? mirabaseVectors.defaults.toleranceSeconds,
    });
    expect(ok).toBe(c.expected);
  });
});

describe("shared standard webhooks vectors", () => {
  test.each(standardVectors.cases)("$name", async (c) => {
    const ok = await verifyStandardWebhook({
      secret: c.secret,
      headers: {
        ...standardVectors.defaults.headers,
        "webhook-signature": c.signature,
      },
      body: standardVectors.defaults.body,
      nowSeconds: standardVectors.defaults.nowSeconds,
      toleranceSeconds: standardVectors.defaults.toleranceSeconds,
    });
    expect(ok).toBe(c.expected);
  });
});
