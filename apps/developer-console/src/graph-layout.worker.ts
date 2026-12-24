/**
 * The layout in a Worker: the simulation of a thousand nodes takes some hundred milliseconds, which would freeze the
 * page on the main thread. One request, one answer, with the request's number: the page takes only the latest.
 */
import { computeLayout, type LayoutRequest } from "./graph-layout.ts"

type Message = LayoutRequest & { readonly seq: number }

// The console's types are the DOM's; in a Worker `self` has the same two members under the same names.
self.onmessage = (event: MessageEvent<Message>) => {
  const { seq, ...request } = event.data
  const result = computeLayout(request)
  const ids = [...result.keys()]
  const xy = new Float32Array(ids.length * 2)
  ids.forEach((id, at) => {
    const point = result.get(id)!
    xy[at * 2] = point.x
    xy[at * 2 + 1] = point.y
  })
  self.postMessage({ seq, ids, xy }, { transfer: [xy.buffer] })
}
