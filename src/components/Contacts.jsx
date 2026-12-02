
import { useEffect, useRef, useState } from 'preact/hooks'

import {
  Button, Card, Text, Title3, Badge, Field,
  MessageBar, MessageBarBody, Divider, Spinner, Link, ProgressBar, makeStyles, tokens
} from '@fluentui/react-components'

import {
  AddRegular, ArrowDownloadRegular, ArrowSyncRegular, CheckmarkCircleRegular,
  DeleteRegular, PauseRegular, PlayRegular, SendRegular
} from '@fluentui/react-icons'

import { Transfer } from '../core/transfer.js'
import { list, readFile, remove } from '../core/vfs.js'
import { PeerSession } from '../core/session.js'
import {
  loadStates,
  recordState,
  touchContact
} from '../core/contacts.js'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    width: '100%'
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    padding: '20px',
    borderRadius: tokens.borderRadiusLarge
  },
  heading: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  contactList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: 0,
    margin: 0,
    listStyleType: 'none'
  },
  contact: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%'
  },
  contactButton: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'flex-start',
    height: 'auto',
    minHeight: '64px',
    padding: '12px',
    display: 'flex',
    alignItems: 'center',
    gap: '12px'
  },
  contactInfo: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    minWidth: 0,
    overflow: 'hidden'
  },
  contactName: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '100%'
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  },
  status: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '16px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2
  },
  statusInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  fileInput: {
    width: '100%',
    padding: '10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium
  },
  fileInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2
  },
  indicator: {
    width: '9px',
    height: '9px',
    flexShrink: 0,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralForeground3
  },
  connected: {
    backgroundColor: tokens.colorPaletteGreenForeground1
  },
  waiting: {
    backgroundColor: tokens.colorPaletteYellowForeground1
  },
  reconnecting: {
    backgroundColor: tokens.colorPaletteMarigoldForeground1
  },
  error: {
    color: tokens.colorPaletteRedForeground1
  },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  }
})

function ago(ts) {
  if (!ts) return 'never connected'

  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))

  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`

  return `${Math.floor(s / 86400)} d ago`
}
function formatSize(bytes) {
  const i = Math.min(3, Math.floor(Math.log2(bytes || 1) / 10))
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${['B', 'KB', 'MB', 'GB'][i]}`
}
const LABEL = {
  idle: 'Idle',
  waiting: 'Waiting for peer',
  negotiating: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  stopped: 'Offline'
}

function getBadgeColor(state) {
  if (state === 'connected') return 'success'
  if (state === 'failed') return 'danger'
  if (state === 'reconnecting') return 'warning'
  if (state === 'stopped') return 'subtle'

  return 'informative'
}
function TransferCard({ t, dir, transfer, onDownloadPending }) {
  const styles = useStyles()
  const out = dir === 'out'
  const value = out ? t.acked : t.received
  const label =
    t.status === 'done' ? 'Complete'
    : t.status === 'offered' ? 'Choose where to save this file'
    : t.status === 'waiting' ? 'Waiting for the receiver to accept'
    : t.paused ? 'Paused'
    : t.peerPaused ? `Paused by ${out ? 'receiver' : 'sender'}`
    : out ? 'Sending' : 'Receiving'

  return (
    <Card className={styles.card}>
      <div class={styles.heading}>
        <Title3>{out ? 'Sending' : 'Receiving'}</Title3>
        <Text weight="semibold">{t.name}</Text>
        <Text size={200}>{label} · {formatSize(value)} / {formatSize(t.size)}</Text>
      </div>
      <ProgressBar value={value} max={t.size || 1} />
      <div class={styles.actions}>
        {t.status === 'offered' && (
          <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => transfer.accept()}>
            Save as...
          </Button>
        )}
        {t.status === (out ? 'sending' : 'receiving') && (
          <Button icon={t.paused ? <PlayRegular /> : <PauseRegular />} onClick={() => transfer.toggle(dir)}>
            {t.paused ? 'Resume' : 'Pause'}
          </Button>
        )}
        {t.status !== 'done' && (
          <Button onClick={() => transfer.cancel(dir)}>{t.status === 'offered' ? 'Decline' : 'Cancel'}</Button>
        )}
        {t.url && <Link href={t.url} download={t.name}>Download file</Link>}
        {t.pendingPath && (
          <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => onDownloadPending({ path: t.pendingPath, name: t.name })}>
            Download file
          </Button>
        )}
      </div>
    </Card>
  )
}

