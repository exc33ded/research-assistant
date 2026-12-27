import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as ai from '../src/main/ai'
import { askCli, isLimit, openCodeModels, programStatus } from '../src/main/cli'
import type { AiProgram, AiService } from '../src/shared/types'

let parent: string
let bin: string

/** Stands in for all three programs: notes how it was started, and prints what the test has prepared. */
const PROGRAM = `
const fs = require('node:fs'), path = require('node:path')
let input = ''
const args = process.argv.slice(2), at = args.indexOf('--output-schema')
// Asked for its models, it answers at once and then waits for more, as the real ones do.
const isAsked = args.includes('app-server') || args.includes('--input-format')
process.stdin.on('data', (chunk) => { input += chunk; if (isAsked) answer() }).on('end', answer)
function answer() {
  const note = { name: path.basename(__filename, '.cjs'), args, input, env: process.env, cwd: process.cwd(), schema: at < 0 ? null : fs.readFileSync(args[at + 1], 'utf8') }
  fs.appendFileSync(path.join(__dirname, 'started.jsonl'), JSON.stringify(note) + '\\n')
  const { out = '', error = '', code = 0, wait = 0 } = JSON.parse(fs.readFileSync(path.join(__dirname, 'prepared.json'), 'utf8'))
  setTimeout(() => { process.stderr.write(error); process.stdout.write(out); process.exitCode = code }, wait)
}`

const prepare = (prepared: { out?: string; error?: string; code?: number; wait?: number }) =>
  fs.writeFile(path.join(bin, 'prepared.json'), JSON.stringify(prepared))
