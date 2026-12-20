import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { FakeDeveloperServer } from "../../test-support/fake-developer-server.js";
import type { ClientContext } from "./context.js";
import { MirabaseError } from "./errors.js";
import { DeveloperOperations } from "./generated/operations.js";
import { HttpClient } from "./http.js";
import { byteSourceOf, uploadLargeFile } from "./uploads.js";

const UPLOADS = "/v2/spaces/spc_default/uploads";
const wrote = { entry: { id: "ent_1" }, version_id: "ver_1", version_created: true };

let server: FakeDeveloperServer;
let context: ClientContext;

beforeEach(async () => {
  server = (await new FakeDeveloperServer().start()).withDefaultSpace();
  const http = new HttpClient({ apiKey: "mb_live_test", baseUrl: server.url, sleep: async () => undefined });
  const ops = new DeveloperOperations(http.send);
  context = {
    http,
    ops,
    spaceId: async () => "spc_default",
    pinnedSpace: undefined,
  };
});

afterEach(() => server.stop());

describe("uploadLargeFile guards", () => {
  const source = byteSourceOf(new TextEncoder().encode("abcdef"));

  test("rejects non-positive or non-integer part_size and aborts the session", async () => {
    for (const partSize of [0, -4, 1.5, Number.NaN]) {
      server.requests.length = 0;
      server
        .queue("POST", UPLOADS, {
          status: 201,
          json: { id: "upl_bad_size", path: "/big.bin", part_size: partSize, expires_at: "2026-11-07T00:00:00Z" },
        })
        .route("POST", "/v2/uploads/upl_bad_size/abort", { status: 204 });

      const error = await uploadLargeFile(context, "spc_default", "/big.bin", source, {}).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(MirabaseError);
      expect((error as MirabaseError).code).toBe("invalid_response");
      expect(server.to("POST", "/v2/uploads/upl_bad_size/parts")).toHaveLength(0);
      expect(server.to("POST", "/v2/uploads/upl_bad_size/abort")).toHaveLength(1);
    }
  });

  test("rejects out-of-range or non-integer part numbers before uploading and aborts", async () => {
    for (const partNumber of [0, -1, 5, 1.5]) {
      server.requests.length = 0;
      server
        .queue("POST", UPLOADS, {
          status: 201,
          json: { id: "upl_bad_part", path: "/big.bin", part_size: 4, expires_at: "2026-11-07T00:00:00Z" },
        })
        .queue("POST", "/v2/uploads/upl_bad_part/parts", {
          json: {
            data: [{ part_number: partNumber, url: `${server.url}/store/p` }],
            expires_at: "2026-11-07T00:00:00Z",
            required_headers: {},
          },
        })
        .route("PUT", "/store/p", { headers: { ETag: '"e"' } })
        .route("POST", "/v2/uploads/upl_bad_part/abort", { status: 204 });

      const error = await uploadLargeFile(context, "spc_default", "/big.bin", source, {}).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(MirabaseError);
      expect((error as MirabaseError).code).toBe("invalid_response");
      expect(server.to("PUT", "/store/p")).toHaveLength(0);
      expect(server.to("POST", "/v2/uploads/upl_bad_part/abort")).toHaveLength(1);
    }
  });

  test("uses refreshed required_headers when re-signing an expired part URL after 403", async () => {
    server
      .route("POST", UPLOADS, {
        status: 201,
        json: { id: "upl_403", path: "/big.bin", part_size: 8, expires_at: "2026-11-07T00:00:00Z" },
      })
      .queue("POST", "/v2/uploads/upl_403/parts", {
        json: {
          data: [{ part_number: 1, url: `${server.url}/store/old` }],
          expires_at: "2026-11-07T00:00:00Z",
          required_headers: { "x-upload-token": "stale" },
        },
      })
      .queue("POST", "/v2/uploads/upl_403/parts", {
        json: {
          data: [{ part_number: 1, url: `${server.url}/store/new` }],
          expires_at: "2026-11-07T00:00:00Z",
          required_headers: { "x-upload-token": "fresh" },
        },
      })
      .route("PUT", "/store/old", { status: 403, text: "expired" })
      .route("PUT", "/store/new", (request) =>
        request.headers["x-upload-token"] === "fresh"
          ? { headers: { ETag: '"etag-1"' } }
          : { status: 403, text: "wrong token" },
      )
      .route("POST", "/v2/uploads/upl_403/complete", { json: wrote })
      .route("POST", "/v2/uploads/upl_403/abort", { status: 204 });

    const result = await uploadLargeFile(context, "spc_default", "/big.bin", source, {});
    expect(result).toEqual(wrote);
    const puts = server.to("PUT", "/store/new");
    expect(puts).toHaveLength(1);
    expect(puts[0]?.headers["x-upload-token"]).toBe("fresh");
  });
});
