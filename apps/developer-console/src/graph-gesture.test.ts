// Touch on the graph: drag, pinch and tap. Safari does not fill in `movementX` for touch, so positions are tracked;
// pinned here: where a tap ends and a drag begins (looser for a finger), the point between two fingers staying
// put in a pinch, and lifting one finger carrying on as a drag without a jump.
import assert from "node:assert/strict"
import test from "node:test"

import { GestureTracker, hitMargin, pinchStep, tapSlop } from "./graph-gesture.ts"
import type { FitView } from "./graph-shape.ts"

test("a fingertip may wander further than a mouse before a press becomes a drag, and reaches further for a node", () => {
  assert.equal(tapSlop("mouse"), 3)
  assert.equal(tapSlop("pen"), 6)
  assert.equal(tapSlop("touch"), 10)
  assert.ok(hitMargin("touch") > hitMargin("mouse"))
})

test("a press that stays inside its slop is a tap; one that leaves it is a drag that pans by the whole way", () => {
  const touch = new GestureTracker()
  touch.down(1, { x: 100, y: 100 }, "touch")
  assert.deepEqual(touch.move(1, { x: 106, y: 105 }), { kind: "none" })
  assert.equal(touch.up(1), true, "a finger that shook a little still taps")

  const mouse = new GestureTracker()
  mouse.down(1, { x: 100, y: 100 }, "mouse")
  assert.deepEqual(mouse.move(1, { x: 106, y: 100 }), { kind: "pan", dx: 6, dy: 0 }, "the drag starts from where the press began")
  assert.deepEqual(mouse.move(1, { x: 110, y: 104 }), { kind: "pan", dx: 4, dy: 4 })
  assert.equal(mouse.moved, true)
  assert.equal(mouse.up(1), false, "a drag is not a tap")
})

/** The scene's camera, as `graph-scene.ts` applies a step: pan, then zoom about a point. */
function apply(view: FitView, step: { readonly factor: number; readonly at: { x: number; y: number }; readonly dx: number; readonly dy: number }): FitView {
  const panned = { ...view, x: view.x + step.dx, y: view.y + step.dy }
  const k = panned.k * step.factor
  const ratio = k / panned.k
  return { k, x: step.at.x - (step.at.x - panned.x) * ratio, y: step.at.y - (step.at.y - panned.y) * ratio }
}
const toWorld = (view: FitView, p: { x: number; y: number }) => ({ x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k })

test("a pinch zooms by how far the fingers spread, and keeps the point between them under them", () => {
  const step = pinchStep([{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 80, y: 120 }, { x: 280, y: 120 }])
  assert.equal(step.factor, 2)
  assert.deepEqual(step.at, { x: 180, y: 120 })
  assert.deepEqual(step.pan, { x: 30, y: 20 })

  // The world point under the fingers' midpoint before is under their midpoint after.
  const view: FitView = { k: 1.5, x: -40, y: 25 }
  const before = toWorld(view, { x: 150, y: 100 })
  const after = toWorld(apply(view, { factor: step.factor, at: step.at, dx: step.pan.x, dy: step.pan.y }), step.at)
  assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9)
})

test("two fingers almost on one spot read no zoom", () => {
  assert.equal(pinchStep([{ x: 100, y: 100 }, { x: 103, y: 100 }], [{ x: 100, y: 100 }, { x: 140, y: 100 }]).factor, 1)
})

test("two fingers pinch, never tap; lifting one carries on as a drag from where it is, without a jump", () => {
  const track = new GestureTracker()
  track.down(1, { x: 100, y: 100 }, "touch")
  track.down(2, { x: 200, y: 100 }, "touch")
  const pinch = track.move(2, { x: 300, y: 100 })
  assert.equal(pinch.kind, "pinch")
  assert.ok(pinch.kind === "pinch" && pinch.factor === 2 && pinch.dx === 50 && pinch.at.x === 200)
  assert.equal(track.up(2), false)
  assert.deepEqual(track.move(1, { x: 104, y: 103 }), { kind: "pan", dx: 4, dy: 3 }, "no slop wait and no jump after a pinch")
  assert.equal(track.up(1), false, "the end of a pinch is not a tap")
  assert.equal(track.pressed, 0)

  // A fresh press afterwards starts clean.
  track.down(7, { x: 10, y: 10 }, "touch")
  assert.equal(track.up(7), true)
})

test("a third finger is ignored but kept current; a cancelled press never taps; an unknown pointer is ignored", () => {
  const track = new GestureTracker()
  track.down(1, { x: 0, y: 0 }, "touch")
  track.down(2, { x: 100, y: 0 }, "touch")
  track.down(3, { x: 50, y: 50 }, "touch")
  assert.deepEqual(track.move(3, { x: 60, y: 60 }), { kind: "none" })
  track.up(1)
  const step = track.move(3, { x: 60, y: 60 })
  assert.equal(step.kind, "pinch")
  assert.ok(step.kind === "pinch" && step.factor === 1 && step.dx === 0 && step.dy === 0, "the third finger took over from where it was")

  const cancelled = new GestureTracker()
  cancelled.down(1, { x: 0, y: 0 }, "touch")
  cancelled.cancel(1)
  assert.equal(cancelled.pressed, 0)
  assert.equal(cancelled.up(1), false)
  assert.deepEqual(cancelled.move(9, { x: 5, y: 5 }), { kind: "none" })
})