const started = async (): Promise<any[]> =>
  (await fs.readFile(path.join(bin, 'started.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line))

async function install(name: AiProgram) {
  await fs.writeFile(path.join(bin, `${name}.cjs`), PROGRAM)
  // As npm does it.
  if (process.platform === 'win32') await fs.writeFile(path.join(bin, `${name}.cmd`), `@ECHO off\r\n"%_prog%"  "%dp0%\\${name}.cjs" %*\r\n`)
  else await fs.writeFile(path.join(bin, name), `#!/bin/sh\nexec node "${path.join(bin, name)}.cjs" "$@"\n`, { mode: 0o755 })
}

const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join('\n') + '\n'
const claudeSays = (result: object) => lines({ type: 'result', is_error: false, ...result })
const codexSays = (...items: object[]) => lines({ type: 'turn.started' }, ...items.map((item) => ({ type: 'item.completed', item })))
const openCodeSays = (text: string) => lines({ type: 'step_start', part: {} }, { type: 'text', part: { text } })

const HOSTILE = '"; & calc.exe | $(touch x) `touch y` %PATH% --dangerously-skip-permissions'
const question = { prompt: 'Review "this".\nNothing else.', content: HOSTILE, schema: { type: 'object' }, model: 'openrouter/some/model', effort: '', mostReasoning: 300 }
const ask = (program: AiProgram, timeout = 20_000) => askCli(program, question, timeout)

beforeAll(async () => {
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'ra cli '))
  bin = path.join(parent, 'bin')
  await fs.mkdir(bin)
  await Promise.all((['claude', 'codex', 'opencode'] as const).map(install))
  vi.stubEnv('PATH', [bin, path.dirname(process.execPath)].join(path.delimiter))
  // The real programs of whoever runs the tests are never used.
  vi.stubEnv('HOME', parent)
  vi.stubEnv('USERPROFILE', parent)
  vi.stubEnv('RA_DATA_DIR', path.join(parent, 'data'))
  vi.stubEnv('OPENROUTER_API_KEY', '')
  vi.stubEnv('ANTHROPIC_API_KEY', 'costs-money')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(parent, { recursive: true, force: true, maxRetries: 5 })
})

beforeEach(() => fs.rm(path.join(bin, 'started.jsonl'), { force: true }))

describe('asking', () => {
  it('asks Claude Code without tools, and not with a key that costs money', async () => {
    await prepare({ out: claudeSays({ result: 'x', structured_output: { ok: true } }) })
    expect(await ask('claude')).toBe('{"ok":true}')
    const [{ args, input, env }] = await started()
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args).toEqual(expect.arrayContaining(['--safe-mode', '--strict-mcp-config', '--no-session-persistence']))
    expect(args[args.indexOf('--system-prompt') + 1]).toBe(question.prompt)
    expect(input).toBe(HOSTILE)
    expect(args.join(' ')).not.toContain('calc.exe')
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('asks Codex, and leaves no files behind', async () => {
    await prepare({ out: codexSays({ type: 'reasoning', text: 'Hm' }, { type: 'agent_message', text: '{"ok":true}' }) })
    expect(await ask('codex')).toBe('{"ok":true}')
    const [{ args, input, schema }] = await started()
    expect(args).toEqual(expect.arrayContaining(['--ephemeral', '--ignore-user-config', 'read-only', 'features.shell_tool=false']))
    expect(JSON.parse(schema)).toEqual(question.schema)
    expect(input).toBe(HOSTILE)
    expect(await fs.readdir(path.join(parent, 'data', 'cli'))).toEqual([])
  })

  it('asks OpenCode without tools, the user’s settings or a history', async () => {
    await prepare({ out: openCodeSays('{"ok":true}') })
    expect(await ask('opencode')).toBe('{"ok":true}')
    const [{ args, input, env }] = await started()
    expect(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2)).toEqual(['--model', 'openrouter/some/model'])
    expect(input).toBe(HOSTILE)
    const { permission, agent } = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
    expect([permission, agent.reviewer.permission]).toEqual([{ '*': 'deny' }, { '*': 'deny' }])
    expect(agent.reviewer.options).toEqual({ reasoning: { max_tokens: 1000 } })
    expect(env).toMatchObject({ XDG_CONFIG_HOME: path.join(parent, 'data', 'cli'), OPENCODE_DB: ':memory:' })
  })

  it('lets OpenCode’s own free models read nothing, and stops at their limit', async () => {
    const own = { ...question, model: 'opencode/some-free' }
    await prepare({ out: openCodeSays('{"ok":true}') })
    expect(await askCli('opencode', own, 20_000)).toBe('{"ok":true}')
    const config = JSON.parse((await started())[0].env.OPENCODE_CONFIG_CONTENT)
    const locked = { '*': 'deny', read: { '*': 'deny', none: 'allow' }, external_directory: 'deny' }
    expect([config.permission, config.agent.reviewer.permission]).toEqual([locked, locked])
    await prepare({ error: 'level=ERROR error="Free usage limit reached. Free models work in OpenCode"' })
    const refused = await askCli('opencode', own, 20_000).catch((error) => error)
    expect(refused.message).toContain('free limit reached')
    expect(isLimit(refused)).toBe(true)
  })

  it('sets how much the model thinks, only when the user has chosen that', async () => {
    const start = async (program: AiProgram, effort: string) => {
      await fs.rm(path.join(bin, 'started.jsonl'), { force: true })
      await askCli(program, { ...question, effort }, 20_000).catch(() => {})
      return (await started())[0]
    }
    await prepare({})
    expect((await start('claude', 'max')).args.join(' ')).toContain('--effort max')
    expect((await start('codex', 'xhigh')).args).toContain('model_reasoning_effort=xhigh')
    const { args, env } = await start('opencode', 'low')
    expect(args.join(' ')).toContain('--variant low')
    // Not two limits at once.
    expect(env.OPENCODE_CONFIG_CONTENT).not.toContain('max_tokens')
    for (const program of ['claude', 'codex', 'opencode'] as const) {
      expect((await start(program, '')).args.join(' ')).not.toMatch(/effort|variant/)
    }
  })

  it('does not use an answer for which a tool was used', async () => {
    await prepare({ out: codexSays({ type: 'file_change' }, { type: 'agent_message', text: '{"ok":true}' }) })
    await expect(ask('codex')).rejects.toThrow('was not used')
    await prepare({ out: lines({ type: 'tool_use', part: {} }) + openCodeSays('{"ok":true}') })
    await expect(ask('opencode')).rejects.toThrow('was not used')
  })

  it.each<[AiProgram, string]>([
    ['claude', claudeSays({ is_error: true, result: 'You’ve hit your session limit · resets 3pm' })],
    ['codex', lines({ type: 'turn.failed', error: { message: 'You’ve hit your usage limit.' } })],
    ['opencode', lines({ type: 'error', error: { name: 'APIError', data: { message: 'Rate limit exceeded' } } })]
  ])('says what %s reports, and sees that it is a limit', async (program, out) => {
    await prepare({ out, code: 1 })
    const error = await ask(program).catch((e) => e)
    expect(error.message).toMatch(/reported a problem: .*limit/)
    expect(isLimit(error)).toBe(true)
  })

  it('stops a program that takes too long', async () => {
    await prepare({ wait: 15_000 })
    const start = Date.now()
    await expect(ask('claude', 1500)).rejects.toThrow('took too long')
    expect(Date.now() - start).toBeLessThan(8000)
  })

  it('takes no option for the name of a model', async () => {
    await expect(askCli('opencode', { ...question, model: '--auto' }, 1000)).rejects.toThrow('not the name of a model')
    expect(await started()).toHaveLength(0)
  })
})

describe('models', () => {
  const names = ({ models }: Awaited<ReturnType<typeof programStatus>>) => models.map(({ id, name, efforts }) => [id, name, efforts?.join(' ')])
  const claudeOffers = (...models: object[]) =>
    lines({ type: 'system' }, { type: 'control_response', response: { response: { account: { email: 'ada@example.org' }, models } } })

  it('says when a program is missing or not signed in', async () => {
    await prepare({ code: 1 })
    for (const [program, signIn] of [['claude', 'type “claude”'], ['codex', 'codex login'], ['opencode', 'opencode auth login']] as const) {
      expect(await programStatus(program)).toMatchObject({ state: 'failed', text: expect.stringContaining(signIn), models: [] })
    }
    vi.stubEnv('PATH', path.join(parent, 'data'))
    expect(await programStatus('codex')).toEqual({ state: 'missing', text: '', models: [] })
    await expect(ask('codex')).rejects.toThrow('Codex is not installed')
    vi.stubEnv('PATH', [bin, path.dirname(process.execPath)].join(path.delimiter))
  })

  it('asks Claude Code what it offers now, and passes on nothing else', async () => {
    const entry = (value: string, displayName: string, supportedEffortLevels?: string[]) => ({ value, displayName, description: 'Good', supportedEffortLevels })
    await prepare({ out: claudeOffers(entry('default', 'Default'), entry('next', 'Next 9', ['low', 'ultra']), entry('sonnet', 'Sonnet', ['low']), entry('old', 'Old')) })
    const status = await programStatus('claude')
    expect(status.state).toBe('ready')
    expect(names(status)).toEqual([['sonnet', 'Claude Sonnet', 'low'], ['next', 'Claude Next 9', 'low ultra'], ['old', 'Claude Old', '']])
    expect(JSON.stringify(status)).not.toContain('ada@')
    // Kept for a while, unless the user looks again.
    await prepare({ out: claudeOffers(entry('newer', 'Newer')) })
    expect((await programStatus('claude', false)).models).toHaveLength(3)
    expect((await programStatus('claude', true)).models).toHaveLength(1)
  })

  it('asks Codex too, and says when it is too old for the list of today', async () => {
    const entry = (id: string, isDefault: boolean) => ({
      id, model: id, displayName: id.toUpperCase(), description: '', isDefault, defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }]
    })
    const out = lines({ id: 1, result: {} }, { method: 'status' }, { id: 2, result: { data: [entry('a', false), entry('b', true)] } })
    await prepare({ out })
    const status = await programStatus('codex')
    expect(names(status)).toEqual([['b', 'B', 'low medium'], ['a', 'A', 'low medium']])
    expect([status.text, status.models[0].defaultEffort]).toEqual(['', 'medium'])
    await prepare({ out, error: 'ERROR codex_models_manager: failed to refresh available models: unknown variant' })
    expect(await programStatus('codex')).toMatchObject({ state: 'ready', text: expect.stringContaining('Update it') })
  })

  it('shows the last list of OpenCode at once, and gets the one of today for the next time', async () => {
    const entry = `a/b\n${JSON.stringify({ name: 'B', cost: { input: 1 } }, null, 2)}\n`
    await prepare({ out: entry })
    expect(names(await programStatus('opencode', false))).toEqual([['a/b', 'B', '']])
    await vi.waitFor(async () => expect((await started()).map(({ args }) => args.includes('--refresh'))).toEqual([false, true]), 5000)
    await programStatus('opencode', true)
    expect((await started()).at(-1).args).toContain('--refresh')
  })

  it('reads the list of OpenCode, with the service of each', () => {
    const entry = (id: string, input: number) =>
      `${id}\r\n${JSON.stringify({ name: id.toUpperCase(), cost: { input, output: input }, capabilities: { output: { text: true } }, variants: { max: {}, low: {} } }, null, 2)}\r\n`
    const found = openCodeModels(entry('opencode/own-free', 0) + entry('openrouter/a/b:free', 0) + entry('deepseek/chat', 1) + entry('moonshotai/k', 1) + entry('new-one/x', 1))
    expect(found.map(({ provider, free, cost }) => [provider, free, cost])).toEqual([
      ['OpenCode', true, 0], ['OpenRouter', true, 0], ['DeepSeek', false, 3.9], ['Kimi (Moonshot)', false, 3.9], ['new-one', false, 3.9]
    ])
    expect(found[1].efforts).toEqual(['low', 'max'])
  })
})

