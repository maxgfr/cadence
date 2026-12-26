import { hmacSha256, sha256 } from 'pqbox'
import type { CloudTarget } from './cloudConfig.ts'

/**
 * One file kept on the athlete's own storage. A write only replaces the version that was read: two devices syncing at
 * once never write over each other, the second one reads again. The bytes are ciphertext before they come here.
 */

export type CloudErrorCode =
  /** The storage could not be reached, or refuses requests from a web page (CORS). */
  | 'network'
  | 'auth'
  | 'forbidden'
  /** The repository, the bucket or the folder does not exist, or the credentials do not see it. */
  | 'not-found'
  /** The repository is public. */
  | 'public'
  /** The storage does not tell which version of the file it gave: a write could lose another device's. */
  | 'no-version'
  /** The storage writes over the file whatever version it was told to replace. */
  | 'unsafe'
  /** The file changed since it was read. */
  | 'conflict'
  /** The file was written with another key, or is damaged. */
  | 'key'
  /** The file was written by a newer version of the app. */
  | 'version'
  /** This device's own data cannot be read back: it is not sent. */
  | 'data'
  | 'server'

export class CloudError extends Error {
  constructor(
    readonly code: CloudErrorCode,
    readonly status?: number,
  ) {
    super(status === undefined ? code : `${code} (${status})`)
  }
}

export interface RemoteFile {
  bytes: Uint8Array
  /** What the storage calls this version of the file. */
  version: string
}

