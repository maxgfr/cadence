import {
  Cloud as CloudIcon,
  Database,
  Download,
  Dumbbell,
  ExternalLink,
  Info,
  LayoutTemplate,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAi } from '../../app/ai.tsx'
import { BUILD } from '../../app/buildInfo.ts'
import { useData } from '../../app/data.tsx'
import { useDraft } from '../../app/drafts.tsx'
import { useLocale, useT } from '../../app/i18n.tsx'
import { askedLocale } from '../../app/locale.ts'
import { useCloud } from '../../app/sync/cloud.tsx'
import { lastSynced } from '../../app/sync/lastSync.ts'
import { useToast } from '../../app/toast.tsx'
import { browserUpdateHost } from '../../app/update.ts'
import { LANGUAGE_NAMES, LOCALES } from '../../core/i18n/locale.ts'
import { type Backup, ExerciseLanguage, Language } from '../../core/model/schemas.ts'
import { BackupError, parseBackup, sessionsCsv } from '../../core/storage/backup.ts'
import { checkForUpdate, type UpdateStatus } from '../../core/update/update.ts'
import { Button } from '../../ui/components/Button.tsx'
import { ListGroup, ListRow } from '../../ui/components/List.tsx'
import { RadioCards } from '../../ui/components/RadioCards.tsx'
import { Segmented } from '../../ui/components/Segmented.tsx'
import { SelectField } from '../../ui/components/SelectField.tsx'
import { download } from '../../ui/download.ts'
import { Screen } from '../../ui/shell/Screen.tsx'
import { useModeOptions } from '../Onboarding/Welcome.tsx'
import { ExportSheet } from './ExportSheet.tsx'
import { ImportSheet } from './ImportSheet.tsx'
import styles from './Settings.module.css'

function usePersisted(): [boolean | undefined, () => Promise<void>] {
  const [persisted, setPersisted] = useState<boolean>()
  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(undefined))
  }, [])
  return [
    persisted,
    async () => {
      const ok = (await navigator.storage?.persist?.()) ?? false
      setPersisted(ok)
    },
  ]
}

/** The app's version, with a check for a newer one that reloads the page on it when there is. */
function VersionRow() {
  const t = useT()
  const [status, setStatus] = useState<UpdateStatus>('idle')
  const busy = status === 'checking' || status === 'updating'
  return (
    <ListRow
      wrap
      leading={<Info size={20} strokeWidth={1.75} />}
      title={t.common.appName}
      subtitle={
        <>
          {t.settings.version(BUILD.version, BUILD.commit)}
          <span className={styles.updateStatus} role="status">
            {status === 'idle' ? '' : t.settings.update[status]}
          </span>
        </>
      }
      trailing={
        <Button loading={busy} onClick={() => checkForUpdate(browserUpdateHost, setStatus)}>
          {t.settings.checkUpdates}
        </Button>
      }
    />
  )
}

