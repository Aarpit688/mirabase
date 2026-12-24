#!/usr/bin/env node
// Checks the documentation pages that are also published on mirabase.io (those with `site:` in their front matter):
// each parses in the page format, has a Chinese version with the same structure, and links only to files and
// headings that exist. It also checks docs/components.json, the component list behind the Engineering Overview
// (https://mirabase.io/roadmap/overview). Run it after editing a page under docs/:
//
//   node scripts/docs/check.mjs            # from the repository root
//   node scripts/docs/check.mjs --list     # also print the pages and their addresses on the site
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { githubSlug, inheritHeadingIds, LANGUAGE_FOLDERS, pageLinks, pageShape, parseDocsSource, splitFrontMatter } from './docs-source.mjs'

const SITE_DOCS = /^https:\/\/mirabase\.io(?:\/zh)?\/developers(?:\/|$)/u

/** The ids GitHub gives the headings of any Markdown file, explicit `<a id>` anchors included. */
function headingIds(text) {
  const ids = new Set()
  const seen = new Map()
  let fence = null
  for (const line of text.split('\n')) {
    const mark = /^(`{3,}|~{3,})/u.exec(line)
    if (mark) { fence = fence === null ? mark[1] : line.trim() === fence ? null : fence; continue }
    if (fence !== null) continue
    for (const anchor of line.matchAll(/<a (?:id|name)="([^"]+)">/gu)) ids.add(anchor[1])
    const heading = /^#{1,6}\s+(.+?)\s*$/u.exec(line)
    if (!heading) continue
    const slug = githubSlug(heading[1])
    const count = seen.get(slug) ?? 0
    seen.set(slug, count + 1)
    ids.add(count === 0 ? slug : `${slug}-${count}`)
  }
  return ids
}

/**
 * Checks every published page under `docsDir`. Returns `{ pages, errors }`: `pages` lists
 * `{ site, file, languages: { en, zh } }` with the parsed pages, `errors` is a list of messages (empty when all is well).
 * `alsoIn` lists other copies of the repository root where a linked file may live instead (the repository this one
 * is exported from keeps some pages elsewhere).
 */
export function checkDocs(docsDir, { alsoIn = [] } = {}) {
  const errors = []
  const pages = []
  const root = dirname(docsDir)
  const name = (path) => relative(root, path)
  const read = (path) => readFileSync(path, 'utf8')
  const parse = (path) => {
    try { return parseDocsSource(read(path), name(path)) } catch (error) { errors.push(error.message); return null }
  }
  const ids = new Map()
  const idsOf = (path) => {
    if (!ids.has(path)) ids.set(path, headingIds(read(path)))
    return ids.get(path)
  }

  const sites = new Map()
  for (const file of readdirSync(docsDir).filter((entry) => entry.endsWith('.md')).sort()) {
    const path = join(docsDir, file)
    let published
    try { published = splitFrontMatter(read(path), name(path)).data.site !== undefined } catch (error) { errors.push(error.message); continue }
    if (!published) continue
    const languages = {}
    for (const [language, folder] of Object.entries(LANGUAGE_FOLDERS)) {
      const source = join(docsDir, folder, file)
      if (!existsSync(source)) { errors.push(`${name(source)}: missing; every page published on the site has a ${language} version`); continue }
      const page = parse(source)
      if (!page) continue
      if (page.site === undefined) { errors.push(`${name(source)}: the front matter needs the same \`site\` as ${name(path)}`); continue }
      languages[language] = { path: source, page }
    }
    const english = languages.en?.page
    if (!english) continue
    if (sites.has(english.site)) errors.push(`${name(path)}: \`site: ${english.site}\` is already taken by ${sites.get(english.site)}`)
    sites.set(english.site, name(path))
    for (const [language, version] of Object.entries(languages)) {
      if (language === 'en') continue
      if (version.page.site !== english.site) errors.push(`${name(version.path)}: \`site\` is ${version.page.site}, the English page says ${english.site}`)
      const [expected, actual] = [pageShape(english.blocks), pageShape(version.page.blocks)]
      const at = expected.findIndex((shape, index) => shape !== actual[index])
      if (at !== -1 || actual.length !== expected.length) {
        const index = at === -1 ? Math.min(expected.length, actual.length) : at
        errors.push(`${name(version.path)}: block ${index + 1} differs from the English page: expected ${expected[index] ?? 'the end of the page'}, found ${actual[index] ?? 'the end of the page'}`)
        continue
      }
      for (const heading of inheritHeadingIds(version.page.blocks, english.blocks)) {
        errors.push(`${name(version.path)}: the heading "${heading.text}" has the id ${heading.id}, the English page has ${heading.expected} there`)
      }
    }
    pages.push({ site: english.site, file, languages })
  }

  for (const { languages } of pages) {
    for (const { path, page } of Object.values(languages)) {
      for (const target of pageLinks(page.blocks)) {
        if (/^(?:https?|mailto):/u.test(target)) {
          if (/^https?:\/\/(?:[a-z0-9-]+\.)*mirabase\.dev(?:[/:]|$)/u.test(target)) errors.push(`${name(path)}: ${target} uses a retired address; write mirabase.io`)
          continue
        }
        if (SITE_DOCS.test(target)) continue
        const [file, fragment] = target.split('#', 2)
        const here = file === '' ? path : resolve(dirname(path), file)
        const linked = [here, ...alsoIn.map((other) => join(other, relative(root, here)))].find((candidate) => existsSync(candidate)) ?? here
        if (!existsSync(linked)) { errors.push(`${name(path)}: links to ${target}, which does not exist`); continue }
        if (fragment !== undefined && linked.endsWith('.md') && !idsOf(linked).has(fragment)) errors.push(`${name(path)}: links to ${target}, but ${name(linked)} has no heading with that id`)
      }
    }
  }
  return { pages, errors }
}

