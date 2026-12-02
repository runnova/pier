const CHUNK_MAX = 256 * 1024
const ACK_EVERY = 1024 * 1024
const WINDOW = 8 * 1024 * 1024
const flip = { out: 'in', in: 'out' }
const canStream = 'showSaveFilePicker' in window

export class Transfer {
  constructor(session, onChange, onError) {
    Object.assign(this, { session, onChange, onError, out: null, in: null, wake: null })
  }

  push() {
    this.onChange({ out: this.out && { ...this.out }, in: this.in && { ...this.in } })
  }

  sys(message) {
    return this.session.link?.sendJSON('sys', message).catch(() => {})
  }

  offer(file) {
    this.out = { file, name: file.name, size: file.size, acked: 0, sent: 0, status: 'waiting', paused: false, peerPaused: false }
    this.sys({ type: 'offer', name: file.name, size: file.size, mime: file.type })
    this.push()
  }

  async accept() {
    const i = this.in
    if (i?.status !== 'offered') return
    try {
      if (canStream) i.writer = await (await showSaveFilePicker({ suggestedName: i.name })).createWritable()
    } catch (e) {
      if (e.name === 'AbortError') return
    }
    if (this.in !== i) return i.writer?.abort()
    if (!i.writer && i.size > 1024 ** 3) {
      this.sys({ type: 'cancel', dir: 'out' })
      this.drop('in')
      return this.onError(new Error('This browser cannot save files over 1 GB. Use Chrome or Edge.'))
    }
    Object.assign(i, { status: 'receiving', queue: Promise.resolve(), chunks: [] })
    this.sys({ type: 'accept' })
    if (!i.size) await this.step(i, 0)
    this.push()
  }

  toggle(dir) {
    const t = this[dir]
    t.paused = !t.paused
    this.sys({ type: 'pause', dir, on: t.paused })
    this.wake?.()
    this.push()
  }

  cancel(dir) {
    this.sys({ type: 'cancel', dir })
    this.drop(dir)
  }

  abort() {
    for (const d of ['out', 'in']) {
      if (this[d] && this[d].status !== 'done') {
        this.drop(d)
        this.onError(new Error('Transfer interrupted'))
      }
    }
  }

  dispose() {
    this.drop('out')
    this.drop('in')
  }

  drop(dir) {
    const t = this[dir]
    this[dir] = null
    t?.writer?.abort().catch(() => {})
    if (t?.url) URL.revokeObjectURL(t.url)
    this.wake?.()
    this.push()
  }

  handle({ channel, data }) {
    if (channel === 'file') return this.chunk(data)
    if (channel !== 'sys') return
    const t = this[flip[data.dir]]
    if (data.type === 'offer') {
      if (typeof data.name !== 'string' || !Number.isSafeInteger(data.size) || data.size < 0) {
        return this.onError(new Error('Received an invalid file offer.'))
      }
      this.drop('in')
      this.in = { name: data.name, size: data.size, mime: data.mime, received: 0, acked: 0, status: 'offered', paused: false, peerPaused: false }
      this.push()
    } else if (data.type === 'accept') {
      if (this.out?.status === 'waiting') this.run()
    } else if (data.type === 'ack') {
      if (!this.out) return
      this.out.acked = data.bytes
      if (data.bytes === this.out.size) this.out.status = 'done'
      this.wake?.()
      this.push()
    } else if (data.type === 'pause') {
      if (!t) return
      t.peerPaused = !!data.on
      this.wake?.()
      this.push()
    } else if (data.type === 'cancel') {
      this.drop(flip[data.dir])
      this.onError(new Error('The peer cancelled the transfer.'))
    }
  }

  async run() {
    const o = this.out
    const size = Math.min(CHUNK_MAX, (this.session.link.pc?.sctp?.maxMessageSize || 65536) - 14)
    o.status = 'sending'
    this.push()
    try {
      for (let pos = 0; pos < o.size; pos += size) {
        while (this.out === o && (o.paused || o.peerPaused || o.sent - o.acked >= WINDOW)) {
          await new Promise((resolve) => (this.wake = resolve))
        }
        if (this.out !== o) return
        await this.session.link.sendBinary('file', o.file.slice(pos, pos + size))
        o.sent = Math.min(pos + size, o.size)
      }
    } catch (e) {
      if (this.out !== o) return
      this.onError(e)
      this.cancel('out')
    }
  }

  chunk(bytes) {
    const i = this.in
    if (i?.status !== 'receiving') return
    i.queue = i.queue
      .then(async () => {
        if (this.in !== i) return
        if (i.writer) await i.writer.write(bytes)
        else i.chunks.push(bytes)
        await this.step(i, bytes.byteLength)
      })
      .catch((e) => {
        if (this.in !== i) return
        this.onError(e)
        this.cancel('in')
      })
  }

  async step(i, n) {
    i.received += n
    if (i.received - i.acked < ACK_EVERY && i.received !== i.size) return
    i.acked = i.received
    this.sys({ type: 'ack', bytes: i.received })
    if (i.received === i.size) {
      if (i.writer) await i.writer.close()
      else i.url = URL.createObjectURL(new Blob(i.chunks, { type: i.mime }))
      i.chunks = null
      i.status = 'done'
    }
    this.push()
  }
}
