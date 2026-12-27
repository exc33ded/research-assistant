import { spawn } from 'node:child_process'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { API_SERVICES, PROGRAMS } from '../shared/services.ts'
import type { AiModel, AiProgram, AiProgramStatus } from '../shared/types.ts'
import { dataFile } from './data.ts'
import { costOf, inOrder } from './services.ts'

export interface CliQuestion {
  prompt: string
  /** Holds text from PDFs, so it only ever goes in as text to read, and the programs get no tools. */
  content: string
  schema: Record<string, unknown>
  model: string
  /** In the words of the program. Empty for the usual. */
  effort: string
  /** Only used where the program has no better way to keep a model from thinking for minutes. */
  mostReasoning: number
}

interface Result {
  code: number | null
  out: string
  error: string
}

const isFile = (file: string) => fs.stat(file).then((found) => found.isFile(), () => false)

/** What to start, and what comes before its arguments. Null when the program is not installed. */
async function find(program: AiProgram): Promise<string[] | null> {
  const isWindows = process.platform === 'win32'
  // An app that is not started from a terminal may not have the last one in its PATH.
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin')]
  for (const dir of dirs.filter((dir) => path.isAbsolute(dir))) {
    const file = path.join(dir, program)
    if (await isFile(isWindows ? `${file}.exe` : file)) return [isWindows ? `${file}.exe` : file]
    if (!isWindows) continue
    // npm adds a .cmd file, which needs a shell. What it starts does not.
    const script = await fs.readFile(`${file}.cmd`, 'utf8').catch(() => '')
    const target = /"%(?:~dp0|dp0%)\\([^"]+)"\s+%\*/.exec(script)?.[1]
    if (target) return [...(/\.[cm]?js$/.test(target) ? ['node'] : []), path.join(dir, target)]
  }
  return null
}

/** Keys that would be used, and paid for, instead of the user's plan. The first is this app's own. */
const NOT_PASSED_ON = ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']

/** With `answer`, the program is stopped as soon as it has printed that. Left alone, it would wait for more questions. */
async function run(
  program: AiProgram, args: string[], timeout: number, input = '', extra: NodeJS.ProcessEnv = {}, answer?: RegExp
): Promise<Result> {
  const found = await find(program)
  if (!found) throw new Error(`${PROGRAMS[program].name} is not installed on this computer.`)
  const [file, ...first] = found
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', ...extra }
  for (const name of NOT_PASSED_ON) delete env[name]
  // An empty folder, so that no project's instructions or settings are picked up.
  const cwd = dataFile('cli')
  await fs.mkdir(cwd, { recursive: true })
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...first, ...args], { cwd, env, windowsHide: true })
    const stop = () => {
      // On Windows, stopping a program leaves what it has started running.
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill())
      else child.kill()
    }
    let isLate = false
    const timer = setTimeout(() => {
      isLate = true
      stop()
    }, timeout)
    const out: Buffer[] = []
    const error: Buffer[] = []
    const result = (code: number | null) => ({ code, out: Buffer.concat(out).toString(), error: Buffer.concat(error).toString() })
    child.stdout.on('data', (chunk) => {
      out.push(chunk)
      if (!answer?.test(result(0).out)) return
      clearTimeout(timer)
      resolve(result(0))
      stop()
    })
    child.stderr.on('data', (chunk) => {
      error.push(chunk)
      // OpenCode would go on trying without end.
      if (program !== 'opencode' || !/Free usage (limit reached|exceeded)/.test(result(0).error)) return
      clearTimeout(timer)
      reject(new Error('OpenCode’s free limit reached. Try again later, or choose another model.'))
      stop()
    })
    // It may stop before it has read everything. How it ended says more.
    child.stdin.on('error', () => {})
    if (answer) child.stdin.write(input)
    else child.stdin.end(input)
    child.on('error', () => {
      clearTimeout(timer)
      reject(new Error(`${PROGRAMS[program].name} could not be started.`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (isLate) reject(new Error(`${PROGRAMS[program].name} took too long to answer.`))
      else resolve(result(code))
    })
  })
}

