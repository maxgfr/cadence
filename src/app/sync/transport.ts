import { signalingPassword } from '../../core/sync/crypto.ts'
import type { Channel, Pairing } from '../../core/sync/protocol.ts'

/**
 * The link between the two devices: WebRTC, found through public Nostr relays (Trystero). The relays only carry the
 * connection offer, itself encrypted by Trystero under a password derived from the pairing key; the data then goes
 * device to device, sealed before it leaves under another key derived from it (see `core/sync/crypto.ts`). Loaded only
 * by the sync screen.
 */

export interface Link {
  channel: Channel
  /** Leaves the room once the other device has, or a few seconds later: what was last sent may still be on its way. */
  close(): Promise<void>
}

/** How long to stay for the end of what was sent, when the other device does not leave first. */
const LINGER_MS = 3000

/** A test can put its own transport here (two browser contexts relayed by the test runner). */
interface TestTransport {
  connect(room: string): Promise<Channel>
}
declare global {
  var __cadenceSyncTransport: TestTransport | undefined
}

/** Bytes waiting for `receive`, or `receive` waiting for bytes. */
function mailbox() {
  const inbox: Uint8Array[] = []
  const waiting: ((b: Uint8Array) => void)[] = []
  return {
    push(b: Uint8Array) {
      const w = waiting.shift()
      if (w) w(b)
      else inbox.push(b)
    },
    receive: () =>
      new Promise<Uint8Array>((resolve) => {
        const b = inbox.shift()
        if (b) resolve(b)
        else waiting.push(resolve)
      }),
  }
}

/** Joins the pairing's room and resolves once the other device is there; rejects on `signal`. */
export async function connect(p: Pairing, signal: AbortSignal): Promise<Link> {
  const test = globalThis.__cadenceSyncTransport
  if (test) return { channel: await test.connect(p.room), close: async () => {} }

  const { joinRoom } = await import('trystero')
  // Throwaway Trystero identities: nothing about the devices is kept between pairings. Trystero 0.27 speaks a new wire
  // protocol, so the app id changes with it: a device still on 0.26 is never offered a connection it cannot open.
  const room = joinRoom({ appId: 'cadence-sync-3', password: signalingPassword(p.key), identity: 'none' }, p.room)
  const box = mailbox()
  const action = room.makeAction<Uint8Array>('snapshot')
  let peer: string | undefined
  action.onMessage((data, { peerId }) => {
    // The first device to show up is the one we sync with; a message can come before its join is seen here.
    peer ??= peerId
    if (peerId === peer) box.push(data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer))
  })
  const left = new Promise<void>((resolve) => {
    room.onPeerLeave(({ peerId }) => {
      if (peerId === peer) resolve()
    })
  })
  try {
    peer = await new Promise<string>((resolve, reject) => {
      if (signal.aborted) reject(signal.reason)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      room.onPeerJoin(({ peerId }) => resolve(peer ?? peerId), { replay: true })
    })
  } catch (e) {
    await room.leave()
    throw e
  }
  const target = peer
  return {
    channel: {
      // A send to a device that has gone rejects since Trystero 0.27; the exchange then stops on its own timeout.
      send: (bytes) =>
        action.send(bytes, { target }).then(
          () => {},
          () => {},
        ),
      receive: box.receive,
    },
    close: async () => {
      await Promise.race([left, new Promise((resolve) => setTimeout(resolve, LINGER_MS))])
      await room.leave()
    },
  }
}
