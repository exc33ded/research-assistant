import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { identify } from '../src/main/bibliography'
import { parseBib } from '../src/shared/bibtex'

const BERT_TITLE = 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding'
const BERT_DOI = '10.18653/v1/N19-1423'
const BERT_PAGE = `BERT: Pre-training of Deep Bidirectional Transformers for
Language Understanding
Jacob Devlin Ming-Wei Chang Kenton Lee Kristina Toutanova
Google AI Language
{jacobdevlin,mingweichang,kentonl,kristout}@google.com
Abstract
We introduce a new language representation model called BERT.`

const work = (DOI: string, title: string, authors: string[][], year: number | null, type = 'proceedings-article') => ({
  DOI,
  type,
  title: [title],
  author: authors.map(([given, family]) => ({ given, family })),
  issued: { 'date-parts': [[year]] },
})
const BERT_AUTHORS = [['Jacob', 'Devlin'], ['Ming-Wei', 'Chang'], ['Kenton', 'Lee'], ['Kristina', 'Toutanova']]
const BERT_WORK = work('10.18653/v1/n19-1423', BERT_TITLE, BERT_AUTHORS, 2019)
const BERT_BIB = ` @inproceedings{Devlin_2019, title={${BERT_TITLE}}, url={http://dx.doi.org/10.18653/v1/N19-1423}, DOI={10.18653/v1/n19-1423}, booktitle={Proceedings of NAACL}, author={Devlin, Jacob and Chang, Ming-Wei and Lee, Kenton and Toutanova, Kristina}, year={2019}, month=Jun, pages={4171–4186} }\n`
const SPECTRUM_TITLE = 'Spectrum-BERT: Pre-training of Deep Bidirectional Transformers for Spectral Classification of Chinese Liquors'

const entry = (id: string, title: string, authors: string[], year: number, extra = '') => `  <entry>
    <id>http://arxiv.org/abs/${id}</id>
    <title>${title}</title>
    <published>${year}-10-11T00:50:01Z</published>
    <arxiv:primary_category term="cs.CL"/>${extra}
${authors.map((name) => `    <author>\n      <name>${name}</name>\n    </author>`).join('\n')}
  </entry>`
const feed = (...entries: string[]) => `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">
  <id>https://arxiv.org/api/x</id>
  <title>arXiv Query</title>
${entries.join('\n')}
</feed>`
const BERT_ENTRY = entry('1810.04805v2', BERT_TITLE, BERT_AUTHORS.map((name) => name.join(' ')), 2018)
const ATTENTION_ENTRY = entry('1706.03762v7', 'Attention Is All You Need', ['Ashish Vaswani', 'Noam Shazeer'], 2017)

interface Services {
  works?: Record<string, object>
  search?: object[]
  bib?: Record<string, string>
  arxivIds?: string
  arxivSearch?: string
}

/** Anything a test does not list answers 404. */
function fakeFetch({ works = {}, search, bib = {}, arxivIds, arxivSearch }: Services) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const doi = decodeURIComponent(url.pathname.replace(/^\/(works\/)?/, '')).toLowerCase()
    let body: string | undefined
    if (url.host === 'doi.org') body = bib[doi]
    else if (url.host === 'export.arxiv.org') body = url.searchParams.has('id_list') ? arxivIds : arxivSearch
    else if (url.pathname === '/works') body = search && JSON.stringify({ message: { items: search } })
    else body = works[doi] && JSON.stringify({ message: works[doi] })
    return new Response(body ?? 'Not found', { status: body === undefined ? 404 : 200 })
  })
}

async function run(text: string, metadataTitle: string, fetchFn: typeof fetch) {
  const result = identify(text, metadataTitle, fetchFn)
  result.catch(() => {}) // The caller sees the failure, but only after the timers have run.
  await vi.runAllTimersAsync()
  return result
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
})
afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
})

