import { ArrowLeftRight, Check, ChevronLeft, Plus, Repeat, RotateCcw, Timer, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'wouter'
import { useStartSession } from '../../app/actions.ts'
import { useCoachScreen } from '../../app/coach.tsx'
import { useData } from '../../app/data.tsx'
import { cameFrom } from '../../app/hashLocation.ts'
import { useT } from '../../app/i18n.tsx'
import { useToast } from '../../app/toast.tsx'
import { formatShortDay } from '../../core/model/dates.ts'
import { newId } from '../../core/model/ids.ts'
import {
  describeBlock,
  describeSets,
  emptySet,
  entriesFromSession,
  offeredBlocks,
  previousSessionFor,
  replaceBlockExercise,
  restFor,
  restoreEntry,
  setsFromLast,
  swapEntryExercise,
} from '../../core/model/program.ts'
import type { Entry, Exercise, Session, SetLog } from '../../core/model/schemas.ts'
import { sessionPosition } from '../../core/model/sessionProgress.ts'
import { formatTime } from '../../core/model/units.ts'
import { isPresetProgram } from '../../core/presets/refresh.ts'
import { lastPerformance } from '../../core/stats/metrics.ts'
import { ExerciseArt, hasArt } from '../../ui/art/ExerciseArt.tsx'
import { Button } from '../../ui/components/Button.tsx'
import { DisciplineTag } from '../../ui/components/Discipline.tsx'
import { EmptyState } from '../../ui/components/EmptyState.tsx'
import { IconButton } from '../../ui/components/IconButton.tsx'
import { ListGroup, ListRow } from '../../ui/components/List.tsx'
import { cx } from '../../ui/cx.ts'
import { ExercisePicker } from '../../ui/ExercisePicker.tsx'
import { LinkedText } from '../../ui/links.tsx'
import { useUnits } from '../../ui/units.ts'
import { FinishSheet } from './FinishSheet.tsx'
import styles from './Log.module.css'
import { RestTimer, useRestTimer } from './RestTimer.tsx'
import { SessionClock } from './SessionClock.tsx'
import { SetRow, setColumns } from './SetRow.tsx'

/**
 * The logging screen: one card per exercise, one row per set, a tick per set done. The top bar says where the athlete
 * is (the sets done, the exercise they are on) and how long the session has run; the rest timer starts only when
 * asked, from an exercise.
 */
export function Log() {
  const { id } = useParams<{ id: string }>()
  const data = useData()
  const t = useT()
  const [, navigate] = useLocation()
  const stored = data.sessions.find((s) => s.id === id)
  const [session, setSession] = useState<Session | undefined>(stored)
  // The exercise picker: for one more exercise, or for the entry being replaced.
  const [picking, setPicking] = useState<'add' | Entry | null>(null)
  const [finishing, setFinishing] = useState(false)
  const rest = useRestTimer()
  // Optional blocks of the session's day not added yet: offered after its exercises, stored only once added.
  const offered = session ? offeredBlocks(session, data.programs) : []
  // What an Undo pressed seconds later starts from: the session as it is by then.
  const latest = useRef(session)
  latest.current = session
  // The coach logs what the athlete tells it into this session, even while they rest.
  useCoachScreen(
    session
      ? {
          where: `logging the session in progress, "${session.title}": the sets they say go there${
            offered.length > 0
              ? `; optional exercises offered in case there is time: ${offered.map((b) => data.index.get(b.exerciseId)?.name ?? b.exerciseId).join(', ')}`
              : ''
          }`,
          sessionId: session.id,
          starters: [t.coach.starters.sameAsLast, t.coach.starters.nextLoad],
          raised: rest.endsAt !== null,
        }
      : undefined,
  )
  const advanced = data.settings.mode === 'advanced'
  const units = useUnits()
  const toast = useToast()
  const start = useStartSession()
  const saving = useRef<Promise<void>>(Promise.resolve())
  const from = cameFrom()

  // Writes of this screen still on their way: until they land, what is stored is older than what is shown.
  const writing = useRef(0)
  // The stored session, once loaded, and whenever it changes from elsewhere (sets the coach logged over this screen).
  // Deleted from elsewhere (another tab), it goes from here too: the next tick would save this copy of it again.
  useEffect(() => {
    if (writing.current === 0) setSession(stored)
  }, [stored])

  const update = useCallback(
    (next: Session) => {
      setSession(next)
      writing.current += 1
      saving.current = saving.current
        .then(() => data.put('sessions', next))
        .finally(() => {
          writing.current -= 1
        })
    },
    [data],
  )

  if (!session) {
    return (
      <main className={styles.log}>
        <EmptyState
          title={t.log.notFoundTitle}
          body={t.log.notFoundBody}
          action={<Link href="/">{t.shell.goToToday}</Link>}
        />
      </main>
    )
  }

  const updateEntry = (entryId: string, fn: (e: Entry) => Entry) =>
    update({ ...session, entries: session.entries.map((e) => (e.id === entryId ? fn(e) : e)) })

  const undoEntry = (entry: Entry) => {
    const index = session.entries.findIndex((e) => e.id === entry.id)
    return {
      label: t.log.undo,
      onClick: () => {
        const now = latest.current
        if (now) update({ ...now, entries: restoreEntry(now.entries, entry, index) })
      },
    }
  }

  /** Undo: the session as it was, unless it was deleted from elsewhere since. */
  const backTo = (before: Session) => {
    if (latest.current) update(before)
  }

  const setDone = session.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0)
  const setTotal = session.entries.reduce((n, e) => n + e.sets.length, 0)
  const replacing = picking !== null && picking !== 'add' ? picking : undefined
  const position = sessionPosition(session.entries)
  const current = position.kind === 'at' ? session.entries[position.index - 1] : undefined
  const currentName = current && (data.index.get(current.exerciseId)?.name ?? t.log.unknownExercise)

  // To the card of the exercise the athlete is on, below the sticky bar; focus follows, for a keyboard or a reader.
  const goToEntry = (entryId: string) => {
    const card = document.getElementById(entryAnchor(entryId))
    if (!card) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    card.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
    card.focus({ preventScroll: true })
  }

  // A free session not started yet can begin as the last one of its discipline did.
  const previous =
    session.entries.length === 0 && !session.programRef
      ? previousSessionFor(data.sessions, session.disciplineId, session)
      : undefined
  const fromPrevious = previous
    ? entriesFromSession(previous, data.index, (id) => lastPerformance(data.sessions, id, session))
    : []
  const sameAsLast = () => {
    if (!previous || fromPrevious.length === 0) return
    const before = session
    update({ ...session, entries: fromPrevious })
    toast(t.log.filledFromLast(previous.title), [{ label: t.log.undo, onClick: () => backTo(before) }])
  }

  const restart = () => {
    const before = session
    update(start.restarted(session))
    rest.stop()
    toast(t.log.restarted, [{ label: t.log.undo, onClick: () => backTo(before) }])
  }

  const discard = async () => {
    await saving.current
    await data.remove('sessions', session.id)
    rest.stop()
    navigate('/', { replace: true })
    toast(t.log.discarded, [{ label: t.log.undo, onClick: () => data.put('sessions', session) }])
  }

  const pickExercise = (ex: Exercise) => {
    setPicking(null)
    const last = lastPerformance(data.sessions, ex.id, session)
    if (!replacing) {
      update({
        ...session,
        entries: [...session.entries, { id: newId(), exerciseId: ex.id, sets: setsFromLast(ex, last) }],
      })
      return
    }
    if (replacing.exerciseId === ex.id) return
    const from = data.index.get(replacing.exerciseId)
    update({
      ...session,
      entries: session.entries.map((e) => (e.id === replacing.id ? swapEntryExercise(e, from, ex, last) : e)),
    })
    // The program can follow only when the block's sets and reps still mean something on the new exercise, and when
    // it is theirs: a preset program follows the code, changed only through a customized copy.
    const ref = session.programRef
    const program = ref && data.programs.find((p) => p.id === ref.programId)
    const updated =
      program && ref && replacing.planned && from?.metric === ex.metric && !isPresetProgram(program)
        ? replaceBlockExercise(program, ref, replacing.planned.id, ex.id)
        : undefined
    toast(t.log.swapped(from?.name ?? t.common.exercise, ex.name), [
      undoEntry(replacing),
      ...(updated
        ? [
            {
              label: t.log.alsoInProgram,
              onClick: async () => {
                await data.put('programs', updated)
                toast(t.log.programUpdated)
              },
            },
          ]
        : []),
    ])
  }

  return (
    <main className={styles.log} aria-labelledby="log-title">
      <header className={styles.bar}>
        {/* Back to where the session was opened from (Today, a program, History), or Today. */}
        <a
          href={`#${from ?? '/'}`}
          className={styles.back}
          onClick={(e) => {
            e.preventDefault()
            if (from !== undefined) history.back()
            else navigate('/', { replace: true })
          }}
        >
          <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
          {from !== undefined ? t.common.back : t.shell.nav.today}
        </a>
        <span className={styles.count}>{t.log.setsCount(setDone, setTotal)}</span>
        <Button variant="primary" className={styles.finishButton} onClick={() => setFinishing(true)}>
          {t.log.finish}
        </Button>
        <div className={styles.status}>
          {position.kind === 'at' && current && (
            <button
              type="button"
              className={styles.position}
              aria-label={t.log.exerciseAt(t.log.exercisePosition(position.index, position.total), currentName ?? '')}
              onClick={() => goToEntry(current.id)}
            >
              <span className={styles.positionAt}>{t.log.exercisePosition(position.index, position.total)}</span>{' '}
              <span className={styles.positionName}>{currentName}</span>
            </button>
          )}
          {position.kind === 'done' && <p className={styles.position}>{t.log.allExercisesDone(position.total)}</p>}
          <SessionClock session={session} />
        </div>
        {setTotal > 0 && (
          <div className={styles.progress} style={{ transform: `scaleX(${setDone / setTotal})` }} aria-hidden="true" />
        )}
      </header>

      <div className={styles.head}>
        <h1 id="log-title" className={styles.title}>
          {session.title}
        </h1>
        <p className={styles.sub}>
          <DisciplineTag disciplineId={session.disciplineId} />
        </p>
      </div>

      {session.entries.length === 0 && (
        <EmptyState
          title={t.log.firstExerciseTitle}
          body={t.log.firstExerciseBody}
          level={2}
          action={
            previous && fromPrevious.length > 0 ? (
              <Button
                variant="secondary"
                icon={<Repeat size={18} strokeWidth={2} aria-hidden="true" />}
                onClick={sameAsLast}
              >
                {t.log.sameAsLast(previous.title, formatShortDay(previous.date), fromPrevious.length)}
              </Button>
            ) : undefined
          }
        />
      )}

      <ol className={styles.entries}>
        {session.entries.map((entry) => {
          const ex = data.index.get(entry.exerciseId)
          const last = lastPerformance(data.sessions, entry.exerciseId, session)
          return (
            <li key={entry.id}>
              <EntryCard
                entry={entry}
                exercise={ex}
                advanced={advanced}
                plan={entry.planned ? describeBlock(entry.planned, ex, units, advanced) : undefined}
                last={last ? t.log.lastTime(formatShortDay(last.date), describeSets(last.sets, ex, units)) : undefined}
                onSwap={() => setPicking(entry)}
                onChange={(fn) => updateEntry(entry.id, fn)}
                onRemove={() => {
                  update({ ...session, entries: session.entries.filter((e) => e.id !== entry.id) })
                  toast(t.log.removed(ex?.name ?? t.common.exercise), [undoEntry(entry)])
                }}
                rest={restFor(
                  entry.planned,
                  ex,
                  data.disciplineIndex.get(ex?.disciplineId ?? session.disciplineId ?? ''),
                  data.settings.defaultRest,
                )}
                onRest={(seconds) => rest.start(seconds)}
              />
            </li>
          )
        })}
      </ol>

      {offered.length > 0 && (
        <ListGroup title={t.log.offeredTitle} footer={t.log.offeredBody}>
          {offered.map((block) => {
            const ex = data.index.get(block.exerciseId)
            const name = ex?.name ?? t.log.unknownExercise
            return (
              <ListRow
                key={block.id}
                title={name}
                subtitle={<span className={styles.offeredPlan}>{describeBlock(block, ex, units, advanced)}</span>}
                trailing={
                  <Button
                    variant="secondary"
                    icon={<Plus size={18} strokeWidth={2} aria-hidden="true" />}
                    aria-label={t.log.addOfferedTo(name)}
                    onClick={() => update(start.withOffered(session, block))}
                  >
                    {t.log.addOffered}
                  </Button>
                }
              />
            )
          })}
        </ListGroup>
      )}

      <Button
        variant="secondary"
        size="large"
        full
        icon={<Plus size={20} strokeWidth={2} aria-hidden="true" />}
        onClick={() => setPicking('add')}
      >
        {t.log.addExercise}
      </Button>

      <div className={styles.sessionActions}>
        {session.entries.length > 0 && (
          <Button
            variant="plain"
            full
            icon={<RotateCcw size={18} strokeWidth={1.75} aria-hidden="true" />}
            onClick={restart}
          >
            {t.log.restartSession}
          </Button>
        )}
        <Button variant="plain" full icon={<X size={18} strokeWidth={1.75} aria-hidden="true" />} onClick={discard}>
          {t.log.discardSession}
        </Button>
      </div>

      <ExercisePicker
        open={picking !== null}
        disciplineId={(replacing && data.index.get(replacing.exerciseId)?.disciplineId) ?? session.disciplineId}
        {...(replacing ? { title: t.programs.block.changeExercise } : {})}
        onClose={() => setPicking(null)}
        onPick={pickExercise}
      />

      <FinishSheet
        open={finishing}
        session={session}
        elapsedMinutes={
          session.startedAt ? Math.round(Math.max(0, Date.now() - Date.parse(session.startedAt)) / 60000) : 0
        }
        onClose={() => setFinishing(false)}
        onSave={async (patch) => {
          // What the sheet was left without goes, on a session finished again.
          const { duration: _d, rpe: _r, notes: _n, ...logged } = session
          const done: Session = { ...logged, ...patch, status: 'done' }
          await saving.current
          await data.put('sessions', done)
          latest.current = done
          rest.stop()
          navigate(`/progress/sessions/${done.id}?saved=1`, { replace: true })
        }}
        onDiscard={discard}
      />

      <RestTimer timer={rest} />
    </main>
  )
}

