import { API_SERVICES, cleanAddress, isProgram, serviceName } from '../shared/services.ts'
import type { AiAccount, AiChoice, AiKey, AiModel } from '../shared/types.ts'
import { readKeys, saveKeys } from './keys.ts'

/** What a request to a service needs. Programs on this computer are in cli.ts. */

const LOOK_MS = 15_000
/** New models show up without starting the app again. */
const KEEP_MS = 10 * 60_000

export type Place = Pick<AiChoice, 'service' | 'address'>

export function addressOf({ service, address }: Place): string {
  if (isProgram(service)) return ''
  if (service === 'openrouter' && process.env.AI_BASE_URL) return process.env.AI_BASE_URL
  const found = service === 'other' ? cleanAddress(address) : API_SERVICES[service].address
  if (!found) throw new Error('This address cannot be used. It has to start with https://, or with http://localhost for a program on this computer.')
  return found
}

// ---- Keys ----

/** A key belongs to an address, so that it is never sent to another one. The one added in the app comes before the one in the .env file. */
export async function readKey(place: Place): Promise<{ key: string; from: AiKey['from'] }> {
  const { key, services } = await readKeys()
  if (place.service !== 'openrouter') return { key: services?.[addressOf(place)] ?? '', from: 'app' }
  return key ? { key, from: 'app' } : { key: process.env.OPENROUTER_API_KEY ?? '', from: 'env' }
}

/** The window never gets the keys themselves. */
export async function listKeys(): Promise<AiKey[]> {
  const { services = {} } = await readKeys()
  const known = Object.entries(API_SERVICES)
  const openRouter = await readKey({ service: 'openrouter', address: '' })
  return [
    ...(openRouter.key ? [{ service: 'openrouter' as const, address: '', from: openRouter.from, end: openRouter.key.slice(-4) }] : []),
    ...Object.entries(services).map(([address, key]) => {
      const service = (known.find(([, one]) => one.address === address)?.[0] ?? 'other') as AiKey['service']
      return { service, address: service === 'other' ? address : '', from: 'app' as const, end: key.slice(-4) }
    })
  ]
}

export async function openRouterAccount(key: string): Promise<AiAccount> {
  const response = await fetch(`${addressOf({ service: 'openrouter', address: '' })}/key`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(LOOK_MS)
  }).catch(() => {
    throw new Error('OpenRouter could not be reached. Check your internet connection and try again.')
  })
  if (response.status === 401 || response.status === 403) {
    throw new Error('OpenRouter did not accept this key. Copy it again, or make a new one.')
  }
  if (!response.ok) throw new Error(`OpenRouter could not check the key (error ${response.status}). Try again later.`)
  const free = (await response.json()).data?.free_model_daily_requests
  return { freeLimit: free?.limit ?? 50, freeUsed: free?.used ?? 0 }
}

