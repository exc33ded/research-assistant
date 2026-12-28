import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readKeys, saveKeys, useCipher } from '../src/main/keys'
import { addWork, findWork, isWork, lookupStatus, readLookupKeys, saveLookup, searchWorks } from '../src/main/lookup'
import { createProject } from '../src/main/project'
import type { Work } from '../src/shared/types'

let parent: string
beforeAll(async () => {
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'lookup-'))
  vi.stubEnv('RA_DATA_DIR', path.join(parent, 'data'))
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(parent, { recursive: true, force: true, maxRetries: 5 })
})
beforeEach(() => fs.rm(path.join(parent, 'data'), { recursive: true, force: true }))
afterEach(() => {
  useCipher(undefined)
  vi.unstubAllGlobals()
})

const openAlex = (title: string, cited: number, doi: string | null, abstract: Record<string, number[]> | null = null) => ({
  id: 'https://openalex.org/W1', doi, title, publication_year: 2017, cited_by_count: cited, abstract_inverted_index: abstract,
  authorships: [{ author: { display_name: 'Ada Example' } }]
})
const TITLE = 'Attention Is All You Need'
const NONE = { openAlex: false, arxiv: false, crossref: false, pubmed: false, semanticScholar: false, core: false }
const ALL = { ...NONE, openAlex: true, arxiv: true, semanticScholar: true }
const NO_CROSSREF = { 'api.crossref.org': { message: { items: [] } } }

/** Answers by the start of the address, and notes what was asked. */
function web(answers: Record<string, unknown>) {
  const asked: { url: string; headers: Record<string, string> }[] = []
  const fetchFn = (async (url: string, init?: RequestInit) => {
    asked.push({ url, headers: init?.headers as Record<string, string> })
    const answer = Object.entries(answers).find(([start]) => url.includes(start))?.[1]
    if (typeof answer === 'number' || answer === undefined) return new Response('', { status: (answer as number) ?? 404 })
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer))
  }) as typeof fetch
  return { asked, fetchFn }
}

describe('finding a work', () => {
  it('takes the one others cite when several share the title, and never one with another title', async () => {
    const { asked, fetchFn } = web({
      'api.openalex.org': {
        results: [
          openAlex(TITLE, 34, 'https://doi.org/10.1201/9781003561460-19'),
          openAlex('Channel Attention Is All You Need', 999_999, 'https://doi.org/10.1/x'),
          openAlex(TITLE, 500_000, null),
          openAlex('Attention is all you need', 137_673, 'https://doi.org/10.48550/arxiv.1706.03762', { We: [0], '<b>new</b>': [2], a: [1] })
        ]
      }
    })
    expect(await findWork(TITLE, fetchFn)).toEqual({
      title: 'Attention is all you need', authors: ['Ada Example'], year: '2017', abstract: 'We a new', doi: '', arxivId: '1706.03762',
      url: 'https://arxiv.org/abs/1706.03762', source: 'OpenAlex'
    })
    expect(asked).toHaveLength(1)
    expect(new URL(asked[0].url).searchParams.get('search.title')).toBe(TITLE)
  })
  it('knows a paper by the part after the colon, but not by a short one', async () => {
    const glove = 'GloVe: Global Vectors for Word Representation'
    const { fetchFn } = web({ 'api.openalex.org': { results: [openAlex(glove, 30_000, 'https://doi.org/10.3115/v1/d14-1162'), openAlex('Vision: A Survey', 5, 'https://doi.org/10.1/y')] }, 'export.arxiv.org': '<feed></feed>', ...NO_CROSSREF })
    expect((await findWork('Global Vectors for Word Representation', fetchFn))?.title).toBe(glove)
    expect(await findWork('Vectors for Word Representation', fetchFn)).toBeNull()
    expect(await findWork('A Survey', fetchFn)).toBeNull()
  })

  it('asks the next database, and says so when one did not answer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    await saveLookup(ALL, {})
    const paper = { title: TITLE, year: 2017, abstract: null, url: 'https://www.semanticscholar.org/paper/1', authors: [{ name: 'Ada' }], externalIds: null }
    const find = async (answers: Record<string, unknown>) => {
      const result = findWork(TITLE, web(answers).fetchFn).catch((error: Error) => error.message)
      await vi.advanceTimersByTimeAsync(5000)
      return result
    }
    const none = { 'api.openalex.org': { results: [] }, 'export.arxiv.org': '<feed></feed>' }
    expect(await find({ ...none, 'api.semanticscholar.org': { data: [paper] } })).toMatchObject({ source: 'Semantic Scholar', abstract: '' })
    expect(await find({ ...none, 'api.semanticscholar.org': {} })).toBeNull()
    expect(await find({ ...none, 'api.semanticscholar.org': 429 })).toBe('The online paper databases could not be reached.')
    vi.useRealTimers()
  })
  it('asks nobody when all are turned off', async () => {
    await saveLookup(NONE, {})
    const { asked, fetchFn } = web({})
    await expect(findWork(TITLE, fetchFn)).rejects.toThrow('turned off')
    expect(asked).toEqual([])
  })
})

