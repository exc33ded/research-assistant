import * as fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import * as ai from '../src/main/ai'
import { apiModels } from '../src/main/services'
import { API_SERVICES, cleanAddress } from '../src/shared/services'
import type { AiSettings } from '../src/shared/types'

/** Stands in for a service such as DeepSeek, and for the public catalog of models. */
let address: string
let parent: string
let settings: AiSettings
let refuse: ((body: any) => { status: number; message: string } | undefined) | undefined
const GOOD = 'good-key-1234'
const requests: { url: string; key: string; body: any }[] = []
const sentence = { id: 1, unclear: '', needsCitation: true, reason: 'Known', mentions: '', support: 'none', passage: 0, quote: '' }

const server = http.createServer(async (req, res) => {
  let body: any = ''
  for await (const chunk of req) body += chunk
  body = body && JSON.parse(body)
  const key = (req.headers.authorization ?? '').replace('Bearer ', '')
  requests.push({ url: req.url!, key, body })
  const send = (status: number, json: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json))
  const fail = (status: number, message: string) => send(status, { error: { message } })
  if (req.url === '/catalog') {
    const effort = { reasoning: true, reasoning_options: [{ type: 'toggle' }, { type: 'effort', values: ['max', 'low', 'high'] }] }
    return send(200, {
      stand: {
        api: `${address}/`,
        models: {
          thinker: { name: 'Thinker', ...effort, structured_output: true, cost: { input: 1, output: 2 }, modalities: { output: ['text'] } },
          plain: { name: 'Plain', reasoning: false, modalities: { output: ['text'] } },
          painter: { name: 'Painter', modalities: { output: ['image'] } },
          retired: { name: 'Retired', modalities: { output: ['text'] } }
        }
      }
    })
  }
  if (![GOOD, 'none'].includes(key)) return fail(401, 'Authentication Fails')
  if (req.url === '/v1/models') return send(200, { data: ['thinker', 'plain', 'painter', 'brand-new', 'text-embedding-9'].map((id) => ({ id })) })
  const refusal = refuse?.(body) ?? (['thinker', 'plain', 'brand-new'].includes(body.model) ? undefined : { status: 400, message: 'Model Not Exist' })
  if (refusal) return fail(refusal.status, refusal.message)
  send(200, { choices: [{ message: { content: `<think>{"a": 1} Hm.</think>${JSON.stringify({ sentences: [sentence] })}` } }] })
})
const asked = () => requests.filter(({ url }) => url === '/v1/chat/completions').map(({ body }) => body)

beforeAll(async () => {
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'ra-services-'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  address = `${origin}/v1`
  vi.stubEnv('RA_DATA_DIR', parent)
  vi.stubEnv('AI_CATALOG_URL', `${origin}/catalog`)
  vi.stubEnv('OPENROUTER_API_KEY', '')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  server.close()
  await fs.rm(parent, { recursive: true, force: true, maxRetries: 5 })
})

beforeEach(async () => {
  refuse = undefined
  settings = {
    service: 'other', address, model: 'thinker', modelName: 'Thinker', effort: '', adviceEffort: '', auto: true, backup: '', noRetention: false, dailyLimit: 50
  }
  await ai.saveAiKey('other', address, GOOD)
  await fs.rm(path.join(parent, 'usage.json'), { force: true })
  requests.length = 0
})

it('keeps a key for its own address only, and never shows it to the window', async () => {
  await ai.saveAiKey('other', address, '')
  await expect(ai.saveAiKey('other', address, 'wrong-key')).rejects.toThrow('did not accept this key')
  expect((await ai.aiStatus()).keys).toEqual([])
  const status = await ai.saveAiKey('other', `${address}/chat/completions/`, ` ${GOOD} `)
  expect(status.keys).toEqual([{ service: 'other', address, from: 'app', end: '1234' }])
  expect(JSON.stringify(status)).not.toContain(GOOD)
  requests.length = 0
  const elsewhere = address.replace('127.0.0.1', 'localhost')
  await apiModels({ service: 'other', address: elsewhere }).catch(() => {})
  await ai.testAi({ ...settings, address: elsewhere }).catch(() => {})
  expect(requests.length).toBeGreaterThan(1)
  expect(requests.map(({ key }) => key)).not.toContain(GOOD)
})

