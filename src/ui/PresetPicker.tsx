import { useMemo } from 'react'
import { useData } from '../app/data.tsx'
import { useT } from '../app/i18n.tsx'
import { messagesFor } from '../core/i18n/index.ts'
import { PRESET_COLORS, PRESET_EXERCISES, PRESET_SPORTS, type PresetSport } from '../core/presets/catalog.ts'
import {
  PRESET_PROGRAMS,
  type PresetChoice,
  type PresetId,
  presetsHad,
  presetWeeks,
  programsOf,
} from '../core/presets/presets.ts'
import styles from './ChoiceCards.module.css'
import { ColorDot } from './components/Discipline.tsx'

export const NO_PRESETS: PresetChoice = { sports: [], programs: [] }
export const anyPreset = (c: PresetChoice): boolean => c.sports.length + c.programs.length > 0

const exerciseCount = (s: PresetSport) => PRESET_EXERCISES.filter((e) => e.sport === s).length

/** How each program is laid out: its weeks, and the days of one. */
const LAYOUTS: ReadonlyMap<PresetId, { plan: boolean; weeks: number; days: number }> = new Map(
  PRESET_PROGRAMS.map((p) => {
    const weeks = presetWeeks(
      p,
      () => ({ id: '', exerciseId: '', sets: 1 }),
      () => ({ id: '', name: '', blocks: [] }),
      'en',
    )
    return [p.id, { plan: 'plan' in p, weeks: weeks.length, days: weeks[0]?.days.length ?? 0 }]
  }),
)

const toggled = <T,>(all: readonly T[], x: T, on: boolean): T[] => (on ? [...all, x] : all.filter((y) => y !== x))

/**
 * Pick what to add from the presets: a sport ticks all of it, then each part, its exercises and every program, can be
 * left out. What the library has already is shown as such.
 */
export function PresetPicker({ choice, onChoice }: { choice: PresetChoice; onChoice: (c: PresetChoice) => void }) {
  const t = useT()
  const { exercises, programs, settings } = useData()
  const names = messagesFor(settings.exerciseLanguage).presets.programs
  const had = useMemo(() => presetsHad({ exercises, programs }), [exercises, programs])
  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{t.presets.legend}</legend>
      <p className={styles.body}>{t.presets.hint}</p>
      {PRESET_SPORTS.map((sport) => {
        const own = programsOf([sport])
        const left = own.filter((id) => !had.programs.has(id))
        const all = had.sports.has(sport) && left.length === 0
        const picked = choice.sports.includes(sport) || choice.programs.some((id) => own.includes(id))
        const pickSport = (on: boolean) =>
          onChoice({
            sports: [...choice.sports.filter((s) => s !== sport), ...(on && !had.sports.has(sport) ? [sport] : [])],
            programs: [...choice.programs.filter((id) => !own.includes(id)), ...(on ? left : [])],
          })
        return (
          <div key={sport} className={styles.group}>
            <label className={styles.card}>
              <input
                type="checkbox"
                checked={all || picked}
                disabled={all}
                onChange={(e) => pickSport(e.target.checked)}
              />
              <span className={styles.text}>
                <span className={styles.title}>
                  <ColorDot color={PRESET_COLORS[sport]} />
                  {t.presets.sport[sport]}
                </span>
                <span className={styles.body}>
                  {all ? t.presets.had : t.presets.summary(exerciseCount(sport), own.length)}
                </span>
              </span>
            </label>
            {picked && (
              <fieldset className={styles.parts} aria-label={t.presets.sport[sport]}>
                <Part
                  title={t.presets.allExercises(exerciseCount(sport))}
                  had={had.sports.has(sport)}
                  checked={choice.sports.includes(sport)}
                  onChecked={(on) => onChoice({ ...choice, sports: toggled(choice.sports, sport, on) })}
                />
                {own.map((id) => {
                  const layout = LAYOUTS.get(id)
                  return (
                    <Part
                      key={id}
                      title={names[id].name}
                      body={
                        layout?.plan
                          ? t.presets.weeks(layout.weeks, layout.days)
                          : t.presets.sessions(layout?.days ?? 0)
                      }
                      had={had.programs.has(id)}
                      checked={choice.programs.includes(id)}
                      onChecked={(on) => onChoice({ ...choice, programs: toggled(choice.programs, id, on) })}
                    />
                  )
                })}
              </fieldset>
            )}
          </div>
        )
      })}
    </fieldset>
  )
}

interface PartProps {
  title: string
  body?: string
  /** In the library already: ticked for good. */
  had: boolean
  checked: boolean
  onChecked: (on: boolean) => void
}

function Part({ title, body, had, checked, onChecked }: PartProps) {
  const t = useT()
  const line = had ? t.presets.had : body
  return (
    <label className={styles.part}>
      <input type="checkbox" checked={had || checked} disabled={had} onChange={(e) => onChecked(e.target.checked)} />
      <span className={styles.text}>
        <span>{title}</span>
        {line && <span className={styles.body}>{line}</span>}
      </span>
    </label>
  )
}