it('finds BERT by the DOI on its page', async () => {
  const fetchFn = fakeFetch({ works: { '10.18653/v1/n19-1423': BERT_WORK }, bib: { '10.18653/v1/n19-1423': BERT_BIB } })
  const found = await run(`${BERT_PAGE}\nhttps://doi.org/${BERT_DOI}.`, 'Microsoft Word - final.docx', fetchFn)
  expect(found).toMatchObject({
    title: BERT_TITLE,
    authors: ['Jacob Devlin', 'Ming-Wei Chang', 'Kenton Lee', 'Kristina Toutanova'],
    year: '2019',
    source: 'crossref',
    confident: true,
  })
  expect(parseBib(found!.bibtex)[0].fields).toMatchObject({ month: 'Jun', doi: '10.18653/v1/n19-1423' })
  expect(found!.bibtex.startsWith('@inproceedings{Devlin_2019,')).toBe(true)
  expect(fetchFn).toHaveBeenCalledTimes(2)
})

it('finds BERT by its arXiv stamp and builds the BibTeX', async () => {
  const text = `arXiv:1810.04805v2 [cs.CL] 24 May 2019\n${BERT_PAGE}`
  const found = await run(text, '', fakeFetch({ arxivIds: feed(BERT_ENTRY) }))
  expect(found).toMatchObject({ title: BERT_TITLE, year: '2018', source: 'arxiv', confident: true })
  const [bib] = parseBib(found!.bibtex)
  expect(bib).toMatchObject({
    type: 'misc',
    key: 'devlin2018bert',
    fields: {
      title: BERT_TITLE.replace('BERT', '{BERT}'),
      author: 'Jacob Devlin and Ming-Wei Chang and Kenton Lee and Kristina Toutanova',
      year: '2018',
      eprint: '1810.04805',
      archiveprefix: 'arXiv',
      primaryclass: 'cs.CL',
    },
  })
})

it('prefers the published version that arXiv lists, unless its title differs', async () => {
  const text = `arXiv:1810.04805v2 [cs.CL] 24 May 2019\n${BERT_PAGE}`
  const listed = BERT_ENTRY.replace('</entry>', `<arxiv:doi>${BERT_DOI}</arxiv:doi></entry>`)
  const bib = { '10.18653/v1/n19-1423': BERT_BIB }
  const published = fakeFetch({ arxivIds: feed(listed), works: { '10.18653/v1/n19-1423': BERT_WORK }, bib })
  expect(await run(text, '', published)).toMatchObject({ source: 'crossref', year: '2019', confident: true })

  const other = work(BERT_DOI, SPECTRUM_TITLE, BERT_AUTHORS, 2019)
  const wrong = fakeFetch({ arxivIds: feed(listed), works: { '10.18653/v1/n19-1423': other }, bib })
  expect(await run(text, '', wrong)).toMatchObject({ source: 'arxiv', confident: true })
})

it('finds BERT by title although Spectrum-BERT is ranked first', async () => {
  const search = [
    work('10.1109/tim.2024.3374300/mm1', BERT_TITLE, BERT_AUTHORS, null, 'component'),
    work('10.1109/tim.2024.3374300', SPECTRUM_TITLE, [['Yansong', 'Zhu']], 2024, 'journal-article'),
    BERT_WORK,
  ]
  const fetchFn = fakeFetch({ search, bib: { '10.18653/v1/n19-1423': BERT_BIB }, arxivSearch: feed() })
  for (const [text, metadata] of [[BERT_PAGE, 'untitled'], [BERT_PAGE, 'Some Template Title'], ['', BERT_TITLE]]) {
    expect(await run(text, metadata, fetchFn)).toMatchObject({ title: BERT_TITLE, confident: true })
  }
})

it('is not confident when only a similar title exists', async () => {
  const spectrum = work('10.1109/tim.2024.3374300', SPECTRUM_TITLE, [['Yansong', 'Zhu']], 2024, 'journal-article')
  const bib = { '10.1109/tim.2024.3374300': `@article{Zhu_2024, title={${SPECTRUM_TITLE}}}` }
  expect(await run(BERT_PAGE, '', fakeFetch({ search: [spectrum], bib }))).toMatchObject({
    title: SPECTRUM_TITLE,
    confident: false,
  })
})

