import assert from "node:assert/strict"
import test from "node:test"

import {
  arrangeModules,
  splitShape,
  unplacedModules,
  type ModuleDef,
  type Placement,
} from "./modules/layout.ts"

type Context = { wide: boolean }

const placement = {
  hero: { region: "top", order: 1 },
  chart: { region: "main", order: 1 },
  stats: { region: "main", order: 2 },
  feed: { region: "rail", order: 1 },
  tieB: { region: "rail", order: 5 },
  tieA: { region: "rail", order: 5 },
  reserved: { region: "bottom", order: 1 },
  future: { region: "bottom", order: 2 },
} satisfies Record<string, Placement>

const modules = {
  hero: { shown: () => true, render: (context: Context) => `hero:${String(context.wide)}` },
  chart: { shown: () => true, render: (context: Context) => `chart:${String(context.wide)}` },
  stats: { shown: () => true, render: (context: Context) => `stats:${String(context.wide)}` },
  feed: { shown: () => true, render: (context: Context) => `feed:${String(context.wide)}` },
  tieA: { shown: () => true, render: () => "tieA" },
  tieB: { shown: () => true, render: () => "tieB" },
  future: { shown: () => false, render: () => "future" },
  unplaced: { shown: () => true, render: () => "unplaced" },
} satisfies Record<string, ModuleDef<Context, string>>

test("arrangeModules orders each region, breaks ties by id and renders with the context", () => {
  const arrangement = arrangeModules(placement, modules, { wide: true })
  assert.deepEqual(arrangement, {
    top: [{ id: "hero", node: "hero:true" }],
    main: [
      { id: "chart", node: "chart:true" },
      { id: "stats", node: "stats:true" },
    ],
    rail: [
      { id: "feed", node: "feed:true" },
      { id: "tieA", node: "tieA" },
      { id: "tieB", node: "tieB" },
    ],
    bottom: [],
  })
})

test("a reserved slot and a module whose shown() is false are skipped", () => {
  const arrangement = arrangeModules(placement, modules, { wide: false })
  assert.deepEqual(arrangement.bottom, [])
  assert.deepEqual(arrangement.top, [{ id: "hero", node: "hero:false" }])
})

test("a module without a placement is never drawn", () => {
  const arrangement = arrangeModules(
    { hero: { region: "top", order: 1 } },
    modules,
    { wide: true },
  )
  const drawn = Object.values(arrangement).flat().map((item) => item.id)
  assert.deepEqual(drawn, ["hero"])
})

test("shown() and render() receive the same context", () => {
  const seen: Context[] = []
  const probe: ModuleDef<Context, string> = {
    shown: (context) => {
      seen.push(context)
      return true
    },
    render: (context) => {
      seen.push(context)
      return "probe"
    },
  }
  assert.deepEqual(
    arrangeModules({ probe: { region: "main", order: 1 } }, { probe }, { wide: false }),
    { top: [], main: [{ id: "probe", node: "probe" }], rail: [], bottom: [] },
  )
  assert.deepEqual(seen, [{ wide: false }, { wide: false }])
})

test("splitShape names all four arrangements", () => {
  const arrangement = arrangeModules(placement, modules, { wide: true })
  assert.equal(splitShape(arrangement), "split")
  assert.equal(splitShape({ ...arrangement, rail: [] }), "main-only")
  assert.equal(splitShape({ ...arrangement, main: [] }), "rail-only")
  assert.equal(splitShape({ top: [], main: [], rail: [], bottom: [] }), "none")
})

test("unplacedModules lists only modules that have no placement", () => {
  assert.deepEqual(unplacedModules(placement, modules), ["unplaced"])
  assert.deepEqual(
    unplacedModules({ ...placement, unplaced: { region: "bottom", order: 3 } }, modules),
    [],
  )
})