/** One JSON object on each line, among other lines. */
const events = (out: string): any[] =>
  out.split('\n').flatMap((line) => {
    try {
      return line.startsWith('{') ? [JSON.parse(line)] : []
    } catch {
      return []
    }
  })

function problem(program: AiProgram, told: unknown): Error {
  const text = typeof told === 'string' ? told.trim().replace(/\s+/g, ' ').slice(0, 300) : ''
  return new Error(`${PROGRAMS[program].name} reported a problem${text ? `: ${text}` : '.'}`)
}

// ---- Asking ----

/** For models that cannot be held to a format. */
export const inJson = (prompt: string, schema: object) =>
  `${prompt}\n\nReply with one JSON object and nothing else. It must fit this JSON schema: ${JSON.stringify(schema)}`

const DID_MORE = 'it tried to do more than answer, so the answer was not used.'

const ASK: Record<AiProgram, (question: CliQuestion, timeout: number) => Promise<string>> = {
  async claude({ prompt, content, schema, model, effort }, timeout) {
    // Safe mode leaves out the user's own instructions, hooks and plugins. The next two leave out every tool.
    const args = [
      '-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
      '--output-format', 'json', ...(effort ? ['--effort', effort] : []), '--model', model, '--system-prompt', prompt, '--json-schema', JSON.stringify(schema)
    ]
    const { out, error } = await run('claude', args, timeout, content)
    const result = events(out).find(({ type }) => type === 'result')
    if (!result || result.is_error) throw problem('claude', result?.result || result?.subtype || error)
    return result.structured_output ? JSON.stringify(result.structured_output) : (result.result ?? '')
  },

  async codex({ prompt, content, schema, model, effort }, timeout) {
    await fs.mkdir(dataFile('cli'), { recursive: true })
    const dir = await fs.mkdtemp(path.join(dataFile('cli'), 'codex-'))
    try {
      await fs.writeFile(path.join(dir, 'prompt.txt'), prompt)
      await fs.writeFile(path.join(dir, 'schema.json'), JSON.stringify(schema))
      const settings = [
        `model_instructions_file=${path.join(dir, 'prompt.txt')}`, ...(effort ? [`model_reasoning_effort=${effort}`] : []), 'approval_policy=never', 'web_search=disabled',
        'project_doc_max_bytes=0', 'skills.include_instructions=false',
        ...['shell_tool', 'multi_agent', 'apps', 'plugins', 'hooks'].map((feature) => `features.${feature}=false`)
      ]
      const args = [
        'exec', '-', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only',
      // Settings from before there was a list of models say “default”.
      ...(model === 'default' ? [] : ['-m', model]),
        '--output-schema', path.join(dir, 'schema.json'), ...settings.flatMap((setting) => ['-c', setting])
      ]
      const { out, error } = await run('codex', args, timeout, content)
      const all = events(out)
      const failed = all.find(({ type }) => type === 'turn.failed')
      if (failed) throw problem('codex', failed.error?.message)
      const items = all.flatMap(({ type, item }) => (type === 'item.completed' ? [item] : []))
      // Codex cannot be started without any tools. An answer that needed one is not to be trusted.
      if (items.some(({ type }) => !['agent_message', 'reasoning', 'error'].includes(type))) {
        throw problem('codex', DID_MORE)
      }
      const answer = items.findLast(({ type }) => type === 'agent_message')
      if (!answer) throw problem('codex', all.find(({ type }) => type === 'error')?.message ?? error)
      return answer.text
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  },

  async opencode({ prompt, content, schema, model, effort, mostReasoning }, timeout) {
    // OpenCode's own free models only answer when its read tool is on. No file is allowed, and an answer that tried is thrown away.
    const permission = isOwn(model) ? { '*': 'deny', read: { '*': 'deny', none: 'allow' }, external_directory: 'deny' } : { '*': 'deny' }
    const config = {
      share: 'disabled',
      permission,
      agent: {
        reviewer: {
          mode: 'primary',
          permission,
          ...(!effort && model.startsWith('openrouter/') && { options: { reasoning: { max_tokens: Math.max(mostReasoning, LEAST_REASONING) } } }),
          prompt: inJson(prompt, schema)
        }
      }
    }
    const args = ['run', '--pure', '--format', 'json', '--agent', 'reviewer', '--model', model, ...(effort ? ['--variant', effort] : []), '--title', 'Research Assistant', ...(isOwn(model) ? ['--print-logs'] : [])]
    const { out, error } = await run('opencode', args, timeout, content, { ...openCodeEnv(), OPENCODE_CONFIG_CONTENT: JSON.stringify(config) })
    const all = events(out)
    const failed = all.find(({ type }) => type === 'error')?.error
    if (failed) throw problem('opencode', failed.data?.message ?? failed.name)
    if (all.some(({ type }) => type === 'tool_use')) throw problem('opencode', DID_MORE)
    const answer = all.flatMap(({ type, part }) => (type === 'text' ? [part.text] : [])).join('')
    if (!answer) throw problem('opencode', error)
    return answer
  }
}

/**
 * Without a limit, the free model thought for over a minute about two sentences. With 300 it missed 10 of 16 papers that
 * were only named, with 1,000 it missed 3. See docs/technical/backend/ai.md.
 */
const LEAST_REASONING = 1000

/** From OpenCode itself, and not from a service that was added to it. */
const isOwn = (model: string) => model.startsWith('opencode/')

/** OpenCode with its sign-ins, but without the user's own settings, plugins and history. */
const openCodeEnv = () => ({
  XDG_CONFIG_HOME: dataFile('cli'),
  OPENCODE_CONFIG: undefined,
  OPENCODE_CONFIG_DIR: undefined,
  OPENCODE_DB: ':memory:',
  OPENCODE_DISABLE_AUTOUPDATE: '1',
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
  OPENCODE_DISABLE_PROJECT_CONFIG: '1'
})

export async function askCli(program: AiProgram, question: CliQuestion, timeout: number): Promise<string> {
  // It becomes an argument, and must not be taken for an option.
  if (!/^\w[\w.:/@+-]*$/.test(question.model)) throw new Error('This is not the name of a model.')
  return ASK[program](question, timeout)
}

/** Whether to wait before asking again. */
export const isLimit = (error: unknown) =>
  error instanceof Error && /\b(429|529)\b|(usage|session|weekly|rate|hour) limit|limit reached|too many requests|overloaded|quota/i.test(error.message)

// ---- Models ----

const LOOK_MS = 30_000
/** New models show up without starting the app again. */
const KEEP_MS = 10 * 60_000

const model = (id: string, name: string, efforts: string[], note: string, defaultEffort?: string): AiModel => ({
  id, name, note, free: false, cost: 0, noRetention: false, structured: true, reasoning: efforts.length > 0, efforts, defaultEffort
})

const send = (...messages: object[]) => messages.map((message) => JSON.stringify(message) + '\n').join('')

/** What each program offers now. None of these questions reaches a model, so they cost nothing. The first is the one to suggest. */
const LIST: Record<AiProgram, (again: boolean) => Promise<{ models: AiModel[]; text?: string }>> = {
  async claude() {
    const { out } = await run(
      'claude',
      ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence'],
      LOOK_MS, send({ type: 'control_request', request_id: '1', request: { subtype: 'initialize' } }), {}, /"models":\[.*\n/
    )
    // The answer also says who the user is, so nothing else of it is used.
    const found: any[] = events(out).find(({ type }) => type === 'control_response')?.response?.response?.models ?? []
    const models = found
      // The same as one of the others.
      .filter(({ value }) => value !== 'default')
      .map(({ value, displayName, description, supportedEffortLevels }) => model(value, `Claude ${displayName}`, supportedEffortLevels ?? [], description))
    // It does well in checks, and uses less of the plan than Opus.
    return { models: models.sort((a, b) => Number(b.id === 'sonnet') - Number(a.id === 'sonnet')) }
  },

  async codex() {
    const { out, error } = await run(
      'codex', ['app-server'], LOOK_MS,
      send(
        { id: 1, method: 'initialize', params: { clientInfo: { name: 'research_assistant', title: null, version: '1' }, capabilities: null } },
        { method: 'initialized' },
        { id: 2, method: 'model/list', params: { limit: 100 } }
      ),
      { RUST_LOG: 'codex_models_manager=error' }, /"id":2,.*\n/
    )
    const found: any[] = events(out).find(({ id }) => id === 2)?.result?.data ?? []
    return {
      models: found
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
        .map(({ model: id, displayName, description, supportedReasoningEfforts, defaultReasoningEffort }) =>
          model(id, displayName, supportedReasoningEfforts.map((level: any) => level.reasoningEffort), description, defaultReasoningEffort)
        ),
      // It then falls back on the models it was made with, which OpenAI may no longer offer.
      ...(/failed to refresh available models/.test(error) && { text: 'This version of Codex cannot read today’s list of models. Update it to see them.' })
    }
  },

  async opencode(again) {
    const list = async (...more: string[]) =>
      openCodeModels((await run('opencode', ['models', '--verbose', ...more], 2 * LOOK_MS, '', openCodeEnv())).out)
    if (again) return { models: await list('--refresh') }
    const models = await list()
    // OpenCode answers from its last list. Getting today's takes several times as long, so what is new shows the next time.
    void list('--refresh').then((models) => models.length && keep('opencode', { state: 'ready', text: '', models }), () => {})
    return { models }
  }
}

const kept = new Map<AiProgram, { until: number; status: AiProgramStatus }>()
const keep = (program: AiProgram, status: AiProgramStatus) => kept.set(program, { until: Date.now() + KEEP_MS, status })

/** Whether it is installed and signed in, and what it offers. */
export async function programStatus(program: AiProgram, again = true): Promise<AiProgramStatus> {
  const last = kept.get(program)
  if (!again && last && last.until > Date.now()) return last.status
  kept.delete(program)
  if (!(await find(program))) return { state: 'missing', text: '', models: [] }
  try {
    const { name, signIn } = PROGRAMS[program]
    // The lists of the first two do not need a sign-in, so they do not prove one. Not at the same time: both may renew it.
    const isSignedIn = program === 'opencode' || (await run(program, program === 'claude' ? ['auth', 'status'] : ['login', 'status'], LOOK_MS)).code === 0
    const { models, text = '' } = isSignedIn ? await LIST[program](again) : { models: [] }
    if (!isSignedIn || (program === 'opencode' && !models.length)) throw new Error(`Installed, but not signed in. ${signIn}`)
    if (!models.length) throw new Error(`${name} did not say which models it offers. Update it, then check again.`)
    const status: AiProgramStatus = { state: 'ready', text, models }
    keep(program, status)
    return status
  } catch (error) {
    return { state: 'failed', text: (error as Error).message, models: [] }
  }
}

/** The name of a service inside OpenCode, which has its own short names for them. */
const providerName = (id: string) =>
  id === 'opencode' ? 'OpenCode' : (Object.entries(API_SERVICES).find(([key, { catalog }]) => key === id || catalog === id)?.[1].name ?? id)

/** Each is its name on a line, and then its details as JSON. */
export function openCodeModels(out: string): AiModel[] {
  return out.split(/\r?\n(?=[\w-]+\/\S+\r?\n\{)/).flatMap((part) => {
    try {
      const start = part.indexOf('{')
      const id = part.slice(0, start).trim()
      const { name, cost, capabilities, variants } = JSON.parse(part.slice(start))
      const isFree = !cost?.input && !cost?.output
      if (capabilities?.output?.text === false) return []
      const free = id.endsWith(':free') || (isFree && isOwn(id))
      return [
        {
          id,
          name: name ?? id,
          provider: providerName(id.split('/')[0]),
          free,
          // For a million tokens.
          cost: costOf(cost?.input, cost?.output) / 1e6,
          ...(isFree && !free && { note: 'OpenCode lists no price' }),
          noRetention: false,
          structured: true,
          reasoning: !!capabilities?.reasoning,
          efforts: inOrder(Object.keys(variants ?? {}))
        }
      ]
    } catch {
      return []
    }
  })
}
