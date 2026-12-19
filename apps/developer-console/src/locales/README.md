# Console languages

English is the source. It lives in TypeScript, in three tables, and its keys are the types the console is checked
against:

| Table     | English source               | Key type     |
| --------- | ---------------------------- | ------------ |
| `i18n`    | `src/i18n.ts`                | `MessageKey` |
| `layers`  | `src/layers/strings.ts`      | `LayerKey`   |
| `observe` | `src/observe/strings.ts`     | `ObserveKey` |

Every other language is one JSON file here, `<language>.json` (`zh.json`, `es.json`), with exactly this shape:

```json
{
  "i18n": { "nav.files": "…", "time.minutes": "…" },
  "layers": { "ml.tab": "…" },
  "observe": { "pg.key": "…" }
}
```

- The three tables, in this order, each a flat object of `"key": "text"`. No nesting, no other fields, no comments.
- UTF-8, two-space indent, a newline at the end: what `JSON.stringify(file, null, 2) + "\n"` writes. Keep the keys in
  English's order, so a diff shows only the texts that changed.

## Rules

`npm test` (`src/i18n-parity.test.ts`) checks every file against English and fails on any of these:

1. **Same keys.** Each table has every key of its English table and no other.
2. **No empty text.**
3. **Same placeholders.** `{name}` is filled in by the console. A translation keeps every `{name}` English writes and
   adds none of its own. Do not translate or rename what is inside the braces.
4. **Plural forms.** `{n|one|other}` writes `one` when `n` is 1 and `other` otherwise: English
   `{n} {n|minute|minutes} ago`, Spanish `hace {n} {n|minuto|minutos}`. Translate the two words, keep the variable name
   and both `|`. A language without plurals may drop the form (`{n} 分钟前`); it may not use a variable English does not
   have.

Texts are plain text. Where English puts a word between backticks (a command, a file name, a field), the console
draws it as code: keep the backticks and what is between them.

## Fixing a translation

Edit the text in `<language>.json`, run `npm test`, open a pull request. To see it, run the console
(`npm run dev:local`) and pick the language from the globe in the top bar, or open it with `?lang=zh`.

## Adding or changing an English text

Change the English table in its `.ts` file and add the same key to **every** `<language>.json` in the same pull
request (the parity test fails otherwise). If you cannot translate it, put the English text in for now and say so in
the pull request.

## Adding a language

1. Copy `es.json` to `<language>.json` and translate the values.
2. In `src/i18n.ts`: add the language to `Language`, `LANGUAGES` and `LANGUAGE_NAMES`, and to `htmlLang`, `localeOf`,
   `sentenceGap` and `joinNames` where it differs from English.
3. Add its `import()` to `lazy.ts` and its `import` to `eager.ts` (the type checker asks for both), and its getter to
   `tablesOf` in `src/i18n.ts`.
4. `npm run typecheck && npm test`.

## How the files are loaded

English is part of the script the first screen loads. Each other language is a chunk of its own that the browser
fetches once, when the console is first shown in that language: at start-up if that is the language it opens in (the
first render waits for it), or when it is picked from the menu (the console switches when the file has arrived). Until
then, and for any key a file lacks, the text is English's; if a file cannot be fetched the console stays in the
language it was in.

- `lazy.ts` is what the browser gets: one `import()` per language.
- `eager.ts` is what Node gets (tests, scripts): every language at once, so nothing has to wait.
- `#locales` in `package.json` chooses between them by the `browser` condition.
- `loadLanguage`, `languageSwitcher` and `localeTable` in `src/i18n.ts` do the rest; `src/i18n-loader.test.ts` covers
  them.

A language's file must never be imported statically from the console's code: it would land in the first screen's
script, which `scripts/bundle-budget.mjs` keeps under a budget in CI.
