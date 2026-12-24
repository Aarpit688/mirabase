/**
 * Pointers on the memory graph. One finger or the mouse drags (the view, or the node the press began on); two
 * fingers pinch the view, the point between them staying under the fingers; a press that barely moves is a tap that
 * opens the node under it.
 *
 * Positions are tracked here rather than read from `movementX`: Safari does not fill that in for touch, so on an iPad a
 * drag moved nothing. The tracker only does the arithmetic; the canvas applies the steps (`graph.tsx`).
 */
export type Point = { readonly x: number; readonly y: number }

/** How far a press may wander and still be a tap, by input: a fingertip shakes more than a mouse or a pen. */
export function tapSlop(pointerType: string): number {
  if (pointerType === "touch") return 10
  return pointerType === "pen" ? 6 : 3
}

/** Extra reach, in pixels, around a node for a tap: a fingertip covers more than a mouse pointer's tip. */
export function hitMargin(pointerType: string): number {
  return pointerType === "touch" ? 14 : 3
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** Below this, two fingers are as good as one point: no zoom is read from them. */
const MIN_SPAN = 8

/**
 * One step of a pinch: from where two fingers were to where they are. Apply as a pan by `pan` and then a zoom by
 * `factor` about `at`; the point that was between the fingers stays between them.
 */
export function pinchStep(before: readonly [Point, Point], after: readonly [Point, Point]): { readonly factor: number; readonly at: Point; readonly pan: Point } {
  const [from, to] = [midpoint(...before), midpoint(...after)]
  const [was, now] = [distance(...before), distance(...after)]
  const factor = was < MIN_SPAN || now < MIN_SPAN ? 1 : now / was
  return { factor, at: to, pan: { x: to.x - from.x, y: to.y - from.y } }
}

export type GestureStep =
  | { readonly kind: "none" }
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "pinch"; readonly factor: number; readonly at: Point; readonly dx: number; readonly dy: number }

const NONE: GestureStep = { kind: "none" }

/**
 * The pointers pressed on the canvas. `down`, `move` and `up` take viewport positions; `move` returns what to do to the
 * view and `up` says whether the press was a tap. A pinch is never a tap, and lifting one of two fingers carries on as
 * a drag with the other, from where it is, so the view does not jump.
 */
export class GestureTracker {
  private readonly points = new Map<number, Point>()
  private origin: Point | undefined
  private slop = 3
  private pinched = false
  private dragging = false
  private cancelled = false

  /** A drag or a pinch is under way (the press has left its tap radius). */
  get moved(): boolean {
    return this.dragging || this.pinched
  }

  get pressed(): number {
    return this.points.size
  }

  down(id: number, at: Point, pointerType: string): void {
    if (this.points.size === 0) {
      this.origin = at
      this.slop = tapSlop(pointerType)
      this.pinched = false
      this.dragging = false
      this.cancelled = false
    }
    this.points.set(id, at)
    if (this.points.size >= 2) this.pinched = true
  }

  move(id: number, at: Point): GestureStep {
    const before = this.points.get(id)
    if (before === undefined) return NONE
    if (this.points.size >= 2) {
      const [first, second] = [...this.points.keys()]
      if (id !== first && id !== second) {
        // A third finger is along for the ride; kept current so it can take over without a jump.
        this.points.set(id, at)
        return NONE
      }
      const pair = (point: Point): readonly [Point, Point] => (id === first ? [point, this.points.get(second!)!] : [this.points.get(first!)!, point])
      const step = pinchStep(pair(before), pair(at))
      this.points.set(id, at)
      return { kind: "pinch", factor: step.factor, at: step.at, dx: step.pan.x, dy: step.pan.y }
    }
    if (!this.moved && this.origin !== undefined && distance(at, this.origin) < this.slop) return NONE
    this.dragging = true
    this.points.set(id, at)
    return { kind: "pan", dx: at.x - before.x, dy: at.y - before.y }
  }

  /** Lifts a pointer; true when it ends a press that stayed put and was the only one: a tap. */
  up(id: number): boolean {
    if (!this.points.delete(id)) return false
    if (this.points.size > 0) return false
    return !this.moved && !this.cancelled
  }

  /** The browser took the pointer away (a scroll, a system gesture): no tap comes of it. */
  cancel(id: number): void {
    this.points.delete(id)
    this.cancelled = true
  }

  reset(): void {
    this.points.clear()
    this.origin = undefined
    this.pinched = false
    this.dragging = false
    this.cancelled = false
  }
}
