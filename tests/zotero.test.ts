import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addPdfs, createProject, openProject, readZotero, savePaper } from '../src/main/project'
import { bringFromZotero, connectZotero, decideZotero, findItem, linkZotero, syncZotero, toItem, unlinkZotero, type ZoteroItem, zoteroOthers, zoteroStatus } from '../src/main/zotero'
import { parseBib } from '../src/shared/bibtex'
import { fakeZotero } from './fakeZotero'

const item = (data: Partial<ZoteroItem>) =>
  ({ key: 'K', version: 1, itemType: 'journalArticle', title: 'Deep Speech', creators: [{ lastName: 'Hannun' }], date: '2014-12-17', collections: [], ...data }) as ZoteroItem
const entry = (fields: string, type = 'article') => parseBib(`@${type}{a, ${fields}}`)[0]
const SAME = 'title={{Deep} Speech}, author={Hannun, Awni and others}, year=2014'

describe('whether a work is in Zotero already', () => {
  it.each([
    ['the same DOI, in any case', 'title={Other}, doi={10.1/ABC}', { DOI: 'https://doi.org/10.1/abc' }],
    ['a DOI in the notes of an item that has no field for it', 'title={Other}, doi={10.1/abc}', { extra: 'PMID: 1\nDOI: 10.1/abc' }],
    ['the same arXiv number, in any version', 'title={Other}, eprint={1412.5567v2}, archivePrefix={arXiv}', { archiveID: 'arXiv:1412.5567' }],
    ['the DOI that arXiv gives', 'title={Other}, doi={10.48550/arXiv.1412.5567}', { url: 'http://arxiv.org/abs/1412.5567v1' }],
    ['the same title, author and year', SAME, {}],
    ['the same without numbers on one side', `${SAME}, doi={10.1/x}`, {}],
    ['the same with accents and another order of the name', 'title={Über Sprache}, author={Jürgen Müller}, year=2020', { title: 'Uber sprache', creators: [{ lastName: 'Muller' }], date: '05/2020' }]
  ])('knows it by %s', (_name, fields, data) => {
    expect(findItem(entry(fields), [item({ key: 'X', title: 'Something else', DOI: '10.9/z' }), item(data)], 'C')).toMatchObject({ item: { key: 'K' } })
  })

  it.each([
    ['a published work and its preprint', `${SAME}, doi={10.1/x}`, { archiveID: 'arXiv:1412.5567' }],
    ['another year', 'title={Deep Speech}, author={Hannun, A.}, year=2015', {}],
    ['another author', 'title={Deep Speech}, author={Someone, A.}, year=2014', {}],
    ['only the second half of the title', 'title={Scaling up end-to-end speech recognition}, year=2014', { title: 'Deep Speech: Scaling up end-to-end speech recognition' }],
    ['one in the trash', SAME, { deleted: 1 }]
  ])('asks about %s', (_name, fields, data) => {
    expect(findItem(entry(fields), [item(data)], 'C')).toMatchObject({ ask: [{ key: 'K' }] })
  })

  it('takes the one in the folder of the project when there are several, and else asks', () => {
    const two = [item({ key: 'A' }), item({ key: 'B', collections: ['C'] })]
    expect(findItem(entry(SAME), two, 'C')).toMatchObject({ item: { key: 'B' } })
    expect(findItem(entry(SAME), two, 'D')).toMatchObject({ ask: [{ key: 'A' }, { key: 'B' }] })
  })

  it('does not take nothing for the same as nothing', () => {
    expect(findItem(entry('title={Deep Learning}'), [item({ title: '', creators: [], date: '' })], 'C')).toBeNull()
  })
})

it('makes items that hold what the entry says', () => {
  const made = toItem(entry('title={{BERT} \\& more}, author={Müller, Jürgen and {The Team} and others}, year=2019, month=jun, booktitle={NAACL}, pages={1--9}, doi={10.1/X}', 'inproceedings'), 'C')
  expect(made).toMatchObject({
    itemType: 'conferencePaper', title: 'BERT & more', proceedingsTitle: 'NAACL', pages: '1-9', DOI: '10.1/x', collections: ['C'],
    creators: [{ creatorType: 'author', lastName: 'Müller', firstName: 'Jürgen' }, { creatorType: 'author', name: 'The Team' }]
  })
  expect(made).not.toHaveProperty('volume')
  expect(toItem(entry('title={T}, eprint={1412.5567}, archivePrefix={arXiv}', 'misc'), 'C')).toMatchObject({ itemType: 'preprint', archiveID: 'arXiv:1412.5567', DOI: '10.48550/arXiv.1412.5567' })
})

