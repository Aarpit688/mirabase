import { describe, expect, test } from "vitest"

import type { AuthContext } from "../../access/auth/model.js"
import type { CardClaim, EntityCard } from "../../ontology/card.js"
import { ENTITY_CARD, maskEntityCard } from "./entity-card-item.js"
import { AMBIGUOUS_MARK, claimLine, CONFLICTING_PREFIX, entityRoutesRunning, PARTIAL_NAME_MARK, renderCard, routeEntities, taskNameSources, type EntityRouteInput } from "./entity-route.js"
import { questionKind, wantedPredicates } from "./question-kind.js"

describe("question kind (design section 11.1)", () => {
  test.each([
    ["采购合同谁负责续签？", "relation"],
    ["这份合同的甲方是谁", "relation"],
    ["Who is responsible for the renewal?", "relation"],
    ["采购合同什么时候到期", "current_value"],
    ["合同金额是多少", "current_value"],
    ["What is the expiry of CY-001?", "current_value"],
    ["列出张伟负责的合同", "list"],
    ["哪些合同", "list"],
    ["原来的负责人是谁", "history"],
    ["Who used to own this contract?", "history"],
    ["采购合同 CY-001", "other"],
  ] as const)("%s → %s", (task, kind) => {
    expect(questionKind(task)).toBe(kind)
  })

  test("the planner's kind settles a question the cue words leave open", () => {
    expect(questionKind("采购合同 CY-001", "current_state")).toBe("current_value")
    expect(questionKind("采购合同 CY-001", "debugging")).toBe("other")
  })

  test("asked-for predicates, in the order of the cues", () => {
    expect(wantedPredicates("采购合同谁负责续签，什么时候到期")).toEqual(["responsible_for", "expiry_date", "renewal_terms"])
    expect(wantedPredicates("合同的甲方和金额")).toEqual(["party_to", "amount"])
  })
})

const claim = (over: Partial<CardClaim> & Pick<CardClaim, "claim_id" | "predicate" | "statement">): CardClaim => ({
  subject: { id: "ent_c", kind: "Contract", name: "采购合同" }, qualifiers: {}, verified: true, status: "current",
  modality: "stated", polarity: "positive", source: { entry_id: "ent-entry-1", version_id: "ver-1" }, ...over,
})

const CARD: EntityCard = {
  id: "ent_c", kind: "Contract", name: "采购合同", names: [{ kind: "name", surface: "采购合同" }],
  values: [
    { predicate: "amount", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "a", predicate: "amount", statement: "采购合同 金额 100 万元" })] },
    {
      predicate: "expiry_date", qualifier_key: "", direction: "out", status: "current",
      claims: [claim({ claim_id: "e2", predicate: "expiry_date", statement: "采购合同 到期日 2027-06-30", verified: false, doc_issued_at: "2026-11-01T00:00:00Z", source: { entry_id: "ent-entry-2", version_id: "ver-2" } })],
      history: [claim({ claim_id: "e1", predicate: "expiry_date", statement: "采购合同 到期日 2026-06-30", status: "superseded" })],
    },
  ],
  relations: [
    { predicate: "responsible_for", qualifier_key: "", direction: "in", status: "conflict", claims: [
      claim({ claim_id: "r1", predicate: "responsible_for", statement: "张伟 负责 采购合同", status: "conflict" }),
      claim({ claim_id: "r2", predicate: "responsible_for", statement: "李娜 负责 采购合同", status: "conflict" }),
    ] },
  ],
  conflicts: 1, counts: { claims: 4, mentions: 2, sources: 2, members: 1 }, identity_truncated: false, capped: false,
}

const SOURCES = new Map([["ent-entry-1", { path: "/contracts/cy-001.md", space_id: "col-a" }], ["ent-entry-2", { path: "/contracts/cy-001-supplement.md", space_id: "col-a" }]])

