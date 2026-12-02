const PROTOCOL_VERSION = 1;
const HEADER_SIZE = 14;
const CODE_VERSION = 1;
const LOW_WATER = 256 * 1024;
const HIGH_WATER = 1024 * 1024;
const FALLBACK_MAX_MESSAGE = 65536;

const CODE_TYPE = Object.freeze({ OFFER: 1, ANSWER: 2 });

export const Kind = Object.freeze({
  BINARY: 0,
  JSON: 1,
  TEXT: 2,
  ACK: 3,
  PING: 4,
  PONG: 5,
  SIGNAL: 6,
});

export const Flag = Object.freeze({
  ACK_REQUEST: 1,
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const Packet = {
  encode({ kind, channel = 0, id = 0, flags = 0, payload = new Uint8Array(0) }) {
    const out = new Uint8Array(HEADER_SIZE + payload.byteLength);
    const view = new DataView(out.buffer);
    view.setUint8(0, PROTOCOL_VERSION);
    view.setUint8(1, kind);
    view.setUint8(2, flags);
    view.setUint8(3, 0);
    view.setUint16(4, channel);
    view.setUint32(6, id);
    view.setUint32(10, payload.byteLength);
    out.set(payload, HEADER_SIZE);
    return out.buffer;
  },

  decode(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < HEADER_SIZE) {
      throw new Error('malformed packet');
    }
    const view = new DataView(buffer);
    if (view.getUint8(0) !== PROTOCOL_VERSION) {
      throw new Error('unsupported protocol version');
    }
    const length = view.getUint32(10);
    if (length !== buffer.byteLength - HEADER_SIZE) {
      throw new Error('packet length mismatch');
    }
    return {
      kind: view.getUint8(1),
      flags: view.getUint8(2),
      channel: view.getUint16(4),
      id: view.getUint32(6),
      payload: new Uint8Array(buffer, HEADER_SIZE, length),
    };
  },
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toBase64Url(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function pipeBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function encodeCode(type, sid, sdp) {
  const body = await pipeBytes(
    encoder.encode(JSON.stringify({ s: sid, d: sdp })),
    new CompressionStream('deflate-raw'),
  );
  const out = new Uint8Array(1 + body.length + 4);
  out[0] = (CODE_VERSION << 4) | type;
  out.set(body, 1);
  const split = 1 + body.length;
  new DataView(out.buffer).setUint32(split, crc32(out.subarray(0, split)));
  return toBase64Url(out);
}

async function decodeCode(code) {
  let bytes;
  try {
    bytes = fromBase64Url(String(code).replace(/\s+/g, ''));
  } catch {
    throw new Error('invalid pairing code');
  }
  if (bytes.length < 6) throw new Error('invalid pairing code');
  const split = bytes.length - 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(split) !== crc32(bytes.subarray(0, split))) {
    throw new Error('pairing code is corrupted or incomplete');
  }
  const version = bytes[0] >> 4;
  const type = bytes[0] & 15;
  if (version !== CODE_VERSION || (type !== CODE_TYPE.OFFER && type !== CODE_TYPE.ANSWER)) {
    throw new Error('unsupported pairing code');
  }
  let parsed;
  try {
    const inflated = await pipeBytes(bytes.subarray(1, split), new DecompressionStream('deflate-raw'));
    parsed = JSON.parse(decoder.decode(inflated));
  } catch {
    throw new Error('pairing code could not be decoded');
  }
  if (typeof parsed.s !== 'string' || typeof parsed.d !== 'string') {
    throw new Error('pairing code could not be decoded');
  }
  return { type, sid: parsed.s, sdp: parsed.d };
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function toBytes(data) {
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError('binary data must be ArrayBuffer, typed array, DataView or Blob');
}

function toJsonBytes(value) {
  const text = JSON.stringify(value);
  if (text === undefined) throw new TypeError('value is not JSON serializable');
  return encoder.encode(text);
}

export class PeerLink {
  constructor(options = {}) {
    const {
      channels = {},
      iceServers = [{ urls: 'stun:stun.l.google.com:19302' }],
      gatherTimeoutMs = 4000,
      ackTimeoutMs = 5000,
      heartbeatMs = 4000,
      maxMissedBeats = 3,
      reconnect = {},
    } = options;

    this.options = { iceServers, gatherTimeoutMs, ackTimeoutMs, heartbeatMs, maxMissedBeats };
    this.reconnectOptions = {
      enabled: true,
      graceMs: 3000,
      maxRetries: 6,
      baseDelayMs: 1000,
      maxDelayMs: 15000,
      attemptTimeoutMs: 15000,
      giveUpMs: 90000,
      ...reconnect,
    };

    this.channelIds = new Map();
    this.channelNames = new Map();
    for (const [name, id] of Object.entries(channels)) {
      if (!Number.isInteger(id) || id < 1 || id > 0xffff) {
        throw new Error(`channel "${name}" needs an integer id between 1 and 65535`);
      }
      if (this.channelNames.has(id)) throw new Error(`duplicate channel id ${id}`);
      this.channelIds.set(name, id);
      this.channelNames.set(id, name);
    }

    this.handlers = new Map();
    this.pending = new Map();
    this.timers = {};
    this.state = 'idle';
    this.pc = null;
    this.dc = null;
    this.role = null;
    this.sid = null;
    this.rtt = null;
    this.closing = false;
    this.counter = 0;
    this.missed = 0;
    this._everOpen = false;
    this._restarting = false;
    this._pingId = 0;
    this._pingAt = 0;
  }

  get connected() {
    return this.state === 'connected';
  }

  on(event, handler) {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  emit(event, payload) {
    for (const handler of [...(this.handlers.get(event) || [])]) {
      try {
        handler(payload);
      } catch (error) {
        console.error(error);
      }
    }
  }

  async createInvite() {
    if (this.pc) throw new Error('already pairing or paired; call close() first');
    this.sid = randomId();
    this._createPeer('host');
    try {
      return await this._createOfferCode(false);
    } catch (error) {
      this._teardown('failed', 'could not create invite');
      throw error;
    }
  }

  async accept(code) {
    const { type, sid, sdp } = await decodeCode(code);
    if (type === CODE_TYPE.OFFER) return this._acceptOffer(sid, sdp);
    await this._acceptAnswer(sid, sdp);
    return null;
  }

  async send(channel, data, options) {
    if (typeof data === 'string') return this.sendText(channel, data, options);
    if (data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      return this.sendBinary(channel, data, options);
    }
    return this.sendJSON(channel, data, options);
  }

  sendJSON(channel, value, options) {
    return this._dispatch(channel, Kind.JSON, toJsonBytes(value), options);
  }

  sendText(channel, text, options) {
    return this._dispatch(channel, Kind.TEXT, encoder.encode(String(text)), options);
  }

  async sendBinary(channel, data, options) {
    return this._dispatch(channel, Kind.BINARY, await toBytes(data), options);
  }

  close(reason = 'closed locally') {
    if (!this.pc && !this.dc) return;
    this._teardown('closed', reason);
  }

  async _dispatch(channel, kind, payload, { ack = false, timeoutMs = this.options.ackTimeoutMs } = {}) {
    const channelId = this._resolveChannel(channel);
    const limit = this.pc?.sctp?.maxMessageSize || FALLBACK_MAX_MESSAGE;
    if (HEADER_SIZE + payload.byteLength > limit) {
      throw new RangeError(`packet of ${HEADER_SIZE + payload.byteLength} bytes exceeds the ${limit} byte limit`);
    }
    await this._drain();
    const id = this._nextId();
    this._rawSend(kind, { channel: channelId, id, flags: ack ? Flag.ACK_REQUEST : 0, payload });
    return ack ? this._awaitAck(id, timeoutMs) : id;
  }

  _resolveChannel(channel) {
    const id = typeof channel === 'string' ? this.channelIds.get(channel) : channel;
    if (!Number.isInteger(id) || id < 1 || id > 0xffff) {
      throw new Error(`unknown channel: ${channel}`);
    }
    return id;
  }

  _nextId() {
    this.counter = (this.counter % 0xffffffff) + 1;
    return this.counter;
  }

  _rawSend(kind, { channel = 0, id = 0, flags = 0, payload } = {}) {
    if (!this.dc || this.dc.readyState !== 'open') throw new Error('link is not open');
    this.dc.send(Packet.encode({ kind, channel, id, flags, payload }));
  }

  _awaitAck(id, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('ack timeout'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  async _drain() {
    const dc = this.dc;
    while (dc && dc.readyState === 'open' && dc.bufferedAmount > HIGH_WATER) {
      await new Promise((resolve) => {
        const done = () => {
          dc.removeEventListener('bufferedamountlow', done);
          dc.removeEventListener('close', done);
          resolve();
        };
        dc.addEventListener('bufferedamountlow', done);
        dc.addEventListener('close', done);
      });
    }
  }

  _createPeer(role) {
    this.role = role;
    this.closing = false;
    const pc = new RTCPeerConnection({ iceServers: this.options.iceServers });
    this.pc = pc;
    const dc = pc.createDataChannel('link', { negotiated: true, id: 0, ordered: true });
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LOW_WATER;
    dc.addEventListener('open', () => {
      if (dc === this.dc) this._connected();
    });
    dc.addEventListener('message', (event) => {
      if (dc === this.dc) this._receive(event.data);
    });
    dc.addEventListener('error', (event) => {
      if (dc === this.dc) this.emit('error', event.error || new Error('data channel error'));
    });
    dc.addEventListener('close', () => {
      if (dc !== this.dc || this.closing) return;
      if (this.pc && this.pc.connectionState === 'connected') {
        this._teardown('failed', 'data channel closed');
      }
    });
    pc.addEventListener('connectionstatechange', () => {
      if (pc === this.pc) this._onPeerState();
    });
    this._setState('pairing');
  }

  _onPeerState() {
    const state = this.pc.connectionState;
    if (state === 'connected') {
      this._clearTimer('grace');
      if (this.dc && this.dc.readyState === 'open') this._connected();
    } else if (state === 'disconnected') {
      if (this._everOpen && this.state === 'connected') {
        this._setTimer('grace', () => this._lost(), this.reconnectOptions.graceMs);
      }
    } else if (state === 'failed') {
      if (this._everOpen) this._lost();
      else this._teardown('failed', 'connection could not be established');
    }
  }

  _connected() {
    if (this.state === 'connected' || this.closing) return;
    this._clearTimer('grace');
    this._clearTimer('giveUp');
    this.missed = 0;
    const again = this._everOpen;
    this._everOpen = true;
    this._setState('connected');
    this._beat();
    this.emit(again ? 'reconnected' : 'open');
  }

  _lost() {
    if (this.closing || this.state !== 'connected') return;
    const options = this.reconnectOptions;
    if (!options.enabled) {
      this._teardown('failed', 'connection lost');
      return;
    }
    this._setState('reconnecting');
    this.emit('reconnecting');
    this._setTimer('giveUp', () => this._teardown('failed', 'reconnect timed out'), options.giveUpMs);
    if (this.role === 'host') this._restartLoop();
  }

  async _restartLoop() {
    if (this._restarting) return;
    this._restarting = true;
    const options = this.reconnectOptions;
    try {
      for (let attempt = 0; attempt < options.maxRetries; attempt++) {
        if (this.state !== 'reconnecting') return;
        await new Promise((resolve) => setTimeout(resolve, Math.min(options.baseDelayMs * 2 ** attempt, options.maxDelayMs)));
        if (this.state !== 'reconnecting') return;
        try {
          const code = await this._createOfferCode(true);
          this._signalOut(code, CODE_TYPE.OFFER);
        } catch (error) {
          this.emit('error', error);
          continue;
        }
        if (await this._waitConnected(options.attemptTimeoutMs)) return;
      }
      if (this.state === 'reconnecting') this._teardown('failed', 'reconnect attempts exhausted');
    } finally {
      this._restarting = false;
    }
  }

  _waitConnected(ms) {
    if (this.state === 'connected') return Promise.resolve(true);
    return new Promise((resolve) => {
      let off = () => {};
      const timer = setTimeout(() => finish(false), ms);
      const finish = (value) => {
        clearTimeout(timer);
        off();
        resolve(value);
      };
      off = this.on('state', (state) => {
        if (state === 'connected') finish(true);
        else if (state === 'closed' || state === 'failed') finish(false);
      });
    });
  }

  _signalOut(code, type) {
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this._rawSend(Kind.SIGNAL, { payload: encoder.encode(code) });
      } catch {}
    }
    this.emit('resignal', { code, type: type === CODE_TYPE.OFFER ? 'offer' : 'answer' });
  }

  _onSignal(payload) {
    const code = decoder.decode(payload);
    this.accept(code)
      .then((reply) => {
        if (reply) this._signalOut(reply, CODE_TYPE.ANSWER);
      })
      .catch((error) => this.emit('error', error));
  }

  _beat() {
    const ms = this.options.heartbeatMs;
    if (!ms) return;
    this._setTimer('heartbeat', () => {
      if (this.missed >= this.options.maxMissedBeats) this._lost();
      if (this.closing) return;
      this.missed++;
      this._pingId = this._nextId();
      this._pingAt = performance.now();
      try {
        this._rawSend(Kind.PING, { id: this._pingId });
      } catch {}
      this._beat();
    }, ms);
  }

  _receive(data) {
    let packet;
    try {
      packet = Packet.decode(data);
    } catch (error) {
      this.emit('error', error);
      return;
    }
    this.missed = 0;
    if (this.state === 'reconnecting' && this.pc && this.pc.connectionState === 'connected') {
      this._connected();
    }
    switch (packet.kind) {
      case Kind.PING:
        try {
          this._rawSend(Kind.PONG, { id: packet.id });
        } catch {}
        return;
      case Kind.PONG:
        if (packet.id === this._pingId) this.rtt = performance.now() - this._pingAt;
        return;
      case Kind.ACK: {
        const entry = this.pending.get(packet.id);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(packet.id);
          entry.resolve(packet.id);
        }
        return;
      }
      case Kind.SIGNAL:
        this._onSignal(packet.payload);
        return;
      case Kind.BINARY:
      case Kind.JSON:
      case Kind.TEXT:
        this._deliver(packet);
        return;
      default:
        this.emit('error', new Error(`unknown packet kind ${packet.kind}`));
    }
  }

  _deliver({ kind, flags, channel, id, payload }) {
    let data;
    try {
      if (kind === Kind.BINARY) {
        data = payload.slice();
      } else {
        const text = decoder.decode(payload);
        data = kind === Kind.JSON ? JSON.parse(text) : text;
      }
    } catch (error) {
      this.emit('error', error);
      return;
    }
    if (flags & Flag.ACK_REQUEST) {
      try {
        this._rawSend(Kind.ACK, { channel, id });
      } catch {}
    }
    const name = this.channelNames.get(channel) ?? channel;
    const message = { channel: name, kind, id, data };
    this.emit('message', message);
    this.emit(`message:${name}`, message);
  }

  async _createOfferCode(iceRestart) {
    const pc = this.pc;
    const sdp = await this._gather(async () => {
      await pc.setLocalDescription(await pc.createOffer({ iceRestart }));
    });
    return encodeCode(CODE_TYPE.OFFER, this.sid, sdp);
  }

  async _acceptOffer(sid, sdp) {
    const renegotiating = this.pc && this.role === 'guest' && this.sid === sid;
    if (!renegotiating) {
      if (this.pc) throw new Error('already pairing or paired; call close() first');
      this.sid = sid;
      this._createPeer('guest');
    }
    const pc = this.pc;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      const answerSdp = await this._gather(async () => {
        await pc.setLocalDescription(await pc.createAnswer());
      });
      return await encodeCode(CODE_TYPE.ANSWER, this.sid, answerSdp);
    } catch (error) {
      if (!renegotiating) this._teardown('failed', 'could not accept invite');
      throw error;
    }
  }

  async _acceptAnswer(sid, sdp) {
    if (!this.pc || this.role !== 'host' || sid !== this.sid) {
      throw new Error('this answer does not match the current invite');
    }
    if (this.pc.signalingState !== 'have-local-offer') {
      throw new Error('no pending invite is waiting for an answer');
    }
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  async _gather(apply) {
    const pc = this.pc;
    let finish;
    const done = new Promise((resolve) => {
      finish = resolve;
    });
    const onCandidate = (event) => {
      if (!event.candidate) finish();
    };
    pc.addEventListener('icecandidate', onCandidate);
    const timer = setTimeout(finish, this.options.gatherTimeoutMs);
    try {
      await apply();
      await done;
    } finally {
      clearTimeout(timer);
      pc.removeEventListener('icecandidate', onCandidate);
    }
    return pc.localDescription.sdp;
  }

  _setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('state', state);
  }

  _setTimer(name, fn, ms) {
    this._clearTimer(name);
    this.timers[name] = setTimeout(fn, ms);
  }

  _clearTimer(name) {
    clearTimeout(this.timers[name]);
    delete this.timers[name];
  }

  _teardown(finalState, reason) {
    if (this.closing) return;
    this.closing = true;
    for (const name of Object.keys(this.timers)) this._clearTimer(name);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('link closed'));
    }
    this.pending.clear();
    const { dc, pc } = this;
    this.dc = null;
    this.pc = null;
    this.role = null;
    this.sid = null;
    this.rtt = null;
    this._everOpen = false;
    try {
      dc?.close();
    } catch {}
    try {
      pc?.close();
    } catch {}
    this._setState(finalState);
    this.emit('close', { reason, state: finalState });
  }
}