describe('a project and its folder', () => {
  let root: string
  let dir: string
  let zotero: Awaited<ReturnType<typeof fakeZotero>>
  const old = { data: process.env.RA_DATA_DIR, url: process.env.RA_ZOTERO_URL }
  const write = (bib: string) => fs.writeFile(path.join(dir, 'references.bib'), bib)
  const titles = () => [...zotero.items.values()].map(({ title }) => title)

  beforeAll(async () => void (root = await fs.mkdtemp(path.join(os.tmpdir(), 'ra-zotero-'))))
  beforeEach(async () => {
    const own = await fs.mkdtemp(path.join(root, 'p'))
    process.env.RA_DATA_DIR = path.join(own, 'data')
    zotero = await fakeZotero()
    process.env.RA_ZOTERO_URL = zotero.url
    dir = (await createProject(own, 'Speech translation')).dir
    await write(`@article{a, title={First}, author={A, B}, year=2020}\n@article{b, title={Known}, doi={10.1/k}}`)
  })
  afterEach(() => zotero.close())
  afterAll(async () => {
    Object.assign(process.env, { RA_DATA_DIR: old.data, RA_ZOTERO_URL: old.url })
    for (const [name, value] of [['RA_DATA_DIR', old.data], ['RA_ZOTERO_URL', old.url]] as const) if (value === undefined) delete process.env[name]
    await fs.rm(root, { recursive: true, force: true })
  })

  it('adds what is new, uses what is there, and does it once', async () => {
    const reading = zotero.addCollection('Reading list')
    const known = zotero.add({ itemType: 'journalArticle', title: 'Known', DOI: '10.1/K', extra: 'my note', collections: [reading] })
    await connectZotero()
    expect(await zoteroStatus(dir)).toMatchObject({ connected: true, folder: null, isLost: false, sameName: null })
    await linkZotero(dir)
    expect(await syncZotero(dir)).toEqual({ count: 2, doubts: [], problems: [] })
    const { folder } = await zoteroStatus(dir)
    expect(folder?.name).toBe('Speech translation')
    expect(zotero.items.get(known)).toMatchObject({ extra: 'my note', collections: [reading, folder!.key] })
    expect(titles()).toEqual(['Known', 'First'])

    zotero.writes.length = 0
    await syncZotero(dir)
    expect(zotero.writes).toEqual([])
    // Without the file that remembers it, everything is found again.
    await unlinkZotero(dir)
    await linkZotero(dir, folder!.key)
    expect(await syncZotero(dir)).toMatchObject({ count: 2 })
    expect(titles()).toEqual(['Known', 'First'])
  })

  it('puts the PDF of a new paper into Zotero', async () => {
    const bytes = new Uint8Array(Buffer.from('%PDF-1.4 test'))
    const [pdf] = await addPdfs(dir, [{ name: 'Paper ä.pdf', bytes }])
    await savePaper(dir, { ...pdf, citeKey: '', title: 'With PDF', authors: ['C D'], year: '2021', bibtex: '@article{x, title={With PDF}, author={C D}, year=2021}', status: 'confirmed', searchable: true, pageCount: 1 })
    await connectZotero()
    await linkZotero(dir)
    expect(await syncZotero(dir)).toMatchObject({ count: 3, problems: [] })
    const file = [...zotero.items.values()].find(({ itemType }) => itemType === 'attachment')!
    expect(file).toMatchObject({ filename: 'Paper ä.pdf', linkMode: 'imported_file' })
    expect(zotero.items.get(file.parentItem)?.title).toBe('With PDF')
    expect(zotero.files.get(file.key)).toEqual(Buffer.from(bytes))
  })

  it('keeps a folder that the user chose for the paper at the same moment', async () => {
    const known = zotero.add({ itemType: 'book', title: 'Known', DOI: '10.1/k' })
    await connectZotero()
    await linkZotero(dir)
    zotero.before = (method) => {
      if (method !== 'PATCH') return
      zotero.before = undefined
      zotero.items.set(known, { ...zotero.items.get(known), version: 2, collections: ['CHOSEN'] })
    }
    await syncZotero(dir)
    expect(zotero.items.get(known)?.collections).toEqual(['CHOSEN', (await readZotero(dir))!.collection])
  })

  it('lists doubtful and refused works, and goes on with the others', async () => {
    zotero.add({ itemType: 'preprint', title: 'Known', archiveID: 'arXiv:2001.00001', date: '2020', creators: [{ lastName: 'P' }] })
    await write(`@article{b, title={Known}, doi={10.1/k}}\n@article{r, title={Refused}}\n@article{a, title={First}}`)
    await connectZotero()
    await linkZotero(dir)
    expect(await syncZotero(dir)).toEqual({
      count: 1,
      doubts: [{ citeKey: 'b', title: 'Known', items: [{ key: 'ITEM0001', title: 'Known', author: 'P', year: '2020', kind: 'preprint', isTrashed: false }] }],
      problems: ['Refused: Zotero refused it: not valid']
    })
  })

  it('does what the user decides about a doubtful work, and does not ask again', async () => {
    const preprint = (title: string) => zotero.add({ itemType: 'preprint', title, archiveID: `arXiv:2001.0000${zotero.items.size}`, note: 'mine' })
    const [one, , three] = ['One', 'Two', 'Three'].map(preprint)
    await write(['One', 'Two', 'Three'].map((title, i) => `@article{k${i}, title={${title}}, doi={10.1/${i}}}`).join('\n'))
    await connectZotero()
    await linkZotero(dir)
    expect((await syncZotero(dir))?.doubts).toHaveLength(3)
    const { collection } = (await readZotero(dir))!
    await decideZotero(dir, 'k0', one)
    await decideZotero(dir, 'k1', 'new')
    await decideZotero(dir, 'k2', 'skip')
    expect(zotero.items.get(one)).toMatchObject({ note: 'mine', itemType: 'preprint', collections: [collection] })
    expect(titles()).toEqual(['One', 'Two', 'Three', 'Two'])
    expect(zotero.items.get(three)?.collections).toEqual([])
    zotero.writes.length = 0
    expect(await syncZotero(dir)).toEqual({ count: 2, doubts: [], problems: [] })
    expect(zotero.writes).toEqual([])
    await expect(decideZotero(dir, 'k0', '../collections')).rejects.toThrow('not an item')
    await expect(decideZotero(dir, 'gone', 'new')).rejects.toThrow('no longer in the project')
  })

  it('brings a paper from the folder, with its PDF and without anything private', async () => {
    await connectZotero()
    const folder = zotero.addCollection('Speech translation')
    const stored = path.join(root, 'In Zotero.pdf')
    await fs.writeFile(stored, '%PDF-1.4 from Zotero')
    // As Zotero 10.0.12 writes it.
    const bibtex = String.raw`@misc{muller_uber_2017,
	title = {Über \{speech\} \& 50\% {BERT}},
	doi = {10.48550/arXiv.1706.03762},
	abstract = {An abstract},
	author = {Müller, Jürgen and {The Team}},
	month = jun,
	year = {2017},
	note = {my secret note},
	keywords = {private},
	annote = {child note},
	file = {PDF:C\:\\Users\\someone\\In Zotero.pdf:application/pdf},
}`
    const key = zotero.add({ itemType: 'preprint', title: 'Über {speech} & 50% BERT', DOI: '10.48550/arXiv.1706.03762', collections: [folder], bibtex })
    zotero.add({ itemType: 'attachment', parentItem: key, contentType: 'application/pdf', linkMode: 'imported_file', path: pathToFileURL(stored).href })
    const online = zotero.add({ itemType: 'book', title: 'Only online', collections: [folder], bibtex: '@book{o, title={Only online}}' })
    zotero.add({ itemType: 'attachment', parentItem: online, contentType: 'application/pdf', linkMode: 'imported_file', path: pathToFileURL(path.join(root, 'gone.pdf')).href })
    zotero.add({ itemType: 'case', title: undefined, caseName: 'A court case', collections: [folder] })
    await linkZotero(dir, folder)
    await syncZotero(dir)
    expect((await zoteroOthers(dir)).map(({ title }) => title)).toEqual(['Über {speech} & 50% BERT', 'Only online', 'A court case'])

    zotero.writes.length = 0
    const { reference, pdf, isPdfMissing } = await bringFromZotero(dir, key)
    expect(reference).toMatchObject({ title: 'Über {speech} & 50% BERT', authors: ['Jürgen Müller', 'The Team'], year: '2017', origin: { from: 'zotero' } })
    expect([pdf?.file, isPdfMissing]).toEqual(['In Zotero.pdf', false])
    const bib = await fs.readFile(path.join(dir, 'references.bib'), 'utf8')
    expect(bib).toContain('10.48550/arXiv.1706.03762')
    expect(bib).not.toMatch(/secret|private|child note|An abstract|Users/)
    // Read by the window, it takes over the entry and its key.
    await savePaper(dir, { ...pdf!, ...reference!, citeKey: '', status: 'confirmed', searchable: true, pageCount: 1 })
    const project = await openProject(dir)
    expect(project.papers.map(({ citeKey }) => citeKey)).toEqual([reference!.key])
    expect(project.references.map(({ key }) => key)).toEqual(['a', 'b'])

    expect(await bringFromZotero(dir, online)).toMatchObject({ pdf: null, isPdfMissing: true })
    // Nothing is brought twice or sent back.
    expect((await zoteroOthers(dir)).map(({ title }) => title)).toEqual(['A court case'])
    expect(await bringFromZotero(dir, key)).toMatchObject({ reference: null, pdf: null })
    expect(await syncZotero(dir)).toMatchObject({ count: 4, doubts: [] })
    expect(zotero.writes).toEqual([])
  })

  it('looks again for a work that the user has corrected, and forgets one that was removed', async () => {
    await connectZotero()
    await linkZotero(dir)
    await syncZotero(dir)
    await write(`@article{a, title={Another work}, author={A, B}, year=2020}`)
    expect(await syncZotero(dir)).toMatchObject({ count: 1 })
    expect(titles()).toEqual(['First', 'Known', 'Another work'])
    expect(Object.keys((await readZotero(dir))!.items)).toEqual(['a'])
  })

  it('does not put back what the user took out, and notices that the folder is gone', async () => {
    await connectZotero()
    await linkZotero(dir)
    await syncZotero(dir)
    for (const [key, data] of zotero.items) zotero.items.set(key, { ...data, collections: [] })
    zotero.writes.length = 0
    await syncZotero(dir)
    zotero.collections.get((await readZotero(dir))!.collection)!.deleted = true
    await write('@article{n, title={New}}')
    expect(await syncZotero(dir)).toBeNull()
    expect(zotero.writes).toEqual([])
    expect(await zoteroStatus(dir)).toMatchObject({ folder: null, isLost: true })
  })

  it('says what is missing before it can be used', async () => {
    zotero.version = '10.0.4'
    expect((await zoteroStatus()).state).toBe('old')
    zotero.version = '11.0'
    expect((await zoteroStatus()).state).toBe('ready')
    zotero.isOn = false
    expect((await zoteroStatus()).state).toBe('off')
    await zotero.close()
    expect(await zoteroStatus(dir)).toMatchObject({ state: 'closed', connected: false })
  })

  it('needs a lasting permission, and says so when it is gone', async () => {
    zotero.answer = 'deny'
    await expect(connectZotero()).rejects.toThrow('did not allow it')
    zotero.answer = 'once'
    await expect(connectZotero()).rejects.toThrow('only good for one change')
    await expect(linkZotero(dir)).rejects.toThrow('no longer lets this app in')
    zotero.answer = 'always'
    await connectZotero()
    await linkZotero(dir)
    zotero.keys.clear()
    await expect(syncZotero(dir)).rejects.toThrow('Connect it again')
    expect((await zoteroStatus(dir)).connected).toBe(false)
  })

  it('catches up after Zotero was closed, also in the middle', async () => {
    await connectZotero()
    await linkZotero(dir)
    zotero.before = () => {
      if (zotero.items.size === 1) zotero.before = () => void zotero.close()
    }
    await syncZotero(dir).catch(() => {})
    const { items, collections, url } = zotero
    await zotero.close().catch(() => {})
    expect(await syncZotero(dir)).toBeNull()
    zotero = await fakeZotero(Number(new URL(url).port))
    Object.assign(zotero, { items, collections })
    zotero.keys.add('key')
    expect(await syncZotero(dir)).toMatchObject({ count: 2, problems: [] })
    expect(titles().toSorted()).toEqual(['First', 'Known'])
  })
})
