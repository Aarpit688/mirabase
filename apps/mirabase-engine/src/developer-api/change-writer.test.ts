import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { cloudHeaders } from "../cloud-api/test-fixture.js"
import { fileUrl } from "./file-test-support.js"
import { createHook, deliver, openWebhookWorld, send, SPACE, type WebhookWorld } from "./webhook-test-support.js"

// Who wrote each change (core migration `change-event-writer`): the change feed and webhook deliveries name the key or
// connection a change came through, as the versions list does (`entries/version-writer.ts`): the key's name for every
// reader, the key's id only for a tenant admin. Alice owns the Space and is a tenant admin; carol is an editor.

type WrittenBy = { readonly writer_name: string | null; readonly connection_id?: string; readonly key_id?: string }
type Change = {
  readonly op: string
  readonly path?: string
  readonly actor_principal_id?: string
  readonly actor_display_name?: string | null
  readonly written_by?: WrittenBy
}
type Feed = { readonly data: readonly Change[]; readonly cursor: string; readonly has_more: boolean }

let world: WebhookWorld

beforeEach(async () => {
  world = await openWebhookWorld()
  await world.fixture.admin.query("UPDATE api_keys SET name = 'InkOS · Writer' WHERE id = $1", [world.admin.id])
  await world.fixture.admin.query("UPDATE api_keys SET name = 'Phone' WHERE id = $1", [world.carol.id])
}, 120_000)

afterEach(async () => { await world.fixture.close() })

async function ok<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return await response.json() as T
}

/** Every change from the start of the feed, as this token reads it. */
async function changes(token: string, query = ""): Promise<readonly Change[]> {
  const head = await ok<Feed>(await send(world, "GET", `${SPACE}/changes`, undefined, token))
  const out: Change[] = []
  let cursor = head.cursor.replace(/\.\d+$/u, ".0")
  for (;;) {
    const page = await ok<Feed>(await send(world, "GET", `${SPACE}/changes?cursor=${cursor}${query}`, undefined, token))
    out.push(...page.data)
    cursor = page.cursor
    if (!page.has_more) return out
  }
}

function at(list: readonly Change[], op: string, path: string): Change | undefined {
  return list.find((change) => change.op === op && change.path === path)
}

describe("connection_id", () => {
  test("selects the changes written through that connection, as written_by shows it to the reader", async () => {
    await world.files.write("/c/a.md", "alpha\n")
    await world.files.write("/c/b.md", "beta\n", {}, world.carol.token)
    const byAdminKey = await changes(world.admin.token, `&connection_id=${world.admin.id}`)
    expect(byAdminKey.map((change) => change.path)).toEqual(["/c/a.md"])
    expect((await changes(world.admin.token, `&connection_id=${world.carol.id}`)).map((change) => change.path)).toEqual(["/c/b.md"])
    // An editor is not shown a key's id, so filtering by one tells it nothing: no change matches.
    expect(await changes(world.carol.token, `&connection_id=${world.admin.id}`)).toEqual([])
    expect(await changes(world.admin.token, "&connection_id=key_that_does_not_exist")).toEqual([])
    expect((await send(world, "GET", `${SPACE}/changes?connection_id=`)).status).toBe(422)
    expect((await send(world, "GET", `${SPACE}/activity?connection_id=${world.admin.id}`)).status).toBe(422)
  })
})

