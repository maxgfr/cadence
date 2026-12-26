import { useState } from 'react'
import { useCoachScreen } from '../../app/coach.tsx'
import { useData } from '../../app/data.tsx'
import { useT } from '../../app/i18n.tsx'
import { useToast } from '../../app/toast.tsx'
import { Button } from '../../ui/components/Button.tsx'
import { anyPreset, NO_PRESETS, PresetPicker } from '../../ui/PresetPicker.tsx'
import { Screen } from '../../ui/shell/Screen.tsx'
import styles from './Settings.module.css'

/** Adds real exercise libraries and programs; every exercise of a sport from the web is the coach's, offered here. */
export function Presets() {
  const data = useData()
  const toast = useToast()
  const t = useT()
  const p = t.presets
  const [choice, setChoice] = useState(NO_PRESETS)
  const [busy, setBusy] = useState(false)
  useCoachScreen({
    where: 'Presets: ready-made exercise libraries and programs they can add',
    starters: [p.starterGym, p.starterSport],
  })
  return (
    <Screen title={p.title} subtitle={p.subtitle} back={{ href: '/settings', label: t.settings.title }}>
      <PresetPicker choice={choice} onChoice={setChoice} />
      <Button
        variant="primary"
        size="large"
        full
        disabled={!anyPreset(choice)}
        loading={busy}
        onClick={async () => {
          setBusy(true)
          const added = await data.loadPreset(choice)
          setBusy(false)
          setChoice(NO_PRESETS)
          toast(p.loaded(added.exercises, added.programs))
        }}
      >
        {anyPreset(choice) ? p.load : p.pick}
      </Button>
      <p className={styles.muted}>{p.again}</p>
      <section className={styles.section} aria-labelledby="presets-web-title">
        <h2 id="presets-web-title" className={styles.title}>
          {p.webTitle}
        </h2>
        <p className={styles.muted}>{p.webBody}</p>
      </section>
    </Screen>
  )
}