describe("cards", () => {
  test("current values only, the asked-for predicate first, unverified and conflicts marked, sources named", () => {
    const option = renderCard(CARD, "current_value", wantedPredicates("什么时候到期"), SOURCES)
    const lines = option?.item.text.split("\n") ?? []
    // No typed id in the text: P0b hands none out.
    expect(lines[0]).toBe("采购合同 (contract)")
    expect(lines[1]).toBe("- 采购合同 到期日 2027-06-30 [unverified] (source: /contracts/cy-001-supplement.md, dated 2026-11-01)")
    expect(lines[2]).toBe("- 采购合同 金额 100 万元 (source: /contracts/cy-001.md)")
    expect(lines.filter((line) => line.includes("[conflict]"))).toHaveLength(2)
    // Superseded values stay out unless the question asks for history.
    expect(option?.item.text).not.toContain("2026-06-30")
    expect(option?.item[ENTITY_CARD]).toMatchObject({ id: "ent_c", kind: "Contract", name: "采购合同", verified: false })
    // The typed entity is in process only: a JSON copy of the item has no trace of it.
    expect(JSON.stringify(option?.item)).not.toContain("ent_c")
    expect(option?.item[ENTITY_CARD]?.lines.map((line) => [line.entry_id, line.space_id])).toContainEqual(["ent-entry-2", "col-a"])
    expect(option?.item.selected_by).toBe("knowledge_entity")
    expect(option?.item.entry_id).toBe("ent-entry-2")
    expect(option?.sources.map((source) => source.entry_id).toSorted()).toEqual(["ent-entry-1", "ent-entry-2"])
  })

  test("a relation question puts relations first; a history question adds earlier values, marked", () => {
    expect(renderCard(CARD, "relation", wantedPredicates("谁负责"), SOURCES)?.item.text.split("\n")[1]).toContain("张伟 负责")
    const history = renderCard(CARD, "history", [], SOURCES)?.item.text ?? ""
    expect(history).toContain("采购合同 到期日 2026-06-30 [superseded]")
  })

  test("a card whose name also names another entity is marked, what tells them apart first", () => {
    const person: EntityCard = {
      ...CARD, id: "ent_p", kind: "Person", name: "张伟", names: [{ kind: "name", surface: "张伟" }],
      values: [
        { predicate: "join_date", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "j", predicate: "join_date", statement: "张伟 入职 2020-01-01" })] },
        { predicate: "employee_id", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "i", predicate: "employee_id", statement: "张伟 工号 E1002" })] },
      ],
      relations: [{ predicate: "member_of", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "m", predicate: "member_of", statement: "张伟 属于 销售部" })] }],
    }
    const lines = renderCard(person, "current_value", ["join_date"], SOURCES, { ambiguous: true })?.item.text.split("\n") ?? []
    expect(lines[0]).toBe(`张伟 (person) ${AMBIGUOUS_MARK}`)
    expect(lines.slice(1).map((line) => line.split(" (source")[0])).toEqual(["- 张伟 工号 E1002", "- 张伟 属于 销售部", "- 张伟 入职 2020-01-01"])
    // Not ambiguous: the asked-for value first, no mark.
    expect(renderCard(person, "current_value", ["join_date"], SOURCES)?.item.text.split("\n").slice(0, 2)).toEqual(["张伟 (person)", "- 张伟 入职 2020-01-01 (source: /contracts/cy-001.md)"])
  })

  test("a supplement's rule the policy overrides is marked, the rule in force beside it", () => {
    const supplement: EntityCard = {
      ...CARD, id: "ent_s", kind: "Policy", name: "销售部差旅补充细则", names: [{ kind: "name", surface: "销售部差旅补充细则" }], relations: [],
      values: [{
        predicate: "limit_rule", qualifier_key: "rule=limit|住宿|一线", direction: "out", status: "overridden",
        claims: [claim({ claim_id: "s", predicate: "limit_rule", statement: "销售部差旅补充细则 住宿（一线城市） 上限 500 元/晚", status: "overridden" })],
        overridden_by: [claim({ claim_id: "v4", predicate: "limit_rule", statement: "差旅与费用报销制度 住宿（一线城市） 上限 600 元/晚", source: { entry_id: "ent-entry-2", version_id: "ver-2" } })],
      }],
    }
    const option = renderCard(supplement, "current_value", [], SOURCES)
    expect(option?.item.text.split("\n").slice(1)).toEqual([
      "- 销售部差旅补充细则 住宿（一线城市） 上限 500 元/晚 [overridden] (source: /contracts/cy-001.md)",
      "  - in force: 差旅与费用报销制度 住宿（一线城市） 上限 600 元/晚 (source: /contracts/cy-001-supplement.md)",
    ])
    expect(option?.sources.map((source) => source.entry_id).toSorted()).toEqual(["ent-entry-1", "ent-entry-2"])
  })

  test("in a conflict the policy's rule is not shown as in force: both lines are marked conflict, neither is chosen", () => {
    const supplement: EntityCard = {
      ...CARD, id: "ent_s", kind: "Policy", name: "销售部差旅补充细则", names: [{ kind: "name", surface: "销售部差旅补充细则" }], relations: [],
      values: [{
        predicate: "limit_rule", qualifier_key: "rule=limit|住宿|一线", direction: "out", status: "conflict",
        claims: [claim({ claim_id: "s", predicate: "limit_rule", statement: "销售部差旅补充细则 住宿（一线城市） 上限 500 元/晚", status: "conflict" })],
        overridden_by: [claim({ claim_id: "p", predicate: "limit_rule", statement: "差旅与费用报销制度 住宿（一线城市） 上限 600 元/晚", status: "conflict", source: { entry_id: "ent-entry-2", version_id: "ver-2" } })],
      }],
    }
    const lines = renderCard(supplement, "current_value", [], SOURCES)?.item.text.split("\n").slice(1) ?? []
    expect(lines).toEqual([
      "- 销售部差旅补充细则 住宿（一线城市） 上限 500 元/晚 [conflict] (source: /contracts/cy-001.md)",
      `${CONFLICTING_PREFIX}差旅与费用报销制度 住宿（一线城市） 上限 600 元/晚 [conflict] (source: /contracts/cy-001-supplement.md)`,
    ])
    expect(lines.join("\n")).not.toContain("in force")
  })

  test("a person found by a name the request continues is marked so, and shown with what tells people apart first", () => {
    const person: EntityCard = {
      ...CARD, id: "ent_p", kind: "Person", name: "张伟", names: [{ kind: "name", surface: "张伟" }],
      values: [
        { predicate: "title", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "t", predicate: "title", statement: "张伟 职务 销售经理" })] },
        { predicate: "employee_id", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "e", predicate: "employee_id", statement: "张伟 工号 E1002" })] },
      ],
      relations: [],
    }
    const lines = renderCard(person, "current_value", ["title"], SOURCES, { partial: true })?.item.text.split("\n") ?? []
    expect(lines[0]).toBe(`张伟 (person) ${PARTIAL_NAME_MARK}`)
    expect(lines[1]?.startsWith("- 张伟 工号 E1002")).toBe(true)
  })

  test("a card with no lines is not given", () => {
    expect(renderCard({ ...CARD, values: [], relations: [] }, "current_value", [], SOURCES)).toBeUndefined()
  })

  test("an unknown path falls back to the entry id", () => {
    expect(claimLine(claim({ claim_id: "x", predicate: "status", statement: "s" }), undefined)).toBe("- s (source: entry ent-entry-1)")
  })
})

