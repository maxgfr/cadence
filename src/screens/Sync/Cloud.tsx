import { Copy, Eye, EyeOff } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { useT } from '../../app/i18n.tsx'
import { useCloud } from '../../app/sync/cloud.tsx'
import { useToast } from '../../app/toast.tsx'
import { CloudKey, type CloudKind, CloudTarget } from '../../core/sync/cloudConfig.ts'
import { newPairingKey } from '../../core/sync/crypto.ts'
import { Button } from '../../ui/components/Button.tsx'
import { Field } from '../../ui/components/Field.tsx'
import { IconButton } from '../../ui/components/IconButton.tsx'
import { ListGroup, ListRow } from '../../ui/components/List.tsx'
import { Segmented } from '../../ui/components/Segmented.tsx'
import { Screen } from '../../ui/shell/Screen.tsx'
import settingsStyles from '../Settings/Settings.module.css'
import styles from './Sync.module.css'

const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new'

/** What is typed, for every kind at once: going from one to another and back loses nothing. */
const EMPTY = {
  repo: '',
  token: '',
  path: 'cadence.bin',
  endpoint: '',
  region: '',
  bucket: '',
  accessKeyId: '',
  secretAccessKey: '',
  url: '',
  user: '',
  password: '',
}
type Values = typeof EMPTY
type Name = keyof Values

const FIELDS: Record<CloudKind, readonly Name[]> = {
  github: ['repo', 'token', 'path'],
  s3: ['endpoint', 'region', 'bucket', 'accessKeyId', 'secretAccessKey', 'path'],
  webdav: ['url', 'user', 'password'],
}
const SECRET: readonly Name[] = ['token', 'secretAccessKey', 'password']
const EXAMPLES: Partial<Values> = {
  repo: 'me/cadence-data',
  endpoint: 'https://s3.eu-west-3.amazonaws.com',
  region: 'eu-west-3',
  url: 'https://cloud.example.com/remote.php/dav/files/me/cadence.bin',
}

const corsSettings = () =>
  JSON.stringify(
    [
      {
        AllowedOrigins: [location.origin],
        AllowedMethods: ['GET', 'PUT'],
        AllowedHeaders: ['*'],
        ExposeHeaders: ['ETag'],
      },
    ],
    null,
    2,
  )

/** What a target is called on screen: never its credentials. */
const nameOf = (t: CloudTarget) =>
  t.kind === 'github'
    ? `${t.repo} · ${t.path}`
    : t.kind === 's3'
      ? `${t.bucket} · ${t.path}`
      : new URL(t.url).host + new URL(t.url).pathname

/** Sync with the athlete's own storage: the form until it works once, then its state and one button. */
export function Cloud() {
  const t = useT()
  const c = t.cloud
  const cloud = useCloud()
  const toast = useToast()
  const [editing, setEditing] = useState(false)
  const { config } = cloud

  const copy = async (text: string, said: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(said)
    } catch {
      // No clipboard here: the text is on screen to be selected.
    }
  }

  return (
    <Screen title={c.title} back={{ href: '/settings', label: t.settings.title }}>
      {cloud.loaded &&
        (config && !editing ? (
          <div className={styles.stack}>
            <ListGroup title={c.title} hideTitle footer={c.stays}>
              <ListRow
                wrap
                title={c.on(c.kinds[config.target.kind])}
                subtitle={
                  <>
                    <span className={styles.file}>{nameOf(config.target)}</span>
                    <span className={styles.hint} role="status">
                      {cloud.syncing ? c.syncing : cloud.last ? c.lastSynced(cloud.last.toLocaleString()) : c.never}
                    </span>
                  </>
                }
                trailing={
                  <Button
                    variant="primary"
                    loading={cloud.syncing}
                    onClick={async () => {
                      if ((await cloud.sync()).ok) toast(c.upToDate)
                    }}
                  >
                    {c.syncNow}
                  </Button>
                }
              />
            </ListGroup>
            {cloud.failure && !cloud.syncing && (
              <p className={styles.error} role="alert">
                {c.errors[cloud.failure]}
              </p>
            )}
            <Segmented
              label={c.auto}
              options={[
                { value: 'on', label: c.autoOn },
                { value: 'off', label: c.autoOff },
              ]}
              value={config.auto ? 'on' : 'off'}
              onChange={(v) => cloud.setAuto(v === 'on').catch(() => toast(c.notStored))}
            />
            {config.auto && <p className={styles.hint}>{c.autoHint}</p>}
            <p className={styles.note}>{c.otherDevice}</p>
            <div className={settingsStyles.row}>
              <Button variant="secondary" onClick={() => copy(config.key, c.keyCopied)}>
                {c.copyKey}
              </Button>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {c.change}
              </Button>
              <Button
                variant="plain"
                onClick={async () => {
                  try {
                    await cloud.turnOff()
                    toast(c.turnedOff)
                  } catch {
                    toast(c.notStored)
                  }
                }}
              >
                {c.turnOff}
              </Button>
            </div>
          </div>
        ) : (
          <CloudForm copy={copy} onDone={() => setEditing(false)} onCancel={config && (() => setEditing(false))} />
        ))}
    </Screen>
  )
}

