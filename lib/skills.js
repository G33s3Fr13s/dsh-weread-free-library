/**
 * Registers the bundled SKILL.md files (skills/<name>/SKILL.md) as a DSH skill provider.
 * Adapted from the community example lishuo4096/dsh-plugin-authoring.
 */
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { parseFrontmatter } from './frontmatter.js'

export const PROVIDER_NAME = 'weread-free-library'
const BUNDLED_SKILL_RANK = 600

function resolveBundledRoot(relative) {
  try {
    return fileURLToPath(new URL(relative, import.meta.url))
  } catch {
    return undefined
  }
}

const SKILLS_ROOT = resolveBundledRoot('../skills')

function throwIfAborted(registration, options) {
  if (registration?.aborted) throw registration.reason
  const { signal } = options ?? {}
  if (signal?.aborted) throw signal.reason
}

async function collect(root, registration, options) {
  const items = []
  let complete = true
  async function walk(dir) {
    throwIfAborted(registration, options)
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      complete = false
      return
    }
    for (const entry of entries) {
      throwIfAborted(registration, options)
      const p = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(p)
      } else if (entry.name === 'SKILL.md') {
        const text = await readFile(p, 'utf8')
        const { fm, body } = parseFrontmatter(text)
        if (fm.name) items.push({ path: p, fm, body })
      }
    }
  }
  await walk(root)
  return { items, complete }
}

/** Build one provider whose skill list is the bundled SKILL.md files. */
export function createProvider(control) {
  let cache = null
  async function build(options) {
    if (cache !== null) return cache
    const skills = SKILLS_ROOT === undefined
      ? { items: [], complete: false }
      : await collect(SKILLS_ROOT, control.signal, options)
    const candidates = skills.items.map(({ path, fm }) => {
      const userInv = fm['user-invocable']
      return {
        name: fm.name,
        description: fm.description ?? '',
        invocation: {
          modelInvocable: true,
          userInvocable: userInv === undefined ? true : userInv !== 'false',
        },
        provider: PROVIDER_NAME,
        source: 'bundled',
        resourceBase: { kind: 'directory', path: dirname(path) },
        path,
        rank: BUNDLED_SKILL_RANK,
        locator: pathToFileURL(path),
      }
    })
    const catalog = { candidates, complete: skills.complete }
    if (catalog.complete) cache = catalog
    return catalog
  }

  return {
    name: PROVIDER_NAME,
    async list(options = {}) {
      throwIfAborted(control.signal, options)
      const catalog = await build(options)
      return { candidates: catalog.candidates, complete: catalog.complete }
    },
    async get(candidate, options = {}) {
      throwIfAborted(control.signal, options)
      const source = candidate.path ?? candidate.locator
      const text = await readFile(source, 'utf8')
      const { fm, body } = parseFrontmatter(text)
      return {
        name: candidate.name ?? fm.name,
        description: candidate.description ?? fm.description,
        invocation: candidate.invocation,
        provider: PROVIDER_NAME,
        source: candidate.source ?? 'bundled',
        resourceBase: candidate.resourceBase,
        path: candidate.path,
        content: body,
      }
    },
  }
}
