import * as fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as ai from '../src/main/ai'
import { apiModels } from '../src/main/services'
import { addPdfs, createProject, loadPassages, removePaper, savePaper } from '../src/main/project'
import { createFinder, finderOf, indexPaper, papersToIndex } from '../src/main/search'
import type { Paper } from '../src/shared/types'

let parent: string
let dir: string
let bert: Paper
let other: Paper
let add: (name: string, title: string, status: Paper['status'], texts: string[]) => Promise<Paper>

/** Stands in for the AI service. */
let answer: (body: any) => { status?: number; headers?: Record<string, string>; content?: unknown }
const requests: any[] = []
const keys: unknown[] = []
const GOOD_KEY = 'sk-or-good-1234'
const listed = (id: string, prompt: string, output = 'text') => ({
  id, name: id.toUpperCase(), pricing: { prompt, completion: prompt }, architecture: { output_modalities: [output] },
  supported_parameters: id === 'test/plain' ? [] : ['structured_outputs', 'reasoning']
})
const LISTS: Record<string, unknown> = {
  '/v1/models': [
    listed('test/model', '0.000001'), listed('test/plain', '0'), listed('test/free:free', '0'),
    listed('test/model:batch', '0'), listed('test/pictures', '0', 'image'), listed('test/router', '-1')
  ],
  '/v1/endpoints/zdr': [{ model_id: 'test/model' }],
  '/v1/key': { free_model_daily_requests: { used: 3, limit: 1000 } }
}
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET') {
    const isRefused = req.url === '/v1/key' && !['test-key', GOOD_KEY].includes(req.headers.authorization!.slice(7))
    res.writeHead(isRefused ? 401 : 200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ data: isRefused ? undefined : LISTS[req.url!] }))
  }
  keys.push(req.headers.authorization)
  let body = ''
  for await (const chunk of req) body += chunk
  requests.push(JSON.parse(body))
  const { status = 200, headers = {}, content } = answer(requests.at(-1))
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { message: 'no' } }))
})

const USUAL = { service: 'openrouter' as const, address: '', modelName: '', effort: '', adviceEffort: '' }
const QUOTE = 'We mask some percentage of the input tokens at random'
const finding = (changes = {}) => ({
  id: 1, unclear: '', needsCitation: true, reason: 'A known method', mentions: '', support: 'strong', passage: 1, quote: QUOTE, ...changes
})
const reply = (...sentences: object[]) => ({ content: JSON.stringify({ sentences }) })