it('does not take the identifiers of cited papers for this paper', async () => {
  const text = `Tensor Product
Attention Is All You Need
Yifan Zhang Yifeng Liu
Abstract
We extend the Transformer (Vaswani et al., 2017, arXiv:1706.03762) and BERT (${BERT_DOI}).`
  const title = 'Tensor Product Attention Is All You Need'
  const services = {
    works: { '10.18653/v1/n19-1423': BERT_WORK },
    bib: { '10.18653/v1/n19-1423': BERT_BIB },
    arxivIds: feed(ATTENTION_ENTRY),
  }
  const own = entry('2501.06425v7', title, ['Yifan Zhang', 'Yifeng Liu'], 2025)
  expect(await run(text, '', fakeFetch({ ...services, arxivSearch: feed(ATTENTION_ENTRY, own) }))).toMatchObject({
    title,
    confident: true,
  })
  expect(await run(text, '', fakeFetch(services))).toMatchObject({ confident: false })
})

it('asks when a title alone fits papers by different authors', async () => {
  const search = [work('10.1/a', 'Deep Learning', [['Ann', 'Smith']], 2015), work('10.1/b', 'Deep Learning', [['Bo', 'Li']], 2016)]
  const bib = { '10.1/a': '@book{a, title={Deep Learning}}' }
  expect(await run('', 'Deep Learning', fakeFetch({ search, bib, arxivSearch: feed() }))).toMatchObject({ confident: false })
})

it('turns the HTML in Crossref BibTeX into LaTeX without escaping twice', async () => {
  const title = 'Growth of <i>E. coli</i> in H<sub>2</sub>O'
  const doi = '10.1016/0167-4048(88)90643-8'
  const bib = `@article{A_1988, title={${title}}, url={http://dx.doi.org/10.1016/a_b%20c}, journal={Computers &amp; Security \\& More}, year={1988} }`
  const text = `Growth of E. coli in H2O\nAnn Smith1\nAbstract\n(doi: ${doi})`
  const found = await run(text, '', fakeFetch({ works: { [doi]: work(doi, title, [['Ann', 'Smith']], 1988) }, bib: { [doi]: bib } }))
  expect(found).toMatchObject({ title: 'Growth of E. coli in H2O', confident: true })
  expect(found!.bibtex).toBe(
    '@article{A_1988, title={Growth of \\textit{E. coli} in H\\textsubscript{2}O}, url={http://dx.doi.org/10.1016/a_b%20c}, journal={Computers \\& Security \\& More}, year={1988} }',
  )
})

it('says when the databases cannot be reached, and returns null when there is nothing to look up', async () => {
  const offline = vi.fn(async () => {
    throw new TypeError('fetch failed')
  })
  await expect(run(`${BERT_PAGE}\n${BERT_DOI}\narXiv:1810.04805`, BERT_TITLE, offline)).rejects.toThrow('could not be reached')
  const busy = vi.fn(async () => new Response('', { status: 429 }))
  await expect(run(BERT_PAGE, BERT_TITLE, busy)).rejects.toThrow('could not be reached')
  offline.mockClear()
  expect(await run('', 'Microsoft Word - final.docx', offline)).toBeNull()
  expect(offline).not.toHaveBeenCalled()
})

it('spaces out arXiv requests and never sends Crossref two at once', async () => {
  const arxivTimes: number[] = []
  let crossrefOpen = 0
  let crossrefMost = 0
  let now = 0
  const fetchFn = vi.fn(async (input: string | URL | Request) => {
    if (String(input).includes('arxiv.org')) arxivTimes.push(now)
    else {
      crossrefMost = Math.max(crossrefMost, ++crossrefOpen)
      await new Promise((resolve) => setTimeout(resolve, 700))
      crossrefOpen--
    }
    return new Response('', { status: 503 })
  })
  const text = `${BERT_PAGE}\n10.1000/one 10.1000/two`
  const both = Promise.allSettled([identify(text, '', fetchFn), identify(text, '', fetchFn)])
  for (; now < 20_000; now += 100) await vi.advanceTimersByTimeAsync(100)
  await both
  expect(crossrefMost).toBe(1)
  expect(arxivTimes).toHaveLength(2)
  expect(arxivTimes[1] - arxivTimes[0]).toBeGreaterThanOrEqual(2900)
})
