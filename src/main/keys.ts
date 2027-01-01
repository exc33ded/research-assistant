import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import type { LookupKeys } from '../shared/types.ts'
import { dataFile } from './data.ts'
import { writeSafely } from './project.ts'

/** Keys the user has added in the app. */
interface Keys extends LookupKeys {
  /** For OpenRouter. */
  key?: string
  /** For other AI services, by their address. */
  services?: Record<string, string>
  /** For the Zotero on this computer, by the id it gives itself. */
  zotero?: { server: string; key: string }
}

interface Cipher {
  encrypt(text: string): Promise<Uint8Array>
  decrypt(bytes: Buffer): Promise<string>
}

let cipher: Cipher | undefined

/** For the desktop app, which can encrypt with the user's Windows account. The browser version has no such thing. */
export const useCipher = (own: Cipher | undefined) => void (cipher = own)

/** The desktop app also finds keys that were added in the browser version, until it has saved its own. */
export async function readKeys(): Promise<Keys> {
  try {
    if (cipher) return JSON.parse(await cipher.decrypt(await fs.readFile(dataFile('keys.bin'))))
  } catch {
    // There is no such file yet, or it is from another account.
  }
  try {
    return JSON.parse(await fs.readFile(dataFile('key.json'), 'utf8')) ?? {}
  } catch {
    return {}
  }
}

export async function saveKeys(changes: Keys): Promise<void> {
  const keys = JSON.stringify({ ...(await readKeys()), ...changes })
  const own = dataFile('keys.bin')
  // From another account, or damaged. What is in it must not be lost by saving over it.
  if (cipher && existsSync(own) && !(await fs.readFile(own).then(cipher.decrypt).then(JSON.parse).catch(() => null))) {
    await fs.rename(own, dataFile(`keys-${Date.now()}.bin`))
  }
  if (cipher) return writeSafely(dataFile('keys.bin'), await cipher.encrypt(keys))
  await writeSafely(dataFile('key.json'), keys)
  // Other people who use this computer cannot read it. On Windows, the home folder already sees to that.
  await fs.chmod(dataFile('key.json'), 0o600)
}
