/** Minimal YAML frontmatter parser for SKILL.md files (name / description / metadata). */

const BLOCK_SCALAR_RE = /^([|>])([+-]?)(\d*)$/

function readBlockScalar(lines, start, style) {
  const raw = []
  let i = start
  for (; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim() === '') {
      raw.push('')
      continue
    }
    if (!/^[ \t]/.test(line)) break
    raw.push(line)
  }
  while (raw.length > 0 && raw[raw.length - 1] === '') raw.pop()
  const indents = raw.filter((l) => l !== '').map((l) => (l.match(/^[ \t]*/)?.[0] ?? '').length)
  const indent = indents.length > 0 ? Math.min(...indents) : 0
  const text = raw.map((l) => (l === '' ? '' : l.slice(indent)))
  if (style === '|') return { value: text.join('\n').trim(), next: i }
  const folded = text
    .map((l, idx) => (l === '' ? '\n' : idx === 0 ? l : ` ${l}`))
    .join('')
  return { value: folded.replace(/\n{3,}/g, '\n\n').trim(), next: i }
}

/** Parse frontmatter; returns { fm, body }. Missing frontmatter yields empty fm. */
export function parseFrontmatter(text) {
  const src = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
  if (!src.startsWith('---')) return { fm: {}, body: src }
  const end = src.indexOf('\n---', 3)
  if (end === -1) return { fm: {}, body: src }
  const fmText = src.slice(3, end)
  const body = src.slice(end + 4)
  const fm = {}
  let metaUserInvocable
  const lines = fmText.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim() === 'metadata:') {
      let j = i + 1
      while (j < lines.length && /^\s/.test(lines[j])) {
        const m = lines[j].match(/user-invocable:\s*"?([^"\n]+)"?/)
        if (m) metaUserInvocable = m[1].trim()
        j += 1
      }
      i = j - 1
      continue
    }
    const m = line.match(/^([A-Za-z0-9_-]+):[ \t]*(.*)$/)
    if (!m) continue
    const key = m[1]
    let value = m[2].trim()
    const bm = value.match(BLOCK_SCALAR_RE)
    if (bm) {
      const block = readBlockScalar(lines, i + 1, bm[1])
      fm[key] = block.value
      i = block.next - 1
      continue
    }
    fm[key] = value.replace(/^["']|["']$/g, '')
  }
  if (metaUserInvocable !== undefined) fm['user-invocable'] = metaUserInvocable
  return { fm, body }
}
