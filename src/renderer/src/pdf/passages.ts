import type { Passage } from '../../../shared/types'

/** Half the length used at first: it saves 40% of the text sent to the AI and finds as many sources. */
const TARGET_WORDS = 75
const MIN_WORDS = 25

export function splitPassages(pages: string[], paperId: string): Passage[] {
  return withoutReferences(pages).flatMap((text, i) =>
    groupSentences(splitSentences(text)).map((passage, index) => ({
      id: `${paperId}:${i + 1}:${index}`,
      paperId,
      page: i + 1,
      text: passage
    }))
  )
}

const SENTENCE_END = /(?<=[.!?][)\]"'”’]*)\s+(?=[(["'“‘]*[\p{Lu}\p{N}])/u
const ABBREVIATION = /(?:\b(?:et al|[Ff]igs?|[Ee]qs?|[Ss]ecs?|[Tt]abs?|[Rr]efs?|vs|cf|e\.g|i\.e|Dr|Prof)|\b[A-Z])\.$/

function splitSentences(text: string): string[] {
  const sentences: string[] = []
  for (const part of text.replace(/\s+/g, ' ').trim().split(SENTENCE_END)) {
    const previous = sentences.at(-1)
    if (previous && ABBREVIATION.test(previous)) sentences[sentences.length - 1] = `${previous} ${part}`
    else if (part) sentences.push(part)
  }
  return sentences
}

const wordCount = (text: string) => text.split(' ').length

function groupSentences(sentences: string[]): string[] {
  const passages: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (current && wordCount(current) + wordCount(sentence) > TARGET_WORDS) {
      passages.push(current)
      current = ''
    }
    current = current ? `${current} ${sentence}` : sentence
  }
  if (passages.length && wordCount(current) < MIN_WORDS) passages.push(`${passages.pop()} ${current}`)
  else if (current) passages.push(current)
  return passages
}

const REFERENCES = /^(?:[\dIVX]+\.? )?(?:references(?: and notes)?|bibliography|literature cited|works cited):?$/i
const APPENDIX = /^(?:appendix|appendices|supplementary|supplemental)\b/i
const LETTERED_HEADING = /^A\.? \p{Lu}[^.,\d]*$/u

/** Removes reference lists, keeping any appendix that follows. */
function withoutReferences(pages: string[]): string[] {
  const lines = pages.flatMap((text, page) => text.split('\n').map((text) => ({ text, page })))
  const kept: string[][] = pages.map(() => [])
  let inReferences = false
  lines.forEach(({ text, page }, i) => {
    // Reference lists are dense with years, unlike a contents page or an appendix.
    const looksLikeReferences = () => {
      const after = lines.slice(i + 1, i + 40).map((line) => line.text).join('\n').slice(0, 800)
      return (after.match(/\b(?:19|20)\d\d[a-z]?\b/g)?.length ?? 0) > after.length / 400
    }
    if (REFERENCES.test(text)) inReferences ||= looksLikeReferences()
    else if (APPENDIX.test(text) || (LETTERED_HEADING.test(text) && inReferences && !looksLikeReferences())) {
      inReferences = false
    }
    if (!inReferences) kept[page].push(text)
  })
  return kept.map((lines) => lines.join('\n'))
}
