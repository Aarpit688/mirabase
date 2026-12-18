// The Connected agents map's geometry (agents-graph-layout.ts): one line per agent granted every Space, folding, room
// for the account's name.
import assert from "node:assert/strict"
import { test } from "node:test"

import { accountRoom, ALL_SPACES, layoutSpaceMap, MAX_SPACE_NODES, MORE_SPACES, NODE_H, textWidth, wrapText } from "./agents-graph-layout.ts"

const SPACES = ["col_a", "col_b", "col_c"]

test("an agent granted every Space has one line, to the All Spaces box at the top; nothing else does", () => {
  const layout = layoutSpaceMap(880, SPACES, [
    { id: "all_1", spaces: "all" }, { id: "all_2", spaces: "all" }, { id: "one", spaces: ["col_b"] },
  ])
  assert.deepEqual(layout.spaces.map((box) => box.id), [ALL_SPACES, ...SPACES])
  assert.deepEqual(layout.links.map((link) => [link.agent, link.space]), [["all_1", ALL_SPACES], ["all_2", ALL_SPACES], ["one", "col_b"]])
  assert.equal(layout.trunks.length, 4, "the account feeds every box of the Spaces column")
})

test("without an agent granted every Space there is no All Spaces box; a Space nobody reaches is still drawn", () => {
  const layout = layoutSpaceMap(880, SPACES, [{ id: "one", spaces: ["col_a", "col_gone"] }])
  assert.deepEqual(layout.spaces.map((box) => box.id), SPACES)
  assert.deepEqual(layout.links.map((link) => link.space), ["col_a"], "a Space that is not the account's draws no line")
})

test("boxes never overlap and every line runs between the columns, at both widths", () => {
  for (const width of [880, 326]) {
    const layout = layoutSpaceMap(width, SPACES, [{ id: "a", spaces: "all" }, { id: "b", spaces: ["col_a", "col_c"] }, { id: "c", spaces: ["col_b"] }])
    const boxes = [...layout.spaces, ...layout.agents, ...(layout.account === undefined ? [] : [layout.account])]
    for (const [index, one] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) {
        const apart = one.x + one.w <= other.x || other.x + other.w <= one.x || one.y + one.h <= other.y || other.y + other.h <= one.y
        assert.ok(apart, `boxes overlap at ${String(width)}px`)
      }
      assert.ok(one.x >= 0 && one.x + one.w <= layout.width, `a box leaves the drawing at ${String(width)}px`)
    }
    const spaceRight = layout.spaces[0]!.x + layout.spaces[0]!.w
    const agentLeft = layout.agents[0]!.x
    for (const link of layout.links) assert.ok(link.x1 === spaceRight && link.x2 === agentLeft)
    assert.equal(layout.account === undefined, width < 600, "a narrow drawing puts the account in a caption")
  }
})

test("Spaces beyond the limit fold into one box, those with agents kept; an unlimited drawing names them all", () => {
  const many = Array.from({ length: 20 }, (_unused, index) => `col_${String(index)}`)
  const folded = layoutSpaceMap(880, many, [{ id: "late", spaces: ["col_19"] }])
  assert.equal(folded.spaces.length, MAX_SPACE_NODES)
  assert.equal(folded.spaces[0]?.id, "col_19", "a Space an agent reaches is never the one folded away")
  assert.equal(folded.spaces.at(-1)?.id, MORE_SPACES)
  assert.equal(folded.spaces.at(-1)?.more, 20 - (MAX_SPACE_NODES - 1))
  const open = layoutSpaceMap(880, many, [{ id: "late", spaces: ["col_19"] }], { maxSpaces: Number.POSITIVE_INFINITY })
  assert.equal(open.spaces.length, 20)
  assert.equal(open.height, 4 + 20 * (NODE_H + 12) - 12 + 4)
})

test("the account box grows to show a long name whole where there is room", () => {
  const email = "someone.longer@example.com"
  const fit = textWidth(email, 12) + 22
  const layout = layoutSpaceMap(1100, SPACES, [], { accountFit: fit })
  assert.ok((layout.account?.w ?? 0) >= fit, "the whole name fits")
  assert.ok(accountRoom(700) < fit, "a tighter drawing has less room: the name wraps instead")
})

test("wrapText breaks an email before its domain and cuts only what fits in no line", () => {
  assert.deepEqual(wrapText("owner@example.com", 300, 12), ["owner@example.com"])
  assert.deepEqual(wrapText("someone.with.a.long.name@example.com", 180, 12), ["someone.with.a.long.name", "@example.com"])
  const cut = wrapText("x".repeat(80), 100, 12)
  assert.equal(cut.length, 2)
  assert.ok(cut[1]?.endsWith("…"))
})
