/**
 * Whether a key press belongs to an input method (pinyin, kana): the Escape that drops the candidates and the Enter
 * that takes one are not the form's. Safari reports the Enter that ends a composition only by key code 229.
 */
export function isComposing(event: { readonly nativeEvent?: { readonly isComposing?: boolean; readonly keyCode?: number }; readonly isComposing?: boolean; readonly keyCode?: number; readonly key?: string }): boolean {
  const native = event.nativeEvent ?? event
  return native.isComposing === true || native.keyCode === 229 || event.key === "Process"
}