/** Asks for a model that does not exist, which costs nothing. A wrong key is refused before that is noticed. */
async function checkKey(place: Place, key: string): Promise<void> {
  const name = serviceName(place)
  const probe = isProgram(place.service) ? undefined : API_SERVICES[place.service].probe
  const response = await fetch(`${addressOf(place)}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: probe ?? 'no-such-model', messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 }),
    redirect: 'error',
    signal: AbortSignal.timeout(LOOK_MS)
  }).catch(() => {
    throw new Error(`${name} could not be reached. Check the address and your internet connection.`)
  })
  const isRefused = [401, 403].includes(response.status) || (response.status === 400 && /api.?key/i.test(await response.text()))
  if (isRefused) throw new Error(`${name} did not accept this key. Copy it again, or make a new one.`)
}

/** An empty key removes the saved one. */
export async function saveKey(place: Place, value: string): Promise<void> {
  const key = value.trim()
  if (key) {
    if (!/^[\x21-\x7e]{4,1000}$/.test(key)) throw new Error('This is not a key. A key has no spaces.')
    await (place.service === 'openrouter' ? openRouterAccount(key) : checkKey(place, key))
  }
  lists.clear()
  if (place.service === 'openrouter') return saveKeys({ key })
  const { [addressOf(place)]: _, ...others } = (await readKeys()).services ?? {}
  await saveKeys({ services: key ? { ...others, [addressOf(place)]: key } : others })
}

// ---- Models ----

const lists = new Map<string, { until: number; models: Promise<AiModel[]> }>()

/** What the service offers now. */
export async function apiModels(place: Place): Promise<AiModel[]> {
  const address = addressOf(place)
  const kept = lists.get(address)
  if (kept && kept.until > Date.now()) return kept.models
  const models = place.service === 'openrouter' ? openRouterModels(address) : serviceModels(place, address)
  lists.set(address, { until: Date.now() + KEEP_MS, models })
  models.catch(() => lists.delete(address))
  return models
}

async function load(url: string, key = ''): Promise<any> {
  const response = await fetch(url, { headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(LOOK_MS) })
  if (!response.ok) throw new Error('The list of models could not be loaded.')
  return response.json()
}

/** Dollars for 1,000 checks. One is about 3,200 tokens to read and 700 to write. See docs/technical/backend/ai.md. */
export const costOf = (read = 0, write = 0) => 1000 * (3200 * read + 700 * write)

interface OpenRouterModel {
  id: string
  name?: string
  pricing?: { prompt: string; completion: string }
  architecture?: { output_modalities?: string[] }
  supported_parameters?: string[]
  reasoning?: { supported_efforts?: string[]; default_effort?: string } | null
}

async function openRouterModels(address: string): Promise<AiModel[]> {
  const [all, noRetention] = await Promise.all([load(`${address}/models`), load(`${address}/endpoints/zdr`)])
  const keepsNothing = new Set(noRetention.data.map((endpoint: { model_id: string }) => endpoint.model_id))
  return (all.data as OpenRouterModel[]).flatMap(({ id, name, pricing, architecture, supported_parameters, reasoning }) => {
    const cost = costOf(Number(pricing?.prompt ?? 0), Number(pricing?.completion ?? 0))
    // Batch models answer hours later. A negative price means that it is not known beforehand.
    if (id.endsWith(':batch') || !(architecture?.output_modalities ?? ['text']).includes('text') || cost < 0) return []
    const canReason = !!supported_parameters?.includes('reasoning')
    return [
      {
        id,
        name: name ?? id,
        free: id.endsWith(':free'),
        cost,
        noRetention: keepsNothing.has(id),
        structured: !!supported_parameters?.includes('structured_outputs'),
        reasoning: canReason,
        // Without levels of its own, a model is held to a number of tokens. See `BUDGETS` in ai.ts.
        efforts: canReason ? inOrder(reasoning?.supported_efforts ?? ['low', 'medium', 'high']) : [],
        defaultEffort: canReason && !reasoning?.supported_efforts ? 'low' : undefined
      }
    ]
  })
}

const ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

/** Levels that are not known yet come last. */
export const inOrder = (efforts: string[]) =>
  [...efforts].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99))

interface CatalogModel {
  name?: string
  cost?: { input?: number; output?: number }
  modalities?: { output?: string[] }
  reasoning?: boolean
  reasoning_options?: { type: string; values?: string[] }[]
  structured_output?: boolean
}

let catalog: { until: number; services: Promise<Record<string, { api?: string; models: Record<string, CatalogModel> }>> } | undefined

/** A public list of what models can do and cost, which services do not say themselves. It is not told who asks, or for what. */
async function catalogModels({ service }: Place, address: string): Promise<Record<string, CatalogModel>> {
  if (!catalog || catalog.until < Date.now()) {
    catalog = { until: Date.now() + 6 * KEEP_MS, services: load(process.env.AI_CATALOG_URL ?? 'https://models.dev/api.json') }
    catalog.services.catch(() => (catalog = undefined))
  }
  const services = await catalog.services
  const id = isProgram(service) ? undefined : API_SERVICES[service].catalog
  const found = id ? services[id] : Object.values(services).find(({ api }) => api && cleanAddress(api) === address)
  return found?.models ?? {}
}

/** By their names, for models that the catalog does not have yet. */
const NOT_FOR_TEXT = /embed|whisper|tts|image|audio|moderation|dall-e|rerank|guard|realtime|transcri|vision-exp|video|voice|speech|sora/i

async function serviceModels(place: Place, address: string): Promise<AiModel[]> {
  const { key } = await readKey(place)
  const [offered, known] = await Promise.all([
    load(`${address}/models`, key).then(
      ({ data }) => (data as { id: string }[]).map(({ id }) => id),
      () => null
    ),
    catalogModels(place, address).catch(() => ({}) as Record<string, CatalogModel>)
  ])
  // Without a key, most services do not say what they offer.
  const ids = offered ?? Object.keys(known)
  if (!ids.length) throw new Error('The list of models could not be loaded.')
  return ids.flatMap((id) => {
    const model = known[id]
    if (model ? !(model.modalities?.output ?? ['text']).includes('text') : NOT_FOR_TEXT.test(id)) return []
    const { input, output } = model?.cost ?? {}
    return [
      {
        id,
        name: model?.name ?? id,
        free: false,
        // For a million tokens.
        cost: costOf(input, output) / 1e6,
        ...(!input && !output && { note: model ? 'No price listed' : 'New: its price and levels are not known yet' }),
        noRetention: false,
        structured: !!model?.structured_output,
        reasoning: !!model?.reasoning,
        // Unknown for a model that the catalog does not have.
        efforts: model && inOrder(model.reasoning_options?.find(({ type }) => type === 'effort')?.values ?? [])
      }
    ]
  })
}
