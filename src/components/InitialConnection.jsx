
import { useRef, useState } from 'preact/hooks'
import {
  Button,
  Card,
  Text,
  Title2,
  Title3,
  Field,
  Textarea,
  Badge,
  MessageBar,
  MessageBarBody,
  Divider,
  Spinner,
  Link,
  ProgressBar,
  makeStyles,
  tokens
} from '@fluentui/react-components'
import {
  ArrowLeftRegular,
  ArrowResetRegular,
  CheckmarkCircleRegular,
  CopyRegular,
  DocumentArrowUpRegular,
  LinkRegular,
  SendRegular,
  ShieldCheckmarkRegular,
  ArrowRightRegular,
  PersonRegular
} from '@fluentui/react-icons'

import { PeerLink } from '../core/peerlink.js'
import { CHANNELS } from '../core/session.js'
import { randomSecret } from '../core/signaling.js'
import { saveContact } from '../core/contacts.js'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    width: '100%'
  },
  card: {
    padding: '20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    borderRadius: tokens.borderRadiusLarge
  },
  heading: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px'
  },
  status: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '16px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2
  },
  statusIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  statusContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
    minWidth: 0,
    flex: 1
  },
  progress: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px'
  },
  stepInfo: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  instruction: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '16px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2
  },
  instructionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px'
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  },
  primaryAction: {
    width: '100%'
  },
  textarea: {
    width: '100%'
  },
  roleSelector: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap'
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
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  },
  code: {
    fontFamily: 'monospace'
  },
  success: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '14px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorStatusSuccessBackground1
  }
})