export interface Remote {
  /** Undefined when there is no file yet. */
  read(): Promise<RemoteFile | undefined>
  /** Replaces this version of the file, or creates it when there was none; rejects with `conflict` otherwise. */
  write(bytes: Uint8Array, version: string | undefined): Promise<void>
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

const TIMEOUT_MS = 60_000
const text = new TextEncoder()
const body = (bytes: Uint8Array) => bytes as Uint8Array<ArrayBuffer>
const bytesOf = async (r: Response) => new Uint8Array(await r.arrayBuffer())

function b64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
const fromB64 = (value: string) => Uint8Array.from(atob(value.replace(/\s/g, '')), (c) => c.charCodeAt(0))
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** A path as it goes in an address: each part percent-encoded, as S3 signs it. */
const encodePart = (part: string) =>
  encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const encodePath = (path: string) => path.split('/').map(encodePart).join('/')

async function ask(fetcher: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    // Never the browser's copy: what was written a moment ago must be read back.
    return await fetcher(url, {
      ...init,
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new CloudError('network')
  }
}

function refused(status: number): CloudError {
  if (status === 401) return new CloudError('auth', status)
  if (status === 403) return new CloudError('forbidden', status)
  if (status === 404) return new CloudError('not-found', status)
  if (status === 409 || status === 412) return new CloudError('conflict', status)
  return new CloudError('server', status)
}

/** Sent elsewhere (a login page), a write becomes a mere reading that succeeds: nothing was written. */
function written(r: Response): void {
  if (r.redirected) throw new CloudError('server', r.status)
}

/** The version a storage gives in its `ETag`; a compressed answer marks it weak, the file is the same. */
function etag(r: Response): string {
  const tag = r.headers.get('etag')?.replace(/^W\//, '')
  if (!tag) throw new CloudError('no-version')
  return tag
}
const condition = (version: string | undefined): Record<string, string> =>
  version === undefined ? { 'if-none-match': '*' } : { 'if-match': version }

// ——— GitHub ———

const GITHUB = 'https://api.github.com'

function githubRemote(t: Extract<CloudTarget, { kind: 'github' }>, fetcher: Fetch): Remote {
  const call = (path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') =>
    ask(fetcher, `${GITHUB}/repos/${t.repo}${path}`, {
      ...init,
      headers: { accept, authorization: `Bearer ${t.token}`, 'x-github-api-version': '2022-11-28' },
    })
  const file = `/contents/${encodePath(t.path)}`
  return {
    async read() {
      const [repo, found] = await Promise.all([call(''), call(file, {}, 'application/vnd.github.object+json')])
      if (!repo.ok) throw refused(repo.status)
      const about = (await repo.json()) as { private?: boolean; permissions?: { push?: boolean } }
      // Encrypted or not, training data has no place where anyone can download it.
      if (!about.private) throw new CloudError('public')
      if (about.permissions?.push === false) throw new CloudError('forbidden')
      if (found.status === 404) return undefined
      if (!found.ok) throw refused(found.status)
      const f = (await found.json()) as { type?: string; sha?: string; content?: string; encoding?: string }
      if (f.type !== 'file' || !f.sha) throw new CloudError('not-found')
      if (f.encoding === 'base64' && f.content) return { bytes: fromB64(f.content), version: f.sha }
      // Over 1 MB, the contents come apart.
      const blob = await call(`/git/blobs/${f.sha}`, {}, 'application/vnd.github.raw+json')
      if (!blob.ok) throw refused(blob.status)
      return { bytes: await bytesOf(blob), version: f.sha }
    },
    async write(bytes, version) {
      const r = await call(file, {
        method: 'PUT',
        body: JSON.stringify({
          message: 'chore: sync Cadence',
          content: b64(bytes),
          ...(version === undefined ? {} : { sha: version }),
        }),
      })
      if (r.ok) return
      // A file that is there and was not named by its version.
      if (r.status === 422 && /\bsha\b/i.test(await r.text().catch(() => ''))) throw new CloudError('conflict', 422)
      throw refused(r.status)
    },
  }
}

// ——— S3 and compatible storages (AWS, Cloudflare R2, Backblaze B2, Scaleway, MinIO…) ———

export interface SignedRequest {
  method: 'GET' | 'PUT'
  url: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  payload: Uint8Array
  now: Date
}

/** AWS Signature Version 4 of a request: the headers to send with it. */
export function signS3(r: SignedRequest): Record<string, string> {
  const url = new URL(r.url)
  const at = r.now.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const day = at.slice(0, 8)
  const hash = hex(sha256(r.payload))
  const headers = { host: url.host, 'x-amz-content-sha256': hash, 'x-amz-date': at }
  const signed = Object.keys(headers).join(';')
  const canonical = [
    r.method,
    url.pathname,
    [...url.searchParams]
      .map((pair) => pair.map(encodePart).join('='))
      .sort()
      .join('&'),
    ...Object.entries(headers).map(([k, v]) => `${k}:${v}`),
    '',
    signed,
    hash,
  ].join('\n')
  const scope = `${day}/${r.region}/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', at, scope, hex(sha256(text.encode(canonical)))].join('\n')
  const key = [day, r.region, 's3', 'aws4_request'].reduce(
    (k, part) => hmacSha256(k, text.encode(part)),
    text.encode(`AWS4${r.secretAccessKey}`) as Uint8Array,
  )
  const signature = hex(hmacSha256(key, text.encode(toSign)))
  return {
    'x-amz-content-sha256': hash,
    'x-amz-date': at,
    authorization: `AWS4-HMAC-SHA256 Credential=${r.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  }
}

function s3Remote(t: Extract<CloudTarget, { kind: 's3' }>, fetcher: Fetch): Remote {
  // The bucket in the path, not in the host: every compatible storage has it, with one certificate.
  const url = `${t.endpoint.replace(/\/+$/, '')}/${encodePath(`${t.bucket}/${t.path}`)}`
  const call = (method: 'GET' | 'PUT', payload: Uint8Array, extra: Record<string, string> = {}) =>
    ask(fetcher, url, {
      method,
      headers: { ...signS3({ ...t, method, url, payload, now: new Date() }), ...extra },
      ...(method === 'PUT' ? { body: body(payload) } : {}),
    })
  return {
    async read() {
      const r = await call('GET', new Uint8Array())
      if (r.status === 404) {
        if ((await r.text().catch(() => '')).includes('NoSuchBucket')) throw new CloudError('not-found', 404)
        return undefined
      }
      if (!r.ok) throw refused(r.status)
      return { bytes: await bytesOf(r), version: etag(r) }
    },
    async write(bytes, version) {
      const r = await call('PUT', bytes, { 'content-type': 'application/octet-stream', ...condition(version) })
      if (r.ok) return written(r)
      // The file was deleted since it was read: read again, and make it anew.
      throw r.status === 404 && version !== undefined ? new CloudError('conflict', 404) : refused(r.status)
    },
  }
}

// ——— WebDAV ———

function webdavRemote(t: Extract<CloudTarget, { kind: 'webdav' }>, fetcher: Fetch): Remote {
  const authorization: Record<string, string> =
    t.user || t.password ? { authorization: `Basic ${b64(text.encode(`${t.user}:${t.password}`))}` } : {}
  return {
    async read() {
      const r = await ask(fetcher, t.url, { method: 'GET', headers: authorization })
      if (r.status === 404) return undefined
      if (!r.ok) throw refused(r.status)
      return { bytes: await bytesOf(r), version: etag(r) }
    },
    async write(bytes, version) {
      const headers = { ...authorization, 'content-type': 'application/octet-stream', ...condition(version) }
      const r = await ask(fetcher, t.url, { method: 'PUT', headers, body: body(bytes) })
      if (r.ok) return written(r)
      // WebDAV answers 409 when the folder does not exist, 412 when the file is another version.
      throw r.status === 409 ? new CloudError('not-found', 409) : refused(r.status)
    },
  }
}

export function openRemote(t: CloudTarget, fetcher: Fetch = (url, init) => fetch(url, init)): Remote {
  if (t.kind === 'github') return githubRemote(t, fetcher)
  return t.kind === 's3' ? s3Remote(t, fetcher) : webdavRemote(t, fetcher)
}
