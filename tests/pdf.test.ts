import { describe, expect, it } from 'vitest'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Passage } from '../src/shared/types'
import { splitPassages } from '../src/renderer/src/pdf/passages'
import { createSearch } from '../src/main/search'
import { extractDocument, locate } from '../src/renderer/src/pdf/text'

/** Builds a PDF with one text line per array entry. */
function makePdf(pages: string[][], title = ''): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Title (${title}) >>`
  ]
  pages.forEach((lines, i) => {
    const text = lines.map((line) => `(${line.replace(/[\\()]/g, '\\$&')}) Tj 0 -14 Td`).join('\n')
    const stream = `BT /F1 10 Tf 50 750 Td\n${text}\nET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    )
  })
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(pdf)
}

async function extract(pages: string[][], title?: string) {
  const task = getDocument({ data: makePdf(pages, title), verbosity: 0 })
  try {
    return await extractDocument(await task.promise, 'abc')
  } finally {
    await task.destroy()
  }
}

const textOf = (passages: Passage[]) => passages.map((passage) => passage.text).join(' ')

describe('extracting a PDF', () => {
  it('reports each passage with the page it is on', async () => {
    const result = await extract(
      [
        ['A Study of Tidal Pools', 'We describe how small tidal pools change over a full year.'],
        ['Limpets were found mostly on the shaded northern rocks of the bay.']
      ],
      'A Study of Tidal Pools'
    )
    expect(result).toMatchObject({ pageCount: 2, searchable: true, metadataTitle: 'A Study of Tidal Pools' })
    expect(result.passages.map(({ id, page }) => [id, page])).toEqual([['abc:1:0', 1], ['abc:2:0', 2]])
    expect(result.passages[1].text).toContain('Limpets were found')
    expect(result.firstPagesText.split('\n')[0]).toBe('A Study of Tidal Pools')
  })

  it('marks a PDF without text as not searchable', async () => {
    expect(await extract([[], []])).toMatchObject({ searchable: false, passages: [], pageCount: 2 })
  })

  it('marks a scan with only page stamps as not searchable', async () => {
    expect((await extract([['Page 1'], ['Page 2']])).searchable).toBe(false)
  })

  it('joins words split across lines but keeps real hyphens', async () => {
    const { passages } = await extract([
      [
        'The model learns a useful represen-',
        'tation, and it is then fine-',
        'tuned. Every fine-tuned model reads left-to-',
        'right with pre-',
        'and post-processing, as noted in the over-',
        '3 footnote.'
      ]
    ])
    expect(passages[0].text).toBe(
      'The model learns a useful representation, and it is then fine-tuned. Every fine-tuned model reads ' +
        'left-to-right with pre- and post-processing, as noted in the over- 3 footnote.'
    )
  })
})

describe('splitting into passages', () => {
  const sentence = (n: number) => `Sentence number ${n} has exactly ten words in it here.`

  it('makes passages of about 75 words that end at sentence ends', () => {
    const page = Array.from({ length: 40 }, (_, i) => sentence(i)).join('\n')
    const passages = splitPassages([page], 'abc')
    expect(passages).toHaveLength(6)
    for (const { text } of passages) {
      expect(text.split(' ').length).toBeLessThanOrEqual(100)
      expect(text).toMatch(/^Sentence .* here\.$/)
    }
    expect(textOf(passages)).toBe(page.replaceAll('\n', ' '))
  })

  it.each(['et al.', 'Fig.', 'Eq.', 'e.g.', 'i.e.'])('does not split after %s', (abbreviation) => {
    const filler = Array.from({ length: 67 }, () => 'word').join(' ')
    const [first] = splitPassages([`${filler} shown by ${abbreviation} 12 with 3.5 percent more. ${sentence(1).repeat(5)}`], 'abc')
    expect(first.text).toContain(`${abbreviation} 12 with 3.5 percent more.`)
  })

  const references = [
    'References',
    '[1] A. Author. A paper about limpets. Journal of Shores, 2015.',
    '[2] B. Writer. Another paper about tides. Tidal Letters, 2018.',
    '[3] C. Scholar. Rocks and their shade. In Proceedings of Geology, 2020.'
  ]

  it('leaves out the reference list, across pages, and keeps the appendix', () => {
    const passages = splitPassages(
      [
        ['We list our references', 'below. This references', 'earlier work.', ...references].join('\n'),
        '[4] D. Reader. Limpets again. Journal of Shores, 2021.\nA. Additional Measurements\nThe appendix gives raw counts.'
      ],
      'abc'
    )
    expect(textOf(passages)).toBe(
      'We list our references below. This references earlier work. A. Additional Measurements The appendix gives raw counts.'
    )
    expect(passages.map(({ page }) => page)).toEqual([1, 2])
  })

  it('does not treat a contents page as the reference list', () => {
    const passages = splitPassages(['Contents\nIntroduction\nReferences\nThe text of the paper starts here.'], 'abc')
    expect(textOf(passages)).toContain('starts here')
  })
})

describe('searching passages', async () => {
  const texts = [
    'Residual connections let gradients flow through very deep convolutional networks.',
    'Removing the next sentence prediction task lowers accuracy on question answering.',
    'We thank the reviewers for the comments that they gave us on this work.',
    'The learning rate is divided by ten when the error stops improving.'
  ]
  const { search } = await createSearch(texts.map((text, i) => ({ id: `p:1:${i}`, paperId: 'p', page: 1, text })))

  it('puts the supporting passage first, despite different word endings', () => {
    const results = search('Accuracy in question answering drops when next-sentence predictions are removed.')
    expect(results[0].passage.text).toBe(texts[1])
    expect(results[0].score).toBeGreaterThan(results[1]?.score ?? 0)
  })

  it('ignores common words and respects the limit', () => {
    expect(search('that they are on the')).toEqual([])
    expect(search('networks prediction learning reviewers', 2)).toHaveLength(2)
  })
})

describe('locating a passage on its page', () => {
  it('ignores line breaks, hyphens, spaces and ligatures', () => {
    const pieces = ['A ', 'ﬁne represen-', '', 'tation wins.']
    const found = locate(pieces, 'fine representation')
    expect(found).toEqual({ start: { piece: 1, offset: 0 }, end: { piece: 3, offset: 6 } })
  })

  it('returns null when the passage is not there', () => {
    expect(locate(['Some text'], 'other words')).toBeNull()
    expect(locate(['Some text'], ' ')).toBeNull()
  })
})