describe('searching', () => {
  it('lists works by any words, with a well-known one above others that repeat the word', async () => {
    const results = [openAlex('S-LoRA: Serving LoRA', 355, null), openAlex('Tied-LoRA', 116, null), openAlex('LoRA: Low-Rank Adaptation', 44_511, null), openAlex('LoRa Radio', 0, null), openAlex('Tied LoRA', 3, null), openAlex('Mixture of LoRA', 2, null)]
    const { asked, fetchFn } = web({ 'api.openalex.org': { results } })
    const found = await searchWorks('LoRA', fetchFn)
    expect(found.map(({ title }) => title)).toEqual(['LoRA: Low-Rank Adaptation', 'S-LoRA: Serving LoRA', 'Tied-LoRA', 'Mixture of LoRA', 'LoRa Radio'])
    expect(found[0].citedBy).toBe(44_511)
    expect(asked).toHaveLength(1)
  })

  it.each([
    ['https://arxiv.org/pdf/2305.14314v2.pdf', 'doi:10.48550/arxiv.2305.14314'],
    ['2305.14314', 'doi:10.48550/arxiv.2305.14314'],
    ['https://doi.org/10.18653/v1/N19-1423.', 'doi:10.18653/v1/N19-1423']
  ])('knows the paper that %s means', async (query, filter) => {
    const { asked, fetchFn } = web({ 'api.openalex.org': { results: [openAlex('It', 1, null)] } })
    expect(await searchWorks(query, fetchFn)).toHaveLength(1)
    expect(new URL(asked[0].url).searchParams.get('filter')).toBe(filter)
  })

  it('tells nothing found from nobody answering', async () => {
    await saveLookup({ ...NONE, openAlex: true }, {})
    expect(await searchWorks('nothing', web({ 'api.openalex.org': { results: [] } }).fetchFn)).toEqual([])
    await saveLookup(NONE, {})
    await expect(searchWorks('nothing', web({}).fetchFn)).rejects.toThrow('turned off')
  })
})

