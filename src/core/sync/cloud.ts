import type { Backup } from '../model/schemas.ts'
import { parseBackup } from '../storage/backup.ts'
import { type LastSyncs, type MergeResult, mergeSnapshots, sameData } from './merge.ts'
import { type AiSecrets, newerAi, openPayload, SyncError, type SyncPayload, sealPayload } from './protocol.ts'
import { CloudError, type Remote } from './remote.ts'

/**
 * A sync with the athlete's own storage, in place of the other device: read the file, merge it with this device's
 * data exactly as two devices do, write the result back on condition that nobody wrote meanwhile, then apply it here.
 * The file holds the same sealed payload as a sync between two devices, under a key of its own.
 */

export interface CloudSide {
  /** This device's data. Rejects when the sync must stop there: nothing is written then. */
  snapshot(): Promise<SyncPayload>
  /** Writes the merged data here, undefined when only the AI settings are new. */
  apply(merged: Backup | undefined, ai: AiSecrets | undefined): Promise<void>
}

export interface CloudOutcome extends MergeResult {
  /** The file was created or replaced. */
  wrote: boolean
  /** This device's data changed. */
  applied: boolean
}

/** Each program's version once synced: what tells a change made on both sides from a mere older version. */
export type CloudBase = Record<string, string>

export const baseOf = (b: Backup): CloudBase => Object.fromEntries(b.programs.map((p) => [p.id, p.updatedAt ?? '']))

/** Another device can write between the reading and the writing: how many times to start again. */
const ATTEMPTS = 5
/**
 * How long before starting again. More than a second: a web server such as Apache only vouches for the version of a file
 * (a strong `ETag`) once it is a second old, and refuses to replace a younger one.
 */
const REST_MS = 1_200
type Rest = (ms: number) => Promise<void>
const sleep: Rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function runCloudSync(
  remote: Remote,
  key: string,
  side: CloudSide,
  base: CloudBase | undefined,
  now: () => Date = () => new Date(),
  rest: Rest = sleep,
): Promise<CloudOutcome> {
  for (let i = 0; i < ATTEMPTS; i++) {
    if (i > 0) await rest(REST_MS)
    const file = await remote.read()
    // The device's data is read last: what is saved while the file comes is part of the merge.
    const theirs = file && (await openFile(key, file.bytes))
    const mine = await side.snapshot()
    const synced: LastSyncs = base ? { base } : {}
    const here = asRead(mine.backup)
    const result = mergeSnapshots(here, theirs?.backup ?? nothing(here), now(), synced)
    const ai = newerAi(mine.ai, theirs?.ai)
    const kept = ai ?? mine.ai ?? theirs?.ai
    const wrote =
      !theirs || !sameData(result.merged, theirs.backup) || JSON.stringify(kept) !== JSON.stringify(theirs.ai)
    if (wrote) {
      try {
        await remote.write(
          await sealPayload(key, { backup: result.merged, ...(kept ? { ai: kept } : {}) }, 'cloud'),
          file?.version,
        )
      } catch (e) {
        if (e instanceof CloudError && e.code === 'conflict') continue
        throw e
      }
    }
    // Written first: were this device to stop here, the next sync finds everything in the file.
    const changed = !sameData(result.merged, here)
    const applied = changed || ai !== undefined
    if (applied) await side.apply(changed ? result.merged : undefined, ai)
    return { ...result, wrote, applied }
  }
  throw new CloudError('conflict')
}

/**
 * Whether the storage really refuses to replace a version other than the one named, or says yes to everything: some
 * ignore the condition without a word, and one device would then erase another's changes; others never recognise the
 * version they gave. Asked once, when a storage is
 * set up, by writing the file's own bytes, so that a storage that does not refuse loses nothing.
 */
export async function checkConditions(remote: Remote, rest: Rest = sleep): Promise<void> {
  const accepts = (bytes: Uint8Array, version: string | undefined) =>
    remote.write(bytes, version).then(
      () => true,
      (e) => {
        if (e instanceof CloudError && e.code === 'conflict') return false
        throw e
      },
    )
  // The version it gives must be one it takes back; another device may write in between, so more than once.
  for (let i = 0; ; i++) {
    const file = await remote.read()
    if (!file || i === ATTEMPTS) throw new CloudError('unsafe')
    if (await accepts(file.bytes, '"another-version"')) throw new CloudError('unsafe')
    if (await accepts(file.bytes, undefined)) throw new CloudError('unsafe')
    if (await accepts(file.bytes, file.version)) return
    await rest(REST_MS)
  }
}

/** What an absent file stands for: no record, and the same settings. */
const nothing = (b: Backup): Backup => ({
  ...b,
  disciplines: [],
  exercises: [],
  programs: [],
  sessions: [],
  goals: [],
  notes: [],
  deleted: [],
})

/**
 * This device's data as it reads once written and read again: compared as stored, a key set to undefined or a name
 * with a space at its end would make the file look changed at every sync.
 */
function asRead(b: Backup): Backup {
  try {
    return parseBackup(JSON.stringify(b))
  } catch {
    throw new CloudError('data')
  }
}

async function openFile(key: string, bytes: Uint8Array) {
  try {
    return await openPayload(key, bytes, 'cloud')
  } catch (e) {
    throw new CloudError(e instanceof SyncError && e.code === 'version' ? 'version' : 'key')
  }
}
