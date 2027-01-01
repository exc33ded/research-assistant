/**
 * The styles of Word itself that the export offers, by their names in the docx package.
 * `inText` is what stands in the text for a citation.
 */
export const WORD_STYLES = {
  ieee: { name: 'IEEE', inText: 'number', about: 'Numbered citations, like [1]' },
  apa: { name: 'APA', inText: 'author, year', about: '(Smith, 2020). Word has the 6th edition.' },
  chicago: { name: 'Chicago', inText: 'author year', about: '(Smith 2020). Word has the 16th edition.' },
  harvardAnglia: { name: 'Harvard', inText: 'author, year', about: '(Smith, 2020), as Anglia Ruskin University writes it' },
  mla: { name: 'MLA', inText: 'author', about: '(Smith 12). Word has the 7th edition.' },
} as const

export type WordStyle = keyof typeof WORD_STYLES
