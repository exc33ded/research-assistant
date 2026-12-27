import { type Source, SourceType } from 'docx/bibliography'
import type { BibEntry } from '../../shared/bibtex.ts'
import { address, plainText } from '../../shared/latexText.ts'
import { doiOf, isGroup, readPerson, splitNames } from '../references.ts'

const MONTHS = 'January February March April May June July August September October November December'.split(' ')
const THESES: Record<string, string> = { phdthesis: 'Ph.D. dissertation', mastersthesis: "Master's thesis", thesis: 'Thesis' }

/** What an entry takes from the one it names in `crossref`. A DOI or address would be that of the whole volume. */
const SHARED = ['editor', 'publisher', 'organization', 'address', 'location', 'series', 'volume', 'number', 'edition', 'month']

/** Fills in what an entry leaves out, as BibTeX does. */
export function takeFrom(parent: BibEntry, { fields }: BibEntry) {
  fields.booktitle ??= parent.fields.booktitle ?? parent.fields.title
  if (!fields.date) fields.year ??= parent.fields.year ?? parent.fields.date?.slice(0, 4)
  for (const name of SHARED) fields[name] ??= parent.fields[name]
}

/** The name used in a sentence, as in "Devlin et al. (2019)". */
export function namesInText({ fields }: BibEntry): string {
  const names = splitNames(fields.author ?? fields.editor).map((name) => readPerson(name).lastName)
  if (names.length === 0) return plainText(fields.title ?? '')
  return names.length > 2 || names[1] === 'others' ? `${names[0]} et al.` : names.join(' and ')
}

/** Word does not find a source whose tag has a straight apostrophe in it. The digits keep O'N and O’N apart. */
export const tagOf = ({ key }: BibEntry) => key.replace(/['’]/g, (mark) => (mark === "'" ? '’1' : '’2'))

/**
 * Word's styles print only some fields of each kind of source, so each entry gets the kind that prints the most of it.
 * Papers in proceedings are "book sections", since Word's IEEE style leaves the pages out of "conference proceedings".
 */
export function toSource(entry: BibEntry): Source {
  const field = (...names: string[]) => names.map((name) => plainText(entry.fields[name] ?? '')).find(Boolean)
  const authors = splitNames(entry.fields.author)
  const month = field('month')
  const doi = doiOf(entry)
  const url = address(entry.fields.url ?? '')
  const common = {
    tag: tagOf(entry),
    title: field('title'),
    ...(authors.length === 1 && isGroup(authors[0])
      ? { corporateAuthor: plainText(authors[0]) }
      : { authors: authors.map(readPerson) }),
    editors: splitNames(entry.fields.editor).map(readPerson),
    year: field('year') ?? field('date')?.slice(0, 4),
    month: MONTHS.find((name) => month && name.toLowerCase().startsWith(month.toLowerCase().slice(0, 3))) ?? month,
    volume: field('volume'),
    issue: field('number', 'issue'),
    pages: field('pages')?.replace(/[–—]/g, '-'),
    edition: field('edition'),
    city: field('address', 'location'),
    publisher: field('publisher', 'organization'),
    // Only the APA style prints these. It has no place of its own for a DOI.
    url: doi ? `https://doi.org/${doi}` : url || undefined,
  }
  const arxiv = /arxiv/i.test(entry.fields.archiveprefix ?? entry.fields.eprinttype ?? '') && field('eprint')
  const thesis = THESES[entry.type]
  if (entry.type === 'article') return { ...common, type: SourceType.JOURNAL_ARTICLE, journalName: field('journal', 'journaltitle') }
  if (field('booktitle')) return { ...common, type: SourceType.BOOK_SECTION, bookTitle: field('booktitle') }
  if (thesis || entry.type === 'techreport' || entry.type === 'report') {
    // Word's IEEE style prints the publisher of a report but not its institution or kind.
    const publisher = [thesis ?? field('type') ?? 'Tech. Rep.', field('number'), field('school', 'institution')].filter(Boolean).join(', ')
    return { ...common, type: SourceType.REPORT, publisher }
  }
  if (arxiv) return { ...common, type: SourceType.JOURNAL_ARTICLE, journalName: `arXiv preprint arXiv:${arxiv}`, url: undefined }
  if (url && !/book/.test(entry.type)) return { ...common, type: SourceType.WEBSITE }
  const publisher = common.publisher ?? field('howpublished', 'school', 'institution')
  return { ...common, publisher, type: /book|proceedings/.test(entry.type) ? SourceType.BOOK : SourceType.MISCELLANEOUS }
}