export function Settings() {
  const data = useData()
  const ai = useAi()
  const cloud = useCloud()
  const toast = useToast()
  const { forget } = useDraft()
  const t = useT()
  const locale = useLocale()
  const modeOptions = useModeOptions()
  const s = data.settings
  const file = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string>()
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState<Backup>()
  const [confirmErase, setConfirmErase] = useState(false)
  const [erasing, setErasing] = useState(false)
  const [persisted, persist] = usePersisted()

  return (
    <Screen title={t.settings.title}>
      <section className={styles.section} aria-labelledby="language-title">
        <h2 id="language-title" className={styles.title}>
          {t.settings.language}
        </h2>
        <div className={styles.panel}>
          <SelectField
            label={t.settings.language}
            hideLabel
            value={askedLocale() ?? s.language ?? 'en'}
            options={[
              { value: 'system', label: t.settings.languageSystem },
              ...LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] })),
            ]}
            onChange={(e) => data.updateSettings({ language: Language.parse(e.target.value) })}
          />
          <SelectField
            label={t.settings.exerciseLanguage}
            hint={t.settings.exerciseLanguageHint}
            value={s.exerciseLanguage}
            options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))}
            onChange={(e) => data.updateSettings({ exerciseLanguage: ExerciseLanguage.parse(e.target.value) })}
          />
        </div>
      </section>

      <section className={styles.section} aria-labelledby="mode-title">
        <h2 id="mode-title" className={styles.title}>
          {t.settings.mode}
        </h2>
        <RadioCards
          label={t.settings.mode}
          hideLabel
          options={modeOptions}
          value={s.mode}
          onChange={(mode) => data.updateSettings({ mode })}
        />
      </section>

      <section className={styles.section} aria-labelledby="units-title">
        <h2 id="units-title" className={styles.title}>
          {t.settings.units}
        </h2>
        <div className={styles.panel}>
          <div className={styles.pair}>
            <Segmented
              label={t.common.weight}
              options={[
                { value: 'kg', label: 'kg' },
                { value: 'lb', label: 'lb' },
              ]}
              value={s.weightUnit}
              onChange={(weightUnit) => data.updateSettings({ weightUnit })}
            />
            <Segmented
              label={t.common.distance}
              options={[
                { value: 'm', label: t.settings.metres },
                { value: 'yd', label: t.settings.yards },
              ]}
              value={s.distanceUnit}
              onChange={(distanceUnit) => data.updateSettings({ distanceUnit })}
            />
          </div>
          <div className={styles.pair}>
            <Segmented
              label={t.settings.weekStart}
              options={[
                { value: '1', label: t.settings.monday },
                { value: '0', label: t.settings.sunday },
              ]}
              value={String(s.weekStart) as '0' | '1'}
              onChange={(v) => data.updateSettings({ weekStart: v === '0' ? 0 : 1 })}
            />
          </div>
          <Segmented
            label={t.settings.appearance}
            options={[
              { value: 'system', label: t.settings.themeSystem },
              { value: 'light', label: t.settings.themeLight },
              { value: 'dark', label: t.settings.themeDark },
            ]}
            value={s.theme}
            onChange={(theme) => data.updateSettings({ theme })}
          />
        </div>
      </section>

      <ListGroup title={t.settings.training}>
        <ListRow
          leading={<Sparkles size={20} strokeWidth={1.75} />}
          title={t.settings.aiDesign}
          subtitle={ai.ready ? (ai.config.modelId ?? t.settings.aiOn) : t.settings.aiOff}
          href="/settings/ai"
        />
        <ListRow
          leading={<Dumbbell size={20} strokeWidth={1.75} />}
          title={t.presets.title}
          subtitle={t.presets.row}
          href="/settings/presets"
        />
        <ListRow
          leading={<LayoutTemplate size={20} strokeWidth={1.75} />}
          title={t.settings.demo}
          subtitle={t.settings.demoRow}
          href="/settings/demo"
        />
      </ListGroup>

      <ListGroup title={t.settings.yourData} footer={t.settings.yourDataFooter}>
        <ListRow
          leading={<RefreshCw size={20} strokeWidth={1.75} />}
          title={t.sync.row}
          subtitle={(() => {
            const last = lastSynced()
            return last ? t.sync.lastSynced(last.toLocaleString()) : t.sync.rowHint
          })()}
          href="/settings/sync"
        />
        <ListRow
          leading={<CloudIcon size={20} strokeWidth={1.75} />}
          title={t.cloud.row}
          subtitle={
            !cloud.config
              ? t.cloud.rowHint
              : cloud.failure
                ? t.cloud.rowFailed
                : cloud.last
                  ? t.cloud.lastSynced(cloud.last.toLocaleString())
                  : t.cloud.never
          }
          href="/settings/cloud"
        />
        <ListRow
          leading={<Download size={20} strokeWidth={1.75} />}
          title={t.settings.exportBackup}
          subtitle={t.settings.exportBackupHint}
          onClick={() => setExporting(true)}
        />
        <ListRow
          leading={<Upload size={20} strokeWidth={1.75} />}
          title={t.settings.importBackup}
          subtitle={t.settings.importBackupHint}
          onClick={() => file.current?.click()}
        />
        <ListRow
          leading={<Database size={20} strokeWidth={1.75} />}
          title={t.settings.exportCsv}
          subtitle={t.settings.exportCsvHint}
          onClick={() =>
            download(
              `cadence-sessions-${data.today}.csv`,
              // The mark first, or Excel reads accented names as another encoding.
              `\uFEFF${sessionsCsv(data.sessions, data.index, data.disciplineIndex)}`,
              'text/csv',
            )
          }
        />
        {persisted === false && (
          <ListRow
            leading={<ShieldCheck size={20} strokeWidth={1.75} />}
            title={t.settings.protect}
            subtitle={t.settings.protectHint}
            onClick={async () => {
              await persist()
            }}
          />
        )}
      </ListGroup>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        aria-label={t.settings.backupFile}
        tabIndex={-1}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setImportError(undefined)
          try {
            setImporting(parseBackup(await f.text()))
          } catch (err) {
            setImportError(err instanceof BackupError ? err.message : t.settings.unreadable)
          }
        }}
      />
      <ExportSheet open={exporting} onClose={() => setExporting(false)} />
      <ImportSheet file={importing} onClose={() => setImporting(undefined)} />
      {importError && (
        <p className={styles.error} role="alert">
          {importError}
        </p>
      )}

      <section className={styles.section} aria-labelledby="erase-title">
        <h2 id="erase-title" className={styles.title}>
          {t.settings.erase}
        </h2>
        {confirmErase ? (
          <div className={styles.danger}>
            <p>{t.settings.eraseConfirm}</p>
            {cloud.config && <p>{t.cloud.eraseNote}</p>}
            <div className={styles.row}>
              <Button
                variant="danger"
                // Pressed twice, it would erase nothing the second time, and that is what Undo would bring back.
                loading={erasing}
                onClick={async () => {
                  setErasing(true)
                  const auto = cloud.config?.auto
                  // First: a sync would bring it all back.
                  try {
                    await cloud.setAuto(false)
                  } catch {
                    setErasing(false)
                    toast(t.cloud.notStored)
                    return
                  }
                  const undo = await data.erase().finally(() => setErasing(false))
                  setConfirmErase(false)
                  const remember = forget()
                  toast(t.settings.erased, [
                    {
                      label: t.forms.undo,
                      onClick: async () => {
                        await undo()
                        remember()
                        if (auto) await cloud.setAuto(true)
                      },
                    },
                  ])
                }}
              >
                {t.settings.eraseEverything}
              </Button>
              <Button variant="plain" onClick={() => setConfirmErase(false)}>
                {t.common.cancel}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="plain" onClick={() => setConfirmErase(true)}>
            {t.settings.eraseAll}
          </Button>
        )}
      </section>

      <ListGroup title={t.settings.about}>
        <VersionRow />
        <li className={styles.linkRow}>
          <a
            href={locale === 'fr' ? './about/fr/' : './about/'}
            target="_blank"
            rel="noreferrer"
            className={styles.link}
          >
            <ExternalLink size={20} strokeWidth={1.75} aria-hidden="true" />
            {t.settings.aboutPage}
          </a>
        </li>
        <li className={styles.linkRow}>
          <a href="https://github.com/maxgfr/cadence" target="_blank" rel="noreferrer" className={styles.link}>
            <ExternalLink size={20} strokeWidth={1.75} aria-hidden="true" />
            {t.settings.sourceCode}
          </a>
        </li>
      </ListGroup>
      <p className={styles.footnote}>{t.settings.footnote}</p>
    </Screen>
  )
}
