import { foldText, titleWords } from './title.ts'

export interface BibEntry {
  type: string
  key: string
  /** The entry exactly as written in the file. */
  raw: string
  /** Lower-case field names. Outer braces or quotes are removed from the values, and names from @string are replaced. */
  fields: Record<string, string>
}

const KEY = /^(\s*@\s*\w+\s*[{(]\s*)([^,={}"]*?)(?=\s*(?:,|[})]\s*$))/

/** Index just past the delimiter that closes the block opened at `open`, or -1. */
function blockEnd(text: string, open: number): number {
  const paren = text[open] === '('
  let depth = 0
  let quoted = false
  for (let i = open + 1; i < text.length; i++) {
    const char = text[i]
    if (char === '{') depth++
    else if (char === '}') {
      if (depth === 0) return paren ? -1 : i + 1
      depth--
    } else if (paren && depth === 0) {
      if (char === '"') quoted = !quoted
      else if (char === ')' && !quoted) return i + 1
    }
  }
  return -1
}

/** Longer than any real name. Without a limit, a hostile file could define names that double in length each time. */
const LONGEST_STRING = 1000

function readValue(text: string, start: number, strings: Map<string, string>): { value: string; end: number } {
  let value = ''
  let at = start
  while (true) {
    while (/\s/.test(text[at] ?? '')) at++
    if (text[at] === '{') {
      const end = blockEnd(text, at)
      if (end < 0) return { value: value + text.slice(at + 1), end: text.length }
      value += text.slice(at + 1, end - 1)
      at = end
    } else if (text[at] === '"') {
      let end = at + 1
      for (let depth = 0; end < text.length && (depth > 0 || text[end] !== '"'); end++) {
        if (text[end] === '{') depth++
        else if (text[end] === '}') depth--
      }
      value += text.slice(at + 1, end)
      at = end + 1
    } else {
      const bare = /^[^\s,#{}"]*/.exec(text.slice(at))![0]
      value += (value.length < 10 * LONGEST_STRING ? strings.get(bare.toLowerCase()) : undefined) ?? bare
      at += bare.length
    }
    const join = /^\s*#/.exec(text.slice(at))
    if (!join) return { value: value.replace(/\s+/g, ' ').trim(), end: at }
    at += join[0].length
  }
}

function readFields(body: string, strings: Map<string, string>): Record<string, string> {
  const fields: Record<string, string> = {}
  const name = /([A-Za-z][\w-]*)\s*=/g
  for (let match = name.exec(body); match; match = name.exec(body)) {
    const { value, end } = readValue(body, name.lastIndex, strings)
    fields[match[1].toLowerCase()] = value
    name.lastIndex = end
  }
  return fields
}

function locateEntries(text: string): (BibEntry & { start: number; end: number })[] {
  const entries: (BibEntry & { start: number; end: number })[] = []
  const strings = new Map<string, string>()
  const head = /@\s*(\w+)\s*[{(]/g
  for (let match = head.exec(text); match; match = head.exec(text)) {
    const end = blockEnd(text, head.lastIndex - 1)
    if (end < 0) continue
    const bodyStart = head.lastIndex
    head.lastIndex = end
    const type = match[1].toLowerCase()
    if (type === 'string') {
      for (const [name, value] of Object.entries(readFields(text.slice(bodyStart, end - 1), strings))) {
        if (value.length <= LONGEST_STRING) strings.set(name, value)
      }
    }
    if (type === 'comment' || type === 'string' || type === 'preamble') continue
    const raw = text.slice(match.index, end)
    const key = KEY.exec(raw)
    const fieldsStart = key ? match.index + key[0].length : bodyStart
    entries.push({
      type,
      key: key?.[2] ?? '',
      raw,
      fields: readFields(text.slice(fieldsStart, end - 1), strings),
      start: match.index,
      end,
    })
  }
  return entries
}

export function parseBib(text: string): BibEntry[] {
  return locateEntries(text).map(({ type, key, raw, fields }) => ({ type, key, raw, fields }))
}

export function setKey(raw: string, key: string): string {
  return raw.replace(KEY, (_whole, head: string) => head + key)
}

const SKIPPED_WORDS = new Set(
  'a an the on of for in to and or towards toward with from by at is are as via using'.split(' '),
)

function surname(author: string): string {
  const [beforeComma, afterComma] = author.split(',')
  const names = beforeComma.trim().split(/\s+/)
  if (afterComma === undefined) {
    while (names.length > 1 && /^(jr|sr|ii|iii|iv)\.?$/i.test(names.at(-1)!)) names.pop()
    names.splice(0, names.length - 1)
  }
  return foldText(names.join('')).replace(/[^a-z0-9]/g, '')
}

export function makeKey(authors: string[], year: string, title: string, taken: Iterable<string>): string {
  const words = titleWords(title).map((word) => word.replace(/[^a-z0-9]/g, '')).filter(Boolean)
  const word = words.find((candidate) => !SKIPPED_WORDS.has(candidate)) ?? words[0] ?? ''
  const base = (surname(authors[0] ?? '') || 'anon') + (/\d{4}/.exec(year)?.[0] ?? '') + word
  const used = new Set([...taken].map((key) => key.toLowerCase()))
  let key = base
  for (let i = 0; used.has(key); i++) {
    key = base + (i < 26 ? String.fromCharCode(97 + i) : i)
  }
  return key
}

/**
 * Rewrites only the entries the app owns. Keys are compared case-insensitively, as BibTeX does.
 */
export function mergeBib(
  existing: string,
  owned: { key: string; bibtex: string }[],
  previouslyOwned: string[],
): string {
  const pending = new Map(owned.map(({ key, bibtex }) => [key.toLowerCase(), bibtex.trim()]))
  const ours = new Set(previouslyOwned.map((key) => key.toLowerCase()))
  let text = ''
  let copied = 0
  for (const { key, start, end } of locateEntries(existing)) {
    const id = key.toLowerCase()
    const bibtex = pending.get(id)
    pending.delete(id)
    if (!ours.delete(id)) continue
    text += existing.slice(copied, start) + (bibtex ?? '')
    copied = end
    if (bibtex === undefined) copied += /^(?:[ \t]*\r?\n)*/.exec(existing.slice(end))![0].length
  }
  text += existing.slice(copied)
  for (const bibtex of pending.values()) {
    if (text && !/\n\r?\n$/.test(text)) text += text.endsWith('\n') ? '\n' : '\n\n'
    text += bibtex + '\n'
  }
  return text
}

/**
 * Many BibTeX styles print titles in lower case. Braces keep names such as BERT and ImageNet as they are.
 * A title written entirely in capitals is left alone, since its capitals carry no information.
 */
export function protectTitle(raw: string): string {
  const start = /[{,\s]title\s*=\s*\{/i.exec(raw)
  if (!start) return raw
  const from = start.index + start[0].length
  let depth = 1
  let to = from
  while (to < raw.length && depth > 0) {
    if (raw[to] === '{') depth++
    else if (raw[to] === '}') depth--
    to++
  }
  const title = raw.slice(from, to - 1)
  if (!/\p{Ll}/u.test(title)) return raw
  const protectedTitle = title.replace(
    /\\[a-zA-Z]+|\{(?:[^{}]|\{[^{}]*\})*\}|[\p{L}\p{N}]+/gu,
    (word) => (/^[\p{L}\p{N}]+\p{Lu}/u.test(word) ? `{${word}}` : word)
  )
  return raw.slice(0, from) + protectedTitle + raw.slice(to - 1)
}