/** What the component list must not say: its text is shown on mirabase.io next to the roadmap, which names none of these. */
const COMPONENT_TEXT_RULES = [
  { pattern: /\b(?:19|20)\d\d\b|\bQ[1-4]\b|\d+\s*(?:月|日|季度)/u, reason: 'a date' },
  { pattern: /[$¥€£]|\bUSD\b|美元|人民币/u, reason: 'a price' },
  { pattern: /\bv?\d+\.\d+\.\d+\b/u, reason: 'a version number (the page takes the release from the tag it is built from)' },
  { pattern: /mirabase\.dev|\bstaging\b|localhost/iu, reason: 'an internal or retired address' },
  { pattern: /postgres|qdrant|supabase|\bS3\b|\bAWS\b|amazon|minio|redis|cloudflare|openai|anthropic|dashscope|ollama/iu, reason: 'a vendor (say main database, vector index, object storage, model provider)' },
]
const COMPONENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const COMPONENT_TEXT_LIMITS = { en: { name: 40, role: 120 }, zh: { name: 16, role: 60 } }
const AVAILABILITY = ['both', 'open-source', 'cloud']

/**
 * Checks `docs/components.json` under `root` against the repository: ids, both languages, the area/* labels of
 * `.github/labels.yml`, the code paths, the module map `scripts/architecture/modules.json` and the guide links. Returns a list
 * of messages, empty when all is well. `alsoIn` lists other copies of the repository root where a path may live
 * instead, as for `checkDocs`.
 */