const AUTH: AuthContext = { tenant_id: "tenant-acme", principal_id: "principal-alice", roles: [], capabilities: ["knowledge:read"], entitlements: [] } as unknown as AuthContext

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function input(db: EntityRouteInput["db"], over: Partial<EntityRouteInput> = {}): EntityRouteInput {
  return { db, auth: AUTH, allowedSpaces: ["col-a"], task: "采购合同什么时候到期", names: ["采购合同"], includeUnverified: true, config: { budgetMs: 40, concurrency: 1 }, ...over }
}

const slowDb = (ms: number): EntityRouteInput["db"] => ({ transaction: async () => { await sleep(ms); return { cards: [], ambiguous: 0, refused: 0 } as never } })

describe("candidate names without the planner", () => {
  test("quoted names and the planner's names, deduplicated; the task itself is looked up when it has anything to look up", () => {
    expect(taskNameSources("“星衡精工”的合同什么时候到期", [])).toEqual({ names: ["星衡精工"], text: true })
    expect(taskNameSources("「北极光」和 C09", ["北极光", " 张伟 "])).toEqual({ names: ["北极光", "张伟"], text: true })
    expect(taskNameSources("？", [])).toEqual({ names: [], text: false })
  })
})

describe("bounds: the route never fails a request", () => {
  test("past the deadline: nothing added, at the deadline", async () => {
    const started = performance.now()
    const outcome = await routeEntities(input(slowDb(300)))
    expect(outcome).toEqual({ cards: [], rules: ["entity:skipped:deadline"] })
    expect(performance.now() - started).toBeLessThan(250)
    await sleep(320)
    expect(entityRoutesRunning()).toBe(0)
  })

  test("a connection acquired after the deadline issues no queries and releases its slot", async () => {
    let reads = 0
    const pool = Promise.withResolvers<void>()
    const db: EntityRouteInput["db"] = {
      transaction: async (run) => {
        await pool.promise
        return run({
          query: () => { reads += 1; throw new Error("late query") },
          exec: () => { throw new Error("unexpected DDL") },
        })
      },
    }
    expect((await routeEntities(input(db))).rules).toEqual(["entity:skipped:deadline"])
    expect(entityRoutesRunning()).toBe(1)
    pool.resolve()
    await sleep(0)
    expect(reads).toBe(0)
    expect(entityRoutesRunning()).toBe(0)
  })

  test("busy: one more than the concurrency is skipped, not queued", async () => {
    const first = routeEntities(input(slowDb(100), { config: { budgetMs: 500, concurrency: 1 } }))
    expect(await routeEntities(input(slowDb(0)))).toEqual({ cards: [], rules: ["entity:skipped:busy"] })
    expect(await first).toEqual({ cards: [], rules: ["entity:skipped:no_cards"] })
  })

  test("an error: nothing added", async () => {
    const failing: EntityRouteInput["db"] = { transaction: () => Promise.reject(new Error("statement timeout")) }
    expect(await routeEntities(input(failing))).toEqual({ cards: [], rules: ["entity:skipped:error"] })
  })

  test("nothing to look up, or a question of another kind: no read at all", async () => {
    const never: EntityRouteInput["db"] = { transaction: () => { throw new Error("must not read") } }
    expect((await routeEntities(input(never, { names: [" "], task: "？" }))).rules).toEqual(["entity:skipped:no_entities"])
    expect((await routeEntities(input(never, { task: "采购合同 CY-001" }))).rules).toEqual(["entity:skipped:other"])
  })
})

