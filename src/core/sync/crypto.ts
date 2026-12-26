import { decrypt, encrypt, generateKey, hkdfSha256 } from 'pqbox'

/**
 * End-to-end encryption of a sync, through pqbox: a 256-bit pairing key that only exists in the QR code, expanded
 * with HKDF-SHA-256 into one key per use (the payload, and Trystero's password for the connection offer), and
 * XChaCha20-Poly1305 over the gzipped payload. Whatever carries the bytes (a relay, the WebRTC link) sees only
 * ciphertext. pqbox is WebAssembly: this module loads with the sync screen only.
 */

const text = new TextEncoder()
/** HKDF labels (`<app>/v<N>/<purpose>`): one key per use, so the payload key never reaches Trystero. */
const PAYLOAD_INFO = text.encode('cadence/v2/sync-payload')
const SIGNAL_INFO = text.encode('cadence/v2/sync-signal')
/** Bound to every ciphertext as associated data: a payload of another app or protocol does not open. */
const AAD = text.encode('cadence/v2/sync')
/** What the key seals: an exchange between two devices, or the file of a cloud sync. One does not open as the other. */
export type Use = 'devices' | 'cloud'
const USES: Record<Use, { info: Uint8Array; aad: Uint8Array }> = {
  devices: { info: PAYLOAD_INFO, aad: AAD },
  cloud: { info: text.encode('cadence/v1/cloud-file'), aad: text.encode('cadence/v1/cloud') },
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')

function fromB64url(value: string): Uint8Array {
  const b64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/**
 * Random bytes as base64url, for a room id (16 bytes): a public meeting point on the relays, not a secret. The keys
 * come from pqbox (`newPairingKey`).
 */
export function randomToken(bytes: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** A fresh 256-bit pairing key (pqbox `generateKey`), as base64url. */
export const newPairingKey = () => b64url(generateKey())

/** Whether a text is a key `newPairingKey` could have made. */
export function isPairingKey(value: string): boolean {
  try {
    return /^[A-Za-z0-9_-]{43}$/.test(value) && fromB64url(value).length === 32
  } catch {
    return false
  }
}

const subkey = (key: string, info: Uint8Array) => hkdfSha256(fromB64url(key), { info, length: 32 })

/** Trystero's password for the connection offer on the relays: a key of its own, derived from the pairing key. */
export const signalingPassword = (key: string) => b64url(subkey(key, SIGNAL_INFO))

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}

/** Gzips, then encrypts (pqbox XChaCha20-Poly1305: header, nonce and ciphertext in one). */
export async function seal(key: string, plain: Uint8Array, use: Use = 'devices'): Promise<Uint8Array> {
  const packed = await pipe(plain, new CompressionStream('gzip'))
  const { info, aad } = USES[use]
  return encrypt(subkey(key, info), packed, { aad })
}

/** Decrypts and gunzips; throws when the key is wrong or the bytes were changed on the way. */
export async function open(key: string, sealed: Uint8Array, use: Use = 'devices'): Promise<Uint8Array> {
  const { info, aad } = USES[use]
  const packed = decrypt(subkey(key, info), sealed, { aad })
  return pipe(packed, new DecompressionStream('gzip'))
}
