import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addEntry,
  addImage,
  addPdfs,
  addRecent,
  createProject,
  exportDraft,
  importDraft,
  isExportFormat,
  loadPassages,
  openProject,
  readImage,
  readInside,
  readPdf,
  readRecent,
  removePaper,
  removeReference,
  savePaper,
  saveReview,
  saveTex
} from '../src/main/project'
import type { Paper, Passage } from '../src/shared/types'

let root: string
let parent: string
let dir: string

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ra-project-'))
})
afterAll(() => fs.rm(root, { recursive: true, force: true }))
beforeEach(async () => {
  parent = await fs.mkdtemp(path.join(root, 't-'))
  dir = (await createProject(parent, 'My paper')).dir
})

const read = (...parts: string[]) => fs.readFile(path.join(dir, ...parts), 'utf8')
const write = (text: string, ...parts: string[]) => fs.writeFile(path.join(dir, ...parts), text)

const pdf = (name: string, content: string) => ({ name, bytes: new TextEncoder().encode(content) })

function paper(id: string, changes: Partial<Paper> = {}): Paper {
  return {
    id: id.repeat(12),
    file: `${id}.pdf`,
    citeKey: '',
    title: 'BERT: Pre-training of Deep Bidirectional Transformers',
    authors: ['Jacob Devlin'],
    year: '2019',
    bibtex: '@article{x, title={BERT}, author={Devlin, Jacob}, year={2019}}',
    status: 'confirmed',
    searchable: true,
    pageCount: 3,
    ...changes
  }
}

const passage = (of: Paper, text: string): Passage => ({ id: `${of.id}:1:0`, paperId: of.id, page: 1, text })

