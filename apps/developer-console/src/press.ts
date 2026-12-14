// 按钮的像素按压，与 mirabase.io 的 useFoundationPress.ts 同一个动作：按下（pointerdown）瞬间下沉 4px、
// 四角切成像素台阶并填上强调蓝，松手（pointerup / pointercancel / pointerout）时弹回；危险按钮保留自己的红。
// 键盘回车/空格触发时走轻量脉冲，不阻断点击。减少动态时只切换颜色、不位移。

const KEY_DURATION = 160
// 横向切 8px、纵向切 4px 的台阶形（与官网同一个多边形）。
const PIXEL_CORNERS = "polygon(8px 0, calc(100% - 8px) 0, calc(100% - 8px) 4px, 100% 4px, 100% calc(100% - 4px), calc(100% - 8px) calc(100% - 4px), calc(100% - 8px) 100%, 8px 100%, 8px calc(100% - 4px), 0 calc(100% - 4px), 0 4px, 8px 4px)"
const SQUARE = PIXEL_CORNERS.replaceAll(/[48]px/g, "0px")
const PRESSABLE = ".button:not(.button-link)"

function isPressable(control: HTMLElement | null): control is HTMLElement {
  return control !== null
    && typeof control.animate === "function"
    && !control.matches(':disabled, .is-disabled, [aria-disabled="true"], [aria-busy="true"]')
}

function readFill(control: HTMLElement) {
  if (control.classList.contains("button-danger")) return {}
  const style = getComputedStyle(control)
  return {
    backgroundColor: style.getPropertyValue("--accent-fill").trim(),
    borderColor: style.getPropertyValue("--accent-fill").trim(),
    color: style.getPropertyValue("--accent-ink").trim(),
  }
}

export function installPress(root: Document = document): () => void {
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined
  const running = new WeakMap<HTMLElement, Animation>()
  const active = new Set<HTMLElement>()
  const resting = { transform: "none", clipPath: SQUARE }

  function pressIn(control: HTMLElement) {
    running.get(control)?.cancel()
    const fill = readFill(control)
    const reduce = reducedMotion?.matches === true
    const target = reduce ? fill : { ...fill, transform: "translateY(4px) scale(0.98)", clipPath: PIXEL_CORNERS }
    const animation = control.animate(
      reduce ? [{}, target] : [resting, target],
      { duration: reduce ? 60 : 75, easing: reduce ? "linear" : "steps(3, end)", fill: "forwards" },
    )
    running.set(control, animation)
    active.add(control)
  }

  function release(control: HTMLElement) {
    if (!active.has(control)) return
    active.delete(control)
    const fill = readFill(control)
    const reduce = reducedMotion?.matches === true
    const from = reduce ? fill : { ...fill, transform: "translateY(4px) scale(0.98)", clipPath: PIXEL_CORNERS }
    running.get(control)?.cancel()
    const animation = control.animate(
      reduce ? [from, {}] : [from, resting],
      { duration: reduce ? 80 : 110, easing: reduce ? "linear" : "steps(3, end)" },
    )
    running.set(control, animation)
    const done = () => { if (running.get(control) === animation) running.delete(control) }
    animation.finished.then(done, done)
  }

  function releaseAll() {
    for (const control of Array.from(active)) release(control)
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const control = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSABLE) : null
    if (!isPressable(control)) return
    pressIn(control)
  }

  function onPointerOut(event: PointerEvent) {
    const control = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSABLE) : null
    if (control === null || !active.has(control)) return
    if (event.relatedTarget instanceof Node && control.contains(event.relatedTarget)) return
    release(control)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return
    const control = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSABLE) : null
    if (!isPressable(control)) return
    running.get(control)?.cancel()
    const fill = readFill(control)
    const reduce = reducedMotion?.matches === true
    const frame = reduce ? fill : { ...fill, transform: "translateY(4px) scale(0.98)", clipPath: PIXEL_CORNERS }
    const animation = control.animate(
      reduce ? [fill, {}] : [resting, { ...frame, offset: 0.3 }, resting],
      { duration: reduce ? 100 : KEY_DURATION, easing: reduce ? "linear" : "steps(4, end)" },
    )
    running.set(control, animation)
    const done = () => { if (running.get(control) === animation) running.delete(control) }
    animation.finished.then(done, done)
  }

  root.addEventListener("pointerdown", onPointerDown)
  root.addEventListener("pointerout", onPointerOut)
  root.addEventListener("keydown", onKeyDown)
  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", releaseAll)
    window.addEventListener("pointercancel", releaseAll)
    window.addEventListener("blur", releaseAll)
  }
  return () => {
    root.removeEventListener("pointerdown", onPointerDown)
    root.removeEventListener("pointerout", onPointerOut)
    root.removeEventListener("keydown", onKeyDown)
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerup", releaseAll)
      window.removeEventListener("pointercancel", releaseAll)
      window.removeEventListener("blur", releaseAll)
    }
    for (const control of Array.from(active)) running.get(control)?.cancel()
    active.clear()
  }
}
