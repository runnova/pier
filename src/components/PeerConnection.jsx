import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Button,
  Card,
  Text,
  Title2,
  Field,
  Input,
  Badge,
  Spinner,
  MessageBar,
  MessageBarBody,
  makeStyles,
  tokens
} from '@fluentui/react-components'
import {
  CopyRegular,
  LinkRegular,
  PersonRegular,
  CheckmarkCircleRegular
} from '@fluentui/react-icons'

import Peer from 'peerjs'
import { PeerLinkAdapter } from '../core/session.js'

import { saveContact } from '../core/contacts.js'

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
    gap: '6px'
  },
  code: {
    fontFamily: 'monospace',
    wordBreak: 'break-all'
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
    padding: '14px',
    backgroundColor: tokens.colorNeutralBackground2,
    borderRadius: tokens.borderRadiusMedium
  },
  primary: {
    width: '100%'
  }
})

export function PeerConnection({ profile, onEstablished, onCancel }) {
  const styles = useStyles()

  const peerRef = useRef(null)
  const linkRef = useRef(null)
  const handedOff = useRef(false)
  const finished = useRef(false)
  const roleRef = useRef('initiator')

  const [role, setRole] = useState('initiator')
  const [remoteId, setRemoteId] = useState('')
  const [peerId, setPeerId] = useState('')
  const [status, setStatus] = useState('Initializing PeerJS...')
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let peer

    try {
      peer = new Peer(profile.id)
      peerRef.current = peer

      peer.on('open', (id) => {
        setPeerId(id)
        setStatus('Peer server connected. Ready to connect.')
        setBusy(false)
      })

      peer.on('connection', (connection) => {
        if (handedOff.current) return

        if (roleRef.current === 'responder' && !linkRef.current) {
          attach(connection)
        } else {
          connection.close()
        }
      })

      peer.on('error', (err) => {
        setError(
          err.type === 'unavailable-id'
            ? 'Your Peer ID is already in use. Close the other Pier session.'
            : err.message || 'Peer server error'
        )
        setBusy(false)
      })

      peer.on('disconnected', () => {
        setStatus('Disconnected from Peer server. Reconnecting...')
        peer.reconnect()
      })
    } catch (err) {
      setError(err.message || 'Could not initialize PeerJS')
      setBusy(false)
    }

    return () => {
      if (!handedOff.current) {
        linkRef.current?.close()
        peer?.destroy()
      }
    }
  }, [])

  function attach(connection) {
    if (linkRef.current || finished.current) {
      connection.close()
      return
    }

    setBusy(true)
    setStatus('Establishing data connection...')

    const link = new PeerLinkAdapter(connection)
    linkRef.current = link

    const sendHello = () => {
      setStatus('Exchanging peer identity...')

      link.sendJSON('sys', {
        t: 'hello',
        id: profile.id,
        name: profile.name
      }).catch((err) => setError(err.message))
    }

    link.on('open', sendHello)

    if (link.connected) {
      sendHello()
    }

    link.on('message:sys', async ({ data }) => {
      if (data?.t !== 'hello' || data.id === profile.id) return
      if (finished.current) return

      finished.current = true
      handedOff.current = true

      const now = Date.now()

      const contact = {
        id: data.id,
        name: data.name || 'Unknown',
        secret: '',
        mode: 'peer',
        createdAt: now,
        lastConnectedAt: now
      }

      try {
        await saveContact(contact)
      } catch (err) {
        console.error(err)
      }

      setConnected(true)
      setBusy(false)
      setStatus(`Connected to ${contact.name}`)

      onEstablished({
        contact,
        link,
        peer: peerRef.current
      })
    })

    link.on('error', (err) => {
      setError(err.message || 'Connection error')
    })
  }

  function connect() {
    if (!remoteId.trim() || !peerRef.current?.open) return

    try {
      setError('')
      setBusy(true)
      setStatus('Connecting to peer...')

      const connection = peerRef.current.connect(remoteId.trim(), {
        reliable: true,
        serialization: 'binary'
      })

      attach(connection)
    } catch (err) {
      setError(err.message || 'Could not connect to peer')
      setBusy(false)
    }
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(peerId)
      setStatus('Peer ID copied')
      setError('')
    } catch (err) {
      setError(err.message || 'Clipboard access failed')
    }
  }

  return (
    <div class={styles.root}>
      <div class={styles.status}>
        {connected
          ? <CheckmarkCircleRegular fontSize={26} />
          : <LinkRegular fontSize={26} />}

        <div class={styles.heading}>
          <div>
            <Badge appearance="filled" color={connected ? 'success' : 'informative'}>
              {connected ? 'CONNECTED' : busy ? 'CONNECTING' : 'READY'}
            </Badge>
          </div>
          <Text>{status}</Text>
        </div>
      </div>

      {!connected && (
        <>
          <Card className={styles.card}>
            <div class={styles.heading}>
              <Title2>Peer server connection</Title2>
              <Text>
                Your Peer ID is your permanent connection address.
                Share it with the person you want to connect with.
              </Text>
            </div>

            <Field label="Your Peer ID">
              <Input
                value={peerId}
                readOnly
                className={styles.code}
              />
            </Field>

            <Button
              appearance="secondary"
              icon={<CopyRegular />}
              onClick={copyId}
              disabled={!peerId}
            >
              Copy Peer ID
            </Button>
          </Card>

          <Card className={styles.card}>
            <div class={styles.heading}>
              <Title2>Connect to another peer</Title2>
              <Text>Select your role in the connection.</Text>
            </div>

            <div class={styles.actions}>
              <Button
                appearance={role === 'initiator' ? 'primary' : 'secondary'}
                icon={<PersonRegular />}
                onClick={() => {
                  roleRef.current = 'initiator'
                  setRole('initiator')
                }}
                disabled={busy || !!linkRef.current}
              >
                Peer B
              </Button>

              <Button
                appearance={role === 'responder' ? 'primary' : 'secondary'}
                icon={<PersonRegular />}
                onClick={() => {
                  roleRef.current = 'responder'
                  setRole('responder')
                }}
                disabled={busy || !!linkRef.current}
              >
                Peer A
              </Button>
            </div>

            {role === 'initiator' ? (
              <>
                <Field label="Peer A ID">
                  <Input
                    value={remoteId}
                    onChange={(_, data) => setRemoteId(data.value)}
                    placeholder="Enter the other peer's ID"
                  />
                </Field>

                <Button
                  appearance="primary"
                  size="large"
                  icon={<LinkRegular />}
                  className={styles.primary}
                  onClick={connect}
                  disabled={!remoteId.trim() || busy || !peerId}
                >
                  Connect to Peer
                </Button>
              </>
            ) : (
              <div class={styles.status}>
                <Spinner size="small" />
                <Text>
                  Waiting for someone to connect using your Peer ID.
                </Text>
              </div>
            )}
          </Card>
        </>
      )}

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}

      <Button
        appearance="subtle"
        onClick={onCancel}
        disabled={busy && !error}
      >
        Back
      </Button>
    </div>
  )
}