it.each([
  ['https://api.example.com/v1/', 'https://api.example.com/v1'], ['https://a.com/v1/chat/completions', 'https://a.com/v1'],
  ['http://localhost:11434/v1', 'http://localhost:11434/v1'], ['http://api.example.com/v1', null], ['http://localhost.evil.com/v1', null],
  ['https://name:secret@a.com/v1', null], ['file:///C:/keys', null], ['deepseek', null]
])('takes only an address to which a key can be sent safely: %s', (value, expected) => expect(cleanAddress(value)).toBe(expected))

it('lists what the service offers now, new models included, with the levels of each', async () => {
  const models = await apiModels({ service: 'other', address: address })
  expect(models.map(({ id, efforts }) => [id, efforts])).toEqual([['thinker', ['low', 'high', 'max']], ['plain', []], ['brand-new', undefined]])
  expect(models[0]).toMatchObject({ name: 'Thinker', cost: 4.6 })
  expect(models[2].note).toContain('New')
})

it('sends the levels for checks and for advice, and the format only to models that know it', async () => {
  await ai.saveAiSettings({ ...settings, effort: 'low', adviceEffort: 'max' })
  await ai.testAi({ ...settings, effort: 'low' })
  await ai.analyzeDraft('[1] It works.', 1).catch(() => {})
  await ai.testAi({ ...settings, model: 'plain' })
  const [check, advice] = asked()
  expect(check).toMatchObject({ reasoning_effort: 'low', response_format: { type: 'json_schema' } })
  expect(check.messages[0].content).toContain('JSON schema')
  expect(advice.reasoning_effort).toBe('max')
  expect(asked().at(-1)).not.toHaveProperty('reasoning_effort')
  expect(asked().at(-1)).not.toHaveProperty('response_format')
})

it('goes on without the format when the service does not know it after all, and remembers that', async () => {
  refuse = ({ response_format }) => response_format && { status: 400, message: 'This response_format type is unavailable now' }
  await ai.testAi(settings)
  await ai.testAi(settings)
  expect(asked().map((body) => 'response_format' in body)).toEqual([true, false, false])
  expect((await ai.aiStatus()).usedToday).toBe(3)
})

it('says whether the key, the model or the level is the problem', async () => {
  await expect(ai.testAi({ ...settings, model: 'gone' })).rejects.toThrow('does not offer the model “gone” with your key')
  refuse = () => ({ status: 400, message: 'reasoning_effort must be one of low, high' })
  await expect(ai.testAi({ ...settings, effort: 'ultra' })).rejects.toThrow('Choose another level')
  refuse = () => ({ status: 401, message: 'no' })
  await expect(ai.testAi(settings)).rejects.toThrow('did not accept your key')
})

it('uses any model in Ollama without a key, and holds it to the format', async () => {
  API_SERVICES.ollama.address = address
  await ai.saveAiKey('other', address, '')
  const ollama: AiSettings = { ...settings, service: 'ollama', address: '', model: ' brand-new ' }
  expect(await ai.saveAiSettings(ollama)).toMatchObject({ isReady: true, settings: { model: 'brand-new' } })
  await ai.testAi({ ...ollama, model: 'brand-new' })
  expect(asked()[0]).toMatchObject({ model: 'brand-new', response_format: { type: 'json_schema' } })
  refuse = () => ({ status: 404, message: 'model "mine" not found' })
  await expect(ai.testAi({ ...ollama, model: 'mine' })).rejects.toThrow('Ollama does not have the model “mine”')
  API_SERVICES.ollama.address = 'http://127.0.0.1:9/v1'
  await expect(ai.testAi(ollama)).rejects.toThrow('Start it')
})

it('remembers one choice for each service, to switch between', async () => {
  await fs.rm(path.join(parent, 'settings.json'), { force: true })
  expect(await ai.aiStatus()).toMatchObject({ isSetUp: false, isReady: false, choices: [] })
  await ai.saveAiSettings(settings)
  await ai.saveAiSettings({ ...settings, model: 'plain' })
  const { choices, isReady, settings: now } = await ai.saveAiSettings({ ...settings, service: 'claude', address: '', model: 'sonnet' })
  expect(choices.map(({ service, model }) => [service, model])).toEqual([['claude', 'sonnet'], ['other', 'plain']])
  expect([isReady, now.service]).toEqual([true, 'claude'])
  expect(await ai.saveAiSettings({ ...now, service: 'deepseek', model: 'x' })).toMatchObject({ isReady: false })
})
