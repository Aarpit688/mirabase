import { createServer, type Server } from "node:http"
import { connect, type AddressInfo } from "node:net"

import { getRequestListener } from "@hono/node-server"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, test } from "vitest"

import { guardRawPath } from "./raw-path-guard.js"

// A proxy in front allows or blocks a request by the path in its request line, so the engine must route on that same path
// or refuse the request. The tests for paths are in `developer-api/security-hardening.test.ts`.

let server: Server
let port: number

beforeEach(async () => {
  const app = new Hono()
  app.get("/health", (context) => context.text("health"))
  app.get("/v2/whoami", (context) => context.text("whoami"))
  server = createServer(getRequestListener(guardRawPath(app.fetch)))
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve) })
  port = (server.address() as AddressInfo).port
})

afterEach(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => { server.close(resolve) })
})

/** Sends the bytes as they are (an HTTP client would change them) and returns the status line and the body. */
function send(path: string, host: string): Promise<{ readonly status: string; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(Buffer.from(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`, "latin1"))
    })
    socket.on("data", (chunk: Buffer) => { chunks.push(chunk) })
    socket.on("error", reject)
    socket.on("close", () => {
      const [head = "", body = ""] = Buffer.concat(chunks).toString("utf8").split("\r\n\r\n")
      resolve({ status: head.split("\r\n")[0] ?? "", body })
    })
  })
}

test("a request is answered by the route in its request line", async () => {
  expect(await send("/v2/whoami", "api.example")).toEqual({ status: "HTTP/1.1 200 OK", body: "whoami" })
  expect(await send("/health", `127.0.0.1:${String(port)}`)).toEqual({ status: "HTTP/1.1 200 OK", body: "health" })
})

test("a path in the Host header does not replace the path of the request line", async () => {
  // `é.é` becomes `xn--9ca.xn--9ca` in a URL. The query pads the header to the length of that name: a check that
  // compares only lengths takes it for a plain host name (GHSA-9p9w-j23h-x3px).
  const host = "é.é/health?abcd"
  expect(host).toHaveLength(new URL("http://é.é").hostname.length)
  const response = await send("/v2/whoami", host)
  expect(response.status).toBe("HTTP/1.1 400 Bad Request")
  expect(response.body).not.toContain("health")
})