describe("card head source and directives per line", () => {
  test("the head's entry version is a source of the card, checked at the end like the lines", () => {
    const card: EntityCard = { ...CARD, head_source: { entry_id: "ent-entry-head", version_id: "ver-head" } }
    const option = renderCard(card, "current_value", [], new Map([...SOURCES, ["ent-entry-head", { path: "/people.csv", space_id: "col-b" }]]))
    expect(option?.sources).toContainEqual({ entry_id: "ent-entry-head", version_id: "ver-head" })
    expect(option?.item[ENTITY_CARD]?.head).toEqual({ text: "采购合同 (contract)", entry_id: "ent-entry-head", space_id: "col-b" })
  })

  const twoSpaces: EntityCard = {
    ...CARD,
    values: [
      { predicate: "amount", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "a", predicate: "amount", statement: "采购合同 金额 100 万元，经办人 王芳" })] },
      { predicate: "expiry_date", qualifier_key: "", direction: "out", status: "current", claims: [claim({ claim_id: "e", predicate: "expiry_date", statement: "采购合同 到期日 2027-06-30，经办人 王芳", source: { entry_id: "ent-entry-2", version_id: "ver-2" } })] },
    ],
    relations: [],
  }
  const sources = new Map([["ent-entry-1", { path: "/a.md", space_id: "col-a" }], ["ent-entry-2", { path: "/b.md", space_id: "col-b" }]])
  const forget = (spaceId: string, keyword: string, outside?: readonly string[]) => ({
    spaceId, keywords: [keyword], at: Date.now(), ...(outside === undefined ? {} : { outside: new Set(outside) }),
  })

  test("a directive of one Space masks only the lines that come from that Space", () => {
    const item = renderCard(twoSpaces, "current_value", [], sources)?.item
    if (item === undefined) throw new Error("no card")
    const masked = maskEntityCard(item, [forget("col-b", "王芳")])
    const lines = masked?.text.split("\n") ?? []
    expect(lines.find((line) => line.includes("/a.md"))).toContain("王芳")
    expect(lines.find((line) => line.includes("/b.md")) ?? "").not.toContain("王芳")
    // The same directive in Space A masks the other line instead.
    const other = maskEntityCard(item, [forget("col-a", "王芳")])?.text.split("\n") ?? []
    expect(other.find((line) => line.includes("/a.md")) ?? "").not.toContain("王芳")
    expect(other.find((line) => line.includes("/b.md"))).toContain("王芳")
  })

  test("a directive that does not reach a line's entry leaves it; one covering the head drops the card", () => {
    const item = renderCard(twoSpaces, "current_value", [], sources)?.item
    if (item === undefined) throw new Error("no card")
    expect(maskEntityCard(item, [forget("col-b", "王芳", ["ent-entry-2"])])).toBe(item)
    expect(maskEntityCard(item, [forget("col-a", "采购合同")])).toBeUndefined()
    expect(maskEntityCard(item, [forget("col-c", "采购合同")])).toBe(item)
  })
})
