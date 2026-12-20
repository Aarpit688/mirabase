import { describe, expect, test } from "vitest";

import { HttpClient, type OperationDescriptor, usableBaseUrl } from "./http.js";
import { MirabaseConfigError } from "./errors.js";

const WHOAMI: OperationDescriptor = {
  id: "Account_whoami",
  method: "GET",
  path: "/v2/whoami",
  stage: "live",
  idempotencyKey: false,
  bodyKind: "none",
  responseKind: "json",
};

describe("HttpClient header and base URL guards", () => {
  test("per-request headers cannot replace Authorization", async () => {
    const seen: Record<string, string>[] = [];
    const client = new HttpClient({
      apiKey: "mb_live_secret",
      baseUrl: "https://api.mirabase.io",
      fetch: async (_url, init) => {
        seen.push({ ...(init?.headers as Record<string, string>) });
        return new Response(JSON.stringify({ tenant_id: "ten_1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    await client.send(
      WHOAMI,
      {},
      {
        headers: {
          Authorization: "Bearer stolen",
          authorization: "Bearer stolen-lower",
          "X-Trace": "1",
        },
      },
    );

    expect(seen).toHaveLength(1);
    expect(seen[0]?.["authorization"]).toBe("Bearer mb_live_secret");
    expect(seen[0]?.["x-trace"]).toBe("1");
  });

  test.each([
    ["https://[::ffff:0.0.0.0]", /unspecified/u],
    ["https://[::ffff:0:0]", /unspecified/u],
    ["https://api.mirabase.io?", /query or fragment/u],
    ["https://api.mirabase.io#", /query or fragment/u],
    ["https://api.mirabase.io?#", /query or fragment/u],
  ])("usableBaseUrl rejects %s", (url, reason) => {
    expect(() => usableBaseUrl(url)).toThrow(MirabaseConfigError);
    expect(() => usableBaseUrl(url)).toThrow(reason);
  });
});
