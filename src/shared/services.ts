import type { AiProgram, AiService } from './types.ts'

export interface ApiService {
  name: string
  /** Of its OpenAI-compatible interface. Empty when the user gives it. */
  address: string
  /** Where to make a key. */
  keyPage: string
  /** Its name in the public catalog at models.dev. */
  catalog?: string
  /** For services that look at the model before the key: one to check a key with. */
  probe?: string
}

export const API_SERVICES: Record<Exclude<AiService, AiProgram>, ApiService> = {
  openrouter: { name: 'OpenRouter', address: 'https://openrouter.ai/api/v1', keyPage: 'https://openrouter.ai/settings/keys' },
  deepseek: { name: 'DeepSeek', address: 'https://api.deepseek.com', keyPage: 'https://platform.deepseek.com/api_keys', catalog: 'deepseek' },
  nvidia: {
    name: 'NVIDIA', address: 'https://integrate.api.nvidia.com/v1', keyPage: 'https://build.nvidia.com/settings/api-keys', catalog: 'nvidia',
    probe: 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  },
  moonshot: { name: 'Kimi (Moonshot)', address: 'https://api.moonshot.ai/v1', keyPage: 'https://platform.kimi.ai/console/api-keys', catalog: 'moonshotai' },
  zai: { name: 'Z.AI (GLM)', address: 'https://api.z.ai/api/paas/v4', keyPage: 'https://z.ai/manage-apikey/apikey-list', catalog: 'zai' },
  openai: { name: 'OpenAI', address: 'https://api.openai.com/v1', keyPage: 'https://platform.openai.com/api-keys', catalog: 'openai' },
  ollama: { name: 'Ollama (on this computer)', address: 'http://127.0.0.1:11434/v1', keyPage: '' },
  other: { name: 'Another service', address: '', keyPage: '' }
}

export const PROGRAMS: Record<AiProgram, { name: string; install: string; signIn: string }> = {
  claude: { name: 'Claude Code', install: 'https://code.claude.com/docs/en/setup', signIn: 'Open a terminal, type “claude” and sign in.' },
  codex: { name: 'Codex', install: 'https://developers.openai.com/codex/cli', signIn: 'Open a terminal and type “codex login”.' },
  opencode: { name: 'OpenCode', install: 'https://opencode.ai/docs', signIn: 'Open a terminal and type “opencode auth login”.' }
}

export const isProgram = (service: AiService): service is AiProgram => service in PROGRAMS

/** The others may have one, or run on this computer. */
export const needsKey = (service: AiService) => !isProgram(service) && service !== 'other' && service !== 'ollama'

export function serviceName({ service, address }: { service: AiService; address: string }): string {
  if (isProgram(service)) return PROGRAMS[service].name
  if (service === 'ollama') return 'Ollama'
  return service === 'other' ? (URL.parse(address)?.host ?? 'the service') : API_SERVICES[service].name
}

/**
 * The address without what is often copied along with it. Null when it cannot be used: a key is only sent over an encrypted
 * connection, or to a program on this computer.
 */
export function cleanAddress(value: string): string | null {
  const url = URL.parse(value.trim())
  if (!url || url.username || url.password || url.search || url.hash) return null
  const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isHere)) return null
  return (url.origin + url.pathname).replace(/(\/chat\/completions|\/models)?\/*$/, '')
}
