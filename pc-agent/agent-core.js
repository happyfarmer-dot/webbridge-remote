/**
 * WebBridge Remote v2.1 - PC Browser Agent
 * - Prefer current tab screen share + displaySurface check
 * - Same-origin <iframe> penetration for click, hover, scroll & input
 * - Native <select> remote picker support
 * - Smart diff WebP/JPEG frame streaming with backpressure & debounce
 * - In-pill settings editor (install bookmarklet once, edit room/password anytime)
 * - Zero external dependencies, Trusted-Types safe
 */
(function (root) {
  'use strict';

  function startWebBridgeAgent(config) {
    if (root.__WEBBRIDGE_AGENT__) {
      try { root.__WEBBRIDGE_AGENT__.destroy(); } catch (_) {}
    }

    const { WebBridgeChannel, TRANSPORTS } = root.WebBridgeProtocol;
    const PC_CFG_KEY = 'wb_pc_override_v21';
    let savedOverride = null;
    try { savedOverride = JSON.parse(localStorage.getItem(PC_CFG_KEY) || 'null'); } catch (_) {}

    const cfg = Object.assign({
      roomId: '',
      password: '',
      transportId: 'shiftr443',
      customUrl: ''
    }, config || {}, (config && config._ignoreSaved) ? {} : (savedOverride || {}));

    if (!cfg.roomId || !cfg.password) {
      alert('WebBridge 缺少房間代碼或密碼，請從手機 App 重新複製腳本。');
      return null;
    }

    const state = {
      channel: null,
      connStatus: 'connecting',
      connDetail: '',
      mobileOnline: false,
      lastMobileSeen: 0,
      lastFocusedEl: null,
      activeSelectEl: null,
      stream: null,
      pc: null,
      qualityMode: 'smooth', // 'smooth' | 'sharp'
      minimized: false,
      settingsOpen: false,
      destroyed: false,
      heartbeatTimer: null
    };

    const onFocusIn = (e) => {
      if (e.target && e.target !== uiHost && !uiHost.contains(e.target)) {
        state.lastFocusedEl = e.target;
      }
    };
    document.addEventListener('focusin', onFocusIn, true);

    // ==================== Floating Shadow-DOM Control Pill (Trusted-Types Safe) ====================
    const mk = (tag, css, text) => {
      const n = document.createElement(tag);
      if (css) n.style.cssText = css;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    const uiHost = mk('div', 'position:fixed;bottom:16px;right:16px;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;');
    uiHost.id = 'webbridge-remote-host';
    const shadow = uiHost.attachShadow ? uiHost.attachShadow({ mode: 'open' }) : uiHost;

    const card = mk('div', 'background:rgba(15,23,42,0.95);color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,0.4);min-width:230px;max-width:290px;overflow:hidden;font-size:12px;font-family:system-ui,-apple-system,sans-serif;');
    const hdr = mk('div', 'display:flex;align-items:center;justify-content:space-between;padding:8px 11px;cursor:move;user-select:none;background:rgba(30,41,59,0.9);border-bottom:1px solid rgba(148,163,184,0.16);');
    const titleBox = mk('div', 'display:flex;align-items:center;gap:7px;font-weight:700;font-size:12px;');
    const dot = mk('span', 'width:9px;height:9px;border-radius:50%;background:#f59e0b;flex-shrink:0;display:inline-block;');
    titleBox.append(dot, mk('span', '', 'WebBridge 遠端'));

    const hdrBtns = mk('div', 'display:flex;gap:3px;');
    const btnCfg = mk('button', 'background:transparent;border:none;color:#94a3b8;cursor:pointer;padding:2px 5px;font-size:12px;', '⚙');
    const btnMin = mk('button', 'background:transparent;border:none;color:#94a3b8;cursor:pointer;padding:2px 5px;font-size:13px;', '—');
    const btnClose = mk('button', 'background:transparent;border:none;color:#94a3b8;cursor:pointer;padding:2px 5px;font-size:13px;', '✕');
    hdrBtns.append(btnCfg, btnMin, btnClose);
    hdr.append(titleBox, hdrBtns);

    const body = mk('div', 'padding:10px 11px;display:flex;flex-direction:column;gap:7px;');
    const meta = mk('div', 'color:#cbd5e1;font-size:11px;line-height:1.5;');
    const roomBadge = mk('span', 'display:inline-block;padding:1px 6px;border-radius:999px;background:rgba(56,189,248,0.18);color:#7dd3fc;font-weight:600;', cfg.roomId);
    const statusLabel = mk('span', '', '連線中...');
    const mobileLabel = mk('span', '', '等待手機連線');
    meta.append(document.createTextNode('房間：'), roomBadge, mk('br'), document.createTextNode('狀態：'), statusLabel, mk('br'), document.createTextNode('手機：'), mobileLabel);

    // Inline Settings Panel (so user never needs to re-paste bookmarklet when changing room/password)
    const cfgBox = mk('div', 'display:none;flex-direction:column;gap:5px;padding:7px;border-radius:8px;background:rgba(2,6,23,0.65);border:1px solid rgba(148,163,184,0.2);');
    const inpStyle = 'width:100%;padding:5px 7px;border-radius:6px;border:1px solid rgba(148,163,184,0.25);background:#0f172a;color:#f8fafc;font-size:11px;box-sizing:border-box;';
    const inpRoom = mk('input', inpStyle); inpRoom.placeholder = '房間代碼'; inpRoom.value = cfg.roomId;
    const inpPass = mk('input', inpStyle); inpPass.type = 'password'; inpPass.placeholder = '加密密碼'; inpPass.value = cfg.password;
    const selTr = mk('select', inpStyle);
    Object.values(TRANSPORTS).forEach(t => {
      const o = document.createElement('option');
      o.value = t.id; o.textContent = t.name;
      if (t.id === cfg.transportId) o.selected = true;
      selTr.appendChild(o);
    });
    const btnApplyCfg = mk('button', 'padding:5px 8px;border-radius:6px;border:none;background:#16a34a;color:#fff;font-size:11px;font-weight:700;cursor:pointer;', '儲存並重新連線');
    cfgBox.append(inpRoom, inpPass, selTr, btnApplyCfg);

    const btnRow = mk('div', 'display:flex;gap:6px;');
    const btnShare = mk('button', 'flex:1;padding:7px 8px;border-radius:8px;border:none;cursor:pointer;font-size:11px;font-weight:600;background:#2563eb;color:#fff;', '📺 分享畫面');
    const btnKill = mk('button', 'flex:1;padding:7px 8px;border-radius:8px;border:1px solid rgba(239,68,68,0.4);cursor:pointer;font-size:11px;font-weight:600;background:rgba(239,68,68,0.2);color:#fca5a5;', '斷線移除');
    btnRow.append(btnShare, btnKill);

    const logLabel = mk('div', 'font-size:10px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', '已啟用端對端加密 (E2EE)');
    body.append(meta, cfgBox, btnRow, logLabel);
    card.append(hdr, body);
    shadow.appendChild(card);
    (document.body || document.documentElement).appendChild(uiHost);

    // Draggable pill
    let dragInfo = null;
    hdr.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      const rect = uiHost.getBoundingClientRect();
      dragInfo = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    });
    const onMouseMove = (e) => {
      if (!dragInfo) return;
      uiHost.style.right = 'auto';
      uiHost.style.bottom = 'auto';
      uiHost.style.left = Math.max(4, Math.min(window.innerWidth - 230, e.clientX - dragInfo.dx)) + 'px';
      uiHost.style.top = Math.max(4, Math.min(window.innerHeight - 40, e.clientY - dragInfo.dy)) + 'px';
    };
    const onMouseUp = () => { dragInfo = null; };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    function setLog(msg) { logLabel.textContent = msg; }

    function updateUi() {
      dot.style.background = state.connStatus === 'connected' ? '#22c55e' : (state.connStatus === 'error' ? '#ef4444' : '#f59e0b');
      dot.style.boxShadow = state.connStatus === 'connected' ? '0 0 8px #22c55e' : 'none';
      const statusMap = {
        connecting: '連線中...',
        connected: '已加密連線 (' + ((TRANSPORTS[cfg.transportId] && TRANSPORTS[cfg.transportId].id) || cfg.transportId) + ')',
        reconnecting: '自動重連中...',
        error: '連線異常：' + state.connDetail,
        disconnected: '已斷線'
      };
      statusLabel.textContent = statusMap[state.connStatus] || state.connStatus;
      mobileLabel.textContent = state.mobileOnline ? '已連線 ✓' : '等待手機連線';
      if (state.stream) {
        btnShare.textContent = '⏹ 停止分享';
        btnShare.style.background = '#16a34a';
      } else {
        btnShare.textContent = '📺 分享畫面';
        btnShare.style.background = '#2563eb';
      }
    }

    btnCfg.onclick = () => {
      state.settingsOpen = !state.settingsOpen;
      cfgBox.style.display = state.settingsOpen ? 'flex' : 'none';
    };
    btnApplyCfg.onclick = () => {
      const next = {
        roomId: inpRoom.value.trim(),
        password: inpPass.value.trim(),
        transportId: selTr.value,
        customUrl: cfg.customUrl
      };
      if (!next.roomId || !next.password) return;
      try { localStorage.setItem(PC_CFG_KEY, JSON.stringify(next)); } catch (_) {}
      api.destroy();
      startWebBridgeAgent(next);
    };
    btnMin.onclick = () => {
      state.minimized = !state.minimized;
      body.style.display = state.minimized ? 'none' : 'flex';
    };
    btnClose.onclick = () => api.destroy();
    btnKill.onclick = () => api.destroy();
    btnShare.onclick = () => {
      if (state.stream) stopScreenShare();
      else startScreenShare();
    };

    // ==================== Visual Click Ripple ====================
    function showRipple(x, y) {
      try {
        const r = document.createElement('div');
        r.style.cssText = `position:fixed;left:${x - 12}px;top:${y - 12}px;width:24px;height:24px;border-radius:50%;border:2.5px solid #38bdf8;background:rgba(56,189,248,0.28);pointer-events:none;z-index:2147483646;transition:transform .3s ease-out,opacity .3s ease-out;`;
        document.documentElement.appendChild(r);
        requestAnimationFrame(() => { r.style.transform = 'scale(2)'; r.style.opacity = '0'; });
        setTimeout(() => r.remove(), 330);
      } catch (_) {}
    }

    // ==================== Same-Origin <iframe> Penetration ====================
    function elementAt(nx, ny) {
      const gx = Math.max(0, Math.min(window.innerWidth - 1, Math.round((nx || 0) * window.innerWidth)));
      const gy = Math.max(0, Math.min(window.innerHeight - 1, Math.round((ny || 0) * window.innerHeight)));
      let doc = document;
      let win = window;
      let x = gx, y = gy;
      let el = doc.elementFromPoint(x, y);

      for (let depth = 0; depth < 4 && el && el.tagName === 'IFRAME'; depth++) {
        try {
          const iDoc = el.contentDocument;
          const iWin = el.contentWindow;
          if (!iDoc || !iWin) break;
          const rect = el.getBoundingClientRect();
          const lx = x - rect.left;
          const ly = y - rect.top;
          const inner = iDoc.elementFromPoint(lx, ly);
          if (!inner) break;
          doc = iDoc; win = iWin; x = lx; y = ly; el = inner;
        } catch (_) {
          break; // cross-origin iframe
        }
      }

      if (!el || el === uiHost || uiHost.contains(el)) return { el: null, x, y, gx, gy, win, doc };
      return { el, x, y, gx, gy, win, doc };
    }

    function dispatchClickAt(nx, ny, dbl, right) {
      const { el, x, y, gx, gy, win } = elementAt(nx, ny);
      if (!el) return { ok: false };
      let target = el;
      const closest = el.closest('button, a, input, textarea, select, label, [role="button"], [role="tab"], [onclick]');
      if (closest && !uiHost.contains(closest)) target = closest;

      showRipple(gx, gy);
      const btn = right ? 2 : 0;
      const common = { bubbles: true, cancelable: true, view: win, clientX: x, clientY: y, button: btn, detail: dbl ? 2 : 1 };
      try { target.focus({ preventScroll: true }); } catch (_) {}
      state.lastFocusedEl = target;

      // Special handling for native <select>: browser blocks programmatic dropdown open -> send options to mobile!
      if (target.tagName === 'SELECT' && !right) {
        state.activeSelectEl = target;
        const options = Array.from(target.options).slice(0, 60).map(o => ({ v: o.value, t: o.text.trim() }));
        if (state.channel) {
          state.channel.send({
            type: 'select_open',
            label: target.getAttribute('aria-label') || target.name || '請選擇項目',
            value: target.value,
            options
          });
        }
        return { ok: true, isSelect: true };
      }

      target.dispatchEvent(new PointerEvent('pointerdown', common));
      target.dispatchEvent(new MouseEvent('mousedown', common));
      target.dispatchEvent(new PointerEvent('pointerup', common));
      target.dispatchEvent(new MouseEvent('mouseup', common));

      if (right) {
        target.dispatchEvent(new MouseEvent('contextmenu', common));
      } else if (dbl) {
        target.dispatchEvent(new MouseEvent('dblclick', common));
      } else {
        if (typeof target.click === 'function') target.click();
        else target.dispatchEvent(new MouseEvent('click', common));
      }
      return { ok: true };
    }

    function dispatchHoverAt(nx, ny) {
      const { el, x, y, win } = elementAt(nx, ny);
      if (!el) return;
      const ev = { bubbles: true, cancelable: true, view: win, clientX: x, clientY: y };
      el.dispatchEvent(new PointerEvent('pointermove', ev));
      el.dispatchEvent(new MouseEvent('mousemove', ev));
    }

    function scrollAt(nx, ny, dx, dy) {
      const { el, x, y, win, doc } = elementAt(nx !== undefined ? nx : 0.5, ny !== undefined ? ny : 0.5);
      if (el) {
        try {
          el.dispatchEvent(new WheelEvent('wheel', {
            bubbles: true, cancelable: true, deltaX: dx || 0, deltaY: dy || 0, clientX: x, clientY: y
          }));
        } catch (_) {}
      }
      let cur = el;
      while (cur && cur !== doc.body && cur !== doc.documentElement) {
        if (cur !== uiHost && !uiHost.contains(cur)) {
          const st = win.getComputedStyle(cur);
          const canY = (st.overflowY === 'auto' || st.overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 8;
          const canX = (st.overflowX === 'auto' || st.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth + 8;
          if ((dy && canY) || (dx && canX)) {
            cur.scrollBy({ left: dx || 0, top: dy || 0, behavior: 'auto' });
            return;
          }
        }
        cur = cur.parentElement;
      }
      win.scrollBy({ left: dx || 0, top: dy || 0, behavior: 'auto' });
    }

    function setNativeValue(el, value) {
      const tag = el.tagName.toLowerCase();
      if (el.isContentEditable) {
        el.focus();
        el.innerText = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
        return;
      }
      const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      const proto = tag === 'textarea'
        ? win.HTMLTextAreaElement.prototype
        : (tag === 'select' ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    let snapTimer1 = null;
    let snapTimer2 = null;
    function scheduleQuickSnap() {
      if (!state.stream) return;
      clearTimeout(snapTimer1);
      clearTimeout(snapTimer2);
      snapTimer1 = setTimeout(() => sendOneFrame(true), 220);
      snapTimer2 = setTimeout(() => sendOneFrame(true), 680);
    }

    async function handleCommand(msg) {
      state.mobileOnline = true;
      state.lastMobileSeen = Date.now();
      updateUi();
      const reply = (payload) => state.channel && state.channel.send({ ...payload, reqId: msg.reqId });

      try {
        switch (msg.type) {
          case 'hello':
            setLog('手機已連線');
            await reply({
              type: 'pc_ready',
              title: document.title,
              url: location.href,
              sharing: !!state.stream,
              subtle: !!(state.channel && state.channel.crypto.hasSubtle)
            });
            if (state.stream) {
              startFrameStream();
              try { await startWebRtcOffer(); } catch (_) {}
            }
            break;

          case 'mobile_heartbeat':
            break;

          case 'set_quality':
            state.qualityMode = msg.mode === 'sharp' ? 'sharp' : 'smooth';
            setLog('畫質模式：' + (state.qualityMode === 'sharp' ? '清晰' : '流暢'));
            if (state.stream) sendOneFrame(true);
            break;

          case 'click_at': {
            const res = dispatchClickAt(msg.nx, msg.ny, !!msg.dbl, !!msg.right);
            setLog(msg.right ? '右鍵點擊' : (msg.dbl ? '雙擊' : '點擊'));
            scheduleQuickSnap();
            await reply({ type: 'ack', ok: res.ok });
            break;
          }

          case 'select_apply':
            if (state.activeSelectEl) {
              setNativeValue(state.activeSelectEl, String(msg.value || ''));
              setLog('已選擇下拉項目');
              scheduleQuickSnap();
            }
            break;

          case 'hover_at':
            dispatchHoverAt(msg.nx, msg.ny);
            break;

          case 'scroll_at':
            scrollAt(msg.nx, msg.ny, Number(msg.dx) || 0, Number(msg.dy) || 0);
            scheduleQuickSnap();
            break;

          case 'input_text': {
            let el = state.lastFocusedEl;
            const active = document.activeElement;
            if (active && active !== document.body && active.tagName !== 'IFRAME' && active !== uiHost && !uiHost.contains(active)) {
              el = active;
            }
            if (!el || !el.ownerDocument || !el.ownerDocument.contains(el)) {
              await reply({ type: 'ack', ok: false, detail: '請先在畫面上點一下要輸入的欄位' });
              break;
            }
            el.focus();
            const newVal = msg.append ? (String(el.value || '') + String(msg.text || '')) : String(msg.text || '');
            setNativeValue(el, newVal);
            if (msg.submit) {
              el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              if (el.form && typeof el.form.requestSubmit === 'function') {
                try { el.form.requestSubmit(); } catch (_) {}
              }
            }
            setLog('已輸入文字');
            scheduleQuickSnap();
            await reply({ type: 'ack', ok: true, detail: '已輸入文字' });
            break;
          }

          case 'send_key': {
            const key = String(msg.key || '');
            const target = (state.lastFocusedEl && state.lastFocusedEl.ownerDocument && state.lastFocusedEl.ownerDocument.contains(state.lastFocusedEl))
              ? state.lastFocusedEl
              : (document.activeElement || document.body);
            if (key === 'SelectAll' && target && typeof target.select === 'function') {
              target.focus();
              target.select();
              scheduleQuickSnap();
              break;
            }
            const evInit = { key, code: key === ' ' ? 'Space' : key, bubbles: true, cancelable: true };
            target.dispatchEvent(new KeyboardEvent('keydown', evInit));
            target.dispatchEvent(new KeyboardEvent('keypress', evInit));
            target.dispatchEvent(new KeyboardEvent('keyup', evInit));
            if (key === 'Backspace' && target && ('value' in target)) {
              setNativeValue(target, String(target.value).slice(0, -1));
            } else if (key === 'ArrowDown' && target === document.body) {
              window.scrollBy({ top: 140, behavior: 'auto' });
            } else if (key === 'ArrowUp' && target === document.body) {
              window.scrollBy({ top: -140, behavior: 'auto' });
            }
            scheduleQuickSnap();
            break;
          }

          case 'navigate':
            if (msg.action === 'back') history.back();
            else if (msg.action === 'forward') history.forward();
            else if (msg.action === 'reload') location.reload();
            scheduleQuickSnap();
            break;

          case 'rtc_request':
          case 'frame_stream_start':
            if (state.stream) {
              startFrameStream(Number(msg.intervalMs) || 0);
              if (msg.type === 'rtc_request') {
                try { await startWebRtcOffer(); } catch (_) {}
              }
            } else {
              await reply({ type: 'rtc_status', sharing: false, detail: '請先在公司電腦右下角點「📺 分享畫面」' });
            }
            break;

          case 'frame_stream_stop':
            stopFrameStream();
            break;

          case 'frame_snap':
            if (state.stream) sendOneFrame(true);
            break;

          case 'rtc_answer':
            if (state.pc && msg.sdp) await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            break;

          case 'rtc_ice':
            if (state.pc && msg.candidate) {
              try { await state.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
            }
            break;
        }
      } catch (err) {
        await reply({ type: 'ack', ok: false, detail: '執行錯誤：' + (err.message || err) });
      }
    }

    // ==================== Smart Diff WebP/JPEG Frame Stream + WebRTC ====================
    let capVideo = null;
    let capCanvas = null;
    let capCtx = null;
    let diffCanvas = null;
    let diffCtx = null;
    let lastSig = '';
    let frameTimer = null;
    let frameBusy = false;
    let imgMime = null;

    function detectImgMime() {
      if (imgMime) return imgMime;
      try {
        const c = document.createElement('canvas');
        c.width = 2; c.height = 2;
        imgMime = c.toDataURL('image/webp', 0.5).startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
      } catch (_) {
        imgMime = 'image/jpeg';
      }
      return imgMime;
    }

    function ensureCaptureNodes() {
      if (!capVideo) {
        capVideo = document.createElement('video');
        capVideo.muted = true;
        capVideo.playsInline = true;
        capVideo.autoplay = true;
        capVideo.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none;left:-9999px;';
        (document.body || document.documentElement).appendChild(capVideo);
      }
      if (!capCanvas) {
        capCanvas = document.createElement('canvas');
        capCtx = capCanvas.getContext('2d');
        diffCanvas = document.createElement('canvas');
        diffCanvas.width = 24;
        diffCanvas.height = 16;
        diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (state.stream && capVideo.srcObject !== state.stream) {
        capVideo.srcObject = state.stream;
        capVideo.play().catch(() => {});
      }
    }

    function computeFrameSig() {
      try {
        diffCtx.drawImage(capVideo, 0, 0, 24, 16);
        const d = diffCtx.getImageData(0, 0, 24, 16).data;
        let s = '';
        for (let i = 0; i < d.length; i += 16) s += ((d[i] >> 4) ^ (d[i + 1] >> 4)).toString(16);
        return s;
      } catch (_) {
        return String(Math.random());
      }
    }

    async function sendOneFrame(force) {
      if (frameBusy || !state.stream || !state.channel || state.connStatus !== 'connected') return;
      // Backpressure guard: skip frame if socket buffer is congested so clicks stay instant
      if (state.channel.getBufferedAmount() > 65536) return;

      ensureCaptureNodes();
      const vw = capVideo.videoWidth;
      const vh = capVideo.videoHeight;
      if (!vw || !vh) return;

      const sig = computeFrameSig();
      if (!force && sig === lastSig) return;
      lastSig = sig;

      frameBusy = true;
      try {
        const isNtfy = cfg.transportId === 'ntfy443';
        const isSharp = state.qualityMode === 'sharp' && !isNtfy;
        const maxW = isNtfy ? 640 : (isSharp ? 1280 : 860);
        const quality = isNtfy ? 0.42 : (isSharp ? 0.72 : 0.52);
        const scale = vw > maxW ? (maxW / vw) : 1;
        const w = Math.round(vw * scale);
        const h = Math.round(vh * scale);
        if (capCanvas.width !== w || capCanvas.height !== h) {
          capCanvas.width = w;
          capCanvas.height = h;
        }
        capCtx.drawImage(capVideo, 0, 0, w, h);
        const dataUrl = capCanvas.toDataURL(detectImgMime(), quality);
        await state.channel.send({ type: 'screen_frame', dataUrl, w, h });
      } catch (_) {}
      frameBusy = false;
    }

    function startFrameStream(intervalMs) {
      stopFrameStream();
      if (!state.stream) return;
      ensureCaptureNodes();
      lastSig = '';
      const defMs = cfg.transportId === 'ntfy443' ? 2200 : 900;
      const ms = Math.max(600, Math.min(4000, intervalMs || defMs));
      setLog('即時畫面傳送中 (E2EE)');
      setTimeout(() => sendOneFrame(true), 180);
      frameTimer = setInterval(() => sendOneFrame(false), ms);
    }

    function stopFrameStream() {
      if (frameTimer) { clearInterval(frameTimer); frameTimer = null; }
      clearTimeout(snapTimer1);
      clearTimeout(snapTimer2);
    }

    async function startScreenShare() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        const msg = '此網頁不支援螢幕分享（需 HTTPS 網址或新版 Chrome/Edge）';
        setLog(msg);
        if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: msg });
        alert(msg);
        return;
      }
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'browser' },
          audio: false,
          preferCurrentTab: true,
          selfBrowserSurface: 'include'
        });
      } catch (e1) {
        if (e1 && e1.name === 'NotAllowedError') {
          const errText = e1.name + (e1.message ? ': ' + e1.message : '');
          setLog('無法分享：' + errText);
          if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: '電腦分享失敗 (' + errText + ')' });
          return;
        }
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        } catch (e2) {
          const errText = (e2 && e2.name ? e2.name : 'Error') + (e2 && e2.message ? ': ' + e2.message : '');
          setLog('無法分享：' + errText);
          if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: '電腦分享失敗 (' + errText + ')' });
          return;
        }
      }

      state.stream = stream;
      ensureCaptureNodes();
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => stopScreenShare());
        try {
          const st = track.getSettings ? track.getSettings() : {};
          if (st.displaySurface && st.displaySurface !== 'browser' && state.channel) {
            state.channel.send({
              type: 'ack',
              ok: false,
              detail: '提示：目前分享的是整個螢幕/視窗，點擊座標可能偏移，建議改選「此分頁」'
            });
          }
        } catch (_) {}
      }
      updateUi();
      setLog('畫面分享已啟動');
      startFrameStream();
      try { await startWebRtcOffer(); } catch (_) {}
    }

    function stopScreenShare() {
      stopFrameStream();
      if (capVideo) { try { capVideo.srcObject = null; capVideo.remove(); } catch (_) {} capVideo = null; }
      if (state.pc) { try { state.pc.close(); } catch (_) {} state.pc = null; }
      if (state.stream) {
        state.stream.getTracks().forEach(t => t.stop());
        state.stream = null;
      }
      updateUi();
      setLog('畫面分享已停止');
      if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: '電腦端已停止畫面分享' });
    }

    async function startWebRtcOffer() {
      if (!state.stream || typeof RTCPeerConnection === 'undefined') return;
      if (state.pc) { try { state.pc.close(); } catch (_) {} }
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      state.pc = pc;
      state.stream.getTracks().forEach(track => pc.addTrack(track, state.stream));
      pc.onicecandidate = (ev) => {
        if (ev.candidate && state.channel) state.channel.send({ type: 'rtc_ice', candidate: ev.candidate });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          stopFrameStream();
          setLog('WebRTC 即時串流中');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          startFrameStream();
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      state.channel.send({ type: 'rtc_offer', sdp: pc.localDescription });
    }

    // ==================== Connect Encrypted Channel ====================
    state.channel = new WebBridgeChannel({
      role: 'pc',
      roomId: cfg.roomId,
      password: cfg.password,
      transportId: cfg.transportId,
      customUrl: cfg.customUrl,
      onStatus: (s, detail) => {
        state.connStatus = s;
        state.connDetail = detail || '';
        updateUi();
        if (s === 'connected') {
          state.channel.send({
            type: 'pc_ready',
            title: document.title,
            url: location.href,
            sharing: !!state.stream,
            subtle: !!(state.channel && state.channel.crypto.hasSubtle)
          });
          if (state.stream) sendOneFrame(true);
        }
      },
      onMessage: (msg) => handleCommand(msg)
    });
    state.channel.connect();

    const onOnline = () => state.channel && state.channel.ensureAlive();
    const onVis = () => { if (!document.hidden && state.channel) state.channel.ensureAlive(); };
    const onUnload = () => { if (state.channel) state.channel.send({ type: 'pc_offline' }); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('beforeunload', onUnload);

    state.heartbeatTimer = setInterval(() => {
      if (state.channel && state.connStatus === 'connected') {
        state.channel.send({
          type: 'pc_heartbeat',
          title: document.title,
          url: location.href,
          sharing: !!state.stream,
          subtle: !!(state.channel && state.channel.crypto.hasSubtle)
        });
      }
      if (state.mobileOnline && Date.now() - state.lastMobileSeen > 50000) {
        state.mobileOnline = false;
        updateUi();
      }
    }, 18000);

    const api = {
      destroy() {
        if (state.destroyed) return;
        state.destroyed = true;
        if (state.channel) {
          try { state.channel.send({ type: 'pc_offline' }); } catch (_) {}
        }
        stopScreenShare();
        if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
        setTimeout(() => { if (state.channel) state.channel.close(); }, 60);
        document.removeEventListener('focusin', onFocusIn, true);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('online', onOnline);
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('beforeunload', onUnload);
        uiHost.remove();
        delete root.__WEBBRIDGE_AGENT__;
      },
      startScreenShare,
      stopScreenShare
    };

    root.__WEBBRIDGE_AGENT__ = api;
    updateUi();
    return api;
  }

  root.startWebBridgeAgent = startWebBridgeAgent;
})(typeof globalThis !== 'undefined' ? globalThis : window);
