import { expect, test } from 'bun:test'
import { openDB } from 'idb'
import { idbStore } from './idb.ts'

test('a newer version of the app opens its database while an older tab is still there', async () => {
  let told = 0
  await idbStore('cadence-tabs-test', undefined, () => {
    told++
  })
  const newer = await Promise.race([
    openDB('cadence-tabs-test', 99),
    new Promise<undefined>((resolve) => setTimeout(resolve, 1000)),
  ])
  expect(newer?.version).toBe(99)
  expect(told).toBe(1)
  newer?.close()
})
