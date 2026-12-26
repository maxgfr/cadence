import { describe, expect, test } from 'bun:test'
import { BACKUP_VERSION, type Backup, DEFAULT_SETTINGS, type Exercise, type Program } from '../model/schemas.ts'
import { exportBackup } from '../storage/backup.ts'
import { idbStore } from '../storage/idb.ts'
import { memoryStore, type Store } from '../storage/store.ts'
import { baseOf, type CloudBase, checkConditions, runCloudSync } from './cloud.ts'
import { type CloudTarget, isSafeUrl, parseCloudConfig, targetId } from './cloudConfig.ts'
import { newPairingKey, open, seal } from './crypto.ts'
import { sameData } from './merge.ts'
import { type AiSecrets, openPayload, sealPayload } from './protocol.ts'
import { CloudError, openRemote, type Remote, signS3 } from './remote.ts'

const T = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`
const ex = (id: string, name: string, updatedAt: string): Exercise => ({ id, name, metric: 'weight_reps', updatedAt })
const program = (id: string, name: string, updatedAt: string): Program => ({
  id,
  name,
  goal: '',
  source: 'manual',
  weeks: [{ id: 'w', days: [] }],
  createdAt: T(1),
  updatedAt,
})

const atOnce = async () => {}

/** A storage in memory that holds one file and refuses to replace a version it was not given. */
function memoryRemote() {
  let file: { bytes: Uint8Array; version: string } | undefined
  let n = 0
  const writes: string[] = []
  const remote: Remote & { beforeWrite?: () => void; writes: string[] } = {
    writes,
    read: async () => file,
    write: async (bytes, version) => {
      const hook = remote.beforeWrite
      delete remote.beforeWrite
      hook?.()
      if (version !== file?.version) throw new CloudError('conflict')
      file = { bytes, version: `v${++n}` }
      writes.push(file.version)
    },
  }
  return { remote, put: (bytes: Uint8Array) => (file = { bytes, version: `v${++n}` }), get: () => file }
}

async function device(ai?: AiSecrets) {
  const store = memoryStore()
  await store.putSettings({ ...DEFAULT_SETTINGS, onboarded: true })
  const state: { base?: CloudBase; ai?: AiSecrets | undefined; applied: number } = { ai, applied: 0 }
  const sync = async (remote: Remote, key: string) => {
    const done = await runCloudSync(
      remote,
      key,
      {
        snapshot: async () => ({ backup: await exportBackup(store), ...(state.ai ? { ai: state.ai } : {}) }),
        apply: async (merged, taken) => {
          state.applied++
          if (merged) await store.replaceAll(merged)
          if (taken) state.ai = taken
        },
      },
      state.base,
      undefined,
      atOnce,
    )
    state.base = baseOf(done.merged)
    return done
  }
  return { store, state, sync }
}
const names = async (s: Store, c: 'exercises' | 'programs') => (await s.all(c)).map((x) => x.name).sort()

describe('a sync through the athlete’s own storage', () => {
  test('two devices end with the same data, deletions included, without meeting', async () => {
    const { remote } = memoryRemote()
    const key = newPairingKey()
    const [a, b] = [await device(), await device()]
    await a.store.put('exercises', ex('squat', 'Squat', T(1)))
    await b.store.put('exercises', ex('row', 'Row', T(1)))
    expect(await a.sync(remote, key)).toMatchObject({ wrote: true, applied: false })
    expect(await b.sync(remote, key)).toMatchObject({ wrote: true, applied: true })
    await a.sync(remote, key)
    expect(await names(a.store, 'exercises')).toEqual(['Row', 'Squat'])
    expect(sameData(await exportBackup(a.store), await exportBackup(b.store))).toBe(true)

    await a.store.remove('exercises', 'row')
    await a.store.putTombstone({ collection: 'exercises', id: 'row', deletedAt: T(2) })
    await a.sync(remote, key)
    await b.sync(remote, key)
    expect(await names(b.store, 'exercises')).toEqual(['Squat'])
  })

  test('with nothing new, nothing is written nor touched', async () => {
    const { remote } = memoryRemote()
    const key = newPairingKey()
    const a = await device()
    // As the app may have stored it: a key without a value, and a name that reads back shorter.
    await a.store.put('exercises', { ...ex('squat', 'Squat ', T(1)), notes: undefined } as unknown as Exercise)
    await a.sync(remote, key)
    await a.sync(remote, key)
    expect(await a.sync(remote, key)).toMatchObject({ wrote: false, applied: false })
    expect(remote.writes).toHaveLength(1)
    expect(a.state.applied).toBe(0)
  })

  test('a file another device wrote meanwhile is read again, never written over', async () => {
    const { remote, put } = memoryRemote()
    const key = newPairingKey()
    const [a, b] = [await device(), await device()]
    await a.sync(remote, key)
    await a.store.put('exercises', ex('squat', 'Squat', T(1)))
    await b.store.put('exercises', ex('row', 'Row', T(1)))
    const theirs = await sealPayload(key, { backup: await exportBackup(b.store) }, 'cloud')
    remote.beforeWrite = () => put(theirs)
    await a.sync(remote, key)
    expect(await names(a.store, 'exercises')).toEqual(['Row', 'Squat'])
    await b.sync(remote, key)
    expect(await names(b.store, 'exercises')).toEqual(['Row', 'Squat'])
  })

  test('a storage that always refuses stops, with nothing changed here', async () => {
    const a = await device()
    const remote: Remote = {
      read: async () => undefined,
      write: async () => {
        throw new CloudError('conflict')
      },
    }
    await expect(a.sync(remote, newPairingKey())).rejects.toThrow('conflict')
    expect(a.state.applied).toBe(0)
  })

  test('a storage that ignores the version it is told to replace is found out, and loses nothing', async () => {
    const { remote, get } = memoryRemote()
    await expect(checkConditions(remote)).rejects.toMatchObject({ code: 'unsafe' })
    const a = await device()
    await a.sync(remote, newPairingKey())
    const file = get()
    await checkConditions(remote)
    expect(get()?.bytes).toBe(file?.bytes as Uint8Array)
    for (const ignored of ['"another-version"', undefined]) {
      const written: Uint8Array[] = []
      const loose: Remote = {
        read: remote.read,
        write: async (bytes, version) => {
          if (version !== ignored) throw new CloudError('conflict')
          written.push(bytes)
        },
      }
      await expect(checkConditions(loose)).rejects.toMatchObject({ code: 'unsafe' })
      expect(written).toEqual([file?.bytes as Uint8Array])
    }
    const never: Remote = {
      read: remote.read,
      write: async () => {
        throw new CloudError('conflict')
      },
    }
    await expect(checkConditions(never, atOnce)).rejects.toMatchObject({ code: 'unsafe' })
  })

  test('a storage that takes back a version only once it is a second old is waited for', async () => {
    const { remote } = memoryRemote()
    const key = newPairingKey()
    let age = 0
    const rest = async (ms: number) => {
      age += ms
    }
    const young: Remote = {
      read: remote.read,
      write: async (bytes, version) => {
        if (version !== undefined && age < 1000) throw new CloudError('conflict')
        await remote.write(bytes, version)
        age = 0
      },
    }
    const store = memoryStore()
    const side = { snapshot: async () => ({ backup: await exportBackup(store) }), apply: async () => {} }
    await runCloudSync(young, key, side, undefined, undefined, rest)
    await checkConditions(young, rest)
    await store.put('exercises', ex('squat', 'Squat', T(1)))
    expect(await runCloudSync(young, key, side, undefined, undefined, rest)).toMatchObject({ wrote: true })
  })

  test('a program changed on both sides keeps both versions; an older one seen before does not', async () => {
    const { remote } = memoryRemote()
    const key = newPairingKey()
    const [a, b] = [await device(), await device()]
    await a.store.put('programs', program('p', 'First', T(1)))
    await a.sync(remote, key)
    await b.sync(remote, key)

    // Changed on one side only: the other takes it.
    await a.store.put('programs', program('p', 'Second', T(2)))
    await a.sync(remote, key)
    await b.sync(remote, key)
    expect(await names(b.store, 'programs')).toEqual(['Second'])

    // Changed on both, the older change reaching the file last or first.
    await a.store.put('programs', program('p', 'By A', T(4)))
    await b.store.put('programs', program('p', 'By B', T(3)))
    await b.sync(remote, key)
    await a.sync(remote, key)
    await b.sync(remote, key)
    for (const d of [a, b]) expect(await names(d.store, 'programs')).toEqual(['By A', 'By B · 2026-12-03'])
  })

  test('the AI settings follow, turned off included', async () => {
    const { remote } = memoryRemote()
    const key = newPairingKey()
    const on: AiSecrets = { config: '{"providerId":"anthropic"}', key: 'sk-test', savedAt: T(1) }
    const [a, b] = [await device(on), await device()]
    await a.sync(remote, key)
    await b.sync(remote, key)
    expect(b.state.ai).toEqual(on)
    const off: AiSecrets = { config: '{}', key: '', savedAt: T(2) }
    a.state.ai = off
    await a.sync(remote, key)
    expect(a.state.ai).toEqual(off)
    await b.sync(remote, key)
    expect(b.state.ai).toEqual(off)
  })

  test('a file under another key, damaged or from a newer app is left as it is', async () => {
    const { remote, put, get } = memoryRemote()
    const key = newPairingKey()
    const a = await device()
    await a.store.put('exercises', ex('squat', 'Squat', T(1)))
    await a.sync(remote, key)
    const written = get()
    await expect(a.sync(remote, newPairingKey())).rejects.toMatchObject({ code: 'key' })
    expect(get()).toBe(written)

    const json = JSON.parse(new TextDecoder().decode(await open(key, written?.bytes as Uint8Array, 'cloud')))
    const as = (backupVersion: number) => {
      const envelope = { ...json, backupVersion, backup: { ...json.backup, version: backupVersion } }
      return seal(key, new TextEncoder().encode(JSON.stringify(envelope)), 'cloud')
    }
    put(await as(BACKUP_VERSION + 1))
    await expect(a.sync(remote, key)).rejects.toMatchObject({ code: 'version' })
    // Written before this device was updated: read as an older backup is.
    put(await as(12))
    const b = await device()
    await b.sync(remote, key)
    expect(await names(b.store, 'exercises')).toEqual(['Squat'])
  })

  test('the file does not open as an exchange between two devices, nor the other way round', async () => {
    const key = newPairingKey()
    const store = memoryStore()
    const backup: Backup = await exportBackup(store)
    const file = await sealPayload(key, { backup }, 'cloud')
    await expect(openPayload(key, file)).rejects.toThrow('damaged')
    await expect(openPayload(key, await sealPayload(key, { backup }), 'cloud')).rejects.toThrow('damaged')
  })
})

describe('writing the merged data', () => {
  test('gives way when another tab saved since the data was read', async () => {
    const name = `cadence-${crypto.randomUUID()}`
    const [tab, other] = [await idbStore(name), await idbStore(name)]
    const memory = memoryStore()
    for (const [store, elsewhere] of [
      [tab, other],
      [memory, memory],
    ] as const) {
      await store.putSettings({ ...DEFAULT_SETTINGS, updatedAt: T(1) })
      await store.put('exercises', ex('squat', 'Squat', T(1)))
      const read = await exportBackup(store)
      const merged = { ...read, exercises: [...read.exercises, ex('row', 'Row', T(2))] }

      await elsewhere.put('exercises', ex('press', 'Press', T(2)))
      expect(await store.replaceAll(merged, read)).toBe(false)
      expect(await names(store, 'exercises')).toEqual(['Press', 'Squat'])

      const again = await exportBackup(store)
      await elsewhere.putSettings({ ...DEFAULT_SETTINGS, theme: 'dark', updatedAt: T(2) })
      expect(await store.replaceAll(merged, again)).toBe(false)
      expect((await store.getSettings())?.theme).toBe('dark')

      expect(await store.replaceAll(merged, await exportBackup(store))).toBe(true)
      expect(await names(store, 'exercises')).toEqual(['Row', 'Squat'])
    }
  })
})

describe('storages', () => {
  type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }
  const answering = (reply: (c: Call) => Response) => {
    const calls: Call[] = []
    const fetcher = async (url: string, init: RequestInit) => {
      const c = { url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body }
      calls.push(c)
      return reply(c)
    }
    return { calls, fetcher }
  }
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const bytes = new Uint8Array([1, 2, 250])
  const github: CloudTarget = { kind: 'github', repo: 'me/data', path: 'my app/cadence.bin', token: 'T' }
  const s3: CloudTarget = {
    kind: 's3',
    endpoint: 'https://s3.example.com/',
    region: 'auto',
    bucket: 'b',
    path: "it's/cadence.bin",
    accessKeyId: 'AK',
    secretAccessKey: 'SK',
  }
  const webdav: CloudTarget = { kind: 'webdav', url: 'https://dav.example.com/c.bin', user: 'zoé', password: 'p' }

  test('AWS Signature Version 4, on the example of the S3 documentation', () => {
    const headers = signS3({
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/?lifecycle',
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      payload: new Uint8Array(),
      now: new Date('2013-05-24T00:00:00Z'),
    })
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543',
    )
  })

  test('GitHub: a small file, one over 1 MB, none yet, and a public repository refused', async () => {
    const repo = { private: true, permissions: { push: true } }
    const read = (contents: Response, about: unknown = repo) => {
      const a = answering((c) =>
        c.url.endsWith('/repos/me/data') ? json(about) : c.url.includes('/git/blobs/') ? new Response(bytes) : contents,
      )
      return { calls: a.calls, file: openRemote(github, a.fetcher).read() }
    }
    const small = read(json({ type: 'file', sha: 's1', encoding: 'base64', content: 'AQL6\n' }))
    expect(await small.file).toEqual({ bytes, version: 's1' })
    expect(small.calls.map((c) => c.url)).toContain(
      'https://api.github.com/repos/me/data/contents/my%20app/cadence.bin',
    )
    expect(small.calls.every((c) => c.headers.authorization === 'Bearer T')).toBe(true)
    expect(await read(json({ type: 'file', sha: 's2', encoding: 'none', content: '' })).file).toEqual({
      bytes,
      version: 's2',
    })
    expect(await read(json({}, 404)).file).toBeUndefined()
    await expect(read(json({}, 404), { private: false }).file).rejects.toMatchObject({ code: 'public' })
  })

  test('GitHub: a write names the version it replaces', async () => {
    const a = answering(() => json({}, 201))
    await openRemote(github, a.fetcher).write(bytes, undefined)
    await openRemote(github, a.fetcher).write(bytes, 's1')
    const sent = a.calls.map((c) => JSON.parse(c.body as string))
    expect(sent[0]).toEqual({ message: 'chore: sync Cadence', content: 'AQL6' })
    expect(sent[1].sha).toBe('s1')
    const refusing = (r: Response) => openRemote(github, answering(() => r).fetcher).write(bytes, 's1')
    await expect(refusing(json({}, 409))).rejects.toMatchObject({ code: 'conflict' })
    await expect(refusing(json({ message: '"sha" wasn\'t supplied.' }, 422))).rejects.toMatchObject({
      code: 'conflict',
    })
    await expect(refusing(json({}, 401))).rejects.toMatchObject({ code: 'auth' })
    await expect(refusing(json({}, 403))).rejects.toMatchObject({ code: 'forbidden' })
  })

  test('S3 and WebDAV: a write only replaces the version read', async () => {
    for (const target of [s3, webdav]) {
      const a = answering((c) => (c.method === 'GET' ? new Response(bytes, { headers: { etag: 'W/"e1"' } }) : json({})))
      const remote = openRemote(target, a.fetcher)
      expect(await remote.read()).toEqual({ bytes, version: '"e1"' })
      await remote.write(bytes, '"e1"')
      await remote.write(bytes, undefined)
      expect(a.calls[1]?.headers['if-match']).toBe('"e1"')
      expect(a.calls[2]?.headers['if-none-match']).toBe('*')
      const status = (n: number, text = '') =>
        openRemote(target, answering(() => new Response(text, { status: n })).fetcher)
      expect(await status(404).read()).toBeUndefined()
      await expect(status(200, 'x').read()).rejects.toMatchObject({ code: 'no-version' })
      await expect(status(412).write(bytes, '"e1"')).rejects.toMatchObject({ code: 'conflict' })
      const down = openRemote(target, async () => {
        throw new TypeError('Failed to fetch')
      })
      await expect(down.read()).rejects.toMatchObject({ code: 'network' })
    }
    // A write sent on to a login page, which answers 200.
    const login = Object.defineProperty(new Response('<html>'), 'redirected', { value: true })
    await expect(openRemote(webdav, answering(() => login).fetcher).write(bytes, '"e1"')).rejects.toMatchObject({
      code: 'server',
    })
    const missing = answering(() => new Response('<Code>NoSuchBucket</Code>', { status: 404 }))
    await expect(openRemote(s3, missing.fetcher).read()).rejects.toMatchObject({ code: 'not-found' })
    expect(missing.calls[0]?.url).toBe('https://s3.example.com/b/it%27s/cadence.bin')
    const auth = answering(() => new Response('', { status: 404 }))
    await openRemote(webdav, auth.fetcher).read()
    expect(auth.calls[0]?.headers.authorization).toBe(`Basic ${Buffer.from('zoé:p').toString('base64')}`)
  })
})

describe('cloud settings', () => {
  test('credentials only go to https, or to this device', () => {
    expect(isSafeUrl('https://s3.eu-west-3.amazonaws.com')).toBe(true)
    expect(isSafeUrl('http://localhost:9000')).toBe(true)
    expect(isSafeUrl('http://nas.local/dav')).toBe(false)
    expect(isSafeUrl('https://me:secret@example.com/')).toBe(false)
    expect(isSafeUrl('nas')).toBe(false)
  })

  test('what was typed is tidied, what cannot work is refused', () => {
    const config = (target: object) =>
      parseCloudConfig(JSON.stringify({ target, key: newPairingKey(), auto: true, savedAt: T(1) }))
    const github = { kind: 'github', repo: 'https://github.com/me/data.git', path: '/cadence.bin', token: ' t ' }
    expect(config(github)?.target).toEqual({ kind: 'github', repo: 'me/data', path: 'cadence.bin', token: 't' })
    expect(config({ ...github, repo: 'data' })).toBeUndefined()
    expect(config({ ...github, path: '../x' })).toBeUndefined()
    expect(config({ kind: 'webdav', url: 'https://x.example/dir/', user: '', password: '' })).toBeUndefined()
    const s3 = { kind: 's3', endpoint: 'https://s3.example.com', region: 'r', bucket: 'b', path: 'c' }
    const keys = { accessKeyId: 'a', secretAccessKey: 's' }
    expect(config({ ...s3, ...keys })).toBeDefined()
    expect(config({ ...s3, ...keys, endpoint: 'https://s3.example.com?x=1' })).toBeUndefined()
    expect(parseCloudConfig('not json')).toBeUndefined()
    expect(parseCloudConfig(undefined)).toBeUndefined()
  })

  test('a file is named without its credentials', () => {
    const id = targetId({ kind: 'github', repo: 'Me/Data', path: 'c.bin', token: 'secret' })
    expect(id).toBe('github:me/data/c.bin')
  })
})
