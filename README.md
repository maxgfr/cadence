# Cadence

Cadence is a training tracker that runs entirely in the browser, for whatever you train: you create your own
disciplines (Gym, Swimming, Climbing…) and exercises, write programs, start today's session pre-filled from them, log
sets, and follow records, goals and progress charts. It works offline, keeps its data on the device,
and needs no account. The app starts empty; a demo (Gym, Swimming, Track and field, any combination) gives a solid
starting point. AI, to design programs and propose exercises, is optional and uses your own model and key.

[![Demo: a gym session is started from a program, a heavier squat is logged, the session ends with a new record and the progress chart](docs/demo.webp)](https://cadence.maxgfr.fr/)

- App: <https://cadence.maxgfr.fr/>
- Interface languages: English, French and German (English by default; another one is picked on the first screen or in
  *Settings*, which also offers the system's).

## Features

- **Your disciplines and exercises**: create the sports you train (name and colour) and their exercises, measured by
  load × reps, bodyweight reps, time held, or distance and time (with a fixed distance for events such as a 60 m
  sprint, and pace per 100 m or per km). Nothing is chosen for you: an exercise, a day or a session has a discipline
  only if you pick one. Exercises can be created from the picker, in the middle of a session, or proposed by AI.
- **Demo**: on the welcome screen or in *Settings › Demo*, pick Gym, Swimming, Track and field, or several: each brings
  its discipline, exercises (main lifts and accessories; strokes and drills; sprints, runs, drills and plyometrics) and
  programs (beginner full body, 5/3/1-style strength, push/pull/legs as a set of sessions, 1500 m swim build,
  100 m sprinter block). Ten weeks of example
  sessions and a goal per sport can be added to see the charts. Everything stays editable, and *Remove the demo* takes
  it away again, keeping what your own records use.
- **Presets**: in *Settings › Presets*, add real exercise libraries (machines included) and programs for gym, swimming
  and running. Exercises you already have are reused. New exercise and machine names are in English unless changed in
  *Settings › Language*; the coach can also list every exercise of a sport, checked on the web when the model can search.
- **Today**: *Resume session* when one is in progress; *This week* (Monday to Sunday by default): the sessions
  logged each day, then, for each program under way, its todo for the week (the days of its week under way, or each
  session of a set once), ticked off as they are done, with what is left to finish the program; *New session*: every
  session of every program, each pre-filled from its plan ("5×5 @80%", "8×50 m @1:50", "6×60 m @95% max · rest
  3:00"), and a free session per discipline; the next goals. There is no "current" program: switch between programs
  during the week as you like. Starting a session while one is in progress asks whether to save or discard it.
- **Logging**: one card per exercise, one row per set with large touch targets, values pre-filled from the plan, a
  tick per set. The top bar shows the sets done, the exercise you are on (tap it to go to its card) and the time the
  session has run. A rest timer starts only when you tap *Rest* on an exercise (its planned rest, else the
  exercise's own, else its sport's, set in the exercise and discipline forms; −15 s, +15 s, skip, vibration at the end). Finish with the duration, an effort rating
  (RPE 1–10) and notes.
- **Programs**: every program you have, and two ways to write one: *a set of sessions* done in any order, again and
  again (Leg day, Upper body, Bodyweight…), or *a week-by-week plan* that progresses to an end. A full editor
  (sessions or weeks and days, their discipline, exercises, sets, reps, distances, intensity, rest, send-off interval,
  tempo), and optional AI design. The demo's programs are loaded from *Settings › Demo*.
- **Progress**: two views. *Overview*: goals, a training calendar, the best value per session of any exercise
  (estimated 1RM, best time, best pace, most reps, longest hold) with its records, and weekly volume per discipline
  (kilograms lifted, distance covered). *History*: every finished session by month, with what was planned next to
  what was done and the records it set; log a session on any date, edit its details (name, date, discipline,
  duration, effort, notes) or its sets, delete it with undo, and export all as CSV.
- **Goals**: a target and a deadline. Pick a sport, then any of its exercises: the goal is on what that exercise is
  measured by (estimated 1RM, most reps in a set, longest set, best time or pace). Or a goal on a sport (or all
  training): sessions a week, or weekly volume in Advanced. The form shows where you are (your best, or your average
  of the last four weeks) and suggests a target that stretches it within reach, which you change as you like. A goal
  can be started from any exercise's chart, and shows a trend projected to its deadline.
- **Two modes**: *Normal* shows the essentials. *Advanced* adds effort per set, intensity targets (%1RM, RPE, pace,
  % of best effort), rest and tempo in plans, sets per muscle group, adherence to the plan and goal charts.
  Switching never loses data.
- **Units**: kilograms or pounds, metres or yards, week starting Monday or Sunday, light and dark themes.
- **Installable and offline**: a PWA; once installed it works without a network.

## Training data model

All values are stored in metric units (kilograms, metres, seconds); units only change what is displayed and typed.

| Entity | Fields |
|---|---|
| Discipline | name, colour (one of eight palette slots) |
| Exercise | name, discipline (optional), metric (`weight_reps`, `reps`, `time`, `distance_time`), pace unit (`100m`, `km`), muscles, stroke, fixed distance |
| Program | name, goal, layout (`weeks`, or `sessions`: a set done in any order), weeks → days (each with an optional discipline) → blocks, source (`manual`, `template`, `ai`) |
| Block | exercise, sets, reps, distance, duration, intensity (`kg`, `pct1rm`, `rpe`, `pace`, `pctmax`), rest, send-off interval, tempo, notes |
| Session | date, title, discipline (optional), program day, entries → sets (reps, weight, time, distance, RPE, done), duration, RPE, notes |
| Goal | an exercise's best in what it is measured by (estimated 1RM, reps, time held, best time or pace), or weekly kilograms or distance, or sessions per week (in one discipline or all); target and deadline |

How the numbers are derived:

- **Estimated 1RM**: Epley, `weight × (1 + reps / 30)`, for sets of 1 to 12 reps.
- **Records**: a session's best on an exercise that beats every earlier session; lower is better for times and paces.
- **Swim and run pace**: seconds per 100 m over sets of 25 m or more.
- **Weekly volume**: weight × reps on loaded lifts and distance on distance sets, per discipline (an exercise's own,
  else its session's); only ticked sets count.
- **Adherence**: ticked sets over planned sets, per session and per program.
- **Goal projection**: a least-squares line through the last ten values (or eight full weeks) carried to the deadline.
- **Program progress**: the next day is the one after the furthest day completed, so a missed weekday never leaves you
  behind.

A backup is one JSON document (`app: "cadence"`, `version: 2`) validated on import; version 1 backups (fixed
disciplines, built-in exercises) are converted on import, and data stored by version 1 is converted when the app
opens. The CSV export has one row per set.

## AI (optional, your own key)

Cadence works fully without AI. With a model set up under *Settings › AI* it can:

- **One coach, on every screen**: on a computer it is a column beside the app, always there, the conversation
  carrying on from screen to screen; on a phone or tablet, a round button in the corner opens it over the screen. The
  coach knows where you are (the session you are logging, the program and week you are editing, your goals) and offers
  requests that fit. Nothing else in the app mentions AI.
  - **Log sets**: tell it what you just did ("squat, three sets of five at 100, the last one hard"), from the logging
    screen even while you rest (the button stays above the rest timer), and the sets are proposed for the session,
    which shows them as soon as you apply them.
  - **Design a program** ("push, pull, legs, seven exercises per session, machines and free weights"), **adjust a
    week** of one of yours, **propose exercises** for your sports or **goals** from your training: the coach says
    what to build, and a designer with its own prompt builds it, from your history when you have one. A program opens
    as a draft in the editor; exercises open in a list you untick and edit before they reach your library; goals are
    ticked one by one.
  - **Advice**: ask whether an exercise or a week is a good idea, and it answers from your program, goals, history and
    effort.
  - **Settings and rest times** it changes when you ask.

  Every change is a card you apply or dismiss; nothing is written before *Apply*. The conversation stays in memory and
  is never stored.

The model writes names, goals and notes in the interface language (English, French or German).

Programs are checked against the program schema and open as a draft in the editor; nothing is saved until you save
it. Exercises and disciplines the model names that you do not have yet are added only when you save.

Providers and models come from [`llm-models`](https://github.com/maxgfr/llm-models): `bun run catalog` lists every
provider and model and keeps only the providers a web page can call directly (checked with a real CORS preflight from
the app's origin). *Refresh models* in the settings reloads the model lists in the browser through
`llm-models/browser`. A model newer than the list can be typed in by its id (*Model not listed?*), and in Advanced mode
any provider's address can be replaced by a proxy or gateway that speaks the same API. Models are built and called
through [`llm-connect`](https://github.com/maxgfr/llm-models/tree/main/packages/llm-connect), which applies each
provider's browser rules and reads its errors. A custom OpenAI-compatible endpoint covers Ollama, LM Studio or a proxy; local servers work from
a browser on the same computer. Ollama only answers pages it trusts: start it with
`OLLAMA_ORIGINS=https://cadence.maxgfr.fr ollama serve` to use it from the deployed app, then enter
`http://localhost:11434/v1` and the model's name (for example `qwen2.5:7b`). Small local models may need a retry or
two to return a complete program.

## Sync two devices

*Settings › Sync with another device*: one device shows a QR code (*Show a code*, on the bigger screen), the other
scans it from Cadence (*Scan a code*) or opens its link (a device that already has data then asks before it syncs, since
the other one receives everything). The two connect directly (WebRTC); public Nostr relays only
introduce them, and that introduction is itself encrypted (by Trystero, under a password derived from the pairing key).
Everything sent is gzipped, then sealed with XChaCha20-Poly1305 via [pqbox](https://github.com/maxgfr/pqbox), under a
key derived with HKDF-SHA-256 from a 256-bit pairing key that exists only in the QR code, which works once, for 5
minutes. Both devices then apply the same merge: each record keeps its newest change, a deletion wins over older
changes, settings keep the newest. Erasing or importing on one
device deletes nothing on the other: the next sync brings its data back. Everything syncs, the AI provider, model and key
included (sealed like the rest; the most recently saved win on both devices). A device not set up yet syncs too: open
the link, or choose *Already use Cadence on another device?* on the welcome screen, and it starts with the other
device's data. On iPhone, the Camera opens the link in Safari, which keeps its own data apart from Cadence added to the
home screen: to sync that app, scan from inside it (*Settings › Sync with another device › Scan a code*).

## Sync through your own cloud

*Settings › Sync with your own cloud*, for devices that are rarely on at the same time: Cadence keeps one encrypted file
on a storage of yours, and each device merges with it, then writes it back. There is still no Cadence server, the browser
talks to the storage itself. By default it syncs when the app opens or comes back and shortly after a change, never while
a session is being logged.

- **GitHub**: a private repository (a public one is refused) and a [fine-grained
  token](https://github.com/settings/personal-access-tokens/new) limited to it, with *Contents: Read and write* only. Each
  sync that changes something is a commit holding the whole file: with many photos of your own, S3 suits better.
- **S3** and compatible storages (AWS, Cloudflare R2, Backblaze B2, Scaleway, MinIO…): endpoint, region, bucket and a key
  allowed to `GetObject`, `PutObject` and `ListBucket`. The bucket's CORS settings must let the site in; the screen gives
  them ready to paste. The storage must support conditional writes (`If-Match`, `If-None-Match`); Cadence
  tries it when you connect, and refuses one that does not.
- **WebDAV**: the address of the file and an app password. The server must accept requests from the site (CORS) and let
  it read the `ETag` header, which many do not by default.

The file is the same sealed payload as between two devices, under a 256-bit key of its own, generated on the first device
and pasted on the others (or handed over by one QR code sync). Keep a copy of it: without it the file cannot be read by
anyone. A write only replaces the version that was read, so two devices syncing at once never lose each other's changes,
and a file Cadence cannot open is never written over. Erasing, or importing in place of what a device has, turns
automatic syncing off on that device, or the file would bring it all back.

## Privacy

- No account, no server, no analytics. Training data lives in IndexedDB in this browser, and goes to another of
  your devices only through a sync you start or set up, end-to-end encrypted.
- AI requests go straight from the device to the provider you chose, only when you ask for them.
- The API key and endpoint are stored on the device, apart from training data, and never included in backups (a sync
  carries them to your other device, end-to-end encrypted). The same goes for the credentials of the cloud sync. They are
  encrypted at rest by `llm-connect` with pqbox (XChaCha20-Poly1305), so they are never written in clear text. The
  random key that seals them is kept in IndexedDB next to them, so a full copy of the site's storage, or script running
  in the page, can still decrypt them: the strict Content-Security-Policy is what guards against the latter.
- Cadence has an address of its own, so no other site can read what it stores. Its old address, `maxgfr.github.io`, is
  shared by every site the author publishes on GitHub Pages: [this page](https://cadence.maxgfr.fr/move.html) copies the
  data left there. Export a backup now and then.

## Agent skill

The repository ships an agent skill, [`skills/cadence-coach`](skills/cadence-coach/SKILL.md), installable with
`npx skills add maxgfr/cadence`. Given a backup exported from the app, it summarises the training history (sessions,
best and last sets, weekly sets per muscle), moves the athlete's own exercises onto the app's presets, and designs a
program from the preset exercises, written into a new backup to import after erasing the app's data. It runs one Node
script with no install, never changes the original file, and carries an evidence summary for hypertrophy programming.
`bun run skill:presets` regenerates its preset reference (`references/presets.json`) from the app's source; a test fails
when it is stale.

## Development

Requirements: [Bun](https://bun.sh).

```sh
bun install
bun run dev          # Vite dev server
bun run build        # production build
bun run preview      # serve the build
```

| Command | What it runs |
|---|---|
| `bun run typecheck` | `tsc --noEmit` |
| `bun run lint` | Biome |
| `bun run test` | unit tests of `src/core` (stats, schemas, templates, storage and backup round trip, AI parsing with a mock model) |
| `bun run test:e2e` | Playwright smoke tests with axe on a phone and a desktop viewport, including offline use (run `bun run build` first) |
| `bun run catalog` | rebuild the bundled AI model catalog |
| `bun run check` | typecheck, lint, test, build |

`src/core` is plain TypeScript without React or the DOM. Product context is in [PRODUCT.md](PRODUCT.md) and the
design system in [DESIGN.md](DESIGN.md).

### Releases

Every push to `main` runs CI; when it is green, [semantic-release](https://semantic-release.gitbook.io) reads the
commits since the last tag ([Conventional Commits](https://www.conventionalcommits.org): `fix:` → patch, `feat:` →
minor, `BREAKING CHANGE:` → major), tags `vX.Y.Z`, publishes a GitHub release and deploys that version to GitHub
Pages. *Settings › About* shows the version and commit. A weekly workflow refreshes the AI model catalog through a pull
request.

## License

[MIT](LICENSE)