beforeAll(async () => {
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'ra-ai-'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('RA_DATA_DIR', path.join(parent, 'data'))
  vi.stubEnv('AI_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`)
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  dir = (await createProject(parent, 'Paper')).dir

  add = async (name, title, status, texts) => {
    const [pdf] = await addPdfs(dir, [{ name, bytes: Buffer.from(`%PDF ${name}`) }])
    const paper: Paper = {
      id: pdf.id, file: pdf.file, citeKey: '', title, authors: ['Jacob Devlin'], year: '2019',
      bibtex: `@article{x, title={${title}}}`, status, searchable: true, pageCount: 9
    }
    return savePaper(dir, paper, texts.map((text, i) => ({ id: `${pdf.id}:${i + 1}:0`, paperId: pdf.id, page: i + 1, text })))
  }
  bert = await add('bert.pdf', 'BERT: Pre-training of Deep Bidirectional Transformers', 'confirmed', [
    `In this method, ${QUOTE}, and then predict those masked tokens.`,
    'The corpus holds books and an encyclopedia.'
  ])
  other = await add('other.pdf', 'Bananas and Their Growth', 'confirmed', ['Bananas ripen faster in warm rooms.'])
  await add('unsure.pdf', 'Unsure Paper', 'needs-confirmation', ['Masked tokens are predicted, says the unsure paper.'])
})

afterAll(async () => {
  vi.unstubAllEnvs()
  server.close()
  await fs.rm(parent, { recursive: true, force: true, maxRetries: 5 })
})

beforeEach(async () => {
  requests.length = 0
  await fs.rm(path.join(parent, 'data', 'usage.json'), { force: true })
  await fs.rm(path.join(parent, 'data', 'key.json'), { force: true })
  await ai.saveAiSettings({ ...USUAL, auto: true, model: 'test/model', backup: '', noRetention: true, dailyLimit: 50 })
})

const check = (text = 'Masked tokens are predicted by the model.', cites: string[] = []) =>
  ai.checkSentences(dir, 'The paragraph.', [{ text, cites }], true)

describe('search', () => {
  // Counts two themes, standing in for meaning.
  const embed = vi.fn(async (texts: string[]) => {
    const all = new Float32Array(texts.length * 384)
    texts.forEach((text, i) => {
      all[i * 384] = /banana|fruit/i.test(text) ? 1 : 0
      all[i * 384 + 1] = /encyclopedia|wikipedia/i.test(text) ? 1 : 0
    })
    return all
  })

  const indexAll = async () => {
    for (const id of await papersToIndex(dir)) await indexPaper(dir, id, embed)
  }

  it('finds words without the model, in confirmed papers only', async () => {
    const find = await createFinder(dir, async () => { throw new Error('no model') })
    expect((await find('predict masked tokens', [], 5)).map((p) => p.paperId)).toEqual([bert.id])
  })

  it('finds meaning once papers are indexed, and indexes each paper once', async () => {
    // One at a time, so that the app can show how far it is.
    expect(await papersToIndex(dir)).toHaveLength(3)
    await indexAll()
    expect(await papersToIndex(dir)).toEqual([])
    const calls = embed.mock.calls.length
    await indexPaper(dir, bert.id, embed)
    await indexPaper(dir, 'deleted', embed)
    expect(embed.mock.calls.length).toBe(calls)
    const find = await createFinder(dir, embed)
    expect((await find('Fruit is sweet', [], 5))[0].paperId).toBe(other.id)
    expect((await find('Wikipedia was used', [], 5))[0]).toMatchObject({ paperId: bert.id, page: 2 })
    expect((await find('Fruit is sweet', [bert.citeKey], 5)).every((p) => p.paperId === bert.id)).toBe(true)
  })

  it('is made once, and again when the papers change', async () => {
    const before = (await loadPassages(dir)).filter(({ paperId }) => paperId === bert.id)
    const first = await finderOf(dir, embed)
    expect(await finderOf(dir, embed)).toBe(first)
    await savePaper(dir, bert, [{ id: `${bert.id}:1:0`, paperId: bert.id, page: 1, text: 'Volcanoes erupt.' }])
    const second = await finderOf(dir, embed)
    expect(second).not.toBe(first)
    expect((await second('volcanoes', [], 5))[0].text).toBe('Volcanoes erupt.')
    await savePaper(dir, bert, before)
  })

  it('still finds words when the model fails later, and forgets removed papers', async () => {
    const find = await createFinder(dir, async () => { throw new Error('no model') })
    expect(await find('bananas ripen', [], 5)).toHaveLength(1)
    const [pdf] = await addPdfs(dir, [{ name: 'gone.pdf', bytes: Buffer.from('%PDF gone') }])
    await savePaper(dir, { ...bert, id: pdf.id, file: pdf.file, citeKey: '', title: 'Gone' }, [{ id: `${pdf.id}:1:0`, paperId: pdf.id, page: 1, text: 'Gone.' }])
    await indexAll()
    const vectors = () => fs.readdir(path.join(dir, '.assistant', 'vectors'))
    expect((await vectors()).some((file) => file.startsWith(pdf.id))).toBe(true)
    await removePaper(dir, pdf.id, (file) => fs.rm(file))
    expect((await vectors()).some((file) => file.startsWith(pdf.id))).toBe(false)
  })
})

describe('checkSentences', () => {
  // Without vectors only words are compared, so the real model is not needed.
  beforeAll(() => fs.rm(path.join(dir, '.assistant', 'vectors'), { recursive: true, force: true }))

  it('uses one request and returns the page and quote', async () => {
    answer = () => reply(finding(), finding({ id: 2, support: 'none', passage: 0, quote: '' }))
    const findings = await ai.checkSentences(dir, 'The paragraph.', [
      { text: 'Masked tokens are predicted by the model.', cites: [] },
      { text: 'Bananas are ripe in this room.', cites: [] }
    ], true)
    expect(requests).toHaveLength(1)
    expect(findings[0]).toMatchObject({ support: 'strong', source: { paperId: bert.id, page: 1, quote: QUOTE } })
    expect(findings[1].source).toBeUndefined()
    expect((await ai.aiStatus()).usedToday).toBe(1)
    const sent = JSON.parse(requests[0].messages[1].content)
    expect(sent.library.map((p: { title: string }) => p.title)).not.toContain('Unsure Paper')
    expect(JSON.stringify(requests)).not.toContain('test-key')
  })

  it.each([
    ['a quote that is not there', { quote: 'We mask all of the input tokens in a fixed order' }],
    ['a quote from another passage', { passage: 2 }],
    ['a quote that is too short', { quote: 'We mask' }],
    ['a passage that does not exist', { passage: 99 }]
  ])('does not trust %s', async (_name, changes) => {
    answer = () => reply(finding(changes))
    expect(await check()).toMatchObject([{ support: 'none' }])
  })

  it('suggests a named paper of the library, but never as sure', async () => {
    answer = () => reply(finding({ mentions: 'BERT: Pre-Training of Deep Bidirectional Transformers', support: 'none', passage: 0, quote: '' }))
    expect(await check()).toMatchObject([{ support: 'partial', source: { paperId: bert.id, quote: '' } }])
  })

  it('does not cite the author’s own work to somebody else, unless it names their paper', async () => {
    const mentions = bert.title
    answer = () => reply(finding({ mentions }))
    expect(await check('Our system predicts masked tokens.')).toMatchObject([{ support: 'partial', source: { paperId: bert.id } }])
    expect(await check('We start from BERT, which predicts masked tokens.')).toMatchObject([{ support: 'strong' }])
  })

  it('leaves out the end of an explanation that was cut off', async () => {
    answer = () => reply(finding({ unclear: 'This is ambiguous and' }))
    expect(await check()).toMatchObject([{ unclear: 'This is ambiguous.' }])
    answer = () => reply(finding({ unclear: 'It is not clear what “it” refers to' }))
    expect(await check()).toMatchObject([{ unclear: 'It is not clear what “it” refers to' }])
  })

  it('never passes on wording of its own', async () => {
    answer = () => reply(finding({ unclear: "Say 'the tokens are predicted by the encoder' instead." }))
    expect(await check()).toMatchObject([{ unclear: 'A reader may not be able to tell what this means.' }])
  })

  it.each([
    ['ten times faster', '10x faster', '2x faster'], ['a name', 'faster than GPT-3', undefined], ['a word', 'in two steps', 'in three steps'],
    ['a unit', 'with 90ms of audio', 'with 30ms of audio'], ['a range', 'in 3-9 steps', 'in 3-5 steps'], ['a decimal', 'at p < 0.05', 'at p < .01'],
    ['layers', 'with 24-layer models', 'with 12-layer models']
  ])('compares numbers: %s', async (_name, right, wrong) => {
    const numbered = await add(`${_name}.pdf`, `Numbers ${_name}`, 'confirmed', [`Zebras are counted ${right}, as our tests show.`])
    answer = () => reply(finding({ quote: `Zebras are counted ${right}` }))
    expect(await check(`Zebras are counted ${right}.`, [numbered.citeKey])).toMatchObject([{ support: 'strong' }])
    if (wrong) expect(await check(`Zebras are counted ${wrong}.`, [numbered.citeKey])).toMatchObject([{ support: 'partial' }])
  })

  it('reads a reply in a code block, and asks once more after an unreadable one', async () => {
    answer = () => (requests.length === 1 ? { content: 'Sorry!' } : { content: '```json\n' + reply(finding()).content + '\n```' })
    expect(await check()).toMatchObject([{ support: 'strong' }])
    expect(requests).toHaveLength(2)
    requests.length = 0
    answer = () => reply(finding({ id: 7 }))
    await expect(check()).rejects.toThrow('could not be read')
    expect(requests).toHaveLength(2)
  })

  it('stops at the daily limit without asking', async () => {
    await ai.saveAiSettings({ ...USUAL, auto: true, model: 'test/model', backup: '', noRetention: true, dailyLimit: 1 })
    answer = () => reply(finding())
    await check()
    await expect(check()).rejects.toThrow('today’s 1 AI requests')
    expect(requests).toHaveLength(1)
  })

  it('keeps to the limit when two tabs ask at once', async () => {
    await ai.saveAiSettings({ ...USUAL, auto: true, model: 'test/model', backup: '', noRetention: true, dailyLimit: 2 })
    answer = () => reply(finding())
    const results = await Promise.allSettled([check(), check(), check(), check()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2)
    expect(requests).toHaveLength(2)
    expect((await ai.aiStatus()).usedToday).toBe(2)
  })

  it('sends nothing by itself when checks are off, but does when the user asks', async () => {
    await ai.saveAiSettings({ ...USUAL, auto: false, model: 'test/model', backup: '', noRetention: true, dailyLimit: 50 })
    answer = () => reply(finding())
    await expect(check()).rejects.toThrow('turned off')
    expect(requests).toHaveLength(0)
    await ai.checkSentences(dir, '', [{ text: 'Masked tokens are predicted.', cites: [] }], false)
    expect(requests).toHaveLength(1)
  })

  it('reports a passage that says the opposite', async () => {
    answer = () => reply(finding({ support: 'opposite' }))
    expect(await check()).toMatchObject([{ support: 'opposite', source: { paperId: bert.id, quote: QUOTE } }])
  })

  it('does not trust a quote about someone else’s work, or one with another number', async () => {
    const said = 'They mask words, as Devlin et al. (2019) did before them in the same way.'
    const hours = 'The model was trained on 680,000 hours of audio in GPT-3 style.'
    const third = await add('third.pdf', 'Another Way of Masking', 'confirmed', [said, hours])
    const ask = async (text: string, quote: string, mentions = '') => {
      answer = (request) => {
        const { library } = JSON.parse(request.messages[1].content)
        const passage = library.flatMap((p: any) => p.passages).find((p: any) => p.text.includes(quote)).number
        return reply(finding({ quote, passage, mentions }))
      }
      return (await check(text))[0].support
    }
    expect(await ask('Some mask words in the same way as before them.', said)).toBe('partial')
    expect(await ask('Some mask words in the same way as before them.', said, third.title)).toBe('partial')
    expect(await ask('Another Way of Masking hides words in the same way.', said, third.title)).toBe('strong')
    expect(await ask('It was trained on 680000 hours of audio.', hours)).toBe('strong')
    expect(await ask('It was trained on 68,000 hours of audio.', hours)).toBe('partial')
    expect(await ask('Like GPT-3 it was trained on hours of audio.', hours)).toBe('strong')
    await removePaper(dir, third.id, (file) => fs.rm(file))
  })

  it('counts requests that are refused together as one refusal', async () => {
    answer = () => ({ status: 429 })
    await Promise.allSettled([check(), check(), check()])
    expect((await ai.aiStatus()).pausedUntil - Date.now()).toBeLessThan(61_000)
  })

  it('suggests the named work rather than citing a paper that describes it', async () => {
    answer = () => reply(finding({ mentions: 'Bananas and Their Growth' }))
    expect(await check()).toMatchObject([{ support: 'partial', source: { paperId: other.id, quote: '' } }])
  })

  it('pauses after a refusal instead of trying again', async () => {
    answer = () => ({ status: 429, headers: { 'retry-after': '1' } })
    const before = Date.now()
    await expect(check()).rejects.toThrow('busy')
    await expect(check()).rejects.toThrow('paused')
    expect(requests).toHaveLength(1)
    expect((await ai.aiStatus()).pausedUntil).toBeGreaterThanOrEqual(before + 60_000)
  })

  it.each([[401, 'did not accept your key'], [402, 'enough credit'], [404, 'without keeping your text'], [500, 'reported a problem']])(
    'explains error %i and does not retry',
    async (status, message) => {
      answer = () => ({ status })
      await expect(check()).rejects.toThrow(message)
      expect(requests).toHaveLength(1)
    }
  )

  it('says when there is no key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    await expect(check()).rejects.toThrow('No AI key')
    expect((await ai.aiStatus()).keys).toEqual([])
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  })
})

it('gives advice about existing sentences only, and never passes on wording for the draft', async () => {
  const point = (changes: object) => ({ sentence: 1, kind: 'claim', advice: 'Which languages did you test?', ...changes })
  const written = 'You could write “Our model works well for all of the languages that we have tested so far.”'
  answer = () => ({
    content: JSON.stringify({
      understood: ' You claim a model. ',
      points: [point({}), point({ sentence: 3 }), point({ kind: 'grammar' }), point({ advice: written })]
    })
  })
  await ai.saveAiSettings({ ...USUAL, auto: false, model: 'test/model', backup: '', noRetention: true, dailyLimit: 50 })
  expect(await ai.analyzeDraft('# Introduction\n[1] It works in all languages.\n[2] We test it.', 2)).toEqual({
    understood: 'You claim a model.',
    points: [{ sentence: 1, kind: 'claim', advice: 'Which languages did you test?' }]
  })
  expect(requests).toHaveLength(1)
})

it('compares quotes without spaces, hyphens and ligatures, but not without numbers', () => {
  expect(ai.hasQuote('It improves e\uFB03ciency of rep-\nresentation learning by 3.5 points.', 'efficiency of representation learning by 3.5 points')).toBe(true)
  expect(ai.hasQuote('It improves efficiency of representation learning by 3.5 points.', 'efficiency of representation learning by 35 points')).toBe(false)
})

it('reads an answer that is closed once too often, without asking again', async () => {
  answer = () => ({ content: `${reply(finding()).content}}` })
  expect((await check())[0].support).toBe('strong')
  expect(requests).toHaveLength(1)
})

describe('setting up', () => {
  const settings = { ...USUAL, auto: true, model: 'test/model', backup: '', noRetention: true, dailyLimit: 50 }

  it('sends nothing until the user has saved the settings', async () => {
    await fs.rm(path.join(parent, 'data', 'settings.json'))
    answer = () => reply(finding())
    const { isSetUp, settings: suggested } = await ai.aiStatus()
    expect(isSetUp).toBe(false)
    await expect(check()).rejects.toThrow('not set up')
    await expect(ai.analyzeDraft('[1] It works.', 1)).rejects.toThrow('not set up')
    expect(requests).toHaveLength(0)
    expect((await ai.saveAiSettings(suggested)).isSetUp).toBe(true)
    await check()
    expect(requests).toHaveLength(1)
  })

  it('keeps a key that works, uses it before the one in .env, and never gives it to the window', async () => {
    expect(await ai.aiStatus()).toMatchObject({ keys: [{ service: 'openrouter', address: '', from: 'env', end: '-key' }] })
    await expect(ai.saveAiKey('openrouter', '', 'sk-or-wrong-key')).rejects.toThrow('did not accept')
    await expect(ai.saveAiKey('openrouter', '', 'my key with spaces')).rejects.toThrow('not a key')
    expect((await ai.aiStatus()).keys[0].from).toBe('env')
    const status = await ai.saveAiKey('openrouter', '', `  ${GOOD_KEY}\n`)
    expect(status).toMatchObject({ keys: [{ from: 'app', end: '1234' }] })
    expect(JSON.stringify(status)).not.toContain(GOOD_KEY)
    expect(await ai.aiAccount()).toEqual({ freeLimit: 1000, freeUsed: 3 })
    answer = () => reply(finding())
    await check()
    expect(keys.at(-1)).toBe(`Bearer ${GOOD_KEY}`)
    expect((await ai.saveAiKey('openrouter', '', '')).keys[0].from).toBe('env')
  })

  it('tests settings that are not saved, with a made-up sentence', async () => {
    await fs.rm(path.join(parent, 'data', 'settings.json'))
    answer = () => reply(finding())
    expect(await ai.testAi({ ...settings, model: 'test/plain' })).toMatchObject({ model: 'test/plain' })
    expect(requests).toHaveLength(1)
    expect(requests[0].messages[1].content).toContain('Zorb')
    expect((await ai.aiStatus()).isSetUp).toBe(false)
    answer = () => ({ content: 'Hello!' })
    await expect(ai.testAi(settings)).rejects.toThrow('could not be read')
    // A busy model that was only tried out does not pause the one in use.
    answer = () => ({ status: 429 })
    await expect(ai.testAi(settings)).rejects.toThrow('busy')
    expect((await ai.aiStatus()).pausedUntil).toBe(0)
  })

  it('names a backup, and asks only for what both models can do', async () => {
    answer = () => reply(finding())
    await check()
    expect(requests[0]).toMatchObject({ model: 'test/model', provider: { zdr: true }, response_format: {}, reasoning: {} })
    expect(requests[0]).not.toHaveProperty('models')
    await ai.saveAiSettings({ ...settings, backup: 'test/plain', noRetention: false })
    await check()
    expect(requests[1].models).toEqual(['test/model', 'test/plain'])
    for (const field of ['provider', 'response_format', 'reasoning']) expect(requests[1]).not.toHaveProperty(field)
  })

  it('lists the models that can be used, with their price', async () => {
    const models = await apiModels({ service: 'openrouter', address: '' })
    expect(models.map(({ id }) => id)).toEqual(['test/model', 'test/plain', 'test/free:free'])
    expect(models[0]).toMatchObject({ name: 'TEST/MODEL', free: false, noRetention: true })
    expect(models[0].cost).toBeCloseTo(3.9)
    expect(models[2]).toMatchObject({ free: true, cost: 0, noRetention: false })
  })
})