/** The id of an exercise's card, for the top bar to bring it into view. */
const entryAnchor = (entryId: string) => `entry-${entryId}`

interface EntryCardProps {
  entry: Entry
  exercise: Exercise | undefined
  advanced: boolean
  plan: string | undefined
  /** What was done on this exercise the last time, as a line. */
  last: string | undefined
  onChange: (fn: (e: Entry) => Entry) => void
  onSwap: () => void
  onRemove: () => void
  /** Seconds of rest for this exercise (its plan's, or the default); 0 for none. */
  rest: number
  onRest: (seconds: number) => void
}

function EntryCard({
  entry,
  exercise,
  advanced,
  plan,
  last,
  onChange,
  onSwap,
  onRemove,
  rest,
  onRest,
}: EntryCardProps) {
  const cols = setColumns(exercise, advanced)
  const units = useUnits()
  const t = useT()
  const allDone = entry.sets.length > 0 && entry.sets.every((s) => s.done)
  const setAt = (i: number, next: SetLog) =>
    onChange((e) => ({ ...e, sets: e.sets.map((s, j) => (j === i ? next : s)) }))
  return (
    <article
      id={entryAnchor(entry.id)}
      tabIndex={-1}
      className={cx(styles.entry, allDone && styles.entryDone)}
      aria-label={exercise?.name ?? t.common.exercise}
    >
      <header className={styles.entryHead}>
        <div className={styles.entryText}>
          <h2 className={styles.entryName}>
            {allDone && <Check className={styles.entryCheck} size={18} strokeWidth={2.5} aria-hidden="true" />}
            {exercise?.name ?? t.log.unknownExercise}
          </h2>
          {plan && <p className={styles.plan}>{t.log.plan(plan)}</p>}
          {entry.planned?.notes && <p className={styles.plan}>{entry.planned.notes}</p>}
          {last && <p className={styles.plan}>{last}</p>}
        </div>
        <div className={styles.entryTools}>
          {rest > 0 && (
            <Button
              variant="plain"
              icon={<Timer size={18} strokeWidth={1.75} aria-hidden="true" />}
              aria-label={t.log.restAfter(formatTime(rest, false), exercise?.name ?? t.log.thisExercise)}
              onClick={() => onRest(rest)}
            >
              {t.log.rest(formatTime(rest, false))}
            </Button>
          )}
          <IconButton
            icon={ArrowLeftRight}
            label={t.log.swapExercise(exercise?.name ?? t.log.exerciseLower)}
            onClick={onSwap}
          />
          <IconButton
            icon={Trash2}
            label={t.log.removeExercise(exercise?.name ?? t.log.exerciseLower)}
            onClick={onRemove}
          />
        </div>
      </header>
      {(exercise?.description || exercise?.notes || exercise?.photo || (exercise && hasArt(exercise))) && (
        <details className={styles.about}>
          <summary>{t.log.about}</summary>
          {exercise.photo ? (
            <img src={exercise.photo} alt={t.forms.exercise.photoOf(exercise.name)} loading="lazy" />
          ) : (
            <ExerciseArt exercise={exercise} size="large" />
          )}
          {exercise.description && (
            <p>
              <LinkedText text={exercise.description} />
            </p>
          )}
          {exercise.notes && (
            <p>
              <LinkedText text={exercise.notes} />
            </p>
          )}
        </details>
      )}
      <div className={styles.table}>
        <div
          className={cx(styles.row, styles.headRow)}
          aria-hidden="true"
          style={{ gridTemplateColumns: cols.template }}
        >
          <span>{t.log.set}</span>
          {cols.fields.map((f) => (
            <span key={f}>{cols.label(f, units)}</span>
          ))}
          <span />
        </div>
        {entry.sets
          .map((s, i) => ({ s, i, n: i + 1 }))
          .map(({ s, i, n }) => (
            <SetRow
              key={n}
              index={i}
              set={s}
              exercise={exercise}
              columns={cols}
              planned={entry.planned}
              onChange={(next) => setAt(i, next)}
            />
          ))}
      </div>
      <div className={styles.entryActions}>
        <Button
          variant="plain"
          icon={<Plus size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={() => onChange((e) => ({ ...e, sets: [...e.sets, emptySet(exercise, e.sets[e.sets.length - 1])] }))}
        >
          {t.log.addSet}
        </Button>
        {entry.sets.length > 1 && (
          <Button variant="plain" onClick={() => onChange((e) => ({ ...e, sets: e.sets.slice(0, -1) }))}>
            {t.log.removeLastSet}
          </Button>
        )}
      </div>
    </article>
  )
}
