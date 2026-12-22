/**
 * The requests the store makes, answered from memory, so that its tests need no engine. `engine.test.ts` runs the same
 * cases against a real one. Names compare without case, as in Mirabase, so two keys that shared a file would show, and
 * a write without a condition is refused, because it could overwrite another writer.
 */
export const SPACE = "spc_test";

export function filesApi(): typeof fetch {
  const files = new Map<string, { path: string; body: string; etag: string }>();
  let versions = 0;
  const refuse = (status: number, code: string, field?: string) =>
    Response.json({ error: { code, status, message: code, field, retryable: false } }, { status });

  return async (url, init) => {
    const request = new Request(url, init);
    const { pathname, searchParams } = new URL(request.url);
    const [, , , space, ...rest] = pathname.split("/");
    const path = searchParams.get("path") ?? "/";
    const name = path.toLowerCase();
    // Read before anything is compared: from here to the answer nothing waits, so a check and its write are one step.
    const body = await request.text();
    const file = files.get(name);
    if (space !== SPACE) return refuse(404, "not_found", "space_id");

    switch (`${request.method} ${rest.join("/")}`) {
      case "GET files":
        return file === undefined ? refuse(404, "not_found", "path") : new Response(file.body, { headers: { etag: file.etag } });

      case "PUT files": {
        if (Buffer.byteLength(path.slice(path.lastIndexOf("/") + 1)) > 255) return refuse(422, "invalid_path", "path");
        const ifMatch = request.headers.get("if-match");
        if (ifMatch === null && request.headers.get("if-none-match") !== "*") return refuse(422, "condition_required");
        if ((file?.etag ?? null) !== ifMatch) return refuse(412, "precondition_failed");
        versions += 1;
        files.set(name, { path, body, etag: `"ver_${versions}"` });
        return Response.json({ version_id: `ver_${versions}` });
      }

      case "GET tree": {
        // One level, as in Mirabase unless a request asks for more.
        const inside = [...files.keys()].filter((other) => other.slice(0, other.lastIndexOf("/")) === name).sort();
        if (inside.length === 0) return refuse(404, "not_found", "path");
        const first = Number(searchParams.get("cursor") ?? 0);
        const next = first + Number(searchParams.get("limit"));
        const data = inside.slice(first, next).map((other) => ({ kind: "file", ...files.get(other), body: undefined }));
        return Response.json({ data, ...(next < inside.length ? { next_cursor: String(next) } : {}) });
      }

      case "POST tree/operations": {
        const { operations } = JSON.parse(body) as { operations: { path: string }[] };
        const names = operations.map((operation) => operation.path.toLowerCase());
        const missing = names.findIndex((other) => !files.has(other));
        if (names.length > 200) return refuse(422, "too_many_operations");
        if (missing !== -1) return refuse(404, "not_found", `operations[${missing}].path`);
        for (const other of names) files.delete(other);
        return Response.json({});
      }

      default:
        return refuse(404, "no_such_route");
    }
  };
}
