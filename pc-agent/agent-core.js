/**
 * WebBridge Remote - PC Browser Agent (Zero External Dependencies)
 * Inject via Bookmarklet or F12 Console on any target webpage.
 * Expects globalThis.WebBridgeProtocol to be loaded (bundled in dist/pc-agent.js).
 */
(function (root) {
  'use strict';

  function startWebBridgeAgent(config) {
    if (root.__WEBBRIDGE_AGENT__) {
      try { root.__WEBBRIDGE_AGENT__.destroy(); } catch (_) {}
    }

    const { WebBridgeChannel, TRANSPORTS } = root.WebBridgeProtocol;
    const cfg = Object.assign({
      roomId: '',
      password: '',
      transportId: 'emqx',
      customUrl: ''
    }, config || {});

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
      elMap: new Map(),
      lastFocusedEl: null,
      stream: null,
      pc: null,
      watcherTimer: null,
      watcherCfg: null,
      watcherLastHash: '',
      minimized: false,
      destroyed: false,
      heartbeatTimer: null
    };

    // Track last focused input on page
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

    const card = mk('div', 'background:rgba(15,23,42,0.95);color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,0.4);min-width:220px;max-width:280px;overflow:hidden;font-size:12px;font-family:system-ui,-apple-system,sans-serif;');
    const hdr = mk('div', 'display:flex;align-items:center;justify-content:space-between;padding:8px 11px;cursor:move;user-select:none;background:rgba(30,41,59,0.9);border-bottom:1px solid rgba(148,163,184,0.16);');
    const titleBox = mk('div', 'display:flex;align-items:center;gap:7px;font-weight:700;font-size:12px;');
    const dot = mk('span', 'width:9px;height:9px;border-radius:50%;background:#f59e0b;flex-shrink:0;display:inline-block;');
    titleBox.append(dot, mk('span', '', 'WebBridge 遠端'));

    const hdrBtns = mk('div', 'display:flex;gap:4px;');
    const btnMin = mk('button', 'background:transparent;border:none;color:#94a3b8;cursor:pointer;padding:2px 6px;font-size:13px;', '—');
    const btnClose = mk('button', 'background:transparent;border:none;color:#94a3b8;cursor:pointer;padding:2px 6px;font-size:13px;', '✕');
    hdrBtns.append(btnMin, btnClose);
    hdr.append(titleBox, hdrBtns);

    const body = mk('div', 'padding:10px 11px;display:flex;flex-direction:column;gap:7px;');
    const meta = mk('div', 'color:#cbd5e1;font-size:11px;line-height:1.5;');
    const roomBadge = mk('span', 'display:inline-block;padding:1px 6px;border-radius:999px;background:rgba(56,189,248,0.18);color:#7dd3fc;font-weight:600;', cfg.roomId);
    const statusLabel = mk('span', '', '連線中...');
    const mobileLabel = mk('span', '', '等待手機連線');
    meta.append(document.createTextNode('房間：'), roomBadge, mk('br'), document.createTextNode('狀態：'), statusLabel, mk('br'), document.createTextNode('手機：'), mobileLabel);

    const btnRow = mk('div', 'display:flex;gap:6px;');
    const btnShare = mk('button', 'flex:1;padding:7px 8px;border-radius:8px;border:none;cursor:pointer;font-size:11px;font-weight:600;background:#2563eb;color:#fff;', '📺 分享畫面');
    const btnKill = mk('button', 'flex:1;padding:7px 8px;border-radius:8px;border:1px solid rgba(239,68,68,0.4);cursor:pointer;font-size:11px;font-weight:600;background:rgba(239,68,68,0.2);color:#fca5a5;', '斷線移除');
    btnRow.append(btnShare, btnKill);

    const logLabel = mk('div', 'font-size:10px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', '已啟用端對端加密 (E2EE)');
    body.append(meta, btnRow, logLabel);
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

    function setLog(msg) {
      logLabel.textContent = msg;
    }

    function updateUi() {
      dot.style.background = state.connStatus === 'connected' ? '#22c55e' : (state.connStatus === 'error' ? '#ef4444' : '#f59e0b');
      dot.style.boxShadow = state.connStatus === 'connected' ? '0 0 8px #22c55e' : 'none';
      const statusMap = {
        connecting: '連線中...',
        connected: '已加密連線 (' + ((TRANSPORTS[cfg.transportId] && TRANSPORTS[cfg.transportId].id) || cfg.transportId) + ')',
        reconnecting: '斷線重連中...',
        error: '連線失敗：' + state.connDetail,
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
        r.style.cssText = `
          position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;
          border-radius:50%;border:3px solid #38bdf8;background:rgba(56,189,248,0.28);
          pointer-events:none;z-index:2147483646;transition:transform .35s ease-out,opacity .35s ease-out;
        `;
        document.documentElement.appendChild(r);
        requestAnimationFrame(() => {
          r.style.transform = 'scale(2.1)';
          r.style.opacity = '0';
        });
        setTimeout(() => r.remove(), 380);
      } catch (_) {}
    }

    // ==================== DOM Scanning & Visual Map ====================
    function isVisible(el) {
      if (!el || el === uiHost || uiHost.contains(el)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 6 && r.height >= 6;
    }

    function getElLabel(el) {
      const tag = el.tagName.toLowerCase();
      if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
      if (tag === 'input' || tag === 'textarea') {
        if (el.id) {
          const lb = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lb && lb.innerText) return lb.innerText.trim();
        }
        return (el.placeholder || el.name || el.value || el.type || tag).trim();
      }
      if (tag === 'select') {
        const opt = el.options[el.selectedIndex];
        return (el.name || (opt ? opt.text : '下拉選單')).trim();
      }
      const txt = (el.innerText || el.textContent || el.title || el.value || '').replace(/\s+/g, ' ').trim();
      return txt.slice(0, 60);
    }

    function getCssPath(el) {
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let cur = el;
      for (let depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
        const parent = cur.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter(c => c.tagName === cur.tagName);
          if (siblings.length > 1) seg += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
        parts.unshift(seg);
        cur = parent;
      }
      return parts.join(' > ');
    }

    function classifyEl(el) {
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (tag === 'input') {
        const t = (el.type || 'text').toLowerCase();
        if (['button', 'submit', 'reset'].includes(t)) return 'button';
        if (['checkbox', 'radio'].includes(t)) return 'toggle';
        return 'input';
      }
      if (tag === 'textarea') return 'input';
      if (tag === 'select') return 'select';
      if (tag === 'button' || role === 'button' || role === 'tab' || role === 'menuitem') return 'button';
      if (tag === 'a' || role === 'link') return 'link';
      if (el.isContentEditable) return 'input';
      return 'button';
    }

    function scanPage(opts) {
      const includeOffscreen = !!(opts && opts.all);
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      state.elMap.clear();

      const selector = 'button, a[href], input, textarea, select, [role="button"], [role="tab"], [role="link"], [role="menuitem"], [contenteditable="true"], [onclick], summary';
      const nodes = document.querySelectorAll(selector);
      const elements = [];
      let seq = 1;

      for (let i = 0; i < nodes.length && elements.length < 120; i++) {
        const el = nodes[i];
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
        if (!includeOffscreen && !inView) continue;

        const kind = classifyEl(el);
        const label = getElLabel(el);
        if (!label && kind === 'link') continue;

        const wbId = 'e' + (seq++);
        state.elMap.set(wbId, el);

        const item = {
          id: wbId,
          kind,
          tag: el.tagName.toLowerCase(),
          label: label || ('<' + el.tagName.toLowerCase() + '>'),
          inView,
          nx: +(Math.max(0, r.left) / vw).toFixed(4),
          ny: +(Math.max(0, r.top) / vh).toFixed(4),
          nw: +(Math.min(vw, r.width) / vw).toFixed(4),
          nh: +(Math.min(vh, r.height) / vh).toFixed(4),
          sel: getCssPath(el)
        };
        if (kind === 'input') {
          const isPwd = el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'password';
          item.inputType = el.type || 'text';
          item.value = isPwd ? (el.value ? '••••••' : '') : String(el.value || el.innerText || '').slice(0, 80);
        } else if (kind === 'toggle') {
          item.checked = !!el.checked;
        } else if (kind === 'select') {
          item.value = el.value;
          item.options = Array.from(el.options).slice(0, 25).map(o => ({ v: o.value, t: o.text.trim().slice(0, 40) }));
        }
        elements.push(item);
      }

      // Also scan visible headings & key text blocks for the wireframe minimap
      const blocks = [];
      const textNodes = document.querySelectorAll('h1, h2, h3, h4, th, [role="alert"], [role="status"], .title, .header');
      for (let i = 0; i < textNodes.length && blocks.length < 35; i++) {
        const el = textNodes[i];
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!t) continue;
        blocks.push({
          tag: el.tagName.toLowerCase(),
          text: t.slice(0, 50),
          nx: +(Math.max(0, r.left) / vw).toFixed(4),
          ny: +(Math.max(0, r.top) / vh).toFixed(4),
          nw: +(Math.min(vw, r.width) / vw).toFixed(4),
          nh: +(Math.min(vh, r.height) / vh).toFixed(4)
        });
      }

      const docEl = document.documentElement;
      return {
        type: 'page_state',
        title: document.title || '(無標題)',
        url: location.href,
        vw,
        vh,
        sx: Math.round(window.scrollX),
        sy: Math.round(window.scrollY),
        maxSy: Math.max(0, (docEl.scrollHeight || document.body.scrollHeight) - vh),
        sharing: !!state.stream,
        watcherActive: !!state.watcherTimer,
        elements,
        blocks
      };
    }

    // ==================== DOM Action Execution ====================
    function dispatchClick(el, x, y, dbl, right) {
      const target = el || document.elementFromPoint(x, y);
      if (!target || target === uiHost || uiHost.contains(target)) return false;

      // Walk up to nearest clickable element for coordinate clicks
      let clickable = target;
      if (!el) {
        const closest = target.closest('button, a, input, textarea, select, label, [role="button"], [role="tab"], [onclick]');
        if (closest && !uiHost.contains(closest)) clickable = closest;
      }

      const rect = clickable.getBoundingClientRect();
      const cx = typeof x === 'number' ? x : rect.left + rect.width / 2;
      const cy = typeof y === 'number' ? y : rect.top + rect.height / 2;
      showRipple(cx, cy);

      const btn = right ? 2 : 0;
      const common = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: btn };

      try { clickable.focus({ preventScroll: true }); } catch (_) {}
      state.lastFocusedEl = clickable;

      clickable.dispatchEvent(new PointerEvent('pointerdown', common));
      clickable.dispatchEvent(new MouseEvent('mousedown', common));
      clickable.dispatchEvent(new PointerEvent('pointerup', common));
      clickable.dispatchEvent(new MouseEvent('mouseup', common));

      if (right) {
        clickable.dispatchEvent(new MouseEvent('contextmenu', common));
      } else if (dbl) {
        clickable.click();
        clickable.dispatchEvent(new MouseEvent('dblclick', common));
      } else {
        if (typeof clickable.click === 'function') clickable.click();
        else clickable.dispatchEvent(new MouseEvent('click', common));
      }
      return true;
    }

    function setNativeValue(el, value) {
      const tag = el.tagName.toLowerCase();
      if (el.isContentEditable) {
        el.focus();
        el.innerText = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
        return;
      }
      const proto = tag === 'textarea'
        ? HTMLTextAreaElement.prototype
        : (tag === 'select' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;

      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function findScrollContainer() {
      const cx = Math.floor(window.innerWidth / 2);
      const cy = Math.floor(window.innerHeight / 2);
      let el = document.elementFromPoint(cx, cy);
      while (el && el !== document.body && el !== document.documentElement) {
        if (el !== uiHost && !uiHost.contains(el)) {
          const st = getComputedStyle(el);
          if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20) {
            return el;
          }
        }
        el = el.parentElement;
      }
      return null;
    }

    function findTargetEl(cmd) {
      if (cmd.wbId && state.elMap.has(cmd.wbId)) {
        const el = state.elMap.get(cmd.wbId);
        if (document.contains(el)) return el;
      }
      if (cmd.selector) {
        try {
          const el = document.querySelector(cmd.selector);
          if (el) return el;
        } catch (_) {}
      }
      if (cmd.text) {
        const needle = String(cmd.text).trim().toLowerCase();
        const cands = document.querySelectorAll('button, a, [role="button"], [role="tab"], input[type="button"], input[type="submit"], label');
        for (const el of cands) {
          if (!isVisible(el)) continue;
          const t = getElLabel(el).toLowerCase();
          if (t === needle || t.includes(needle)) return el;
        }
      }
      return null;
    }

    async function handleCommand(msg) {
      state.mobileOnline = true;
      state.lastMobileSeen = Date.now();
      updateUi();

      const reply = (payload) => state.channel.send({ ...payload, reqId: msg.reqId });

      try {
        switch (msg.type) {
          case 'hello':
            setLog('手機已連線');
            await reply(scanPage({ all: false }));
            if (state.stream) startWebRtcOffer();
            break;

          case 'scan':
            await reply(scanPage({ all: !!msg.all }));
            break;

          case 'click_at': {
            const x = Math.round((msg.nx || 0) * window.innerWidth);
            const y = Math.round((msg.ny || 0) * window.innerHeight);
            const ok = dispatchClick(null, x, y, !!msg.dbl, !!msg.right);
            setLog(`點擊座標 (${x}, ${y})`);
            await reply({ type: 'ack', ok, detail: ok ? `已點擊 (${x},${y})` : '該座標無可點元素' });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 350);
            break;
          }

          case 'click_el': {
            const el = findTargetEl(msg);
            if (!el) {
              await reply({ type: 'ack', ok: false, detail: '找不到指定元素' });
              break;
            }
            try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
            setTimeout(() => {
              dispatchClick(el, undefined, undefined, !!msg.dbl, false);
              setLog('點擊元素：' + getElLabel(el).slice(0, 18));
              setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 350);
            }, 120);
            await reply({ type: 'ack', ok: true, detail: '已點擊：' + getElLabel(el).slice(0, 24) });
            break;
          }

          case 'input_text': {
            let el = findTargetEl(msg);
            if (!el) {
              const active = document.activeElement;
              if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) {
                el = active;
              } else if (state.lastFocusedEl && document.contains(state.lastFocusedEl)) {
                el = state.lastFocusedEl;
              }
            }
            if (!el) {
              await reply({ type: 'ack', ok: false, detail: '請先點選網頁上的輸入框，或從「元素」頁選擇輸入框' });
              break;
            }
            try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
            el.focus();
            const newVal = msg.append ? (String(el.value || '') + String(msg.text || '')) : String(msg.text || '');
            setNativeValue(el, newVal);
            if (msg.submit) {
              const kd = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true });
              el.dispatchEvent(kd);
              el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              if (el.form && typeof el.form.requestSubmit === 'function') {
                try { el.form.requestSubmit(); } catch (_) {}
              }
            }
            setLog('已輸入文字 (' + newVal.length + ' 字)');
            await reply({ type: 'ack', ok: true, detail: '已輸入到 ' + getElLabel(el).slice(0, 20) });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 300);
            break;
          }

          case 'send_key': {
            const key = String(msg.key || '');
            const target = (document.activeElement && document.activeElement !== document.body)
              ? document.activeElement
              : (state.lastFocusedEl || document.body);
            const evInit = {
              key,
              code: key,
              ctrlKey: !!msg.ctrl,
              altKey: !!msg.alt,
              shiftKey: !!msg.shift,
              bubbles: true,
              cancelable: true
            };
            target.dispatchEvent(new KeyboardEvent('keydown', evInit));
            target.dispatchEvent(new KeyboardEvent('keypress', evInit));
            target.dispatchEvent(new KeyboardEvent('keyup', evInit));

            // Useful fallbacks for navigation keys
            if (key === 'Backspace' && target && ('value' in target)) {
              setNativeValue(target, String(target.value).slice(0, -1));
            } else if (key === 'PageDown') {
              window.scrollBy({ top: Math.round(window.innerHeight * 0.8), behavior: 'smooth' });
            } else if (key === 'PageUp') {
              window.scrollBy({ top: -Math.round(window.innerHeight * 0.8), behavior: 'smooth' });
            } else if (key === 'ArrowDown' && target === document.body) {
              window.scrollBy({ top: 120, behavior: 'smooth' });
            } else if (key === 'ArrowUp' && target === document.body) {
              window.scrollBy({ top: -120, behavior: 'smooth' });
            } else if (key === 'Tab') {
              const focusables = Array.from(document.querySelectorAll('input, textarea, select, button, a[href]')).filter(isVisible);
              const idx = focusables.indexOf(target);
              const next = focusables[(idx + (msg.shift ? focusables.length - 1 : 1)) % Math.max(1, focusables.length)];
              if (next) { next.focus(); state.lastFocusedEl = next; }
            }
            setLog('按鍵：' + key);
            await reply({ type: 'ack', ok: true, detail: '已送出按鍵 ' + key });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 250);
            break;
          }

          case 'scroll': {
            const container = findScrollContainer();
            if (msg.to === 'top') {
              (container || window).scrollTo({ top: 0, behavior: 'smooth' });
            } else if (msg.to === 'bottom') {
              const h = container ? container.scrollHeight : document.documentElement.scrollHeight;
              (container || window).scrollTo({ top: h, behavior: 'smooth' });
            } else {
              const dx = Number(msg.dx) || 0;
              const dy = Number(msg.dy) || 0;
              if (container) container.scrollBy({ left: dx, top: dy, behavior: 'smooth' });
              else window.scrollBy({ left: dx, top: dy, behavior: 'smooth' });
            }
            await reply({ type: 'ack', ok: true, detail: '已捲動頁面' });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 350);
            break;
          }

          case 'navigate': {
            if (msg.action === 'back') history.back();
            else if (msg.action === 'forward') history.forward();
            else if (msg.action === 'reload') location.reload();
            await reply({ type: 'ack', ok: true, detail: '已執行導覽：' + msg.action });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 600);
            break;
          }

          case 'extract_content': {
            const clone = document.body.cloneNode(true);
            const own = clone.querySelector('#webbridge-remote-host');
            if (own) own.remove();
            const text = (clone.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 14000);
            const tables = [];
            document.querySelectorAll('table').forEach((tbl, ti) => {
              if (ti >= 6 || !isVisible(tbl)) return;
              const rows = [];
              tbl.querySelectorAll('tr').forEach((tr, ri) => {
                if (ri >= 30) return;
                const cells = Array.from(tr.querySelectorAll('th,td')).map(c => (c.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60));
                if (cells.length) rows.push(cells);
              });
              if (rows.length) tables.push(rows);
            });
            await reply({ type: 'page_content', title: document.title, url: location.href, text, tables });
            setLog('已傳送網頁文字與表格');
            break;
          }

          case 'clipboard': {
            if (msg.action === 'write') {
              const txt = String(msg.text || '');
              let copied = false;
              if (navigator.clipboard && navigator.clipboard.writeText) {
                try { await navigator.clipboard.writeText(txt); copied = true; } catch (_) {}
              }
              if (!copied) {
                const ta = document.createElement('textarea');
                ta.value = txt;
                ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
                document.body.appendChild(ta);
                ta.select();
                try { copied = document.execCommand('copy'); } catch (_) {}
                ta.remove();
              }
              setLog('已寫入剪貼簿 (' + txt.length + ' 字)');
              await reply({ type: 'ack', ok: copied, detail: copied ? '已複製到公司電腦剪貼簿' : '瀏覽器限制剪貼簿寫入，請改用輸入框傳送' });
            } else if (msg.action === 'read') {
              let txt = (window.getSelection && window.getSelection().toString()) || '';
              if (!txt && navigator.clipboard && navigator.clipboard.readText) {
                try { txt = await navigator.clipboard.readText(); } catch (_) {}
              }
              await reply({ type: 'clipboard_data', text: txt.slice(0, 8000) });
            }
            break;
          }

          case 'watcher': {
            if (msg.action === 'stop') {
              stopWatcher();
              await reply({ type: 'ack', ok: true, detail: '已停止網頁監控' });
            } else {
              startWatcher(msg);
              await reply({ type: 'ack', ok: true, detail: '已啟動網頁變動監控' });
            }
            break;
          }

          case 'run_macro': {
            const steps = Array.isArray(msg.steps) ? msg.steps : [];
            const logs = [];
            for (let i = 0; i < steps.length; i++) {
              const s = steps[i];
              if (s.op === 'wait') {
                await new Promise(r => setTimeout(r, Math.min(10000, Number(s.ms) || 500)));
                logs.push(`#${i + 1} 等待 ${s.ms || 500}ms`);
              } else if (s.op === 'clickText') {
                const el = findTargetEl({ text: s.value });
                if (el) { dispatchClick(el); logs.push(`#${i + 1} 點擊「${s.value}」✓`); }
                else logs.push(`#${i + 1} 找不到「${s.value}」✕`);
              } else if (s.op === 'clickSelector') {
                const el = findTargetEl({ selector: s.value });
                if (el) { dispatchClick(el); logs.push(`#${i + 1} 點擊 ${s.value} ✓`); }
                else logs.push(`#${i + 1} 找不到 ${s.value} ✕`);
              } else if (s.op === 'inputSelector') {
                const el = findTargetEl({ selector: s.selector });
                if (el) { el.focus(); setNativeValue(el, s.value || ''); logs.push(`#${i + 1} 輸入文字 ✓`); }
                else logs.push(`#${i + 1} 找不到輸入框 ${s.selector} ✕`);
              } else if (s.op === 'key') {
                const target = document.activeElement || document.body;
                target.dispatchEvent(new KeyboardEvent('keydown', { key: s.value || 'Enter', bubbles: true }));
                logs.push(`#${i + 1} 按鍵 ${s.value} ✓`);
              } else if (s.op === 'scroll') {
                window.scrollBy({ top: Number(s.value) || 400, behavior: 'smooth' });
                logs.push(`#${i + 1} 捲動 ${s.value || 400}px ✓`);
              }
            }
            setLog('巨集執行完畢 (' + steps.length + ' 步)');
            await reply({ type: 'macro_result', ok: true, logs });
            setTimeout(() => state.channel && state.channel.send(scanPage({ all: false })), 400);
            break;
          }

          // ==================== WebRTC Signaling & E2EE Frame Fallback ====================
          case 'rtc_request':
            if (state.stream) {
              await startWebRtcOffer();
            } else {
              await reply({ type: 'rtc_status', sharing: false, detail: '請先在公司電腦右下角懸浮視窗點「分享畫面」' });
            }
            break;

          case 'frame_stream_start':
            if (state.stream) {
              startFrameStream(Number(msg.intervalMs) || 1200);
              await reply({ type: 'ack', ok: true, detail: '已啟動防火牆穿透畫面串流 (E2EE)' });
            } else {
              await reply({ type: 'rtc_status', sharing: false, detail: '請先在公司電腦右下角懸浮視窗點「分享畫面」' });
            }
            break;

          case 'frame_stream_stop':
            stopFrameStream();
            break;

          case 'frame_snap':
            if (state.stream) sendOneFrame();
            break;

          case 'rtc_answer':
            if (state.pc && msg.sdp) {
              await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            }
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

    // ==================== Page Change Watcher ====================
    function stopWatcher() {
      if (state.watcherTimer) { clearInterval(state.watcherTimer); state.watcherTimer = null; }
      state.watcherCfg = null;
      state.watcherLastHash = '';
      setLog('已停止監控');
    }

    function startWatcher(cfgW) {
      stopWatcher();
      const sel = (cfgW.selector || '').trim();
      const keyword = (cfgW.keyword || '').trim();
      const sec = Math.max(3, Math.min(300, Number(cfgW.intervalSec) || 10));
      state.watcherCfg = { sel, keyword, sec };

      const readSample = () => {
        const node = sel ? document.querySelector(sel) : document.body;
        if (!node) return '';
        return (node.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
      };
      state.watcherLastHash = readSample();
      setLog(`監控中 (每 ${sec} 秒)`);

      state.watcherTimer = setInterval(() => {
        const cur = readSample();
        const changed = cur !== state.watcherLastHash;
        const kwHit = keyword && cur.toLowerCase().includes(keyword.toLowerCase());
        if ((keyword && kwHit && changed) || (!keyword && changed)) {
          state.watcherLastHash = cur;
          state.channel.send({
            type: 'watcher_alert',
            title: document.title || '網頁變動通知',
            keyword: keyword || '(內容變更)',
            snippet: cur.slice(0, 240),
            url: location.href
          });
          setLog('偵測到網頁變動，已通知手機！');
        }
      }, sec * 1000);
    }

    // ==================== WebRTC + E2EE Frame Stream Fallback ====================
    let capVideo = null;
    let capCanvas = null;
    let capCtx = null;
    let frameTimer = null;
    let frameBusy = false;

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
      }
      if (state.stream && capVideo.srcObject !== state.stream) {
        capVideo.srcObject = state.stream;
        capVideo.play().catch(() => {});
      }
    }

    async function sendOneFrame() {
      if (frameBusy || !state.stream || !state.channel || state.connStatus !== 'connected') return;
      ensureCaptureNodes();
      const vw = capVideo.videoWidth;
      const vh = capVideo.videoHeight;
      if (!vw || !vh) return;
      frameBusy = true;
      try {
        const maxW = 960;
        const scale = vw > maxW ? (maxW / vw) : 1;
        const w = Math.round(vw * scale);
        const h = Math.round(vh * scale);
        if (capCanvas.width !== w || capCanvas.height !== h) {
          capCanvas.width = w;
          capCanvas.height = h;
        }
        capCtx.drawImage(capVideo, 0, 0, w, h);
        const dataUrl = capCanvas.toDataURL('image/jpeg', 0.56);
        await state.channel.send({ type: 'screen_frame', dataUrl, w, h });
      } catch (_) {}
      frameBusy = false;
    }

    function startFrameStream(intervalMs) {
      stopFrameStream();
      if (!state.stream) return;
      ensureCaptureNodes();
      const ms = Math.max(700, Math.min(5000, intervalMs || 1200));
      setLog('穿透畫面串流中 (E2EE)');
      setTimeout(() => sendOneFrame(), 150);
      frameTimer = setInterval(() => sendOneFrame(), ms);
    }

    function stopFrameStream() {
      if (frameTimer) { clearInterval(frameTimer); frameTimer = null; }
    }

    async function startScreenShare() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        const msg = '此網頁不支援螢幕分享（需 HTTPS 網址或新版 Chrome/Edge），請改用「互動版面圖」或「元素」操控。';
        setLog(msg);
        if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: msg });
        alert(msg);
        return;
      }
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } catch (e) {
        const errText = (e && e.name ? e.name : 'Error') + (e && e.message ? ': ' + e.message : '');
        setLog('無法分享：' + errText);
        if (state.channel) state.channel.send({ type: 'rtc_status', sharing: false, detail: '電腦分享失敗 (' + errText + ')' });
        return;
      }
      state.stream = stream;
      ensureCaptureNodes();
      const track = stream.getVideoTracks()[0];
      if (track) track.addEventListener('ended', () => stopScreenShare());
      updateUi();
      setLog('畫面分享已啟動，傳送畫面中...');

      // Immediately start E2EE firewall-bypass frame stream so phone sees the screen right away!
      startFrameStream(1200);

      // Also attempt WebRTC in background; if it connects, it will seamlessly upgrade and stop frame stream.
      try {
        await startWebRtcOffer();
      } catch (_) {}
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
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ]
      });
      state.pc = pc;
      state.stream.getTracks().forEach(track => pc.addTrack(track, state.stream));
      pc.onicecandidate = (ev) => {
        if (ev.candidate && state.channel) {
          state.channel.send({ type: 'rtc_ice', candidate: ev.candidate });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          stopFrameStream();
          setLog('WebRTC 即時畫面串流中');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          startFrameStream(1200);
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
          state.channel.send({ type: 'pc_ready', title: document.title, url: location.href, sharing: !!state.stream });
        }
      },
      onMessage: (msg) => handleCommand(msg)
    });
    state.channel.connect();

    // Heartbeat so mobile sees live online presence
    state.heartbeatTimer = setInterval(() => {
      if (state.channel && state.connStatus === 'connected') {
        state.channel.send({ type: 'pc_heartbeat', title: document.title, url: location.href, sharing: !!state.stream });
      }
      if (state.mobileOnline && Date.now() - state.lastMobileSeen > 90000) {
        state.mobileOnline = false;
        updateUi();
      }
    }, 20000);

    const api = {
      destroy() {
        if (state.destroyed) return;
        state.destroyed = true;
        stopWatcher();
        stopScreenShare();
        if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
        if (state.channel) state.channel.close();
        document.removeEventListener('focusin', onFocusIn, true);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        uiHost.remove();
        delete root.__WEBBRIDGE_AGENT__;
      },
      scanPage,
      startScreenShare,
      stopScreenShare
    };

    root.__WEBBRIDGE_AGENT__ = api;
    updateUi();
    return api;
  }

  root.startWebBridgeAgent = startWebBridgeAgent;
})(typeof globalThis !== 'undefined' ? globalThis : window);