describe('Crossref, PubMed and CORE', () => {
  const crossref = (title: string, cited: number, more = {}) => ({ DOI: '10.1/' + title.length, title: [title], author: [{ given: 'Ada', family: 'Example' }], issued: { 'date-parts': [[2014]] }, 'is-referenced-by-count': cited, ...more })

  it('finds a title in Crossref, with its subtitle and a plain abstract', async () => {
    await saveLookup({ ...NONE, crossref: true }, {})
    const abstract = '<jats:title>Abstract</jats:title><jats:p>We count &lt;b&gt; words.</jats:p><jats:p>It works.</jats:p>'
    const { fetchFn } = web({ 'api.crossref.org': { message: { items: [crossref('Glove', 19_320, { DOI: '10.3115/v1/d14-1162', subtitle: ['Global Vectors for Word Representation'], abstract })] } } })
    expect(await findWork('GloVe: Global Vectors for Word Representation', fetchFn)).toMatchObject({
      title: 'Glove: Global Vectors for Word Representation', authors: ['Ada Example'], year: '2014', doi: '10.3115/v1/d14-1162', url: 'https://doi.org/10.3115/v1/d14-1162', source: 'Crossref',
      abstract: expect.stringMatching(/^We count.*words\. It works\.$/)
    })
  })

  it('leaves out what Crossref only offers because it has nothing better', async () => {
    await saveLookup({ ...NONE, crossref: true }, {})
    const { fetchFn } = web({ 'api.crossref.org': { message: { items: [crossref('Word Count', 90_000), crossref('Word Vectors, Again', 3)] } } })
    expect((await searchWorks('word vectors example 2014', fetchFn)).map(({ title }) => title)).toEqual(['Word Vectors, Again'])
  })

  it('tells a DOI that Crossref does not know from Crossref not answering', async () => {
    await saveLookup({ ...NONE, crossref: true }, {})
    expect(await searchWorks('10.1000/known', web({ 'works/10.1000/known': { message: crossref('Known', 1) } }).fetchFn)).toHaveLength(1)
    expect(await searchWorks('10.1000/unknown', web({ 'api.crossref.org': 404 }).fetchFn)).toEqual([])
    await expect(searchWorks('10.1000/unknown', web({ 'api.crossref.org': 503 }).fetchFn)).rejects.toThrow('could not be reached')
  })

  it('reads PubMed, and not the works that an article cites', async () => {
    await saveLookup({ ...NONE, pubmed: true }, { })
    await saveKeys({ pubmed: 'ncbi-key-1' })
    const xml = `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">31452104</PMID><Article><Journal><JournalIssue><PubDate><MedlineDate>2019 Jan-Feb</MedlineDate></PubDate></JournalIssue></Journal>
      <ArticleTitle>Docking of <i>E. coli</i>.</ArticleTitle><Abstract><AbstractText Label="AIM">We dock.</AbstractText><AbstractText Label="RESULTS">It fits.</AbstractText></Abstract>
      <AuthorList CompleteYN="Y"><Author ValidYN="Y"><LastName>Ferr&#xe3;o</LastName><ForeName>Ana</ForeName></Author><Author ValidYN="Y"><CollectiveName>The Docking Group</CollectiveName></Author></AuthorList></Article></MedlineCitation>
      <PubmedData><ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.9/wrong</ArticleId></ArticleIdList></Reference></ReferenceList><ArticleIdList><ArticleId IdType="doi">10.1007/978-1</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`
    const { asked, fetchFn } = web({ 'esearch.fcgi': { esearchresult: { idlist: ['31452104'] } }, 'efetch.fcgi': xml })
    expect(await findWork('Docking of E. coli', fetchFn)).toEqual({
      title: 'Docking of E. coli', authors: ['Ana Ferrão', 'The Docking Group'], year: '2019', abstract: 'We dock. It fits.', doi: '10.1007/978-1', arxivId: '',
      url: 'https://doi.org/10.1007/978-1', source: 'PubMed'
    })
    expect(new URL(asked[0].url).searchParams.get('term')).toBe('docking of e coli[ti]')
    expect(asked.every(({ url }) => new URL(url).searchParams.get('api_key') === 'ncbi-key-1')).toBe(true)
    expect(await searchWorks('nothing', web({ 'esearch.fcgi': { esearchresult: { idlist: [] } } }).fetchFn)).toEqual([])
  })

  it('reads CORE, and sends its key as a header', async () => {
    await saveLookup({ ...NONE, core: true }, {})
    await saveKeys({ core: 'core-key-1' })
    const work = { id: 7, title: TITLE, authors: [{ name: 'Vaswani, Ashish' }, { name: 'Noam Shazeer' }], yearPublished: 2017, abstract: null, doi: null, arxivId: null, citationCount: null }
    const { asked, fetchFn } = web({ 'api.core.ac.uk': { results: [work] } })
    expect(await findWork(TITLE, fetchFn)).toEqual({ title: TITLE, authors: ['Ashish Vaswani', 'Noam Shazeer'], year: '2017', abstract: '', doi: '', arxivId: '', url: 'https://core.ac.uk/works/7', source: 'CORE' })
    expect(asked[0].headers.Authorization).toBe('Bearer core-key-1')
  })

  it('keeps the choices of an older version, and turns nothing on that it did not have', async () => {
    expect((await lookupStatus()).settings).toMatchObject({ crossref: true, pubmed: false, core: false })
    await fs.mkdir(path.join(parent, 'data'), { recursive: true })
    await fs.writeFile(path.join(parent, 'data', 'lookup.json'), '{"openAlex":false,"arxiv":true,"semanticScholar":true}')
    expect((await lookupStatus()).settings).toEqual({ ...NONE, arxiv: true, semanticScholar: true })
  })

  it('refuses a wrong PubMed key, and takes keys only for databases it knows', async () => {
    vi.stubGlobal('fetch', web({ 'eutils.ncbi.nlm.nih.gov': 400 }).fetchFn)
    await expect(saveLookup({ ...NONE, pubmed: true }, { pubmed: 'wrong-key-1' })).rejects.toThrow('PubMed did not accept this key')
    expect(readLookupKeys({ core: 'a', other: 'b' })).toEqual({ core: 'a' })
    expect(() => readLookupKeys({ core: 1 })).toThrow()
  })
})

