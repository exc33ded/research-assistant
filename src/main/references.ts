import type { Person } from 'docx/bibliography'
import type { BibEntry } from '../shared/bibtex.ts'
import { address, plainText } from '../shared/latexText.ts'
import type { Reference } from '../shared/types.ts'

export const isGroup = (name: string) => /^\{[^]*\}$/.test(name)

export function readPerson(name: string): Person {
  if (isGroup(name) || name === 'others') return { lastName: plainText(name) }
  const parts = name.split(/,(?![^{}]{0,500}\})/).map((part) => part.trim())
  let [last, given] = [parts[0], parts.at(-1)!]
  if (parts.length === 1) {
    const words = name.split(/\s+(?![^{}]{0,500}\})/)
    // A lower-case word starts the last name, as in "Ludwig van Beethoven".
    const particle = words.findIndex((word, i) => i > 0 && i < words.length - 1 && /^\p{Ll}/u.test(word))
    const start = particle < 0 ? words.length - 1 : particle
    ;[last, given] = [words.slice(start).join(' '), words.slice(0, start).join(' ')]
  } else if (parts.length > 2) last += ` ${parts[1]}`
  const [firstName, ...middle] = plainText(given).split(' ')
  return { lastName: plainText(last), ...(firstName && { firstName }), ...(middle.length > 0 && { middleName: middle.join(' ') }) }
}

export const splitNames = (names = '') => names.split(/\s+and\s+(?![^{}]{0,500}\})/i).filter((name) => name.trim()).map((name) => name.trim())

export const doiOf = ({ fields }: BibEntry) => address(fields.doi ?? '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')

/** What the window shows of an entry in references.bib. */
export function referenceOf(entry: BibEntry): Reference {
  const { key, fields } = entry
  const people = splitNames(fields.author ?? fields.editor).filter((name) => name !== 'others').map(readPerson)
  const title = plainText(fields.title ?? '')
  const year = plainText(fields.year ?? fields.date?.slice(0, 4) ?? '')
  const doi = doiOf(entry)
  const arxiv = /arxiv/i.test(fields.archiveprefix ?? fields.eprinttype ?? '') ? plainText(fields.eprint ?? '') : ''
  const url = doi ? `https://doi.org/${encodeURI(doi)}` : arxiv ? `https://arxiv.org/abs/${encodeURI(arxiv)}` : address(fields.url ?? '')
  return {
    key,
    name: [people[0]?.lastName || title || key, year].filter(Boolean).join(' '),
    title: title || key,
    authors: people.map(({ firstName, middleName, lastName }) => [firstName, middleName, lastName].filter(Boolean).join(' ')),
    year,
    // The file may come from someone else.
    url: url.startsWith('https://') ? url : ''
  }
}
