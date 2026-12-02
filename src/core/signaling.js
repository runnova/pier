const SERVER = 'https://ntfy.sh';
const MAX_AGE_MS = 2 * 60 * 1000;

const enc = new TextEncoder();
const dec = new TextDecoder();

const toHex = (buf) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

function toB64Url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(text) {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const sha256 = (text) => crypto.subtle.digest('SHA-256', enc.encode(text));

export function randomSecret() {
  return toHex(crypto.getRandomValues(new Uint8Array(24)));
}

export class Rendezvous {
  constructor({ secret, selfId, server = SERVER }) {
    this.secret = secret;
    this.selfId = selfId;
    this.server = server;
    this.topic = null;
    this.key = null;
    this.source = null;
    this.closed = false;
  }

  async open(onMessage) {
    this.topic = 'pier-' + toHex(await sha256('topic:' + this.secret)).slice(0, 40);
    this.key = await crypto.subtle.importKey(
      'raw',
      await sha256('key:' + this.secret),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );

    await new Promise((resolve) => {
      const source = new EventSource(`${this.server}/${this.topic}/sse`);
      this.source = source;
      const timer = setTimeout(resolve, 5000);
      source.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      source.onmessage = async (event) => {
        if (this.closed) return;
        try {
          const envelope = JSON.parse(event.data);
          if (envelope.event !== 'message') return;
          const msg = await this._decrypt(envelope.message);
          if (!msg || msg.from === this.selfId) return;
          if (Math.abs(Date.now() - msg.ts) > MAX_AGE_MS) return;
          onMessage(msg);
        } catch {
        }
      };
    });
  }

  async send(message) {
    if (this.closed || !this.topic) return;
    const body = await this._encrypt({ ...message, from: this.selfId, ts: Date.now() });
    const res = await fetch(`${this.server}/${this.topic}`, {
      method: 'POST',
      headers: { 'X-Cache': 'no' },
      body,
    });
    if (!res.ok) throw new Error(`signaling server rejected message (${res.status})`);
  }

  close() {
    this.closed = true;
    this.source?.close();
    this.source = null;
  }

  async _encrypt(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(obj))),
    );
    const out = new Uint8Array(12 + ct.length);
    out.set(iv);
    out.set(ct, 12);
    return toB64Url(out);
  }

  async _decrypt(text) {
    const bytes = fromB64Url(text);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(0, 12) },
      this.key,
      bytes.subarray(12),
    );
    return JSON.parse(dec.decode(plain));
  }
}