function CloudForm({
  copy,
  onDone,
  onCancel,
}: {
  copy: (text: string, said: string) => Promise<void>
  onDone: () => void
  onCancel: (() => void) | undefined
}) {
  const t = useT()
  const c = t.cloud
  const cloud = useCloud()
  const toast = useToast()
  const [kind, setKind] = useState<CloudKind>(cloud.config?.target.kind ?? 'github')
  const [values, setValues] = useState<Values>({ ...EMPTY, ...cloud.config?.target })
  const [key, setKey] = useState(cloud.config?.key ?? '')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [wrong, setWrong] = useState<Partial<Record<Name | 'key', string>>>({})

  // A first device keeps this one; another replaces it with the first one's.
  useEffect(() => {
    setKey((k) => k || newPairingKey())
  }, [])

  const labels: Record<Name, string> = {
    ...c.webdav,
    ...c.s3,
    repo: c.github.repo,
    token: c.github.token,
    path: c.path,
  }
  const hints: Partial<Record<Name, string>> = {
    repo: c.github.repoHint,
    token: c.github.tokenHint,
    endpoint: c.s3.endpointHint,
    url: c.webdav.urlHint,
    password: c.webdav.passwordHint,
  }
  const refusal = (name: Name) =>
    name === 'repo'
      ? c.invalid.repo
      : name === 'path'
        ? c.invalid.path
        : name === 'url' || name === 'endpoint'
          ? c.invalid.address
          : c.invalid.required

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const target = CloudTarget.safeParse({ kind, ...Object.fromEntries(FIELDS[kind].map((n) => [n, values[n]])) })
    const secret = CloudKey.safeParse(key)
    const refused = new Set(target.error?.issues.map((i) => i.path[0]))
    const found = Object.fromEntries(FIELDS[kind].filter((n) => refused.has(n)).map((n) => [n, refusal(n)]))
    setWrong({ ...found, ...(secret.success ? {} : { key: c.invalid.key }) })
    setError(undefined)
    if (!target.success || !secret.success) return
    setBusy(true)
    try {
      const done = await cloud.connect({
        target: target.data,
        key: secret.data,
        auto: cloud.config?.auto ?? true,
        savedAt: new Date().toISOString(),
      })
      if (done.ok) {
        toast(c.upToDate)
        onDone()
      } else setError(c.errors[done.code])
    } catch {
      // Credentials are only ever stored encrypted: when that fails, nothing is stored.
      setError(c.notStored)
    } finally {
      setBusy(false)
    }
  }

  const field = (name: Name) => (
    <Field
      key={name}
      label={labels[name]}
      type={SECRET.includes(name) && !shown ? 'password' : 'text'}
      inputMode={name === 'url' || name === 'endpoint' ? 'url' : 'text'}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      placeholder={EXAMPLES[name]}
      value={values[name]}
      onChange={(e) => setValues({ ...values, [name]: e.target.value })}
      {...(hints[name] ? { hint: hints[name] } : {})}
      {...(wrong[name] ? { error: wrong[name] } : {})}
    />
  )

  return (
    <form className={styles.stack} onSubmit={submit} noValidate>
      <p className={styles.lead}>{c.lead}</p>
      <Segmented
        label={c.where}
        options={(['github', 's3', 'webdav'] as const).map((k) => ({ value: k, label: c.kinds[k] }))}
        value={kind}
        onChange={(k) => {
          setKind(k)
          setWrong({})
          setError(undefined)
        }}
      />
      {FIELDS[kind].map(field)}
      {kind === 'github' && (
        <p className={styles.hint}>
          <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">
            {c.github.tokenLink}
          </a>
        </p>
      )}
      {kind === 's3' && (
        <div className={styles.note}>
          <p>{c.s3.permissions}</p>
          <p>{c.s3.cors}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable block must be reachable with the keyboard */}
          <pre className={styles.code} tabIndex={0}>
            {corsSettings()}
          </pre>
          <Button onClick={() => copy(corsSettings(), c.s3.corsCopied)}>{c.s3.copyCors}</Button>
        </div>
      )}
      <div className={settingsStyles.keyRow}>
        <Field
          label={c.key}
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          {...(wrong.key ? { error: wrong.key } : {})}
        />
        <span className={styles.keyActions}>
          <IconButton icon={Copy} label={c.copyKey} onClick={() => copy(key, c.keyCopied)} />
          <IconButton icon={shown ? EyeOff : Eye} label={shown ? c.hide : c.show} onClick={() => setShown(!shown)} />
        </span>
      </div>
      <p className={styles.hint}>{c.keyHint}</p>
      <div className={settingsStyles.privacy}>
        <p>{c.goes}</p>
        <p>{c.stays}</p>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" size="large" full loading={busy}>
        {c.save}
      </Button>
      {onCancel && (
        <Button variant="plain" full onClick={onCancel}>
          {t.common.cancel}
        </Button>
      )}
    </form>
  )
}
