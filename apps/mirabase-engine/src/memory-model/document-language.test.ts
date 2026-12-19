import { expect, test } from "vitest"

import { documentLanguage } from "./document-language.js"

test("returns nothing for text with too few letters to judge", () => {
  expect(documentLanguage("Hello world")).toBeUndefined()
  expect(documentLanguage("12345 !!! ???")).toBeUndefined()
  expect(documentLanguage("")).toBeUndefined()
})

test("names the script that clearly dominates", () => {
  expect(documentLanguage("안녕하세요 오늘은 날씨가 좋습니다")).toBe("ko")
  expect(documentLanguage("Привет мир как дела сегодня")).toBe("ru")
  expect(documentLanguage("مرحبا بالعالم كيف حالك اليوم")).toBe("ar")
  expect(documentLanguage("今天的天气很好我们一起去公园散步")).toBe("zh")
  expect(documentLanguage("今日は天気がいいですね散歩しましょう")).toBe("ja")
})

test("returns nothing when no script reaches the dominant share", () => {
  expect(documentLanguage(`${"a".repeat(10)}${"б".repeat(10)}`)).toBeUndefined()
  expect(documentLanguage("hello world this is привет мир как")).toBeUndefined()
})

test("Japanese is a mix of kana and Han, not Han alone", () => {
  expect(documentLanguage(`${"漢字".repeat(8)}`)).toBe("zh")
  expect(documentLanguage(`${"漢".repeat(19)}あ`)).toBe("zh")
  expect(documentLanguage(`${"あ".repeat(5)}${"漢".repeat(5)}abcdefghij`)).toBeUndefined()
  expect(documentLanguage(`${"あ".repeat(2)}${"漢".repeat(8)}abcde`)).toBe("ja")
})

test("Latin text is English only when function words carry it", () => {
  expect(documentLanguage("The quick brown fox is in the garden and it is not afraid of us")).toBe("en")
  expect(documentLanguage("Storage growth plan fails after long migration")).toBeUndefined()
  expect(documentLanguage("the and of to alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma")).toBe("en")
  expect(documentLanguage("the and alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi")).toBeUndefined()
})

test("Latin-script languages other than English are left unnamed", () => {
  expect(documentLanguage("Le chat est sur la table et il dort dans le jardin pres de la fenetre")).toBeUndefined()
  expect(documentLanguage("El gato duerme en el jardin y come pescado fresco cada manana")).toBeUndefined()
  expect(documentLanguage("Der Hund lauft schnell durch den Garten und spielt mit dem Ball")).toBeUndefined()
})

test("code and numbers count for nothing", () => {
  expect(documentLanguage("const alpha = 1;\nconst beta = 2;\nconst gamma = 3;")).toBeUndefined()
  expect(documentLanguage("12345678901234567890")).toBeUndefined()
})
