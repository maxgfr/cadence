import { useState } from 'react'
import { Link } from 'wouter'
import { useData } from '../../app/data.tsx'
import { useT } from '../../app/i18n.tsx'
import { useToast } from '../../app/toast.tsx'
import { demoRemoval, demoSports } from '../../core/demo/demo.ts'
import { PRESET_COLORS, PRESET_SPORTS, type PresetSport } from '../../core/presets/catalog.ts'
import picker from '../../ui/ChoiceCards.module.css'
import { Button } from '../../ui/components/Button.tsx'
import { ColorDot } from '../../ui/components/Discipline.tsx'
import { Screen } from '../../ui/shell/Screen.tsx'
import styles from './Settings.module.css'

/** Load example data to see the records and charts at work, or take it away again. */
export function Demo() {
  const data = useData()
  const toast = useToast()
  const t = useT()
  const d = t.settings.demoPage
  const [sports, setSports] = useState<PresetSport[]>([])
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const loaded = demoSports(data)
  const left = PRESET_SPORTS.filter((s) => !loaded.includes(s))
  const removal = demoRemoval(data)
  const demoCount = Object.values(removal).reduce((n, ids) => n + ids.length, 0)
  return (
    <Screen title={t.settings.demo} subtitle={d.subtitle} back={{ href: '/settings', label: t.settings.title }}>
      {left.length > 0 && (
        <>
          <fieldset className={picker.group}>
            <legend className={picker.legend}>{d.legend}</legend>
            {left.map((s) => (
              <label key={s} className={picker.card}>
                <input
                  type="checkbox"
                  checked={sports.includes(s)}
                  onChange={(e) => setSports(e.target.checked ? [...sports, s] : sports.filter((x) => x !== s))}
                />
                <span className={picker.text}>
                  <span className={picker.title}>
                    <ColorDot color={PRESET_COLORS[s]} />
                    {t.presets.sport[s]}
                  </span>
                  <span className={picker.body}>{d.sport}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button
            variant="primary"
            size="large"
            full
            disabled={sports.length === 0}
            loading={busy}
            onClick={async () => {
              setBusy(true)
              await data.loadDemo(sports)
              setBusy(false)
              setSports([])
              toast(d.loaded)
            }}
          >
            {sports.length === 0 ? d.pickSport : d.load}
          </Button>
        </>
      )}
      <p className={styles.muted}>
        {d.real} <Link href="/settings/presets">{t.presets.title}</Link>.
      </p>
      {demoCount > 0 && (
        <section className={styles.section} aria-labelledby="remove-title">
          <h2 id="remove-title" className={styles.title}>
            {d.remove}
          </h2>
          <p className={styles.muted}>
            {d.contents(
              removal.programs.length,
              removal.sessions.length,
              removal.goals.length,
              removal.exercises.length,
              removal.disciplines.length,
            )}
          </p>
          {confirm ? (
            <div className={styles.danger}>
              <p>{d.removeConfirm}</p>
              <div className={styles.row}>
                <Button
                  variant="danger"
                  onClick={async () => {
                    await data.removeDemo()
                    setConfirm(false)
                    toast(d.removed)
                  }}
                >
                  {d.remove}
                </Button>
                <Button variant="plain" onClick={() => setConfirm(false)}>
                  {d.keep}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="plain" onClick={() => setConfirm(true)}>
              {d.removeEllipsis}
            </Button>
          )}
        </section>
      )}
    </Screen>
  )
}
