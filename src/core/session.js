import Peer from 'peerjs'
import { PeerLink } from './peerlink.js'
import { Rendezvous } from './signaling.js'

export const CHANNELS = { chat: 1, file: 2, sys: 3 }

const HERE_MS = 3000
const OFFER_RETRY_MS = 15000
const NEGOTIATE_MS = 25000

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class ContactSession {
  constructor({ profile, contact }) {
    this.profile = profile
    this.contact = contact
    this.isHost = profile.id < contact.id
    this.state = 'idle'
    this.link = null
    this.rv = null
    this.handlers = new Map()
    this.stopped = false
    this.busy = false
    this.offerAt = 0
    this.lastOffer = null
    this.hereTimer = null
    this.negTimer = null
  }

  on(event, handler) {
    let set = this.handlers.get(event)
    if (!set) this.handlers.set(event, (set = new Set()))
    set.add(handler)
    return () => set.delete(handler)
  }

  emit(event, payload) {
    for (const h of [...(this.handlers.get(event) || [])]) {
      try {
        h(payload)
      } catch (e) {
        console.error(e)
      }
    }
  }

  async start() {
    if (this.rv || this.stopped) return
    if (!this.link?.connected) this._set('waiting')
    this.rv = new Rendezvous({
      secret: this.contact.secret,
      selfId: this.profile.id
    })

    try {
      await this.rv.open((msg) => this._onSignal(msg))
    } catch (e) {
      this.emit('error', e)
      return
    }

    if (this.stopped) {
      this.rv.close()
      return
    }

    this._announce()
    this.hereTimer = setInterval(() => this._announce(), HERE_MS)
  }
  adopt(link) {
    if (this.stopped) {
      link?.close()
      return
    }

    this._attach(link)
  }

  stop() {
    this.stopped = true
    clearInterval(this.hereTimer)
    clearTimeout(this.negTimer)
    this.rv?.close()
    const link = this.link
    this.link = null
    link?.close('session stopped')
    this._set('stopped')
  }

  _set(state) {
    if (this.state === state) return
    this.state = state
    this.emit('state', state)
  }

  _announce() {
    if (this.stopped || !this.rv || this.link?.connected) return
    this.rv.send({ t: 'here' }).catch((e) => this.emit('error', e))
  }

  async _onSignal(msg) {
    if (this.stopped) return

    if (msg.t === 'here') {
      if (!this.isHost || this.busy || this.link?.connected) return
      if (this.link && Date.now() - this.offerAt < OFFER_RETRY_MS) return
      await this._offer()
    } else if (msg.t === 'offer' && !this.isHost) {
      await this._answer(msg.code)
    } else if (msg.t === 'answer' && this.isHost && this.link) {
      try {
        await this.link.accept(msg.code)
      } catch (e) {
        this.emit('error', e)
      }
    }
  }

  _newLink() {
    const old = this.link
    this.link = null
    old?.close('replaced')
    const link = new PeerLink({ channels: CHANNELS })
    this._attach(link)
    return link
  }

  _attach(connection) {
    if (this.stopped) {
      connection.close()
      return
    }

    this.link?.close()

    const link = typeof connection.sendJSON === 'function'
      ? connection
      : new PeerLinkAdapter(connection)

    this.link = link
    const mine = () => this.link === link

    link.on('state', (state) => {
      if (!mine()) return

      if (state === 'connected') {
        clearTimeout(this.negTimer)
        this._set('connected')
      } else if (state === 'reconnecting') {
        this._set('reconnecting')
      } else if (state === 'failed' || state === 'closed') {
        this.link = null
        if (!this.stopped) {
          this._set('waiting')
          this._announce()
        }
      }
    })

    link.on('message', (m) => mine() && this.emit('message', m))
    link.on('error', (e) => mine() && this.emit('error', e))

    if (link.connected) this._set('connected')
  }

  _armNegotiationTimeout() {
    clearTimeout(this.negTimer)
    this.negTimer = setTimeout(() => {
      if (this.stopped || this.link?.connected) return
      const link = this.link
      this.link = null
      link?.close('negotiation timed out')
      this._set('waiting')
    }, NEGOTIATE_MS)
  }

  async _offer() {
    this.busy = true

    try {
      const link = this._newLink()
      this.offerAt = Date.now()
      this._set('negotiating')

      const code = await link.createInvite()
      await this.rv.send({ t: 'offer', code })
      this._armNegotiationTimeout()
    } catch (e) {
      this.emit('error', e)
    } finally {
      this.busy = false
    }
  }

  async _answer(code) {
    if (code === this.lastOffer || this.link?.connected) return
    this.lastOffer = code

    try {
      const link = this._newLink()
      this._set('negotiating')

      const reply = await link.accept(code)
      await this.rv.send({ t: 'answer', code: reply })
      this._armNegotiationTimeout()
    } catch (e) {
      this.emit('error', e)
    }
  }
}