export function checkComponents(root, { alsoIn = [] } = {}) {
  const errors = []
  const file = 'docs/components.json'
  const locate = (path) => [root, ...alsoIn].map((base) => join(base, path)).find((candidate) => existsSync(candidate))
  const source = locate(file)
  if (!source) return [`${file}: missing`]
  let data
  try { data = JSON.parse(readFileSync(source, 'utf8')) } catch (error) { return [`${file}: not valid JSON (${error.message})`] }
  const { groups = [], components = [], projectLabels = [] } = data
  const labelsFile = locate('.github/labels.yml')
  const areaLabels = labelsFile ? [...readFileSync(labelsFile, 'utf8').matchAll(/^- name: (area\/\S+)$/gmu)].map((match) => match[1]) : []
  if (areaLabels.length === 0) errors.push(`${file}: .github/labels.yml lists no area/* label to check against`)
  const modulesFile = locate('scripts/architecture/modules.json')
  const moduleMap = modulesFile ? JSON.parse(readFileSync(modulesFile, 'utf8')) : { modules: [], standalonePackages: [] }
  const engine = moduleMap.modules.find((module) => module.featureReport)
  const engineSource = engine ? `${engine.path}/${engine.featureReport.sourceRoot}/` : null
  const engineFeatures = new Set(engine ? engine.featureReport.layers.flatMap((layer) => layer.features) : [])

  const text = (where, value, language, field) => {
    if (typeof value !== 'string' || value.trim() === '' || value !== value.trim() || value.includes('\n')) { errors.push(`${where}: ${language} ${field} must be one line of text without outer spaces`); return }
    if ([...value].length > COMPONENT_TEXT_LIMITS[language][field]) errors.push(`${where}: ${language} ${field} is longer than ${COMPONENT_TEXT_LIMITS[language][field]} characters`)
    for (const { pattern, reason } of COMPONENT_TEXT_RULES) if (pattern.test(value)) errors.push(`${where}: ${language} ${field} names ${reason}`)
  }
  const named = (where, item) => {
    if (!COMPONENT_ID.test(item.id ?? '')) errors.push(`${where}: the id must be lower-case words joined by hyphens`)
    for (const language of ['en', 'zh']) text(where, item.name?.[language], language, 'name')
  }

  const groupIds = new Set()
  for (const group of groups) {
    const where = `${file}: group "${group.id}"`
    named(where, group)
    if (groupIds.has(group.id)) errors.push(`${where}: the id is used twice`)
    groupIds.add(group.id)
  }
  const ids = new Set()
  const labelOwner = new Map()
  const usedGroups = new Set()
  for (const component of components) {
    const where = `${file}: component "${component.id}"`
    named(where, component)
    if (ids.has(component.id)) errors.push(`${where}: the id is used twice`)
    ids.add(component.id)
    for (const language of ['en', 'zh']) text(where, component.role?.[language], language, 'role')
    if (!groupIds.has(component.group)) errors.push(`${where}: unknown group ${component.group}`)
    usedGroups.add(component.group)
    if (!AVAILABILITY.includes(component.availability)) errors.push(`${where}: availability must be one of ${AVAILABILITY.join(', ')}`)
    const code = Array.isArray(component.code) ? component.code : []
    const labels = Array.isArray(component.labels) ? component.labels : []
    if (component.availability === 'cloud') {
      if (code.length > 0 || labels.length > 0 || component.repository !== undefined) errors.push(`${where}: a component only Mirabase Cloud runs has no code, repository or labels here`)
    } else {
      if (code.length === 0 && component.repository === undefined) errors.push(`${where}: needs code paths or a repository`)
      if (labels.length === 0) errors.push(`${where}: needs at least one area/* label`)
    }
    if (component.repository !== undefined && !/^https:\/\/github\.com\/mirabase\/[a-z0-9-]+$/u.test(component.repository)) errors.push(`${where}: repository must be a repository of github.com/mirabase`)
    for (const label of labels) {
      if (!areaLabels.includes(label)) errors.push(`${where}: ${label} is not in .github/labels.yml`)
      if (labelOwner.has(label)) errors.push(`${where}: ${label} already belongs to "${labelOwner.get(label)}"`)
      labelOwner.set(label, component.id)
    }
    for (const path of code) {
      if (typeof path !== 'string' || path.startsWith('/') || path.endsWith('/') || path.split('/').includes('..')) { errors.push(`${where}: ${String(path)} must be a path from the repository root`); continue }
      if (!locate(path)) errors.push(`${where}: ${path} does not exist`)
      // A directory of the engine must be one the module map places in a layer, so this list and the map agree.
      if (engineSource && path.startsWith(engineSource)) {
        const feature = path.slice(engineSource.length).split('/')[0]
        if (!engineFeatures.has(feature)) errors.push(`${where}: ${path} is not a directory that scripts/architecture/modules.json places in a layer`)
      }
    }
    if (typeof component.docs !== 'string' || !/^docs\/[^#]+\.md(?:#.+)?$/u.test(component.docs)) { errors.push(`${where}: docs must be a page under docs/, with an optional heading id`); continue }
    const [page, fragment] = component.docs.split('#', 2)
    const linked = locate(page)
    if (!linked) errors.push(`${where}: ${page} does not exist`)
    else if (fragment !== undefined && !headingIds(readFileSync(linked, 'utf8')).has(fragment)) errors.push(`${where}: ${page} has no heading with the id ${fragment}`)
  }
  for (const group of groupIds) if (!usedGroups.has(group)) errors.push(`${file}: group "${group}" has no component`)

  // Every area/* label is a component's, or is listed as a label of the project as a whole.
  for (const label of projectLabels) {
    if (!areaLabels.includes(label)) errors.push(`${file}: projectLabels names ${label}, which is not in .github/labels.yml`)
    if (labelOwner.has(label)) errors.push(`${file}: ${label} is both a project label and a label of "${labelOwner.get(label)}"`)
  }
  for (const label of areaLabels) {
    if (!labelOwner.has(label) && !projectLabels.includes(label)) errors.push(`${file}: ${label} belongs to no component; add it to one, or to projectLabels`)
  }

  // Every package of the module map belongs to exactly one component (the engine to at least one: its directories are shared out).
  const covers = (path) => components.filter((component) => (component.code ?? []).some((entry) => entry === path || entry.startsWith(`${path}/`)))
  for (const module of [...moduleMap.modules.map((entry) => entry.path), ...(moduleMap.standalonePackages ?? [])]) {
    const owners = covers(module)
    if (owners.length === 0) errors.push(`${file}: ${module} (scripts/architecture/modules.json) belongs to no component`)
    else if (owners.length > 1 && module !== engine?.path) errors.push(`${file}: ${module} belongs to more than one component: ${owners.map((owner) => owner.id).join(', ')}`)
  }
  return errors
}

// The localized copy can change independently. The badge images, install payloads and their targets
// should stay in sync. Perform this check offline so a registry outage cannot block a pull request.
function checkReadmeBadges(root) {
  const translations = readdirSync(join(root, 'docs/i18n')).filter((name) => /^README\.[\w-]+\.md$/u.test(name)).sort()
  const files = ['README.md', ...translations.map((name) => `docs/i18n/${name}`)]
  const errors = []
  let reference
  for (const file of files) {
    const readme = readFileSync(join(root, file), 'utf8')
    const section = /<!-- badges:start -->([\s\S]*?)<!-- badges:end -->/u.exec(readme)?.[1] ?? ''
    const links = []
    const images = new Set()
    for (const [, target, image] of section.matchAll(/<a href="([^"]+)"><img src="([^"]+)" alt="[^"]+"><\/a>/gu)) {
      if (images.has(image)) errors.push(`${file}: duplicate badge image ${image}`)
      images.add(image)
      for (const value of [target, image]) {
        if (!URL.canParse(value) || new URL(value).protocol !== 'https:') errors.push(`${file}: invalid badge URL ${value}`)
      }
      const workflow = /^https:\/\/github\.com\/mirabase\/mirabase\/actions\/workflows\/([\w.-]+)\/badge\.svg/u.exec(image)
      if (workflow && !existsSync(join(root, '.github/workflows', workflow[1]))) errors.push(`${file}: missing workflow ${workflow[1]}`)
      links.push([target, image])
    }
    if (!links.length || links.length !== (section.match(/<img\b/gu) ?? []).length) {
      errors.push(`${file}: expected linked badges with alternative text between the badge markers`)
    }
    const signature = JSON.stringify(links)
    reference ??= signature
    if (signature !== reference) errors.push(`${file}: keep badge links in sync across README languages`)
  }
  return errors
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const docsDir = resolve(process.argv.find((argument, index) => index > 1 && !argument.startsWith('--')) ?? 'docs')
  const { pages, errors: pageErrors } = checkDocs(docsDir)
  const errors = [...pageErrors, ...checkComponents(dirname(docsDir)), ...checkReadmeBadges(dirname(docsDir))]
  if (process.argv.includes('--list')) for (const page of pages) console.log(`${page.site}\tdocs/${page.file}`)
  for (const error of errors) console.error(error)
  if (errors.length > 0) process.exit(1)
  console.log(`${pages.length} published page${pages.length === 1 ? '' : 's'}: format, languages and links are in order. Components and README badges are in order.`)
}