function ContactsContent({
  profile,
  contacts,
  activeId,
  adopt,
  manualOnly = false,
  connectionMode = 'manual',
  onSelect,
  onAdd,
  onRemove,
  onContactUpdated
}) {
  const styles = useStyles()

  const [sending, setSending] = useState(false)
  const [receivedFiles, setReceivedFiles] = useState([])
  const [sessionState, setSessionState] = useState('idle')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(() => loadStates())
  const [selectedFile, setSelectedFile] = useState(null)
  const [xfer, setXfer] = useState({})
  const [pendingFiles, setPendingFiles] = useState([])

  const refreshPending = async () => {
    try {
      const items = await list('/pending')
      setPendingFiles(items.filter((item) => item.type === 'file'))
    } catch {
      // ignore if OPFS is unavailable
    }
  }

  const downloadPending = async (file) => {
    try {
      const res = await readFile(file.path)
      if (!res) {
        await refreshPending()
        return
      }
      const url = URL.createObjectURL(new Blob([res.data]))
      const a = document.createElement('a')
      a.href = url
      a.download = file.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      await remove(file.path)
      await refreshPending()
    } catch (e) {
      setError(e?.message || 'Failed to download pending file')
    }
  }

  useEffect(() => {
    refreshPending()
  }, [])

  useEffect(() => {
    if (xfer.in?.status === 'done') refreshPending()
  }, [xfer.in?.status])

  const transferRef = useRef(null)
  const pendingFileRef = useRef(null)
  const receivedUrlsRef = useRef([])
  const fileInputRef = useRef(null)
  const sessionRef = useRef(null)

  useEffect(() => {
    setError('')
    setSelectedFile(null)
    setXfer({})

    if (!activeId) {
      setSessionState('idle')
      return
    }

    const contact = contacts.find((c) => c.id === activeId)

    if (!contact) return

    const session = connectionMode === 'peer'
      ? new PeerSession({
          profile,
          contact,
          peer: adopt?.contactId === activeId ? adopt.peer : null
        })
      : new ContactSession({ profile, contact })
    const transfer = new Transfer(session, setXfer, (err) => setError(err.message))

    transferRef.current = transfer
    setSessionState('waiting')

    const offs = [
      session.on('state', (state) => {
        setSessionState(state)

        if (state !== 'connected' && state !== 'reconnecting') transfer.abort()

        if (!manualOnly) setSaved(recordState(contact.id, state))

        if (state === 'connected') {
          setError('')

          if (!manualOnly) {
            touchContact(contact)
              .then((next) => onContactUpdated?.(next))
              .catch(() => {})
          }
        }
      }),
      session.on('error', (err) => setError(err.message || 'Connection error')),
      session.on('message', (message) => transfer.handle(message))
    ]

    if (adopt && adopt.contactId === activeId) {
      session.adopt(adopt.link)
    } else {
      session.start()
    }

    return () => {
      offs.forEach((off) => off())
      transfer.dispose()
      session.stop()

      if (!manualOnly) setSaved(recordState(contact.id, 'offline'))
    }
  }, [activeId, manualOnly, connectionMode])

  const active = contacts.find((c) => c.id === activeId)


  function removeContact(contact) {
    if (confirm(`Remove ${contact.name}?`)) {
      onRemove(contact.id)
    }
  }

  return (
    <div class={styles.root}>
      {!manualOnly && (
        <Card className={styles.card}>
          <div class={styles.heading}>
            <Title3>Connections</Title3>
            <Text size={200}>
              {contacts.length} saved {contacts.length === 1 ? 'connection' : 'connections'}
            </Text>
          </div>

          {contacts.length === 0 ? (
            <Text size={300}>No saved connections yet.</Text>
          ) : (
            <ul class={styles.contactList}>
              {contacts.map((c) => {
                const isActive = c.id === activeId
                const state = isActive ? sessionState : 'stopped'

                const lastSeen =
                  saved[c.id]?.state === 'connected'
                    ? saved[c.id].at
                    : c.lastConnectedAt

                return (
                  <li key={c.id} class={styles.contact}>
                    <Button
                      appearance={isActive ? 'primary' : 'secondary'}
                      className={styles.contactButton}
                      onClick={() => onSelect(isActive ? null : c.id)}
                    >
                      <span
                        class={`${styles.indicator} ${
                          isActive && state === 'connected'
                            ? styles.connected
                            : isActive && state === 'waiting'
                              ? styles.waiting
                              : isActive && state === 'reconnecting'
                                ? styles.reconnecting
                                : ''
                        }`}
                      />

                      <span class={styles.contactInfo}>
                        <Text
                          weight="semibold"
                          className={styles.contactName}
                        >
                          {c.name}
                        </Text>

                        <Text size={200}>
                          {isActive
                            ? LABEL[state] || state
                            : `Last seen ${ago(lastSeen)}`}
                        </Text>
                      </span>
                    </Button>

                    <Button
                      appearance="subtle"
                      icon={<DeleteRegular />}
                      title="Remove contact"
                      aria-label={`Remove ${c.name}`}
                      onClick={() => removeContact(c)}
                    />
                  </li>
                )
              })}
            </ul>
          )}

          <Divider />

          <Button
            appearance="primary"
            icon={<AddRegular />}
            onClick={onAdd}
          >
            Add new connection
          </Button>
        </Card>
      )}

      {manualOnly && (
        <Card className={styles.card}>
          <div class={styles.heading}>
            <Title3>Manual session</Title3>

            <Text>
              Exchange invitation and answer JSON manually for every connection.
            </Text>
          </div>

          <Button
            appearance="secondary"
            icon={<AddRegular />}
            onClick={onAdd}
          >
            Start new session
          </Button>
        </Card>
      )}

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}

      {active && sessionState === 'waiting' && (
        <Card className={styles.card}>
          <div class={styles.status}>
            <Spinner size="medium" />

            <div class={styles.statusInfo}>
              <div>
                <Badge color="informative">Waiting</Badge>
              </div>
              <Title3>Waiting for {active.name}</Title3>
              <Text>
                The connection will be established as soon as {active.name}
                {' '}opens Pier and selects you.
              </Text>
            </div>
          </div>
        </Card>
      )}

      {active && sessionState === 'negotiating' && (
        <Card className={styles.card}>
          <div class={styles.status}>
            <Spinner size="medium" />

            <div class={styles.statusInfo}>
              <div>
                <Badge color="informative">Connecting</Badge>
              </div>
              <Title3>Connecting to {active.name}...</Title3>
            </div>
          </div>
        </Card>
      )}

      {active && sessionState === 'reconnecting' && (
        <Card className={styles.card}>
          <div class={styles.status}>
            <ArrowSyncRegular fontSize={24} />

            <div class={styles.statusInfo}>
              <div>
                <Badge color="warning">Reconnecting</Badge>
              </div>
              <Title3>Connection to {active.name} interrupted</Title3>
              <Text>Trying to restore it...</Text>
            </div>
          </div>
        </Card>
      )}

      {active && sessionState === 'connected' && (
        <>
          <Card className={styles.card}>
            <div class={styles.status}>
              <CheckmarkCircleRegular
                fontSize={28}
                primaryFill={tokens.colorPaletteGreenForeground1}
              />

              <div class={styles.statusInfo}>
                <div className={styles.badge}>
                  <Badge appearance="filled" color="success">
                    Connected
                  </Badge>
                </div>

                <Title3>Connected to {active.name}</Title3>
                <Text>Your peer data channel is open.</Text>
              </div>
            </div>
          </Card>

          <Card className={styles.card}>
            <div class={styles.heading}>
              <Title3>Send a file</Title3>
              <Text>Transfer a file directly to your connected peer.</Text>
            </div>

            <Field label="Select a file">
              <input
                class={styles.fileInput}
                type="file"
                onChange={(event) => setSelectedFile(event.currentTarget.files?.[0] || null)}
              />
            </Field>

            <Button
              appearance="primary"
              icon={<SendRegular />}
              disabled={!selectedFile || (xfer.out && xfer.out.status !== 'done')}
              onClick={() => transferRef.current.offer(selectedFile)}
            >
              Send file
            </Button>
          </Card>
        </>
      )}

      {xfer.out && <TransferCard t={xfer.out} dir="out" transfer={transferRef.current} onDownloadPending={downloadPending} />}
      {xfer.in && <TransferCard t={xfer.in} dir="in" transfer={transferRef.current} onDownloadPending={downloadPending} />}

      {pendingFiles.length > 0 && (
        <Card className={styles.card}>
          <div class={styles.heading}>
            <Title3>Pending downloads</Title3>
            <Text size={200}>Files stored in OPFS until you download them.</Text>
          </div>
          {pendingFiles.map((f) => (
            <div key={f.path} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <Text weight="semibold">{f.name}</Text>
                <Text size={200}>{formatSize(f.size)}</Text>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => downloadPending(f)}>
                  Download
                </Button>
                <Button icon={<DeleteRegular />} onClick={() => remove(f.path).then(refreshPending)} aria-label="Delete" />
              </div>
            </div>
          ))}
        </Card>
      )}
    </div>
  )
}

export function Contacts(props) {
  return <ContactsContent {...props} />
}
