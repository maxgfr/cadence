import { useState } from 'react'
import { useLocation } from 'wouter'
import { useData } from '../../app/data.tsx'
import { useLocale, useT } from '../../app/i18n.tsx'
import { LANGUAGE_NAMES, LOCALES } from '../../core/i18n/locale.ts'
import type { Mode, Settings } from '../../core/model/schemas.ts'
import { PRESET_SPORTS } from '../../core/presets/catalog.ts'
import { Button } from '../../ui/components/Button.tsx'
import { RadioCards } from '../../ui/components/RadioCards.tsx'
import { Segmented } from '../../ui/components/Segmented.tsx'
import { anyPreset, NO_PRESETS, PresetPicker } from '../../ui/PresetPicker.tsx'
import styles from './Welcome.module.css'

/** The two modes, in the displayed language (Welcome and Settings). */
export function useModeOptions(): readonly { value: Mode; title: string; body: string }[] {
  const t = useT()
  return [
    { value: 'normal', title: t.welcome.normalTitle, body: t.welcome.normalBody },
    { value: 'advanced', title: t.welcome.advancedTitle, body: t.welcome.advancedBody },
  ]
}

/** First run: the language, the choices that change every screen, then straight to Today. */
export function Welcome() {
  const { settings, updateSettings, loadPreset, loadDemo } = useData()
  const [, navigate] = useLocation()
  const t = useT()
  const locale = useLocale()
  const modeOptions = useModeOptions()
  const [choice, setChoice] = useState(NO_PRESETS)
  const [mode, setMode] = useState<Mode>(settings.mode)
  const [weightUnit, setWeightUnit] = useState<Settings['weightUnit']>(settings.weightUnit)
  const [distanceUnit, setDistanceUnit] = useState<Settings['distanceUnit']>(settings.distanceUnit)
  const [busy, setBusy] = useState(false)
  /** Leaves this screen for Today, with what was asked for. */
  const start = async (load: () => Promise<unknown>) => {
    setBusy(true)
    await load()
    await updateSettings({ mode, weightUnit, distanceUnit, onboarded: true })
    // Today takes this screen's place: it starts at its top, not where the button was.
    window.scrollTo(0, 0)
  }

  return (
    <main className={styles.welcome}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <svg className={styles.mark} viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="14" />
            <path d="M17 42h7l5-20 6 25 5-15h7" />
          </svg>
          <h1 className={styles.title}>{t.common.appName}</h1>
          <p className={styles.lead}>{t.welcome.lead}</p>
        </header>
        <Segmented
          label={t.settings.language}
          options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l], lang: l }))}
          value={locale}
          onChange={(language) => updateSettings({ language })}
        />
        <RadioCards label={t.welcome.detailQuestion} options={modeOptions} value={mode} onChange={setMode} />
        <div className={styles.units}>
          <Segmented
            label={t.common.weight}
            options={[
              { value: 'kg', label: 'kg' },
              { value: 'lb', label: 'lb' },
            ]}
            value={weightUnit}
            onChange={setWeightUnit}
          />
          <Segmented
            label={t.common.distance}
            options={[
              { value: 'm', label: t.welcome.metres },
              { value: 'yd', label: t.welcome.yards },
            ]}
            value={distanceUnit}
            onChange={setDistanceUnit}
          />
        </div>
        <p className={styles.note}>{t.welcome.note}</p>
        <PresetPicker choice={choice} onChoice={setChoice} />
        <Button variant="primary" size="large" full loading={busy} onClick={() => start(() => loadPreset(choice))}>
          {anyPreset(choice) ? t.welcome.start : t.welcome.startEmpty}
        </Button>
        <Button variant="plain" full disabled={busy} onClick={() => start(() => loadDemo(PRESET_SPORTS))}>
          {t.welcome.tryDemo}
        </Button>
        {/* Cadence already used elsewhere: this device starts with everything from there. */}
        <Button variant="plain" full onClick={() => navigate('/settings/sync')}>
          {t.welcome.syncInstead}
        </Button>
      </div>
    </main>
  )
}
