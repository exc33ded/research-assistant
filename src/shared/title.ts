const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

const LETTERS: Record<string, string> = {
  ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i',
}

/** Lower-case, unaccented text without markup. */
export function foldText(text: string): string {
  return decodeEntities(text)
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/\\&/g, '&')
    .replace(/\\[^a-zA-Z\s]/g, '')
    .replace(/\\[a-zA-Z]+\s*\{/g, '')
    .replace(/\\([a-zA-Z]+)\s*/g, '$1')
    .replace(/[{}$\u00ad]/g, '')
    .replace(/&/g, ' and ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[øæœßłđðþı]/g, (letter) => LETTERS[letter])
}

export function titleWords(title: string): string[] {
  return foldText(title).match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Letters and digits only, so spacing, hyphens and line breaks never matter. */
export function compactTitle(title: string): string {
  return titleWords(title).join('')
}

/** Dice coefficient over pairs of neighbouring characters. */
export function titleSimilarity(a: string, b: string): number {
  const x = compactTitle(a)
  const y = compactTitle(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const pairs = new Map<string, number>()
  for (let i = 0; i < x.length - 1; i++) {
    const pair = x.slice(i, i + 2)
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  let shared = 0
  for (let i = 0; i < y.length - 1; i++) {
    const pair = y.slice(i, i + 2)
    const left = pairs.get(pair) ?? 0
    if (left > 0) {
      shared++
      pairs.set(pair, left - 1)
    }
  }
  return (2 * shared) / Math.max(1, x.length + y.length - 2)
}

/** Exact after normalising: "Part I" and "Part II" are near-identical strings but different papers. */
export function isSameTitle(a: string, b: string): boolean {
  const x = compactTitle(a)
  return x !== '' && x === compactTitle(b)
}

/** Whether `part` is all that follows the colon, as when "GloVe:" is left out. A few words, like "A Survey", say too little. */
export function isSubtitle(title: string, part: string): boolean {
  return title.includes(':') && titleWords(part).length >= 4 && isSameTitle(title.slice(title.indexOf(':') + 1), part)
}