describe('adding a work', () => {
  const work: Work = {
    title: 'Glove: Global Vectors', authors: ['Jeffrey Pennington'], year: '2014', abstract: '', doi: '10.3115/v1/d14-1162', arxivId: '',
    url: 'https://doi.org/10.3115/v1/d14-1162', source: 'OpenAlex'
  }
  const bib = (dir: string) => fs.readFile(path.join(dir, 'references.bib'), 'utf8')

  it('writes the published entry once, next to what the user has', async () => {
    const { dir } = await createProject(parent, 'Published')
    await fs.writeFile(path.join(dir, 'references.bib'), '% mine\n@book{pennington2014glove, title={Another}}\n')
    const { fetchFn } = web({
      'api.crossref.org': { message: { DOI: work.doi, title: ['Glove: Global Vectors'], author: [{ family: 'Pennington' }] } },
      'doi.org': '@inproceedings{P_2014, title={Glove: Global Vectors}, year={2014}}'
    })
    expect(await addWork(dir, work, fetchFn)).toMatchObject({ key: 'pennington2014glovea', title: 'Glove: Global Vectors', year: '2014', origin: { from: 'web', name: work.source } })
    expect(await addWork(dir, work, fetchFn)).toMatchObject({ key: 'pennington2014glovea', title: 'Glove: Global Vectors', year: '2014' })
    expect(await bib(dir)).toBe('% mine\n@book{pennington2014glove, title={Another}}\n\n@inproceedings{pennington2014glovea, title={Glove: Global Vectors}, year={2014}}\n')
  })
  it('makes an entry of its own when no database gives one', async () => {
    const { dir } = await createProject(parent, 'Plain')
    await addWork(dir, { ...work, title: 'R&D {of} vectors_' }, web({}).fetchFn)
    expect(await bib(dir)).toContain('title = {R\\&D of vectors\\_},\n  author = {Jeffrey Pennington},\n  year = {2014},\n  doi = {10.3115/v1/d14-1162}')
  })
  it('accepts only complete details', () => {
    expect(isWork(work)).toBe(true)
    for (const wrong of [null, {}, { ...work, title: '' }, { ...work, authors: [1] }, { ...work, url: undefined }]) expect(isWork(wrong)).toBe(false)
  })
})

describe('keys', () => {
  it('are checked, sent as a header, and shown only by their end', async () => {
    const { asked, fetchFn } = web({ 'api.openalex.org': { results: [] }, 'api.semanticscholar.org': 403 })
    vi.stubGlobal('fetch', fetchFn)
    await expect(saveLookup(ALL, { semanticScholar: 'wrong-key-1' })).rejects.toThrow('Semantic Scholar did not accept this key')
    expect((await lookupStatus()).settings.semanticScholar).toBe(false)
    expect(await saveLookup({ ...NONE, openAlex: true }, { openAlex: ' good-key-1234 ' })).toMatchObject({ keyEnds: { openAlex: '1234', semanticScholar: '' } })
    asked.length = 0
    await findWork('Something', fetchFn)
    expect(asked[0].headers.Authorization).toBe('Bearer good-key-1234')
    expect(asked[0].url).not.toContain('good-key')
    expect((await saveLookup(ALL, { openAlex: '' })).keyEnds.openAlex).toBe('')
  })
  it('are encrypted in the desktop app, which can still read those of the browser version', async () => {
    const read = (name: string) => fs.readFile(path.join(parent, 'data', name), 'latin1')
    await saveKeys({ key: 'browser-key' })
    const turn = (bytes: Uint8Array) => bytes.map((byte) => byte ^ 255)
    useCipher({ encrypt: async (text) => turn(Buffer.from(text)), decrypt: async (bytes) => Buffer.from(turn(bytes)).toString() })
    expect(await readKeys()).toEqual({ key: 'browser-key' })
    await saveKeys({ key: 'desktop-key' })
    expect(await read('keys.bin')).not.toContain('desktop')
    expect(await readKeys()).toEqual({ key: 'desktop-key' })
    // Removing it must not bring the older one back.
    await saveKeys({ key: '' })
    expect((await readKeys()).key).toBe('')
    // Those of another account cannot be read, and must not be lost.
    await fs.writeFile(path.join(parent, 'data', 'keys.bin'), 'from another account')
    await saveKeys({ key: 'new-key' })
    expect((await readKeys()).key).toBe('new-key')
    const [kept] = (await fs.readdir(path.join(parent, 'data'))).filter((name) => /^keys-\d+\.bin$/.test(name))
    expect(await read(kept)).toBe('from another account')
    useCipher(undefined)
    expect(await readKeys()).toEqual({ key: 'browser-key' })
  })
})
