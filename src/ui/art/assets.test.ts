import { expect, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { PRESET_EXERCISES } from '../../core/presets/catalog.ts'

test('each preset has exactly one local, nonempty illustration', () => {
  const files = readdirSync(new URL('./images/', import.meta.url)).sort()
  expect(files).toEqual(PRESET_EXERCISES.map(({ slug }) => `${slug}.webp`).sort())
  for (const file of files) {
    expect(statSync(new URL(`./images/${file}`, import.meta.url)).size).toBeGreaterThan(0)
  }
})