describe("the writer of each change", () => {
  test("a tenant admin reads the key's name, connection and id; an editor reads the name only", async () => {
    await world.files.write("/w/a.md", "alpha\n")
    await world.files.write("/w/b.md", "beta\n", {}, world.carol.token)
    expect((await world.files.remove("/w/b.md", {}, world.carol.token)).status).toBe(200)

    const asAdmin = await changes(world.admin.token)
    expect(at(asAdmin, "create", "/w/a.md")?.written_by).toEqual({ writer_name: "InkOS · Writer", connection_id: world.admin.id, key_id: world.admin.id })
    expect(at(asAdmin, "create", "/w/b.md")?.written_by).toEqual({ writer_name: "Phone", connection_id: world.carol.id, key_id: world.carol.id })
    // A change that writes no version (a delete) names its writer too.
    expect(at(asAdmin, "delete", "/w/b.md")?.written_by).toEqual({ writer_name: "Phone", connection_id: world.carol.id, key_id: world.carol.id })

    const asEditor = await changes(world.carol.token)
    expect(at(asEditor, "create", "/w/a.md")?.written_by).toEqual({ writer_name: "InkOS · Writer" })
    expect(at(asEditor, "delete", "/w/b.md")?.written_by).toEqual({ writer_name: "Phone" })
    expect(JSON.stringify(asEditor)).not.toContain(world.admin.id)
  })

  test("the name is frozen when the change is written: renaming the key later does not rewrite history", async () => {
    await world.files.write("/w/frozen.md", "one\n")
    await world.fixture.admin.query("UPDATE api_keys SET name = 'Renamed' WHERE id = $1", [world.admin.id])
    await world.files.write("/w/frozen.md", "two\n")
    const list = await changes(world.admin.token)
    expect(at(list, "create", "/w/frozen.md")?.written_by?.writer_name).toBe("InkOS · Writer")
    expect(at(list, "update", "/w/frozen.md")?.written_by?.writer_name).toBe("Renamed")
  })

  test("a person signed in without a key has no writer; the actor still names them", async () => {
    const response = await world.app.request(fileUrl("/w/person.md"), {
      method: "PUT", body: "by a person\n", headers: { ...cloudHeaders("alice"), "content-type": "text/markdown" },
    })
    expect(response.status, await response.clone().text()).toBe(201)
    const change = at(await changes(world.admin.token), "create", "/w/person.md")
    expect(change?.actor_principal_id).toBe("principal-alice")
    expect(change).not.toHaveProperty("written_by")
  })

  test("exclude_actor and actor_id keep filtering by principal, whatever the writer", async () => {
    await world.files.write("/w/mine.md", "mine\n")
    await world.files.write("/w/theirs.md", "theirs\n", {}, world.carol.token)
    const others = await changes(world.admin.token, "&exclude_actor=me")
    expect(others.map((change) => change.path)).toEqual(["/w/theirs.md"])
    expect(others[0]?.written_by?.writer_name).toBe("Phone")
  })
})

describe("webhook deliveries", () => {
  test("carry the writer by the rule of the webhook's creator, and the actor's display name", async () => {
    await ok(await send(world, "PATCH", "/v2/principals/principal-carol", { display_name: "carol on her phone" }))
    const admins = await createHook(world)
    await world.files.write("/w/hooked.md", "by carol\n", {}, world.carol.token)
    await deliver(world)
    const sent = world.transport.sent.filter((request) => request.payload.webhook_id === admins.id)
    const event = sent.flatMap((request) => request.payload.events as readonly Change[]).find((change) => change.path === "/w/hooked.md")
    expect(event).toMatchObject({
      op: "create", actor_principal_id: "principal-carol", actor_display_name: "carol on her phone",
      written_by: { writer_name: "Phone", connection_id: world.carol.id, key_id: world.carol.id },
    })
  })

  test("a webhook created by a key that is not a tenant admin's gets the writer's name only", async () => {
    // A Space carol owns, so carol (an editor elsewhere, not an admin) can create the webhook.
    const space = await ok<{ id: string }>(await send(world, "POST", "/v2/spaces", { name: "carol's" }, world.carol.token), 201)
    const hook = await ok<{ id: string }>(await send(world, "POST", `/v2/spaces/${space.id}/webhooks`, { url: "https://hooks.example.com/carol" }, world.carol.token), 201)
    const put = await world.app.request(fileUrl("/c.md", "", `/v2/spaces/${space.id}/files`), {
      method: "PUT", body: "carol's file\n", headers: { authorization: `Bearer ${world.carol.token}`, "content-type": "text/markdown" },
    })
    expect(put.status, await put.clone().text()).toBe(201)
    await deliver(world)
    const event = world.transport.sent.filter((request) => request.payload.webhook_id === hook.id)
      .flatMap((request) => request.payload.events as readonly Change[]).find((change) => change.path === "/c.md")
    expect(event?.written_by).toEqual({ writer_name: "Phone" })
  })
})
