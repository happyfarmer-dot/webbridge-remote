/**
 * WebBridge Remote v2.1 - Shared Protocol, E2EE Crypto & Multi-Transport Engine
 * Zero external dependencies. Works identically in:
 *   - PC Browser (HTTPS and HTTP intranet pages)
 *   - Android App WebView (https://appassets.androidplatform.net)
 *   - Standalone Mobile PWA & Node.js
 */
(function (root) {
  'use strict';

  const te = new TextEncoder();
  const td = new TextDecoder();

  // ==================== Base64 & Hex Helpers ====================
  function u8ToB64(u8) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(s);
  }

  function b64ToU8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function u8ToHex(u8) {
    let h = '';
    for (let i = 0; i < u8.length; i++) h += u8[i].toString(16).padStart(2, '0');
    return h;
  }

  function randomBytes(n) {
    const u = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(u);
    } else {
      for (let i = 0; i < n; i++) u[i] = Math.floor(Math.random() * 256);
    }
    return u;
  }

  // ==================== Pure-JS SHA-256, HMAC-SHA256 & PBKDF2 ====================
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function sha256(data) {
    const msg = typeof data === 'string' ? te.encode(data) : data;
    const bitLen = msg.length * 8;
    const paddedLen = ((msg.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, h0, false); odv.setUint32(4, h1, false);
    odv.setUint32(8, h2, false); odv.setUint32(12, h3, false);
    odv.setUint32(16, h4, false); odv.setUint32(20, h5, false);
    odv.setUint32(24, h6, false); odv.setUint32(28, h7, false);
    return out;
  }

  function hmacSha256(keyBytes, msgBytes) {
    let key = keyBytes.length > 64 ? sha256(keyBytes) : keyBytes;
    const ipad = new Uint8Array(64 + msgBytes.length);
    const opad = new Uint8Array(64 + 32);
    for (let i = 0; i < 64; i++) {
      const k = i < key.length ? key[i] : 0;
      ipad[i] = k ^ 0x36;
      opad[i] = k ^ 0x5c;
    }
    ipad.set(msgBytes, 64);
    opad.set(sha256(ipad), 64);
    return sha256(opad);
  }

  function pbkdf2Sha256(passStr, saltStr, iterations) {
    const pass = te.encode(passStr);
    const salt = te.encode(saltStr);
    const block = new Uint8Array(salt.length + 4);
    block.set(salt, 0);
    block[salt.length + 3] = 1;
    let u = hmacSha256(pass, block);
    const out = new Uint8Array(u);
    for (let i = 1; i < iterations; i++) {
      u = hmacSha256(pass, u);
      for (let j = 0; j < 32; j++) out[j] ^= u[j];
    }
    return out;
  }

  // ==================== Pure-JS ChaCha20 Stream Cipher ====================
  function rotl32(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }

  function chacha20Block(key32, counter, nonce12) {
    const s = new Uint32Array(16);
    const kdv = new DataView(key32.buffer, key32.byteOffset, 32);
    const ndv = new DataView(nonce12.buffer, nonce12.byteOffset, 12);
    s[0] = 0x61707865; s[1] = 0x3320646e; s[2] = 0x79622d32; s[3] = 0x6b206574;
    for (let i = 0; i < 8; i++) s[4 + i] = kdv.getUint32(i * 4, true);
    s[12] = counter >>> 0;
    s[13] = ndv.getUint32(0, true);
    s[14] = ndv.getUint32(4, true);
    s[15] = ndv.getUint32(8, true);

    const x = new Uint32Array(s);
    const qr = (a, b, c, d) => {
      x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 16);
      x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 12);
      x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 8);
      x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 7);
    };
    for (let i = 0; i < 10; i++) {
      qr(0, 4, 8, 12); qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15);
      qr(0, 5, 10, 15); qr(1, 6, 11, 12); qr(2, 7, 8, 13); qr(3, 4, 9, 14);
    }
    const out = new Uint8Array(64);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 16; i++) odv.setUint32(i * 4, (x[i] + s[i]) >>> 0, true);
    return out;
  }

  function chacha20Xor(key32, nonce12, data) {
    const out = new Uint8Array(data.length);
    for (let pos = 0, ctr = 1; pos < data.length; pos += 64, ctr++) {
      const ks = chacha20Block(key32, ctr, nonce12);
      const len = Math.min(64, data.length - pos);
      for (let i = 0; i < len; i++) out[pos + i] = data[pos + i] ^ ks[i];
    }
    return out;
  }

  // ==================== E2EE Crypto Context ====================
  class WebBridgeCrypto {
    constructor(roomId, password) {
      this.roomId = String(roomId || '').trim();
      this.password = String(password || '').trim();
      // PBKDF2-HMAC-SHA256 (5000 rounds in pure JS: fast ~12ms, resists brute-force on weak passwords)
      const master = pbkdf2Sha256(this.roomId + ':' + this.password, 'webbridge-v21-master:' + this.roomId, 5000);
      this.channelId = 'wb2-' + u8ToHex(sha256(new Uint8Array([...master, 0]))).slice(0, 24);
      this.encKeyPure = sha256(new Uint8Array([...master, 1]));
      this.macKeyPure = sha256(new Uint8Array([...master, 2]));
      this.aesKeyPromise = null;
      this.hasSubtle = typeof crypto !== 'undefined' && !!crypto.subtle;
      // When peer is on http:// (no crypto.subtle), force e2: so both sides stay 100% interoperable
      this.forcePure = false;
    }

    async _getAesKey() {
      if (!this.hasSubtle) return null;
      if (!this.aesKeyPromise) {
        this.aesKeyPromise = (async () => {
          const baseKey = await crypto.subtle.importKey(
            'raw', te.encode(this.roomId + ':' + this.password), 'PBKDF2', false, ['deriveKey']
          );
          return crypto.subtle.deriveKey(
            { name: 'PBKDF2', salt: te.encode('webbridge-v21-salt:' + this.roomId), iterations: 60000, hash: 'SHA-256' },
            baseKey,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt']
          );
        })();
      }
      return this.aesKeyPromise;
    }

    async encrypt(obj) {
      const plain = te.encode(JSON.stringify(obj));
      const iv = randomBytes(12);
      if (this.hasSubtle && !this.forcePure) {
        try {
          const key = await this._getAesKey();
          const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
          const combined = new Uint8Array(12 + ct.length);
          combined.set(iv, 0);
          combined.set(ct, 12);
          return 'e1:' + u8ToB64(combined);
        } catch (_) {}
      }
      // e2: ChaCha20 + Encrypt-then-MAC (HMAC-SHA256)
      const ct = chacha20Xor(this.encKeyPure, iv, plain);
      const macInput = new Uint8Array(12 + ct.length);
      macInput.set(iv, 0);
      macInput.set(ct, 12);
      const mac = hmacSha256(this.macKeyPure, macInput).subarray(0, 16);
      const combined = new Uint8Array(12 + 16 + ct.length);
      combined.set(iv, 0);
      combined.set(mac, 12);
      combined.set(ct, 28);
      return 'e2:' + u8ToB64(combined);
    }

    async decrypt(text) {
      if (typeof text !== 'string') return null;
      if (text.startsWith('e1:')) {
        if (!this.hasSubtle) return null;
        try {
          const raw = b64ToU8(text.slice(3));
          if (raw.length < 28) return null;
          const iv = raw.subarray(0, 12);
          const ct = raw.subarray(12);
          const key = await this._getAesKey();
          const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
          return JSON.parse(td.decode(plain));
        } catch (_) {
          return null;
        }
      }
      if (text.startsWith('e2:')) {
        try {
          const raw = b64ToU8(text.slice(3));
          if (raw.length < 28) return null;
          const iv = raw.subarray(0, 12);
          const mac = raw.subarray(12, 28);
          const ct = raw.subarray(28);
          const macInput = new Uint8Array(12 + ct.length);
          macInput.set(iv, 0);
          macInput.set(ct, 12);
          const expected = hmacSha256(this.macKeyPure, macInput).subarray(0, 16);
          let diff = 0;
          for (let i = 0; i < 16; i++) diff |= (mac[i] ^ expected[i]);
          if (diff !== 0) return null;
          const plain = chacha20Xor(this.encKeyPure, iv, ct);
          return JSON.parse(td.decode(plain));
        } catch (_) {
          return null;
        }
      }
      return null;
    }
  }

  // ==================== Minimal MQTT 3.1.1 over WebSocket ====================
  function mqttEncodeVarInt(num) {
    const out = [];
    do {
      let d = num % 128;
      num = Math.floor(num / 128);
      if (num > 0) d |= 0x80;
      out.push(d);
    } while (num > 0);
    return out;
  }

  function mqttEncodeStr(str) {
    const b = te.encode(str);
    return [(b.length >> 8) & 0xff, b.length & 0xff, ...b];
  }

  function mqttBuildConnect(clientId, username, password) {
    let flags = 0x02;
    const payload = [...mqttEncodeStr(clientId)];
    if (username) { flags |= 0x80; payload.push(...mqttEncodeStr(username)); }
    if (password) { flags |= 0x40; payload.push(...mqttEncodeStr(password)); }
    const varHeader = [0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, flags, 0x00, 0x3c];
    const rem = mqttEncodeVarInt(varHeader.length + payload.length);
    return new Uint8Array([0x10, ...rem, ...varHeader, ...payload]);
  }

  function mqttBuildSubscribe(packetId, topic) {
    const body = [(packetId >> 8) & 0xff, packetId & 0xff, ...mqttEncodeStr(topic), 0x00];
    const rem = mqttEncodeVarInt(body.length);
    return new Uint8Array([0x82, ...rem, ...body]);
  }

  function mqttBuildPublish(topic, payloadStr) {
    const tb = mqttEncodeStr(topic);
    const pb = te.encode(payloadStr);
    const rem = mqttEncodeVarInt(tb.length + pb.length);
    const out = new Uint8Array(1 + rem.length + tb.length + pb.length);
    out[0] = 0x30;
    out.set(rem, 1);
    out.set(tb, 1 + rem.length);
    out.set(pb, 1 + rem.length + tb.length);
    return out;
  }

  class MiniMqttTransport {
    constructor(opts) {
      this.url = opts.url;
      this.username = opts.username || '';
      this.password = opts.password || '';
      this.subTopic = opts.subTopic;
      this.pubTopic = opts.pubTopic;
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.ws = null;
      this.pingTimer = null;
      this.reconnectTimer = null;
      this.closed = false;
      this.rxBuf = new Uint8Array(0);
      this.pktId = 1;
      this.retryMs = 1500;
      this.awaitingPong = false;
    }

    connect() { this.closed = false; this._open(); }

    _open() {
      if (this.closed) return;
      this.onStatus('connecting', this.url);
      this.awaitingPong = false;
      try {
        this.ws = new WebSocket(this.url, ['mqtt']);
        this.ws.binaryType = 'arraybuffer';
      } catch (e) {
        this.onStatus('error', String(e.message || e));
        this._scheduleReconnect();
        return;
      }

      this.ws.onopen = () => {
        this.rxBuf = new Uint8Array(0);
        const cid = 'wb_' + u8ToHex(randomBytes(6));
        this.ws.send(mqttBuildConnect(cid, this.username, this.password));
      };

      this.ws.onmessage = (ev) => {
        const chunk = new Uint8Array(ev.data);
        const merged = new Uint8Array(this.rxBuf.length + chunk.length);
        merged.set(this.rxBuf, 0);
        merged.set(chunk, this.rxBuf.length);
        this.rxBuf = merged;
        this._parseBuffer();
      };

      this.ws.onerror = () => this.onStatus('error', 'WebSocket 連線異常');

      this.ws.onclose = () => {
        this._clearPing();
        if (!this.closed) {
          this.onStatus('reconnecting', '斷線重連中...');
          this._scheduleReconnect();
        } else {
          this.onStatus('disconnected', '已斷線');
        }
      };
    }

    _parseBuffer() {
      while (this.rxBuf.length >= 2) {
        const type = this.rxBuf[0] >> 4;
        const flags = this.rxBuf[0] & 0x0f;
        let mult = 1, remLen = 0, idx = 1, valid = false;
        while (idx < this.rxBuf.length && idx <= 4) {
          const b = this.rxBuf[idx++];
          remLen += (b & 0x7f) * mult;
          if ((b & 0x80) === 0) { valid = true; break; }
          mult *= 128;
        }
        if (!valid) break;
        const totalLen = idx + remLen;
        if (this.rxBuf.length < totalLen) break;

        const pkt = this.rxBuf.subarray(idx, totalLen);
        this.rxBuf = this.rxBuf.subarray(totalLen);

        if (type === 2) {
          if (pkt.length >= 2 && pkt[1] === 0) {
            this.retryMs = 1500;
            this.awaitingPong = false;
            this.ws.send(mqttBuildSubscribe(this.pktId++, this.subTopic));
            this._startPing();
            this.onStatus('connected', this.url);
          } else {
            this.onStatus('error', 'MQTT 驗證失敗 (' + (pkt[1] || '?') + ')');
          }
        } else if (type === 3) {
          this.awaitingPong = false;
          if (pkt.length >= 2) {
            const tLen = (pkt[0] << 8) | pkt[1];
            const qos = (flags >> 1) & 0x03;
            const pStart = 2 + tLen + (qos > 0 ? 2 : 0);
            if (pStart <= pkt.length) this.onMessage(td.decode(pkt.subarray(pStart)));
          }
        } else if (type === 13) {
          this.awaitingPong = false;
        }
      }
    }

    _startPing() {
      this._clearPing();
      this.pingTimer = setInterval(() => {
        if (!this.ws || this.ws.readyState !== 1) return;
        if (this.awaitingPong) {
          try { this.ws.close(); } catch (_) {}
          return;
        }
        this.awaitingPong = true;
        try { this.ws.send(new Uint8Array([0xc0, 0x00])); } catch (_) {}
      }, 15000);
    }

    _clearPing() {
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      this.awaitingPong = false;
    }

    _scheduleReconnect() {
      if (this.closed || this.reconnectTimer) return;
      const wait = this.retryMs;
      this.retryMs = Math.min(8000, this.retryMs * 1.4);
      this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this._open(); }, wait);
    }

    ensureAlive() {
      if (this.closed) return;
      if (!this.ws || this.ws.readyState > 1) {
        if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
        this._open();
      }
    }

    getBufferedAmount() { return this.ws ? (this.ws.bufferedAmount || 0) : 0; }

    send(str) {
      if (!this.ws || this.ws.readyState !== 1) return false;
      this.ws.send(mqttBuildPublish(this.pubTopic, str));
      return true;
    }

    close() {
      this.closed = true;
      this._clearPing();
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
    }
  }

  // ==================== Custom WSS Relay Transport ====================
  class CustomWssTransport {
    constructor(opts) {
      this.baseUrl = opts.url;
      this.room = opts.channelId;
      this.role = opts.role;
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.ws = null;
      this.pingTimer = null;
      this.reconnectTimer = null;
      this.closed = false;
      this.awaitingPong = false;
    }

    connect() { this.closed = false; this._open(); }

    _open() {
      if (this.closed) return;
      const sep = this.baseUrl.includes('?') ? '&' : '?';
      const fullUrl = `${this.baseUrl}${sep}room=${encodeURIComponent(this.room)}&role=${encodeURIComponent(this.role)}`;
      this.onStatus('connecting', this.baseUrl);
      this.awaitingPong = false;
      try {
        this.ws = new WebSocket(fullUrl);
      } catch (e) {
        this.onStatus('error', String(e.message || e));
        this._scheduleReconnect();
        return;
      }
      this.ws.onopen = () => {
        this.onStatus('connected', this.baseUrl);
        this.pingTimer = setInterval(() => {
          if (!this.ws || this.ws.readyState !== 1) return;
          if (this.awaitingPong) { try { this.ws.close(); } catch (_) {} return; }
          this.awaitingPong = true;
          try { this.ws.send('{"type":"ping"}'); } catch (_) {}
        }, 15000);
      };
      this.ws.onmessage = (ev) => {
        this.awaitingPong = false;
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'data' && msg.from !== this.role && typeof msg.payload === 'string') {
            this.onMessage(msg.payload);
          }
        } catch (_) {}
      };
      this.ws.onerror = () => this.onStatus('error', '自訂中繼連線錯誤');
      this.ws.onclose = () => {
        if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
        this.awaitingPong = false;
        if (!this.closed) {
          this.onStatus('reconnecting', '斷線重連中...');
          this._scheduleReconnect();
        } else {
          this.onStatus('disconnected', '已斷線');
        }
      };
    }

    _scheduleReconnect() {
      if (this.closed || this.reconnectTimer) return;
      this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this._open(); }, 2000);
    }

    ensureAlive() {
      if (this.closed) return;
      if (!this.ws || this.ws.readyState > 1) {
        if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
        this._open();
      }
    }

    getBufferedAmount() { return this.ws ? (this.ws.bufferedAmount || 0) : 0; }

    send(str) {
      if (!this.ws || this.ws.readyState !== 1) return false;
      this.ws.send(JSON.stringify({ type: 'data', from: this.role, payload: str }));
      return true;
    }

    close() {
      this.closed = true;
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
    }
  }

  // ==================== Pure HTTPS Transport (ntfy.sh SSE + POST, Port 443) ====================
  class NtfyHttpsTransport {
    constructor(opts) {
      this.baseUrl = (opts.url || 'https://ntfy.sh').replace(/\/+$/, '');
      this.subTopic = opts.subTopic.replace(/[^a-zA-Z0-9_-]/g, '_');
      this.pubTopic = opts.pubTopic.replace(/[^a-zA-Z0-9_-]/g, '_');
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.es = null;
      this.closed = false;
      this.queue = [];
      this.sending = false;
    }

    connect() {
      this.closed = false;
      this.onStatus('connecting', this.baseUrl + ' (HTTPS)');
      const url = `${this.baseUrl}/${encodeURIComponent(this.subTopic)}/sse`;
      this.es = new EventSource(url);
      this.es.onopen = () => this.onStatus('connected', this.baseUrl + ' (HTTPS 443)');
      this.es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data && data.event === 'message' && typeof data.message === 'string') {
            this.onMessage(data.message);
          }
        } catch (_) {}
      };
      this.es.onerror = () => {
        if (!this.closed) this.onStatus('reconnecting', 'HTTPS 通道重連中...');
      };
    }

    ensureAlive() {
      if (this.closed) return;
      if (!this.es || this.es.readyState === 2) {
        if (this.es) { try { this.es.close(); } catch (_) {} }
        this.connect();
      }
    }

    getBufferedAmount() { return this.queue.length * 3000; }

    send(str) {
      if (this.closed) return false;
      if (this.queue.length > 24) this.queue.shift();
      this.queue.push(str);
      this._drain();
      return true;
    }

    async _drain() {
      if (this.sending) return;
      this.sending = true;
      while (this.queue.length > 0 && !this.closed) {
        const body = this.queue.shift();
        try {
          await fetch(`${this.baseUrl}/${encodeURIComponent(this.pubTopic)}`, { method: 'POST', body });
        } catch (_) {}
      }
      this.sending = false;
    }

    close() {
      this.closed = true;
      this.queue = [];
      if (this.es) { try { this.es.close(); } catch (_) {} this.es = null; }
      this.onStatus('disconnected', '已斷線');
    }
  }

  // ==================== Transport Presets ====================
  const TRANSPORTS = {
    shiftr443: {
      id: 'shiftr443',
      name: 'Shiftr WSS（標準 443 埠）',
      type: 'mqtt',
      url: 'wss://public.cloud.shiftr.io',
      username: 'public',
      password: 'public',
      chunkSize: 20000
    },
    emqx: {
      id: 'emqx',
      name: 'EMQX WSS（高速通道）',
      type: 'mqtt',
      url: 'wss://broker.emqx.io:8084/mqtt',
      chunkSize: 24000
    },
    ntfy443: {
      id: 'ntfy443',
      name: '純 HTTPS 443（免 WebSocket 防火牆穿透）',
      type: 'ntfy',
      url: 'https://ntfy.sh',
      chunkSize: 3000
    },
    hivemq: {
      id: 'hivemq',
      name: 'HiveMQ WSS（備援節點）',
      type: 'mqtt',
      url: 'wss://broker.hivemq.com:8884/mqtt',
      chunkSize: 24000
    },
    custom: {
      id: 'custom',
      name: '自架私有中繼（Cloudflare / Node WSS）',
      type: 'custom',
      url: '',
      chunkSize: 28000
    }
  };

  // ==================== Unified Encrypted Channel (Anti-Replay + Bounded Chunking) ====================
  class WebBridgeChannel {
    constructor(opts) {
      this.role = opts.role;
      this.roomId = opts.roomId;
      this.password = opts.password;
      this.transportId = opts.transportId || 'shiftr443';
      this.customUrl = opts.customUrl || '';
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});

      this.crypto = new WebBridgeCrypto(this.roomId, this.password);
      this.chunks = new Map();
      this.transport = null;
      this.chunkSize = 20000;
      this.sessionId = u8ToHex(randomBytes(6));
      this.txSeq = 0;
      this.peerReplay = new Map();
    }

    setForcePure(flag) {
      this.crypto.forcePure = !!flag;
    }

    getBufferedAmount() {
      return this.transport && typeof this.transport.getBufferedAmount === 'function'
        ? this.transport.getBufferedAmount() : 0;
    }

    connect() {
      const preset = TRANSPORTS[this.transportId] || TRANSPORTS.shiftr443;
      this.chunkSize = preset.chunkSize || 20000;
      const ch = this.crypto.channelId;
      const subTopic = this.role === 'pc' ? `${ch}/m2p` : `${ch}/p2m`;
      const pubTopic = this.role === 'pc' ? `${ch}/p2m` : `${ch}/m2p`;

      const common = {
        subTopic, pubTopic, channelId: ch, role: this.role,
        onStatus: (state, detail) => this.onStatus(state, detail),
        onMessage: (raw) => this._handleRaw(raw)
      };

      if (preset.type === 'mqtt') {
        this.transport = new MiniMqttTransport({
          ...common, url: preset.url, username: preset.username || '', password: preset.password || ''
        });
      } else if (preset.type === 'ntfy') {
        this.transport = new NtfyHttpsTransport({ ...common, url: preset.url });
      } else if (preset.type === 'custom') {
        this.transport = new CustomWssTransport({ ...common, url: this.customUrl || preset.url });
      }
      this.transport.connect();
    }

    async send(msgObj) {
      if (!this.transport) return false;
      const enc = await this.crypto.encrypt({
        ...msgObj,
        _sid: this.sessionId,
        _seq: ++this.txSeq,
        _ts: Date.now()
      });
      if (!this.transport) return false;
      if (enc.length <= this.chunkSize) {
        return this.transport.send(enc);
      }
      const id = u8ToHex(randomBytes(4));
      const total = Math.ceil(enc.length / this.chunkSize);
      for (let i = 0; i < total; i++) {
        if (!this.transport) return false;
        const part = enc.slice(i * this.chunkSize, (i + 1) * this.chunkSize);
        this.transport.send(`c:${id}:${i}:${total}:${part}`);
        if (i + 1 < total) await new Promise(r => setTimeout(r, 18));
      }
      return true;
    }

    ensureAlive() {
      if (this.transport && typeof this.transport.ensureAlive === 'function') {
        this.transport.ensureAlive();
      }
    }

    async _handleRaw(raw) {
      let enc = raw;
      if (typeof raw === 'string' && raw.startsWith('c:')) {
        const p1 = raw.indexOf(':', 2);
        const p2 = raw.indexOf(':', p1 + 1);
        const p3 = raw.indexOf(':', p2 + 1);
        if (p1 < 0 || p2 < 0 || p3 < 0) return;
        const id = raw.slice(2, p1);
        const idx = parseInt(raw.slice(p1 + 1, p2), 10);
        const total = parseInt(raw.slice(p2 + 1, p3), 10);
        const part = raw.slice(p3 + 1);
        if (!(total >= 1 && total <= 64 && idx >= 0 && idx < total)) return;
        if (!this.chunks.has(id)) {
          if (this.chunks.size >= 16) {
            const oldestKey = this.chunks.keys().next().value;
            this.chunks.delete(oldestKey);
          }
          this.chunks.set(id, { parts: new Array(total), received: 0, ts: Date.now() });
        }
        const entry = this.chunks.get(id);
        if (entry.parts.length !== total) return;
        if (entry.parts[idx] === undefined) {
          entry.parts[idx] = part;
          entry.received++;
        }
        if (entry.received < total) return;
        enc = entry.parts.join('');
        this.chunks.delete(id);
        const now = Date.now();
        for (const [k, v] of this.chunks.entries()) {
          if (now - v.ts > 30000) this.chunks.delete(k);
        }
      }
      const obj = await this.crypto.decrypt(enc);
      if (!obj) return;

      // Anti-replay check (90s clock drift window + monotonic seq per peer session)
      if (typeof obj._ts === 'number' && Math.abs(Date.now() - obj._ts) > 90000) return;
      if (obj._sid && typeof obj._seq === 'number') {
        const lastSeq = this.peerReplay.get(obj._sid) || 0;
        if (obj._seq <= lastSeq) return;
        this.peerReplay.set(obj._sid, obj._seq);
        if (this.peerReplay.size > 16) {
          this.peerReplay.delete(this.peerReplay.keys().next().value);
        }
      }
      this.onMessage(obj);
    }

    close() {
      if (this.transport) {
        this.transport.close();
        this.transport = null;
      }
      this.chunks.clear();
      this.peerReplay.clear();
    }
  }

  root.WebBridgeProtocol = {
    TRANSPORTS,
    WebBridgeCrypto,
    WebBridgeChannel,
    sha256,
    pbkdf2Sha256,
    u8ToHex
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
