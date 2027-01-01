import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

type Data = Record<string, any>

/** As much of Zotero's local API as the app uses, checked against Zotero 10.0.12. */
export async function fakeZotero(port = 0) {
  const fake = {
    url: '',
    version: '10.0.12',
    /** What the user picks in Zotero's own window. */
    answer: 'always' as 'always' | 'once' | 'deny',
    isOn: true,
    items: new Map<string, Data>(),
    collections: new Map<string, Data>(),
    files: new Map<string, Buffer>(),
    /** Every change, as "POST /items". */
    writes: [] as string[],
    keys: new Set<string>(),
    /** Runs just before a change, as when the user does something in Zotero at that moment. */
    before: undefined as ((method: string, path: string) => void) | undefined,
    add(data: Data) {
      const key = `ITEM${String(fake.items.size + 1).padStart(4, '0')}`
      fake.items.set(key, { key, version: 1, collections: [], creators: [], ...data })
      return key
    },
    addCollection(name: string) {
      const key = `COLL${String(fake.collections.size + 1).padStart(4, '0')}`
      fake.collections.set(key, { key, version: 1, name })
      return key
    },
    close: () => new Promise<unknown>((resolve) => (server.closeAllConnections(), server.close(resolve)))
  }
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const { pathname, searchParams } = new URL(req.url!, 'http://localhost')
    const send = (status: number, data: unknown = '') =>
      res.writeHead(status, { 'X-Zotero-Version': fake.version, 'Zotero-Server-ID': 'fake' }).end(Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data))
    // Zotero turns web pages away.
    if (req.headers.origin || !fake.isOn) return send(403)
    if (pathname === '/api/') return send(200)
    if (pathname === '/api/local/authorize') {
      if (fake.answer === 'deny') return send(403, { denied: true })
      fake.keys.add('key')
      return send(200, { key: 'key', remember: fake.answer === 'always' })
    }
    const upload = /^\/api\/local\/uploads\/(\w+)$/.exec(pathname)?.[1]
    if (upload) return fake.files.set(upload, body), send(201)
    const at = pathname.replace('/api/users/0', '')
    const isForm = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
    if (req.method !== 'GET') {
      if (req.headers['zotero-server-id'] !== 'fake') return send(412)
      if (!fake.keys.has(req.headers['zotero-api-key'] as string)) return send(401)
      fake.before?.(req.method!, at)
      fake.writes.push(`${req.method} ${at}`)
    }
    if (at === '/items/top') return send(200, [...fake.items.values()].filter((data) => !data.parentItem && (!data.deleted || searchParams.get('includeTrashed'))).map((data) => ({ data })))
    if (at === '/collections' && req.method === 'GET') return send(200, [...fake.collections.values()].map((data) => ({ data })))
    if (at === '/items' || at === '/collections') {
      const [object] = JSON.parse(body.toString())
      if (object.title === 'Refused') return send(200, { successful: {}, failed: { 0: { code: 400, message: 'not valid' } } })
      const key = at === '/items' ? fake.add(object) : fake.addCollection(object.name)
      return send(200, { successful: { 0: { key, data: (at === '/items' ? fake.items : fake.collections).get(key) } }, failed: {} })
    }
    const inFolder = /^\/collections\/(\w+)\/items\/top$/.exec(at)?.[1]
    if (inFolder) return send(200, [...fake.items.values()].filter((data) => data.collections.includes(inFolder) && !data.deleted).map((data) => ({ data })))
    const parent = /^\/items\/(\w+)\/children$/.exec(at)?.[1]
    if (parent) return send(200, [...fake.items.values()].filter((data) => data.parentItem === parent).map((data) => ({ data })))
    const viewed = /^\/items\/(\w+)\/file\/view\/url$/.exec(at)?.[1]
    if (viewed) return send(200, fake.items.get(viewed)!.path)
    const [, key, isFile] = /^\/items\/(\w+)(\/file)?$/.exec(at) ?? []
    const item = fake.items.get(key)
    if (!item) return send(404)
    if (searchParams.get('format') === 'bibtex') return send(200, item.bibtex)
    if (isFile && isForm) {
      const form = new URLSearchParams(body.toString())
      return form.get('upload') ? send(204) : send(200, { url: `${fake.url}/api/local/uploads/${key}`, uploadKey: key })
    }
    if (req.method === 'PATCH') {
      if (Number(req.headers['if-unmodified-since-version']) !== item.version) return send(412)
      fake.items.set(key, { ...item, ...JSON.parse(body.toString()), version: item.version + 1 })
      return send(204)
    }
    return send(200, { key, version: item.version, data: item })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return fake
}