describe('in the app', () => {
  const settings = {
    service: 'claude' as AiService, address: '', model: 'haiku', modelName: '', effort: 'high', adviceEffort: '', auto: true, backup: '', noRetention: false,
    dailyLimit: 2
  }
  const finding = { id: 1, unclear: '', needsCitation: true, reason: 'Known', mentions: '', support: 'none', passage: 0, quote: '' }

  it('works without a key, counts the requests, and pauses at a limit', async () => {
    expect(await ai.saveAiSettings(settings)).toMatchObject({ keys: [], isReady: true })
    expect(await ai.saveAiSettings({ ...settings, service: 'openrouter' })).toMatchObject({ isReady: false })
    await ai.saveAiSettings(settings)
    await prepare({ out: claudeSays({ structured_output: { sentences: [finding] } }) })
    expect(await ai.testAi(settings)).toMatchObject({ model: 'haiku' })
    expect((await started()).at(-1).args.join(' ')).toContain('--effort high')
    await prepare({ out: claudeSays({ is_error: true, result: 'You’ve hit your weekly limit' }) })
    await expect(ai.analyzeDraft('[1] It works.', 1)).rejects.toThrow('weekly limit')
    expect(await ai.aiStatus()).toMatchObject({ usedToday: 2, pausedUntil: expect.any(Number) })
    expect((await ai.aiStatus()).pausedUntil).toBeGreaterThan(Date.now())
    await expect(ai.testAi(settings)).rejects.toThrow('today’s 2 AI requests')
  })

  it('takes settings from before there was a choice for OpenRouter', async () => {
    const { service: _, address: _a, modelName: _n, effort: _e, adviceEffort: _d, ...old } = settings
    await fs.writeFile(path.join(parent, 'data', 'settings.json'), JSON.stringify(old))
    expect(await ai.aiStatus()).toMatchObject({ isSetUp: true, settings: { service: 'openrouter', model: 'haiku' } })
    expect(ai.isSettings({ ...settings, service: 'calc.exe' })).toBe(false)
  })
})