describe('projects', () => {
  it('survives create, save and reopen', async () => {
    expect(await read('paper.tex')).toContain('\\title{My paper}')
    const tex = 'Ünïcode \\cite{a}\r\nsecond line\n'
    await saveTex(dir, tex)
    const saved = await savePaper(dir, paper('a'))
    expect(await openProject(dir)).toEqual({ dir, name: 'My paper', tex, papers: [saved], references: [], review: { results: {}, ignored: [], unreviewed: [] } })
  })

  it('keeps the last of several saves and leaves no temporary files', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => saveTex(dir, `version ${i}`)))
    expect(await read('paper.tex')).toBe('version 9')
    expect((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it.each(['', '  ', 'a/b', 'a\\b', '..', 'CON', 'nul.txt', 'name.', 'name ', 'a:b'])(
    'rejects the project name "%s"',
    async (name) => {
      await expect(createProject(parent, name)).rejects.toThrow()
    }
  )

  it('does not create a project over existing files', async () => {
    await saveTex(dir, 'mine')
    await expect(createProject(parent, 'My paper')).rejects.toThrow('already exists')
    expect(await read('paper.tex')).toBe('mine')
  })

  it('refuses a folder with no paper.tex and leaves it alone', async () => {
    const empty = path.join(parent, 'empty')
    await fs.mkdir(empty)
    await expect(openProject(empty)).rejects.toThrow('no paper.tex')
    expect(await fs.readdir(empty)).toEqual([])
  })

  it('refuses a draft that is not UTF-8 instead of corrupting it', async () => {
    await fs.writeFile(path.join(dir, 'paper.tex'), Buffer.from('caf\xe9', 'latin1'))
    await expect(openProject(dir)).rejects.toThrow('UTF-8')
  })

  it.each(['', '[{"id": "aaa', '{}', '[{"id": 5}]', '["\xe9"]'])('keeps a damaged library.json: %s', async (damaged) => {
    await fs.mkdir(path.join(dir, '.assistant'))
    await fs.writeFile(path.join(dir, '.assistant', 'library.json'), damaged, 'latin1')
    await expect(openProject(dir)).rejects.toThrow('damaged')
    const [kept] = await fs.readdir(path.join(dir, '.assistant'))
    expect(kept).toMatch(/^library\.damaged-/)
    expect(await fs.readFile(path.join(dir, '.assistant', kept), 'latin1')).toBe(damaged)
    expect((await openProject(dir)).papers).toEqual([])
  })
})

describe('papers', () => {
  it('keeps both of two papers saved at once, with different keys', async () => {
    const saved = await Promise.all([savePaper(dir, paper('a')), savePaper(dir, paper('b'))])
    expect((await openProject(dir)).papers).toEqual(saved)
    expect(saved[0].citeKey).not.toBe(saved[1].citeKey)
    const bib = await read('references.bib')
    for (const { citeKey } of saved) expect(bib).toContain(`{${citeKey},`)
  })

  it('never changes a cite key once given', async () => {
    const { citeKey } = await savePaper(dir, paper('a'))
    expect(citeKey).toBe('devlin2019bert')
    const changed = { title: 'Other', authors: ['A Smith'], year: '2001', citeKey: 'window2000sent' }
    const again = await savePaper(dir, paper('a', { ...changed, bibtex: '@book{y, title={Other}}' }))
    expect(again.citeKey).toBe(citeKey)
    expect(await read('references.bib')).toBe(`@book{${citeKey}, title={Other}}\n`)
    await savePaper(dir, paper('a', { ...changed, status: 'needs-confirmation' }))
    expect(await read('references.bib')).not.toContain(citeKey)
    expect((await savePaper(dir, paper('a', changed))).citeKey).toBe(citeKey)
  })

  it.each(['needs-confirmation', 'unidentified'] as const)(
    'gives a paper with status %s no key until it is confirmed',
    async (status) => {
      const saved = await savePaper(dir, paper('a', { status, title: 'scan0042', citeKey: 'sent' }))
      expect(saved.citeKey).toBe('')
      expect(await read('references.bib')).toBe('')
      const confirmed = await savePaper(dir, paper('a'))
      expect(confirmed.citeKey).toBe('devlin2019bert')
      expect(confirmed.bibtex).toContain('@article{devlin2019bert,')
      expect(await read('references.bib')).toContain('@article{devlin2019bert,')
    }
  )

  it('refuses a confirmed paper without valid BibTeX and changes nothing', async () => {
    await expect(savePaper(dir, paper('a', { bibtex: 'not bibtex' }))).rejects.toThrow('BibTeX')
    expect((await openProject(dir)).papers).toEqual([])
  })

  it('leaves hand-written entries exactly as they were', async () => {
    const mine = '% my notes\r\n@Article { devlin2019bert ,\r\n  Title = "Mine",\n\tyear=2019 }\r\n\n@string{x = "y"}\n'
    await write(mine, 'references.bib')
    const saved = await savePaper(dir, paper('a'))
    expect(saved.citeKey).not.toBe('devlin2019bert')
    expect((await read('references.bib')).startsWith(mine)).toBe(true)
    await savePaper(dir, paper('a', { bibtex: '@misc{z, title={New}}' }))
    expect((await read('references.bib')).startsWith(mine)).toBe(true)
  })

  it('keeps stored passages unless new ones are given', async () => {
    const [a, b] = [paper('a'), paper('b')]
    await savePaper(dir, a, [passage(a, 'one')])
    await savePaper(dir, b, [passage(b, 'two')])
    await savePaper(dir, { ...a, title: 'Edited' })
    expect(await loadPassages(dir)).toEqual([passage(a, 'one'), passage(b, 'two')])
    await savePaper(dir, a, [passage(a, 'three')])
    expect((await loadPassages(dir)).map((p) => p.text).sort()).toEqual(['three', 'two'])
  })

  it('removes a paper with its PDF, passages and BibTeX entry', async () => {
    const [{ id, file }] = await addPdfs(dir, [pdf('a.pdf', '%PDF a')])
    const a = paper('a', { id, file })
    const b = paper('b')
    const { citeKey } = await savePaper(dir, a, [passage(a, 'one')])
    const other = await savePaper(dir, b, [passage(b, 'two')])
    const trashed: string[] = []
    await removePaper(dir, a.id, async (path) => void trashed.push(path))
    expect(trashed).toEqual([path.join(dir, 'papers', 'a.pdf')])
    expect((await openProject(dir)).papers).toEqual([other])
    expect(await loadPassages(dir)).toEqual([passage(b, 'two')])
    expect(await read('references.bib')).not.toContain(`{${citeKey},`)
    expect(await read('references.bib')).toContain(`{${other.citeKey},`)
  })

  it('changes nothing when the PDF cannot be moved to the recycle bin', async () => {
    const [{ id, file }] = await addPdfs(dir, [pdf('a.pdf', '%PDF a')])
    const saved = await savePaper(dir, paper('a', { id, file }))
    await expect(removePaper(dir, saved.id, () => Promise.reject(new Error('in use')))).rejects.toThrow('in use')
    expect((await openProject(dir)).papers).toEqual([saved])
    expect(await read('references.bib')).toContain(saved.citeKey)
  })

  it('skips PDFs already added and avoids name clashes', async () => {
    const one = pdf('Study.pdf', '%PDF one')
    const [first] = await addPdfs(dir, [one, pdf('copy.pdf', '%PDF one')])
    expect(first.file).toBe('Study.pdf')
    expect(first.id).toMatch(/^[0-9a-f]{12}$/)
    // Copied but not saved to the library yet: offered again without a second copy.
    expect((await addPdfs(dir, [one])).map((p) => p.file)).toEqual(['Study.pdf'])
    await savePaper(dir, paper('a', { id: first.id, file: first.file }))
    const added = await addPdfs(dir, [one, pdf('study.PDF', '%PDF two')])
    expect(added.map((p) => p.file)).toEqual(['study (2).PDF'])
    expect((await fs.readdir(path.join(dir, 'papers'))).sort()).toEqual(['Study.pdf', 'study (2).PDF'])
    expect(Buffer.from(await readPdf(dir, 'Study.pdf')).toString()).toBe('%PDF one')
  })

  it.each(['..\\..\\x.pdf', '../x.pdf', 'C:\\x.pdf', 'a.pdf:stream.pdf', '..', '', 'paper.tex'])(
    'rejects the file "%s"',
    async (file) => {
      await expect(readPdf(dir, file)).rejects.toThrow('not a PDF in this project')
      await expect(addPdfs(dir, [pdf(file, 'x')])).rejects.toThrow('not a PDF in this project')
      await expect(savePaper(dir, paper('a', { file }))).rejects.toThrow('not a PDF in this project')
    }
  )
})

describe('images', () => {
  const image = (start: string, rest = 'x') => Buffer.from(start + rest, 'latin1')
  const PNG = '\x89PNG'

  it('get a name that LaTeX can use, and the ending of what they are', async () => {
    expect(await addImage(dir, 'Loss (final) für alle.jpeg', image(PNG))).toBe('figures/Loss-final-fur-alle.png')
    expect(await addImage(dir, '../../图.pdf', image('%PDF'))).toBe('figures/figure.pdf')
    expect(await readImage(dir, 'figures/figure')).toEqual(image('%PDF'))
    expect(await readImage(dir, 'figures/other.png')).toBeNull()
    await expect(addImage(dir, 'moving.gif', image('GIF8'))).rejects.toThrow('moving.gif is not a PNG, JPEG or PDF image')
  })

  it('keep the one that is there, and are not stored twice', async () => {
    const names = []
    for (const rest of ['a', 'b', 'a']) names.push(await addImage(dir, 'plot.png', image(PNG, rest)))
    expect(names).toEqual(['figures/plot.png', 'figures/plot-2.png', 'figures/plot.png'])
    expect(await readImage(dir, 'figures/plot.png')).toEqual(image(PNG, 'a'))
  })

  it('go with the draft to Overleaf, and those that are missing are named', async () => {
    await addImage(dir, 'plot.png', image(PNG))
    await write('secret', '..', 'outside.png')
    await saveTex(dir, String.raw`\graphicspath{{figures/}}
\includegraphics[width=\textwidth]{plot} \includegraphics{figures/plot.png}
% \includegraphics{old.png}
\includegraphics{lost.png} \includegraphics{../outside.png}`)
    const target = await fs.mkdtemp(path.join(root, 'out-'))
    const { path: folder, notes } = await exportDraft(dir, target, 'overleaf')
    expect((await fs.readdir(folder, { recursive: true })).sort()).toEqual(['figures', path.join('figures', 'plot.png'), 'paper.tex', 'references.bib'].sort())
    expect(notes).toEqual([expect.stringContaining('lost.png, ../outside.png')])
  })
})

describe('import and export', () => {
  it('backs up the old draft and merges the .bib', async () => {
    await saveTex(dir, 'old draft')
    const mine = '@misc{keep, title={Mine}}\n'
    await write(mine, 'references.bib')
    const bib = '@string{acl = "ACL"}\n@misc{Keep, title={Theirs}}\n@misc{fresh, title={New}, series=acl}\n'
    const bibs = [{ name: 'theirs.bib', text: bib }, { name: 'more.bib', text: '@misc{more, title={More}}' }]
    const result = await importDraft(dir, { tex: 'new draft', bibs })
    expect(result.project.tex).toBe('new draft')
    expect(result.project.references.map(({ key }) => key)).toEqual(['keep', 'fresh', 'more'])
    // An entry that was here before did not come from the file.
    expect(result.project.references.map(({ origin }) => origin)).toEqual([undefined, { from: 'file', name: 'theirs.bib' }, { from: 'file', name: 'more.bib' }])
    expect(result.notes).toHaveLength(2)
    expect(result.notes[0]).toContain('Keep')
    const [backup] = await fs.readdir(path.join(dir, '.assistant', 'backups'))
    expect(await read('.assistant', 'backups', backup)).toBe('old draft')
    const merged = await read('references.bib')
    expect(merged.startsWith(mine)).toBe(true)
    expect(merged).toContain('@string{acl = "ACL"}')
    expect(merged).toContain('@misc{fresh, title={New}, series=acl}')
    expect(merged).not.toContain('Theirs')
  })

  it('knows which references were found online, also those from before this was recorded', async () => {
    await write('@misc{old, title={{GloVe}: Global Vectors}}\n@misc{mine, title={Mine}}\n', 'references.bib')
    const work = { title: 'GloVe: Global Vectors', authors: [], year: '', abstract: '', doi: '', arxivId: '', url: '', source: 'arXiv' as const }
    await saveReview(dir, { results: {}, ignored: [], unreviewed: [], works: { glove: work } })
    const origins = async () => (await openProject(dir)).references.map(({ origin }) => origin?.name)
    expect(await origins()).toEqual(['arXiv', undefined])
    await addEntry(dir, { ...work, title: 'New', source: 'OpenAlex' }, '@misc{x, title={New}}')
    expect(await origins()).toEqual(['arXiv', undefined, 'OpenAlex'])
    // It is only shown, so damage must not keep the project from opening.
    await write('{"mine": 1, "old"', '.assistant', 'origins.json')
    expect(await origins()).toEqual(['arXiv', undefined, undefined])
  })

  it('removes a reference without a PDF, and keeps the old file', async () => {
    const bib = '@misc{one, title={One}}\n\n% mine\n@misc{two, title={Two}}\n'
    await write(bib, 'references.bib')
    await removeReference(dir, 'one')
    expect(await read('references.bib')).toBe('% mine\n@misc{two, title={Two}}\n')
    const [backup] = await fs.readdir(path.join(dir, '.assistant', 'backups'))
    expect(await read('.assistant', 'backups', backup)).toBe(bib)
  })

  it.each([
    ['a \\bibliography{mybib, other} b', 'a \\bibliography{references} b'],
    ['\\addbibresource{a.bib}\\addbibresource[label=x]{b.bib}', '\\addbibresource{references.bib}'],
    ['% \\bibliography{old}\n5\\% \\bibliography{new}', '% \\bibliography{old}\n5\\% \\bibliography{references}'],
    ['\\begin{thebibliography}{9}', '\\begin{thebibliography}{9}']
  ])('points an imported draft at references.bib: %s', async (tex, expected) => {
    const { project, notes } = await importDraft(dir, { tex })
    expect(project.tex).toBe(expected)
    expect(notes).toEqual([])
  })

  it('names the images of an imported draft that are not in the project', async () => {
    await write('\x89PNG', 'here.png')
    const { notes } = await importDraft(dir, { tex: '\\includegraphics{here}\\includegraphics[width=5cm]{figures/plot.png}\n% \\includegraphics{old}\n\\bibliography{x}' })
    expect(notes).toEqual([expect.stringContaining('not in the project folder: figures/plot.png.')])
  })

  it('refuses to save over a version it does not know', async () => {
    await saveTex(dir, 'from another tab')
    expect(await saveTex(dir, 'stale', ['an hour ago'])).toBe(false)
    expect(await read('paper.tex')).toBe('from another tab')
    expect(await saveTex(dir, 'mine', ['an hour ago', 'from another tab'])).toBe(true)
    expect(await saveTex(dir, 'mine', ['an hour ago'])).toBe(true)
    expect(await read('paper.tex')).toBe('mine')
  })

  it('keeps the key and entry the user already has for a paper', async () => {
    const mine = '@article{smith2020, title={{BERT}: A Study of Things}, note={my own}}\n'
    await write(mine, 'references.bib')
    const saved = await savePaper(dir, paper('a', { title: 'BERT: A Study of Things' }))
    expect(saved.citeKey).toBe('smith2020')
    await savePaper(dir, paper('b', { title: 'Something Else Entirely' }))
    expect((await read('references.bib')).startsWith(mine)).toBe(true)
  })

  it('never overwrites an earlier export', async () => {
    const target = path.join(parent, 'out')
    await fs.mkdir(target)
    await saveTex(dir, 'first')
    const { path: first } = await exportDraft(dir, target, 'overleaf')
    await saveTex(dir, 'second')
    const { path: second } = await exportDraft(dir, target, 'overleaf')
    expect([first, second].map((f) => path.basename(f))).toEqual(['My paper export', 'My paper export 2'])
    expect(await fs.readFile(path.join(first, 'paper.tex'), 'utf8')).toBe('first')
    expect(await fs.readFile(path.join(second, 'paper.tex'), 'utf8')).toBe('second')
    expect((await fs.readdir(second)).sort()).toEqual(['paper.tex', 'references.bib'])
  })

  it('reads figures only from the project folder, even through a link', async () => {
    const { dir } = await createProject(parent, 'Links')
    const outside = path.join(parent, 'outside')
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, 'a.png'), 'x')
    await fs.writeFile(path.join(dir, 'a.png'), 'x')
    await fs.symlink(outside, path.join(dir, 'link'), 'junction')
    expect(readInside(dir, 'a.png')).not.toBeNull()
    const refused = ['link/a.png', '../outside/a.png', path.join(outside, 'a.png'), '//localhost/none/a.png', '.', 'none.png']
    for (const file of refused) expect(readInside(dir, file), file).toBeNull()
  })

  it('writes Word files with figures from the project, and from nowhere else', async () => {
    const { dir } = await createProject(parent, 'Word paper')
    const png = await fs.readFile('tests/samples/figures/bars.png')
    await fs.writeFile(path.join(dir, 'inside.png'), png)
    await fs.writeFile(path.join(parent, 'outside.png'), png)
    await saveTex(dir, 'See \\includegraphics{inside.png} and \\includegraphics{../outside.png}.')
    const files = [await exportDraft(dir, parent, 'ieee'), await exportDraft(dir, parent, 'apa')]
    expect(files.map((file) => path.basename(file.path))).toEqual(['Word paper.docx', 'Word paper 2.docx'])
    expect(files[0].notes).toHaveLength(1)
    expect(files[0].notes[0]).toContain('../outside.png was not included')
    expect(['overleaf', 'ieee', 'mla', 'toString', 'pdf', null].filter(isExportFormat)).toEqual(['overleaf', 'ieee', 'mla'])
  })
})

it('lists at most 10 recent projects, newest first, without deleted folders', async () => {
  const file = path.join(parent, 'recent.json')
  expect(await readRecent(file)).toEqual([])
  const dirs = Array.from({ length: 12 }, (_, i) => path.join(parent, `p${i}`))
  for (const each of dirs) {
    await fs.mkdir(each)
    await addRecent(file, each)
  }
  await addRecent(file, dirs[5])
  await fs.rmdir(dirs[10])
  expect((await readRecent(file)).map((r) => r.name)).toEqual(['p5', 'p11', 'p9', 'p8', 'p7', 'p6', 'p4', 'p3', 'p2'])
})