export class PeerLinkAdapter {
  constructor(connection) {
    this.connection = connection
    this.handlers = new Map()
    this.state = 'connecting'
    this.connected = false
    this.closed = false

    connection.on('open', () => {
      this.connected = true
      this.state = 'connected'
      this.emit('state', 'connected')
      this.emit('open')
    })

    connection.on('data', (data) => this._receive(data))

    connection.on('close', () => {
      this.connected = false
      this.state = 'closed'
      this.emit('state', 'closed')
      this.emit('close', { reason: 'PeerJS connection closed' })
    })

    connection.on('error', (error) => this.emit('error', error))

    if (connection.open) {
      this.connected = true
      this.state = 'connected'
    }
  }

  on(event, handler) {
    let set = this.handlers.get(event)
    if (!set) this.handlers.set(event, (set = new Set()))
    set.add(handler)
    return () => set.delete(handler)
  }

  emit(event, payload) {
    for (const handler of [...(this.handlers.get(event) || [])]) {
      try {
        handler(payload)
      } catch (error) {
        console.error(error)
      }
    }
  }

  _channel(channel) {
    const id = typeof channel === 'number' ? channel : CHANNELS[channel]

    if (!id) throw new Error(`Unknown channel: ${channel}`)

    return id
  }

  _receive(data) {
    try {
      if (data instanceof Blob) {
        data.arrayBuffer().then((buffer) => this._decode(buffer))
        return
      }

      if (data instanceof ArrayBuffer) {
        this._decode(data)
        return
      }

      if (ArrayBuffer.isView(data)) {
        this._decode(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
        return
      }

      throw new Error('Unsupported PeerJS packet')
    } catch (error) {
      this.emit('error', error)
    }
  }

  _decode(buffer) {
    try {
      const { kind, channel, payload } = Packet.decode(buffer)
      const name = Object.keys(CHANNELS).find((key) => CHANNELS[key] === channel) ?? channel

      let data

      if (kind === Kind.BINARY) {
        data = payload.slice()
      } else if (kind === Kind.JSON) {
        data = JSON.parse(decoder.decode(payload))
      } else {
        data = decoder.decode(payload)
      }

      const message = { channel: name, kind, data }
      this.emit('message', message)
      this.emit(`message:${name}`, message)
    } catch (error) {
      this.emit('error', error)
    }
  }

  sendJSON(channel, value) {
    const payload = encoder.encode(JSON.stringify(value))
    return this._send(channel, Kind.JSON, payload)
  }

  sendText(channel, value) {
    return this._send(channel, Kind.TEXT, encoder.encode(String(value)))
  }

  async sendBinary(channel, value) {
    let bytes

    if (value instanceof Blob) {
      bytes = new Uint8Array(await value.arrayBuffer())
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value)
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    } else {
      throw new TypeError('Invalid binary data')
    }

    return this._send(channel, Kind.BINARY, bytes)
  }

  _send(channel, kind, payload) {
    if (!this.connected || !this.connection.open) {
      return Promise.reject(new Error('Peer connection is not open'))
    }

    const packet = Packet.encode({
      kind,
      channel: this._channel(channel),
      payload
    })

    this.connection.send(packet)
    return Promise.resolve()
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.connected = false
    this.connection.close()
  }
}

export class PeerSession {
  constructor({ profile, contact, peer = null }) {
    this.profile = profile
    this.contact = contact
    this.state = 'idle'
    this.link = null
    this.peer = peer && !peer.destroyed ? peer : null
    this.bound = false
    this.handlers = new Map()
    this.stopped = false
    this.connecting = false
    this.retryTimer = null
    this.offs = []
  }

  on(event, handler) {
    let set = this.handlers.get(event)
    if (!set) this.handlers.set(event, (set = new Set()))
    set.add(handler)
    return () => set.delete(handler)
  }

  emit(event, payload) {
    for (const handler of [...(this.handlers.get(event) || [])]) {
      try {
        handler(payload)
      } catch (error) {
        console.error(error)
      }
    }
  }

