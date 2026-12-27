# Cadence

Local-first training tracker PWA for gym, swimming and sprint (TypeScript, Bun, Vite, React), hosted on GitHub Pages
at `cadence.maxgfr.fr`, no server.

## Commands

- `bun run dev` / `bun run build` / `bun run preview`
- `bun run typecheck`, `bun run lint`, `bun run test` (`bun test` on `src/core`)
- `bun run test:e2e` (Playwright + axe smoke test, phone and desktop; needs `bun run build` first; `E2E_PORT=…` when port 4173 is taken)
- `bun run catalog` (rebuild `src/core/ai/catalog.json` from `llm-models`, with a CORS probe per provider)
- `bun run check` = typecheck + lint + test + build

## CI

A push to `main` runs `.github/workflows/release.yml`: CI (`check`, `e2e`), then semantic-release (tag and GitHub
release), then the Pages deploy. After every push, follow that run to the end (`gh run list --branch main`,
`gh run watch <id>`) and read the failed job's log (`gh run view <id> --log-failed`) before calling the work done. A red
test is fixed in the code. A release step rejected by GitHub with no change on our side is rerun once
(`gh run rerun <id> --failed`); if it fails again, report it.

## Rules

- `src/core/**` is pure TypeScript: no React, no DOM. Tested with `bun test`; the UI is tested with Playwright.
- The UI is in English, French and German. Every visible string comes from `src/core/i18n/messages` (one namespace per
  file, `namespace(en, fr, de)`): English is the source, French and German must be complete (the type check and
  `i18n.test.ts` fail otherwise). Components read them with `useT()`; core code with `currentMessages()`. Numbers and
  dates go through `core/model/units.ts`, `core/model/dates.ts` and `core/i18n/locale.ts`, never `toFixed` or
  `toLocaleString` in a component.
- Every stored value is metric (kg, m, s); units are a display concern (`core/model/units.ts`).
- Data shapes live in `src/core/model/schemas.ts` (zod). A change to a stored shape needs a new `BACKUP_VERSION` and a
  migration; never change what an existing backup means.
- Normal and Advanced modes only show or hide fields: the data model is the same, and switching never drops data.
- Disciplines are user data: nothing in the app may assume a sport. No content is ever a default: the
  athlete adds it, from the presets or the demo. Stored data of an older shape is migrated in
  `core/storage/migrate.ts`, both on load and on backup import.
- The demo (`core/demo/demo.ts`) is example sessions and goals only, under `demo-*` ids, with the few preset exercises
  they need; nothing to train with goes there, and nothing fake goes in the presets. A load is written
  with one `updatedAt`: that is how removing the demo tells what it brought from what the athlete added or changed.
  `core/demo/catalog.ts` holds what an
  older demo brought, still stored by some: never drop it, and list an exercise in both in `PRESET_TWINS`.
- Presets (`src/core/presets`) are real exercise libraries and programs the athlete picks, whole sports or one by one
  (`PresetChoice`): stable `preset-*` ids, written through `app/data.tsx`, and an exercise or discipline they already have
  (under any language's name) is reused, not duplicated. New names (exercises, machines, sessions, programs,
  disciplines) follow `settings.exerciseLanguage` (English by default, even in French: owner's choice), for presets and AI
  alike; a preset's other text (goals, weeks, notes) follows the interface.
  What came from a preset or the demo is shown in that language whatever it was added in (`core/library/names.ts`, applied in
  `app/data.tsx`; what is stored is not rewritten), unless the athlete renamed them.
  Preset programs follow the code: built with stable ids (week, day and block by position), rebuilt on load
  (`core/presets/refresh.ts`, idempotent, never re-adding one deleted), read-only in the interface and changed only
  through a customized copy of the athlete's own (the coach's changes too). A refreshed program keeps its `updatedAt`, so
  a deletion or a restart on another device wins; one changed in place by an older version is kept as `<id>-own`.
- AI is optional and never writes data: every AI result is a draft the user edits and saves. Keys and the endpoint live
  in `llm-connect`'s `sealedStore` (database `cadence-sealed`), encrypted at rest, never in clear text, and never appear in exports; a sync always sends them (user request: sync everything),
  sealed with a key derived from the pairing key, and the most recently saved (`savedAt`) win on both devices. The Anthropic browser header goes to Anthropic's own host only.
- AI and provider SDK code is loaded lazily (AI screens only); keep it out of the main chunk.
- Models are built through `llm-connect` (`createModel` in `core/ai/client.ts` maps our catalog to its settings);
  errors are read with its `describeError`. Prompts stay in English and end with `languageRule()`, so the model writes
  in the interface language.
- The coach (`core/ai/coach.ts`) only proposes: a model's answer becomes `CoachProposal`s, applied one by one by
  `screens/Coach/apply.ts` after the user confirms. It is the only AI entry point in the interface: a column beside
  the app on a computer, else a bubble on every screen (`screens/Coach/CoachBubble.tsx`), which a screen tells where the athlete is with `useCoachScreen`;
  do not add AI buttons to screens. The coach describes programs, weeks, exercises and goals; their own features design
  them. Every structured-output schema stays within strict modes (at most 16 nullable or union fields, Anthropic's
  limit; `coach.test.ts` checks it): prefer a neutral value (0, "", "unchanged") to null. Its conversation lives in memory. It is typed: no voice.
- Sync (`core/sync`): every write is dated (`updatedAt`) and every deletion leaves a tombstone, through `app/data.tsx`;
  never write around it. The merge is symmetric and deterministic. Erase and import leave no tombstones, so a sync never
  deletes on the other device what was only reset here. Trystero and the QR code libraries load with the sync screen only.
- Cloud sync (`core/sync/{cloudConfig,remote,cloud}.ts`, `app/sync/cloud.tsx`): the same merge with one sealed file on the
  user's GitHub, S3 or WebDAV. Every write is conditional on the version read (a storage that gives none is refused), and
  a file that does not open is left alone. The file goes under its own HKDF label (`Use`), so it never opens as a device
  exchange. Its settings are a secret like the AI key (`cloud.config`): never in a backup nor in the file, handed over by
  a QR sync only. `remote.ts` and `cloud.ts` load pqbox: import them lazily; `cloudConfig.ts` is safe in the main chunk.
  Erase and import in place of the device's data turn automatic syncs off first.
- Cryptography goes through [pqbox](https://github.com/maxgfr/pqbox) (`core/sync/crypto.ts`: pairing key, HKDF-SHA-256
  subkeys, XChaCha20-Poly1305); no `crypto.subtle` and no hand-written primitive (`crypto.getRandomValues` only for
  ids that are not secrets). pqbox is WebAssembly: keep it out of the main chunk, and keep `'wasm-unsafe-eval'` in the
  CSP's `script-src`.
- Charts are hand-written SVG (`src/ui/charts`), following the dataviz rules in `DESIGN.md`. No charting library.
- Every preset exercise has a local WebP illustration (`src/ui/art/images/<slug>.webp`): a recognisable pose, its
  equipment and the preset's primary muscles in strength blue. The illustration is independent of edited muscle
  selections. Art loads lazily and is precached for offline use. A new preset needs its image in `scenes.ts` (the
  type check fails otherwise). An exercise the athlete made shows the preset's illustration when its name is a
  preset's in any language; their own photo always wins.
- Visual rules are in `DESIGN.md`, product truth in `PRODUCT.md`. `.impeccable/` is local working output, never committed.
- Gates are frozen: never skip, weaken or delete a test, no suppression comments.
- Docs are in English, factual, without tool or assistant attribution.