function InitialConnectionContent({
  profile,
  onEstablished,
  onCancel,
  manualOnly = false
}) {
  const styles = useStyles()

  const [role, setRole] = useState('initiator')
  const [step, setStep] = useState(0)
  const [peer, setPeer] = useState(null)

  const [invite, setInvite] = useState('')
  const [answer, setAnswer] = useState('')

  const [linkState, setLinkState] = useState('idle')
  const [status, setStatus] = useState('Choose your connection role')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const secretRef = useRef(null)
  const helloRef = useRef(null)
  const peerRef = useRef(null)
  const doneRef = useRef(false)
  const handedOff = useRef(false)
  const pendingFileRef = useRef(null)

  const [selectedFile, setSelectedFile] = useState(null)
  const [sending, setSending] = useState(false)
  const [receivedFile, setReceivedFile] = useState(null)

  const connected = linkState === 'connected'

  const steps = role === 'initiator'
    ? [
        'Generate invitation',
        'Send invitation',
        'Complete handshake'
      ]
    : [
        'Accept invitation',
        'Send answer',
        'Waiting for connection'
      ]

  const currentStep = Math.min(step + 1, 3)

  const badgeColor = connected
    ? 'success'
    : linkState === 'failed'
      ? 'danger'
      : 'informative'

  async function finalize() {
    const hello = helloRef.current
    const secret = secretRef.current

    if (!hello || !secret || doneRef.current) return

    doneRef.current = true

    const now = Date.now()

    const contact = {
      id: hello.id,
      name: hello.name || 'Unknown',
      secret,
      createdAt: now,
      lastConnectedAt: now
    }

    if (!manualOnly) {
      await saveContact(contact)
    }

    handedOff.current = true
    setStatus(`Connected to ${contact.name}`)

    onEstablished({ contact, link: peerRef.current })
  }

  async function sendFile() {
    if (!peer?.connected || !selectedFile || sending) return

    try {
      setSending(true)
      setError('')

      const maxMessageSize = peer.pc?.sctp?.maxMessageSize || 65536

      if (selectedFile.size + 14 > maxMessageSize) {
        throw new Error(
          `File exceeds the maximum message size of ${maxMessageSize - 14} bytes`
        )
      }

      await peer.sendJSON('sys', {
        t: 'file-meta',
        name: selectedFile.name,
        size: selectedFile.size,
        type: selectedFile.type
      })

      await peer.sendBinary('sys', selectedFile)

      setStatus(`Sent ${selectedFile.name}`)
      setSelectedFile(null)
    } catch (err) {
      setError(err.message || 'File transfer failed')
    } finally {
      setSending(false)
    }
  }

  function initializePeer(p) {
    peerRef.current = p
    setPeer(p)
    setLinkState(p.state)

    p.on('state', (state) => {
      setLinkState(state)

      if (state === 'connected') {
        setStatus('Peer connection established')
        setError('')
      } else if (state === 'reconnecting') {
        setStatus('Connection interrupted. Reconnecting...')
      } else if (state === 'failed') {
        setError('Connection failed')
      } else if (state === 'closed') {
        setStatus('Connection closed')
      }
    })

    p.on('error', (err) => {
      setError(err.message || 'Peer connection error')
    })

    p.on('open', () => {
      setStatus('Data channel open. Exchanging information...')
      setError('')

      p.sendJSON('sys', {
        t: 'hello',
        id: profile.id,
        name: profile.name,
        secret: secretRef.current || undefined
      }).catch((err) => setError(err.message))
    })

    p.on('message:sys', ({ data }) => {
      if (data instanceof Uint8Array) {
        const pendingFile = pendingFileRef.current

        if (!pendingFile) {
          setError('Received unexpected binary data')
          return
        }

        const blob = new Blob([data], {
          type: pendingFile.type || 'application/octet-stream'
        })

        const url = URL.createObjectURL(blob)

        setReceivedFile({
          name: pendingFile.name,
          size: blob.size,
          url
        })

        pendingFileRef.current = null
        setStatus(`Received file: ${pendingFile.name}`)
        return
      }

      if (data?.t === 'file-meta') {
        pendingFileRef.current = data
        return
      }

      if (!data || data.t !== 'hello' || data.id === profile.id) {
        return
      }

      helloRef.current = data

      if (data.secret) {
        secretRef.current = data.secret
      }

      finalize().catch((err) => {
        doneRef.current = false
        setError(err.message || 'Could not save contact')
      })
    })

    p.on('reconnecting', () => {
      setStatus('Attempting to reconnect...')
    })

    p.on('reconnected', () => {
      setStatus('Connection restored')
    })

    p.on('close', ({ reason }) => {
      setStatus(`Connection closed: ${reason}`)
    })
  }

  async function createInvite() {
    let p

    try {
      setError('')
      setBusy(true)
      setStatus('Creating invitation...')

      secretRef.current = randomSecret()

      p = new PeerLink({ channels: CHANNELS })

      initializePeer(p)

      const code = await p.createInvite()

      setInvite(code)
      setStep(1)
      setStatus('Invitation generated successfully')
    } catch (err) {
      p?.close()
      peerRef.current = null
      setPeer(null)
      setLinkState('failed')
      setError(err.message || 'Failed to create invitation')
    } finally {
      setBusy(false)
    }
  }

  async function acceptInvite() {
    let p

    try {
      setError('')

      if (!invite.trim()) {
        throw new Error('Paste Peer A invitation first')
      }

      setBusy(true)
      setStatus('Processing invitation...')

      p = new PeerLink({ channels: CHANNELS })

      initializePeer(p)

      const code = await p.accept(invite.trim())

      setAnswer(code)
      setStep(1)
      setStatus('Answer generated successfully')
    } catch (err) {
      p?.close()
      peerRef.current = null
      setPeer(null)
      setLinkState('failed')
      setError(err.message || 'Failed to accept invitation')
    } finally {
      setBusy(false)
    }
  }

  async function completeHandshake() {
    try {
      setError('')

      if (!peer) {
        throw new Error('Create Peer A first')
      }

      if (!answer.trim()) {
        throw new Error('Paste Peer B answer first')
      }

      setBusy(true)
      setStatus('Applying answer...')

      await peer.accept(answer.trim())

      setStep(3)
      setStatus(
        peer.connected
          ? 'Connection established. Waiting for peer verification...'
          : 'Answer accepted. Waiting for connection...'
      )
    } catch (err) {
      setError(err.message || 'Handshake failed')
    } finally {
      setBusy(false)
    }
  }

  async function copyCode(code) {
    try {
      if (!code) {
        throw new Error('Nothing to copy')
      }

      await navigator.clipboard.writeText(code)

      setStatus('Copied to clipboard')
      setError('')
    } catch (err) {
      setError(err.message || 'Clipboard access failed')
    }
  }

  async function pasteCode(setter) {
    try {
      const code = await navigator.clipboard.readText()

      if (!code.trim()) {
        throw new Error('Clipboard is empty')
      }

      setter(code.trim())
      setStatus('Pasted successfully')
      setError('')
    } catch (err) {
      setError(err.message || 'Clipboard access failed')
    }
  }

  function reset() {
    if (!handedOff.current) {
      peer?.close()
    }

    if (receivedFile?.url) {
      URL.revokeObjectURL(receivedFile.url)
    }

    peerRef.current = null
    secretRef.current = null
    helloRef.current = null
    pendingFileRef.current = null
    doneRef.current = false
    handedOff.current = false

    setPeer(null)
    setInvite('')
    setAnswer('')
    setSelectedFile(null)
    setReceivedFile(null)
    setStep(0)
    setLinkState('idle')
    setBusy(false)
    setSending(false)
    setError('')
    setStatus('Choose your connection role')
  }

  function cancel() {
    reset()
    onCancel?.()
  }

  function changeRole(nextRole) {
    if (peer || busy) return

    setRole(nextRole)
    setStep(0)
    setInvite('')
    setAnswer('')
    setLinkState('idle')
    setError('')
    setStatus('Ready to start')
  }

  function advanceStep() {
    setError('')
    setStep((current) => Math.min(current + 1, 3))
  }

  function renderStep() {
    if (role === 'initiator') {
      if (step === 0) {
        return (
          <>
            <div class={styles.heading}>
              <Title2>Generate invitation</Title2>
              <Text>
                Create a connection invitation to share with Peer B.
              </Text>
            </div>

            <div class={styles.instruction}>
              <div class={styles.instructionTitle}>
                <LinkRegular />
                <Text weight="semibold">What you need to do</Text>
              </div>
              <Text>
                Click Generate Invitation. A unique invitation code will be
                created for this connection.
              </Text>
            </div>

            <Button
              className={styles.primaryAction}
              appearance="primary"
              size="large"
              icon={busy ? <Spinner size="tiny" /> : <LinkRegular />}
              onClick={createInvite}
              disabled={busy || !!peer}
            >
              Generate Invitation
            </Button>
          </>
        )
      }

      if (step === 1) {
        return (
          <>
            <div class={styles.heading}>
              <Title2>Send invitation</Title2>
              <Text>
                Share your invitation code with the person you want to connect
                with.
              </Text>
            </div>

            <Field label="Your invitation code">
              <Textarea
                className={styles.textarea}
                value={invite}
                readOnly
                rows={5}
              />
            </Field>

            <Button
              appearance="secondary"
              icon={<CopyRegular />}
              onClick={() => copyCode(invite)}
              disabled={!invite}
            >
              Copy Invitation
            </Button>

            <div class={styles.instruction}>
              <Text weight="semibold">Next action</Text>
              <Text>
                Send the copied invitation code to Peer B using your preferred
                messaging method.
              </Text>
            </div>

            <Button
              className={styles.primaryAction}
              appearance="primary"
              size="large"
              icon={<ArrowRightRegular />}
              onClick={advanceStep}
            >
              I've Sent the Invitation
            </Button>
          </>
        )
      }

      if (step === 2) {
        return (
          <>
            <div class={styles.heading}>
              <Title2>Complete handshake</Title2>
              <Text>
                Enter the answer code generated by Peer B.
              </Text>
            </div>

            <Field label="Peer B answer code">
              <Textarea
                className={styles.textarea}
                value={answer}
                onChange={(_, data) => setAnswer(data.value)}
                placeholder="Paste Peer B's answer here..."
                rows={5}
              />
            </Field>

            <Button
              appearance="secondary"
              icon={<DocumentArrowUpRegular />}
              onClick={() => pasteCode(setAnswer)}
              disabled={busy}
            >
              Paste from Clipboard
            </Button>

            <div class={styles.instruction}>
              <Text weight="semibold">What you need to do</Text>
              <Text>
                Paste the answer received from Peer B, then click Complete
                Handshake to finish the signaling exchange.
              </Text>
            </div>

            <Button
              className={styles.primaryAction}
              appearance="primary"
              size="large"
              icon={busy ? <Spinner size="tiny" /> : <CheckmarkCircleRegular />}
              onClick={completeHandshake}
              disabled={!answer.trim() || busy || connected}
            >
              Complete Handshake
            </Button>
          </>
        )
      }

      return (
        <>
          <div class={styles.heading}>
            <Title2>Waiting for connection</Title2>
            <Text>
              The answer has been applied. Waiting for the peer connection
              and identity exchange to finish.
            </Text>
          </div>

          <div class={styles.instruction}>
            <Spinner size="small" />
            <Text weight="semibold">No further action is required.</Text>
            <Text>
              Keep this window open while the connection is being established.
            </Text>
          </div>
        </>
      )
    }

    if (step === 0) {
      return (
        <>
          <div class={styles.heading}>
            <Title2>Accept invitation</Title2>
            <Text>
              Enter the invitation code received from Peer A.
            </Text>
          </div>

          <Field label="Peer A invitation code">
            <Textarea
              className={styles.textarea}
              value={invite}
              onChange={(_, data) => setInvite(data.value)}
              placeholder="Paste Peer A's invitation here..."
              rows={5}
            />
          </Field>

          <Button
            appearance="secondary"
            icon={<DocumentArrowUpRegular />}
            onClick={() => pasteCode(setInvite)}
            disabled={busy}
          >
            Paste from Clipboard
          </Button>

          <div class={styles.instruction}>
            <Text weight="semibold">What you need to do</Text>
            <Text>
              Paste the invitation received from Peer A and click Accept
              Invitation.
            </Text>
          </div>

          <Button
            className={styles.primaryAction}
            appearance="primary"
            size="large"
            icon={busy ? <Spinner size="tiny" /> : <LinkRegular />}
            onClick={acceptInvite}
            disabled={!invite.trim() || busy || !!peer}
          >
            Accept Invitation
          </Button>
        </>
      )
    }

    if (step === 1) {
      return (
        <>
          <div class={styles.heading}>
            <Title2>Send your answer</Title2>
            <Text>
              Your answer code has been generated. Send it back to Peer A.
            </Text>
          </div>

          <Field label="Your answer code">
            <Textarea
              className={styles.textarea}
              value={answer}
              readOnly
              rows={5}
            />
          </Field>

          <Button
            appearance="secondary"
            icon={<CopyRegular />}
            onClick={() => copyCode(answer)}
            disabled={!answer}
          >
            Copy Answer
          </Button>

          <div class={styles.instruction}>
            <Text weight="semibold">Next action</Text>
            <Text>
              Send the copied answer code to Peer A using your preferred
              messaging method.
            </Text>
          </div>

          <Button
            className={styles.primaryAction}
            appearance="primary"
            size="large"
            icon={<ArrowRightRegular />}
            onClick={advanceStep}
          >
            I've Sent the Answer
          </Button>
        </>
      )
    }

    return (
      <>
        <div class={styles.heading}>
          <Title2>Waiting for Peer A</Title2>
          <Text>
            Your answer has been sent. Peer A must now apply it to complete
            the connection.
          </Text>
        </div>

        <div class={styles.instruction}>
          <Spinner size="small" />
          <Text weight="semibold">No further action is required.</Text>
          <Text>
            Keep this window open while Peer A completes the handshake.
          </Text>
        </div>
      </>
    )
  }

  return (
    <div class={styles.root}>
      <div class={styles.status}>
        <div class={styles.statusIcon}>
          {connected
            ? <CheckmarkCircleRegular fontSize={26} />
            : <LinkRegular fontSize={26} />}
        </div>

        <div class={styles.statusContent}>
          <div>
            <Badge appearance="filled" color={badgeColor}>
              {connected ? 'CONNECTED' : linkState.toUpperCase()}
            </Badge>
          </div>
          <Text size={300}>{status}</Text>
        </div>
      </div>

      {!connected && (
        <>
          <Card className={styles.card}>
            <div class={styles.heading}>
              <Title3>Connection setup</Title3>
              <Text>
                You are connecting as {profile.name}.
              </Text>
              <Text size={200} color="secondary">
                {manualOnly
                  ? 'Every connection requires a fresh manual JSON signaling exchange.'
                  : 'Pairing is only needed once per contact.'}
              </Text>
            </div>

            <div class={styles.roleSelector}>
              <Button
                appearance={role === 'initiator' ? 'primary' : 'secondary'}
                icon={<PersonRegular />}
                onClick={() => changeRole('initiator')}
                disabled={!!peer || busy}
              >
                Peer A
              </Button>

              <Button
                appearance={role === 'responder' ? 'primary' : 'secondary'}
                icon={<PersonRegular />}
                onClick={() => changeRole('responder')}
                disabled={!!peer || busy}
              >
                Peer B
              </Button>
            </div>
          </Card>

          <Card className={styles.card}>
            <div class={styles.progress}>
              <div class={styles.stepInfo}>
                <Text weight="semibold" size={200}>
                  STEP {currentStep} OF 3
                </Text>
                <Text color="secondary" size={200}>
                  {steps[Math.min(step, 2)]}
                </Text>
              </div>

              <ProgressBar
                value={currentStep}
                max={3}
                thickness="large"
                color="brand"
              />
            </div>

            <Divider />

            {renderStep()}
          </Card>
        </>
      )}

      {connected && (
        <Card className={styles.card}>
          <div class={styles.heading}>
            <div class={styles.success}>
              <ShieldCheckmarkRegular fontSize={24} />
              <Text weight="semibold">
                Peer connection established
              </Text>
            </div>

            <Title2>File transfer</Title2>
            <Text>
              Your peer is connected. You can now send files directly.
            </Text>
          </div>

          <Field label="Select a file">
            <input
              class={styles.fileInput}
              type="file"
              onChange={(e) => {
                setSelectedFile(e.currentTarget.files?.[0] || null)
              }}
              disabled={sending}
            />
          </Field>

          {selectedFile && (
            <div class={styles.fileInfo}>
              <Text weight="semibold">{selectedFile.name}</Text>
              <Text size={200} color="secondary">
                {(selectedFile.size / 1024).toFixed(2)} KB
              </Text>
            </div>
          )}

          <Button
            appearance="primary"
            size="large"
            icon={sending ? <Spinner size="tiny" /> : <SendRegular />}
            onClick={sendFile}
            disabled={!selectedFile || sending || !connected}
          >
            {sending ? 'Sending...' : 'Send File'}
          </Button>

          {receivedFile && (
            <>
              <Divider />

              <div class={styles.heading}>
                <Title3>Received file</Title3>
                <Text weight="semibold">{receivedFile.name}</Text>
                <Text size={200} color="secondary">
                  {(receivedFile.size / 1024).toFixed(2)} KB
                </Text>
              </div>

              <Link
                href={receivedFile.url}
                download={receivedFile.name}
              >
                Download {receivedFile.name}
              </Link>
            </>
          )}
        </Card>
      )}

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}

      <div class={styles.footer}>
        <Button
          appearance="secondary"
          icon={<ArrowResetRegular />}
          onClick={reset}
          disabled={busy || sending}
        >
          Reset Session
        </Button>

        {onCancel && (
          <Button
            appearance="subtle"
            icon={<ArrowLeftRegular />}
            onClick={cancel}
            disabled={busy || sending}
          >
            Back to Contacts
          </Button>
        )}
      </div>
    </div>
  )
}

export function InitialConnection(props) {
  return <InitialConnectionContent {...props} />
}
