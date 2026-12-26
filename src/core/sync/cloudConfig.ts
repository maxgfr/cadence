import { z } from 'zod'

/**
 * Where a cloud sync keeps its one file: a private GitHub repository, a bucket of any S3-compatible storage, or a
 * WebDAV folder. Device-only settings, stored encrypted like the AI key: no other module of the app holds them.
 */

const field = z.string().trim().min(1)

/** An address the app may send credentials to: https, or this device itself. */
export function isSafeUrl(value: string): boolean {
  try {
    const u = new URL(value)
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    return (u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password
  } catch {
    return false
  }
}
const address = field.refine(isSafeUrl)
/** A file's path inside the repository or the bucket: no empty, `.` or `..` part. */
const path = field
  .transform((p) => p.replace(/^\/+/, ''))
  .refine((p) => p.split('/').every((part) => part !== '' && part !== '.' && part !== '..'))

export const GithubTarget = z.object({
  kind: z.literal('github'),
  /** `owner/name`; a pasted github.com address is read as one. */
  repo: field
    .transform((r) => r.replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, ''))
    .refine((r) => /^[\w.-]+\/[\w.-]+$/.test(r)),
  path,
  token: field,
})
export const S3Target = z.object({
  kind: z.literal('s3'),
  /** Only a host, or a path before the bucket: the file's own path goes after it. */
  endpoint: address.refine((u) => !/[?#]/.test(u)),
  region: field,
  bucket: field.refine((b) => !b.includes('/')),
  path,
  accessKeyId: field,
  secretAccessKey: field,
})
export const WebdavTarget = z.object({
  kind: z.literal('webdav'),
  /** The file's own address. */
  url: address.refine((u) => !u.endsWith('/') && !u.includes('#')),
  user: z.string().trim(),
  password: z.string(),
})
export const CloudTarget = z.discriminatedUnion('kind', [GithubTarget, S3Target, WebdavTarget])
export type CloudTarget = z.infer<typeof CloudTarget>
export type CloudKind = CloudTarget['kind']

/** 32 bytes as base64url, as `newPairingKey` makes them. */
export const CloudKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/)

export const CloudConfig = z.object({
  target: CloudTarget,
  /** The end-to-end key of the file: the same on every device, never sent with it. */
  key: CloudKey,
  /** Syncs by itself when the app opens, comes back and after a change. */
  auto: z.boolean(),
  /** When it was last saved (ISO): a sync between two devices keeps the most recent. */
  savedAt: z.string(),
})
export type CloudConfig = z.infer<typeof CloudConfig>

export function parseCloudConfig(raw: string | undefined): CloudConfig | undefined {
  if (!raw) return undefined
  try {
    return CloudConfig.safeParse(JSON.parse(raw)).data
  } catch {
    return undefined
  }
}

/** Names the file a target points at, without its credentials: what was last synced there is remembered under it. */
export function targetId(t: CloudTarget): string {
  if (t.kind === 'github') return `github:${t.repo.toLowerCase()}/${t.path}`
  if (t.kind === 's3') return `s3:${t.endpoint.replace(/\/+$/, '')}/${t.bucket}/${t.path}`
  return `webdav:${t.url}`
}
