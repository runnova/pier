import { PeerLink } from './peerlink.js';
import { Rendezvous } from './signaling.js';

export const CHANNELS = { chat: 1, file: 2, sys: 3 };

const HERE_MS = 3000;
const OFFER_RETRY_MS = 15000;
const NEGOTIATE_MS = 25000;

export class ContactSession {
  constructor({ profile, contact }) {
    this.profile = profile;
    this.contact = contact;
    this.isHost = profile.id < contact.id;
    this.state = 'idle';
    this.link = null;
    this.rv = null;
    this.handlers = new Map();
    this.stopped = false;
    this.busy = false;
    this.offerAt = 0;
    this.lastOffer = null;
    this.hereTimer = null;
    this.negTimer = null;
  }

  on(event, handler) {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  emit(event, payload) {
    for (const h of [...(this.handlers.get(event) || [])]) {
      try {
        h(payload);
      } catch (e) {
        console.error(e);
      }
    }
  }

  async start() {
    if (this.rv || this.stopped) return;
    if (!this.link?.connected) this._set('waiting');
    this.rv = new Rendezvous({ secret: this.contact.secret, selfId: this.profile.id });
    try {
      await this.rv.open((msg) => this._onSignal(msg));
    } catch (e) {
      this.emit('error', e);
      return;
    }
    if (this.stopped) {
      this.rv.close();
      return;
    }
    this._announce();
    this.hereTimer = setInterval(() => this._announce(), HERE_MS);
  }

  adopt(link) {
    this._attach(link);
    this.start();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.hereTimer);
    clearTimeout(this.negTimer);
    this.rv?.close();
    const link = this.link;
    this.link = null;
    link?.close('session stopped');
    this._set('stopped');
  }

  _set(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('state', state);
  }

  _announce() {
    if (this.stopped || !this.rv || this.link?.connected) return;
    this.rv.send({ t: 'here' }).catch((e) => this.emit('error', e));
  }

  async _onSignal(msg) {
    if (this.stopped) return;
    if (msg.t === 'here') {
      if (!this.isHost || this.busy || this.link?.connected) return;
      if (this.link && Date.now() - this.offerAt < OFFER_RETRY_MS) return;
      await this._offer();
    } else if (msg.t === 'offer' && !this.isHost) {
      await this._answer(msg.code);
    } else if (msg.t === 'answer' && this.isHost && this.link) {
      try {
        await this.link.accept(msg.code);
      } catch (e) {
        this.emit('error', e);
      }
    }
  }

  _newLink() {
    const old = this.link;
    this.link = null;
    old?.close('replaced');
    const link = new PeerLink({ channels: CHANNELS });
    this._attach(link);
    return link;
  }

  _attach(link) {
    this.link = link;
    const mine = () => this.link === link;

    link.on('state', (state) => {
      if (!mine()) return;
      if (state === 'connected') {
        clearTimeout(this.negTimer);
        this._set('connected');
      } else if (state === 'reconnecting') {
        this._set('reconnecting');
      } else if (state === 'failed' || state === 'closed') {
        this.link = null;
        if (!this.stopped) {
          this._set('waiting');
          this._announce();
        }
      }
    });
    link.on('message', (m) => mine() && this.emit('message', m));
    link.on('error', (e) => mine() && this.emit('error', e));

    if (link.connected) this._set('connected');
  }

  _armNegotiationTimeout() {
    clearTimeout(this.negTimer);
    this.negTimer = setTimeout(() => {
      if (this.stopped || this.link?.connected) return;
      const link = this.link;
      this.link = null;
      link?.close('negotiation timed out');
      this._set('waiting');
    }, NEGOTIATE_MS);
  }

  async _offer() {
    this.busy = true;
    try {
      const link = this._newLink();
      this.offerAt = Date.now();
      this._set('negotiating');
      const code = await link.createInvite();
      await this.rv.send({ t: 'offer', code });
      this._armNegotiationTimeout();
    } catch (e) {
      this.emit('error', e);
    } finally {
      this.busy = false;
    }
  }

  async _answer(code) {
    if (code === this.lastOffer || this.link?.connected) return;
    this.lastOffer = code;
    try {
      const link = this._newLink();
      this._set('negotiating');
      const reply = await link.accept(code);
      await this.rv.send({ t: 'answer', code: reply });
      this._armNegotiationTimeout();
    } catch (e) {
      this.emit('error', e);
    }
  }
}