  _set(state) {
    if (this.state === state) return
    this.state = state
    this.emit('state', state)
  }

  async start() {
    if (this.stopped) return

    if (!this.link) this._set('waiting')

    if (!this.peer) {
      try {
        this.peer = new Peer(this.profile.id)
      } catch (error) {
        this.emit('error', error)
        return
      }
    }

    this._bindPeer()

    if (this.peer.open) this._onPeerOpen()
  }

  _bindPeer() {
    if (this.bound || !this.peer) return
    this.bound = true

    const peer = this.peer

    peer.on('open', () => this._onPeerOpen())

    peer.on('connection', (connection) => {
      if (this.stopped || connection.peer !== this.contact.id) {
        connection.close()
        return
      }

      if (!this.link?.connected) this._attach(connection)
      else connection.close()
    })

    peer.on('disconnected', () => {
      if (!this.stopped) peer.reconnect()
    })

    peer.on('error', (error) => {
      if (error.type === 'unavailable-id') {
        this.emit('error', new Error('This profile ID is already in use by another active session.'))
      } else {
        this.emit('error', error)
      }
    })
  }

  _onPeerOpen() {
    if (this.stopped || this.link) return
    if (this.profile.id > this.contact.id) this._connect()
  }

  adopt(link) {
    this._attach(link)
    this.start()
  }

  _connect() {
    if (this.stopped || this.connecting || this.link?.connected || !this.peer?.open) return

    this.connecting = true
    this._set('negotiating')

    const connection = this.peer.connect(this.contact.id, {
      reliable: true,
      serialization: 'binary'
    })

    this._attach(connection)
  }

  _attach(connection) {
    if (this.stopped) {
      connection.close()
      return
    }

    if (this.link && this.link !== connection) this.link.close()

    const link = typeof connection.sendJSON === 'function'
      ? connection
      : new PeerLinkAdapter(connection)

    this.link = link
    this.connecting = !link.connected

    this.offs.forEach((off) => off())
    this.offs = [
      link.on('state', (state) => {
        if (this.link !== link) return

        if (state === 'connected') {
          this.connecting = false
          clearTimeout(this.retryTimer)
          this._set('connected')
        } else {
          this.connecting = false
          this.link = null
          this._set('waiting')
          this._scheduleRetry()
        }
      }),
      link.on('message', (message) => {
        if (this.link === link) this.emit('message', message)
      }),
      link.on('error', (error) => {
        if (this.link === link) this.emit('error', error)
      })
    ]

    if (link.connected) {
      this._set('connected')
    } else {
      this._set('negotiating')
    }
  }

  _scheduleRetry() {
    clearTimeout(this.retryTimer)

    if (this.stopped || this.profile.id < this.contact.id) return

    this.retryTimer = setTimeout(() => {
      if (!this.stopped && !this.link?.connected) this._connect()
    }, 3000)
  }

  stop() {
    this.stopped = true
    clearTimeout(this.retryTimer)
    this.offs.forEach((off) => off())
    this.offs = []

    this.link?.close()
    this.link = null

    this.peer?.destroy()
    this.peer = null

    this._set('stopped')
  }
}

export class Packet {
  static encode({ kind, channel = 0, id = 0, flags = 0, payload = new Uint8Array(0) }) {
    const out = new Uint8Array(14 + payload.byteLength)
    const view = new DataView(out.buffer)

    view.setUint8(0, 1)
    view.setUint8(1, kind)
    view.setUint8(2, flags)
    view.setUint8(3, 0)
    view.setUint16(4, channel)
    view.setUint32(6, id)
    view.setUint32(10, payload.byteLength)

    out.set(payload, 14)
    return out.buffer
  }

  static decode(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 14) {
      throw new Error('Malformed packet')
    }

    const view = new DataView(buffer)

    if (view.getUint8(0) !== 1) {
      throw new Error('Unsupported protocol version')
    }

    const length = view.getUint32(10)

    if (length !== buffer.byteLength - 14) {
      throw new Error('Packet length mismatch')
    }

    return {
      kind: view.getUint8(1),
      flags: view.getUint8(2),
      channel: view.getUint16(4),
      id: view.getUint32(6),
      payload: new Uint8Array(buffer, 14, length)
    }
  }
}

export const Kind = Object.freeze({
  BINARY: 0,
  JSON: 1,
  TEXT: 2,
  ACK: 3,
  PING: 4,
  PONG: 5,
  SIGNAL: 6
})
