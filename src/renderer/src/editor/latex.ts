export interface Citation {
  from: number
  to: number
  /** Command name without the backslash, for example `citet*`. */
  command: string
  keys: { key: string; from: number; to: number }[]
}

export interface TextChange {
  from: number
  to: number
  insert: string
}

/** A citation command up to and including the brace that opens its keys. */
export const CITE_HEAD = String.raw`\\(?<command>(?:[Cc]ite(?:alp|alt|author|yearpar|year|p|t)?|[Aa]utocite|[Pp]arencite|[Tt]extcite|[Ff]ootcite|nocite)\*?)(?:\s*\[(?:[^\[\]{}]|\{[^{}]*\})*\])*\s*\{`

/** Commands that print only part of a reference, or nothing. They are not shown as labels or merged into. */
export const isFullCitation = ({ command }: Citation) => !/author|year|nocite/i.test(command)

// Tried in order at each position, so a citation inside a comment or verbatim block is consumed with it.
const TOKENS = new RegExp(
  [
    String.raw`${CITE_HEAD}(?<keys>[^{}\\]*)\}`,
    String.raw`\\begin\{(?<env>verbatim\*?|Verbatim\*?|lstlisting|minted|comment)\}[^]*?(?:\\end\{\k<env>\}|$)`,
    String.raw`\\verb\*?(?<quote>[^a-zA-Z\s*])[^\n]*?\k<quote>`,
    // A percent sign in an address does not start a comment.
    String.raw`\\(?:url|href|path)\{[^{}]*\}`,
    String.raw`\\[^]`,
    '%.*',
  ].join('|'),
  'g',
)

export function findCitations(text: string): Citation[] {
  const citations: Citation[] = []
  for (const token of text.matchAll(TOKENS)) {
    const { command, keys } = token.groups!
    if (!command) continue
    const to = token.index + token[0].length
    const keysFrom = to - 1 - keys.length
    citations.push({
      from: token.index,
      to,
      command,
      keys: [...keys.matchAll(/%.*|[^\s,%]+/g)]
        .filter(([key]) => key[0] !== '%')
        .map(({ 0: key, index }) => ({ key, from: keysFrom + index, to: keysFrom + index + key.length })),
    })
  }
  return citations
}

/** False inside commands, comments and verbatim text, where a citation would not work. */
export function isProse(text: string, pos: number): boolean {
  for (const token of text.matchAll(TOKENS)) {
    if (token.index >= pos) return true
    const end = token.index + token[0].length
    if (pos < end) return false
    if (pos === end && /^(%|\\begin)/.test(token[0])) return false
  }
  return true
}

export const ABBREVIATION =
  /(?:^|[\s~([{])(?:al|cf|vs|etc|approx|resp|ca|viz|pp?|vol|Nos?|Figs?|Eqn?s?|Refs?|Secs?|Ch|Tab|Thm|Def|Dr|Mrs?|Ms|Prof|St|Jr|Sr|\p{L}{1,2}(?:\.\p{L}{1,2})+)\.$/u

/** Moves a position at the end of a sentence to just before its full stop. */
function beforeFullStop(text: string, pos: number): number {
  const before = text.slice(text.lastIndexOf('\n', pos - 1) + 1, pos)
  const after = /.*/.exec(text.slice(pos))![0]
  if (after[0] === '.' && ABBREVIATION.test(before + '.')) return pos + 1
  const stop = /(?<!\\)[.!?]+([ \t]*)$/.exec(before)
  if (!stop || ABBREVIATION.test(before.trimEnd())) return pos
  const sentenceEnded = stop[1] ? /^\s*(%|$)/.test(after) : !/^[\p{L}\p{N}]/u.test(after)
  return sentenceEnded ? pos - stop[0].length : pos
}

/** The change that cites `key` at `pos`, which must be in prose and not in the middle of a word. */
export function insertCitation(text: string, pos: number, key: string): TextChange {
  const citations = findCitations(text).filter(isFullCitation)
  const at = citations.find((c) => c.from < pos && pos < c.to)?.to ?? beforeFullStop(text, pos)
  const spaceNeeded = /[^\s.,;:!?)\]}'"~%-]/.test(text[at] ?? '')

  const touches = (from: number, to: number) => /^[ \t~]*$/.test(text.slice(from, to))
  const left: Citation[] = []
  for (const c of citations.filter((c) => c.to <= at).reverse()) {
    if (!touches(c.to, left.at(-1)?.from ?? at)) break
    left.push(c)
  }
  const right: Citation[] = []
  for (const c of citations.filter((c) => c.from >= at)) {
    if (!touches(right.at(-1)?.to ?? at, c.from)) break
    right.push(c)
  }

  const cited = [...left, ...right].some((c) => c.keys.some((k) => k.key === key))
  // A page note such as [p. 5] belongs to the papers already there, so those commands are left alone.
  const target = [...left, ...right].find((c) => !/^[^{]*\[/.test(text.slice(c.from, c.to)))
  if (cited || target) {
    const last = target?.keys.at(-1)
    const from = cited ? (left[0]?.to ?? at) : (last?.to ?? target!.to - 1)
    const insert = cited ? '' : (last ? ',' : '') + key
    // Drops the space typed before the new citation, which would otherwise be left over.
    const spaceLeftOver = left.length > 0 && left[0].to < at && from <= at && !spaceNeeded
    return spaceLeftOver
      ? { from, to: at, insert: insert + text.slice(from, Math.max(from, left[0].to)) }
      : { from, to: from, insert }
  }

  const head = text.slice(text.lastIndexOf('\n', at - 1) + 1, at)
  const word = head.trimEnd()
  const spaced = word !== head
  const keepSpace =
    !word || /(\\[a-zA-Z]+\*?|[&\\])$/.test(word) || (spaced && /[.!?]$/.test(word) && !ABBREVIATION.test(word))
  const tie = !keepSpace && !/[~([{]$/.test(word) && (spaced || !/[-–—/`]$/.test(word))
  return {
    from: keepSpace ? at : at - (head.length - word.length),
    to: at,
    insert: `${tie ? '~' : ''}\\cite{${key}}${spaceNeeded ? ' ' : ''}`,
  }
}
