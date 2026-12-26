/**
 * WebBridge Remote v2.1 - Mobile Screen Projection + Pinch-to-Zoom + Mouse/Touchpad & Keyboard
 */
(function () {
  'use strict';

  const { WebBridgeChannel } = window.WebBridgeProtocol;
  const Bridge = window.AndroidBridge || null;
  const $ = (id) => document.getElementById(id);

  const STORAGE_KEY = 'webbridge_remote_v2_cfg';
  const PAGES_BUNDLE_URL = 'https://happyfarmer-dot.github.io/webbridge-remote/pc-agent-bundle.js';

  const appState = {
    channel: null,
    connected: false,
    pcOnline: false,
    lastPcSeen: 0,
    lastFrameTs: 0,
    pcTitle: '',
    pcUrl: '',
    touchMode: 'direct', // 'direct' | 'trackpad'
    qualityMode: 'smooth', // 'smooth' | 'sharp'
    cursorNx: 0.5,
    cursorNy: 0.5,
    zoom: 1,
    panX: 0,
    panY: 0,
    keepAwake: false,
    fullscreen: false,
    rtcPc: null,
    hasVideoFrames: false,
    hasFrame: false,
    reqSeq: 1
  };

  // ==================== Helpers ====================
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function haptic(ms) {
    try {
      if (Bridge && typeof Bridge.vibrate === 'function') Bridge.vibrate(ms || 16);
      else if (navigator.vibrate) navigator.vibrate(ms || 16);
    } catch (_) {}
  }

  function addLog(msg, cls) {
    const box = $('logList');
    if (!box) return;
    const item = document.createElement('div');
    const now = new Date().toTimeString().slice(0, 8);
    item.className = 'log-item' + (cls ? ' ' + cls : '');
    item.textContent = `[${now}] ${msg}`;
    box.prepend(item);
    while (box.children.length > 35) box.lastChild.remove();
  }

  function genToken(len, prefix) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const arr = new Uint8Array(len);
    crypto.getRandomValues(arr);
    let out = prefix || '';
    for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
    return out;
  }

  async function copyText(str, label) {
    let ok = false;
    if (Bridge && typeof Bridge.copyToClipboard === 'function') {
      try { Bridge.copyToClipboard(str); ok = true; } catch (_) {}
    }
    if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(str); ok = true; } catch (_) {}
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
    haptic(20);
    showToast(ok ? `已複製${label || '內容'}` : '複製失敗，請手動全選複製');
  }

  // ==================== Config & PC Script Generation ====================
  function loadConfig() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (_) {}
    if (!saved || !saved.roomId || !saved.password) {
      saved = {
        roomId: genToken(6, 'WB-'),
        password: genToken(10, ''),
        transportId: 'shiftr443',
        customUrl: ''
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    }
    $('inpRoom').value = saved.roomId;
    $('inpPass').value = saved.password;
    $('selTransport').value = saved.transportId || 'shiftr443';
    $('inpCustomUrl').value = saved.customUrl || '';
    toggleCustomUrlField();
    refreshGeneratedScripts();
  }

  function getConfig() {
    return {
      roomId: $('inpRoom').value.trim(),
      password: $('inpPass').value.trim(),
      transportId: $('selTransport').value,
      customUrl: $('inpCustomUrl').value.trim()
    };
  }

  function saveConfig() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(getConfig()));
    refreshGeneratedScripts();
  }

  function toggleCustomUrlField() {
    $('customUrlField').classList.toggle('hidden', $('selTransport').value !== 'custom');
  }

  function refreshGeneratedScripts() {
    const cfg = getConfig();
    const bundle = window.WEBBRIDGE_PC_AGENT_BUNDLE || '';
    const cfgObj = {
      roomId: cfg.roomId,
      password: cfg.password,
      transportId: cfg.transportId,
      customUrl: cfg.customUrl
    };
    const cfgJson = JSON.stringify(cfgObj);

    const consoleScript = `try{${bundle};startWebBridgeAgent(${cfgJson});}catch(e){alert('WebBridge 啟動失敗: '+(e&&e.message||e));}`;
    const enc = (s) => s.replace(/%/g, '%25').replace(/#/g, '%23').replace(/"/g, '%22').replace(/\r?\n/g, '');
    const bookmarklet = `javascript:(()=>{try{${enc(bundle)};startWebBridgeAgent(${enc(cfgJson)});}catch(e){alert(%22WebBridge 啟動失敗: %22+(e&&e.message||e));}})();`;

    // Short ~220-char loader bookmarklet (LINE-friendly when company allows GitHub Pages)
    const shortRaw = `(()=>{var s=document.createElement('script');s.src='${PAGES_BUNDLE_URL}';s.onload=function(){startWebBridgeAgent(${cfgJson});};s.onerror=function(){alert('公司網路阻擋外部腳本，請改用完整離線書籤');};document.head.appendChild(s);})();`;
    const shortBm = 'javascript:' + enc(shortRaw);

    $('txtConsoleScript').value = consoleScript;
    $('txtBookmarklet').value = bookmarklet;
    if ($('txtShortBookmarklet')) $('txtShortBookmarklet').value = shortBm;
    const sizeEl = $('scriptSizeHint');
    if (sizeEl) sizeEl.textContent = `離線版：${bookmarklet.length.toLocaleString()} 字元 ｜ 超短版：${shortBm.length} 字元`;
  }

  // ==================== Status & Connection ====================
  function updateStatusUI(connState, detail) {
    const dot = $('statusDot');
    const txt = $('statusText');
    const sub = $('pcPageTitle');
    dot.className = 'dot';
    if (connState === 'disconnected') {
      txt.textContent = '未連線';
      sub.textContent = '尚未連接電腦';
    } else if (connState === 'connecting' || connState === 'reconnecting') {
      dot.classList.add('connecting');
      txt.textContent = connState === 'reconnecting' ? '重連中' : '連線中';
      sub.textContent = detail || '正在建立加密通道...';
    } else if (connState === 'error') {
      dot.classList.add('error');
      txt.textContent = '連線異常';
      sub.textContent = detail || '自動重連中...';
    } else if (connState === 'connected') {
      if (appState.pcOnline) {
        dot.classList.add('pc-online');
        txt.textContent = '電腦在線';
        sub.textContent = appState.pcTitle || appState.pcUrl || '已連接公司電腦';
      } else {
        dot.classList.add('connected');
        txt.textContent = '等待電腦';
        sub.textContent = '通道已就緒，請在電腦點書籤';
      }
    }
  }

  function sendCmd(obj) {
    if (!appState.channel || !appState.connected) {
      showToast('請先到「🔗 連線設定」按開始連線');
      return false;
    }
    const reqId = 'r' + (appState.reqSeq++);
    appState.channel.send({ ...obj, reqId });
    return true;
  }

  function connectChannel() {
    saveConfig();
    const cfg = getConfig();
    if (!cfg.roomId || !cfg.password) {
      showToast('請填寫房間代碼與加密密碼');
      return;
    }
    if (cfg.transportId === 'custom' && !cfg.customUrl.startsWith('ws')) {
      showToast('請輸入正確的 wss:// 私有中繼網址');
      return;
    }
    disconnectChannel(true);

    appState.channel = new WebBridgeChannel({
      role: 'mobile',
      roomId: cfg.roomId,
      password: cfg.password,
      transportId: cfg.transportId,
      customUrl: cfg.customUrl,
      onStatus: (state, detail) => {
        appState.connected = (state === 'connected');
        updateStatusUI(state, detail);
        addLog(`通道：${state}${detail ? ' (' + detail + ')' : ''}`, state === 'connected' ? 'ok' : (state === 'error' ? 'err' : ''));
        if (state === 'connected') sendCmd({ type: 'hello' });
      },
      onMessage: (msg) => handlePcMessage(msg)
    });

    $('btnConnect').classList.add('hidden');
    $('btnDisconnect').classList.remove('hidden');
    appState.channel.connect();
    haptic(22);
  }

  function disconnectChannel(silent) {
    closeRtc();
    if (appState.channel) {
      appState.channel.close();
      appState.channel = null;
    }
    appState.connected = false;
    appState.pcOnline = false;
    appState.lastPcSeen = 0;
    $('btnConnect').classList.remove('hidden');
    $('btnDisconnect').classList.add('hidden');
    updateStatusUI('disconnected');
    if (!silent) {
      addLog('已手動中斷連線');
      showToast('已中斷連線');
    }
  }

  // Symmetric heartbeat & PC offline watchdog (45s timeout)
  setInterval(() => {
    if (appState.connected && appState.channel) {
      appState.channel.send({ type: 'mobile_heartbeat' });
    }
    if (appState.pcOnline && appState.lastPcSeen && Date.now() - appState.lastPcSeen > 45000) {
      appState.pcOnline = false;
      updateStatusUI(appState.connected ? 'connected' : 'disconnected');
      addLog('電腦端心跳逾時，已標記離線', 'err');
      showToast('⚠️ 電腦端似乎已離線');
    }
  }, 20000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && appState.channel) {
      appState.channel.ensureAlive();
      if (appState.connected) sendCmd({ type: 'frame_snap' });
    }
  });
  window.addEventListener('online', () => {
    if (appState.channel) appState.channel.ensureAlive();
  });

  // ==================== Handle PC Messages ====================
  async function handlePcMessage(msg) {
    if (!msg || !msg.type) return;

    if (msg.type === 'pc_offline') {
      appState.pcOnline = false;
      closeRtc();
      updateStatusUI(appState.connected ? 'connected' : 'disconnected');
      addLog('電腦端已主動斷線', 'err');
      showToast('電腦端已斷線');
      return;
    }

    appState.pcOnline = true;
    appState.lastPcSeen = Date.now();

    // Critical fix: if PC is on http:// (no crypto.subtle), force e2: so PC can decrypt our commands!
    if (msg.subtle === false && appState.channel) {
      appState.channel.setForcePure(true);
    }

    switch (msg.type) {
      case 'pc_ready':
      case 'pc_heartbeat':
        appState.pcTitle = msg.title || '';
        appState.pcUrl = msg.url || '';
        updateStatusUI('connected');
        if (msg.type === 'pc_ready') {
          addLog('電腦已上線：' + (msg.title || msg.url) + (msg.subtle === false ? ' [HTTP兼容加密]' : ''), 'ok');
          if (msg.sharing && !appState.hasFrame && !appState.hasVideoFrames) {
            sendCmd({ type: 'frame_stream_start' });
          }
        }
        break;

      case 'ack':
        if (!msg.ok && msg.detail) showToast(msg.detail);
        break;

      case 'select_open':
        openSelectModal(msg.label, msg.options || [], msg.value);
        break;

      case 'rtc_status':
        if (!msg.sharing) {
          closeRtc();
          if (msg.detail) showToast(msg.detail);
        }
        break;

      case 'rtc_offer':
        await handleRtcOffer(msg.sdp);
        break;

      case 'rtc_ice':
        if (appState.rtcPc && msg.candidate) {
          try { await appState.rtcPc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
        }
        break;

      case 'screen_frame':
        if (msg.dataUrl) {
          if (typeof msg._ts === 'number' && msg._ts < appState.lastFrameTs) return; // drop stale out-of-order frame
          appState.lastFrameTs = msg._ts || Date.now();
          $('remoteFrameImg').src = msg.dataUrl;
          appState.hasFrame = true;
          updateScreenUI();
        }
        break;
    }
  }

  // ==================== Native <select> Picker Modal ====================
  function openSelectModal(title, options, currentVal) {
    $('selectModalTitle').textContent = title || '請選擇項目';
    const box = $('selectModalOptions');
    box.innerHTML = '';
    options.forEach(opt => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'modal-opt' + (opt.v === currentVal ? ' selected' : '');
      btn.textContent = opt.t || opt.v;
      btn.onclick = () => {
        haptic(18);
        sendCmd({ type: 'select_apply', value: opt.v });
        $('selectModal').classList.add('hidden');
      };
      box.appendChild(btn);
    });
    $('selectModal').classList.remove('hidden');
  }
  $('btnCloseSelect').onclick = () => $('selectModal').classList.add('hidden');
  $('selectModal').addEventListener('click', (e) => {
    if (e.target === $('selectModal')) $('selectModal').classList.add('hidden');
  });

  // ==================== WebRTC + Frame UI ====================
  function closeRtc() {
    if (appState.rtcPc) { try { appState.rtcPc.close(); } catch (_) {} appState.rtcPc = null; }
    appState.hasVideoFrames = false;
    appState.hasFrame = false;
    appState.lastFrameTs = 0;
    $('remoteVideo').srcObject = null;
    $('remoteFrameImg').removeAttribute('src');
    resetZoom();
    updateScreenUI();
  }

  async function handleRtcOffer(sdp) {
    if (appState.rtcPc) { try { appState.rtcPc.close(); } catch (_) {} }
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    appState.rtcPc = pc;
    pc.ontrack = (ev) => {
      const vid = $('remoteVideo');
      vid.srcObject = ev.streams[0];
      vid.onloadeddata = () => {
        if (vid.videoWidth > 0) {
          appState.hasVideoFrames = true;
          sendCmd({ type: 'frame_stream_stop' });
          updateScreenUI();
          addLog('已切換為 WebRTC 高速即時畫面', 'ok');
        }
      };
      vid.play().catch(() => {});
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) sendCmd({ type: 'rtc_ice', candidate: ev.candidate });
    };
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendCmd({ type: 'rtc_answer', sdp: pc.localDescription });
  }

  function updateScreenUI() {
    const showVid = appState.hasVideoFrames;
    const showImg = !showVid && appState.hasFrame;
    const hasAny = showVid || showImg;
    $('remoteVideo').classList.toggle('hidden', !showVid);
    $('remoteFrameImg').classList.toggle('hidden', !showImg);
    $('screenEmpty').classList.toggle('hidden', hasAny);
    $('virtualCursor').classList.toggle('hidden', !hasAny || appState.touchMode !== 'trackpad');
    if (hasAny && appState.touchMode === 'trackpad') positionCursorEl();
  }

  // ==================== Zoom & Coordinate Mapping ====================
  function clampPan() {
    const rect = $('stageWrap').getBoundingClientRect();
    const minX = rect.width * (1 - appState.zoom);
    const minY = rect.height * (1 - appState.zoom);
    appState.panX = Math.max(minX, Math.min(0, appState.panX));
    appState.panY = Math.max(minY, Math.min(0, appState.panY));
  }

  function applyZoomTransform() {
    clampPan();
    $('zoomLayer').style.transform = `translate(${appState.panX}px, ${appState.panY}px) scale(${appState.zoom})`;
    const btn = $('btnZoomReset');
    if (appState.zoom > 1.02) {
      btn.textContent = `🔍 ${appState.zoom.toFixed(1)}x 重置`;
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }
    if (appState.touchMode === 'trackpad') positionCursorEl();
  }

  function resetZoom() {
    appState.zoom = 1;
    appState.panX = 0;
    appState.panY = 0;
    applyZoomTransform();
  }
  $('btnZoomReset').onclick = () => { haptic(14); resetZoom(); };

  function getMediaBox() {
    const rect = $('stageWrap').getBoundingClientRect();
    let natW = 0, natH = 0;
    if (appState.hasVideoFrames) {
      natW = $('remoteVideo').videoWidth;
      natH = $('remoteVideo').videoHeight;
    } else if (appState.hasFrame) {
      natW = $('remoteFrameImg').naturalWidth;
      natH = $('remoteFrameImg').naturalHeight;
    }
    let vx = 0, vy = 0, vw = rect.width, vh = rect.height;
    if (natW && natH) {
      const mediaRatio = natW / natH;
      const boxRatio = rect.width / rect.height;
      if (mediaRatio > boxRatio) {
        vh = rect.width / mediaRatio;
        vy = (rect.height - vh) / 2;
      } else {
        vw = rect.height * mediaRatio;
        vx = (rect.width - vw) / 2;
      }
    }
    return { vx, vy, width: vw, height: vh, stageRect: rect };
  }

  function clientToNorm(clientX, clientY) {
    const box = getMediaBox();
    // Reverse zoom & pan transform back to unzoomed stage coordinates
    const sx = (clientX - box.stageRect.left - appState.panX) / appState.zoom;
    const sy = (clientY - box.stageRect.top - appState.panY) / appState.zoom;
    const nx = Math.max(0, Math.min(1, (sx - box.vx) / Math.max(1, box.width)));
    const ny = Math.max(0, Math.min(1, (sy - box.vy) / Math.max(1, box.height)));
    return { nx: +nx.toFixed(4), ny: +ny.toFixed(4) };
  }

  function positionCursorEl() {
    const box = getMediaBox();
    const ux = box.vx + appState.cursorNx * box.width;
    const uy = box.vy + appState.cursorNy * box.height;
    const px = ux * appState.zoom + appState.panX;
    const py = uy * appState.zoom + appState.panY;
    const cur = $('virtualCursor');
    cur.style.left = px + 'px';
    cur.style.top = py + 'px';
  }

  function spawnTapDot(clientX, clientY) {
    const rect = $('stageWrap').getBoundingClientRect();
    const d = document.createElement('div');
    d.className = 'tap-dot';
    d.style.left = (clientX - rect.left) + 'px';
    d.style.top = (clientY - rect.top) + 'px';
    $('stageWrap').appendChild(d);
    setTimeout(() => d.remove(), 400);
  }

  // ==================== Intuitive Touch, Pinch-to-Zoom & Mouse Gesture Engine ====================
  const stage = $('stageWrap');
  let touchState = null;
  let pinchState = null;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let longPressTimer = null;
  let lastScrollSend = 0;
  let lastHoverSend = 0;
  let pendingDx = 0;
  let pendingDy = 0;

  function flushScroll(nx, ny) {
    if (!pendingDx && !pendingDy) return;
    sendCmd({ type: 'scroll_at', nx, ny, dx: Math.round(pendingDx), dy: Math.round(pendingDy) });
    pendingDx = 0;
    pendingDy = 0;
    lastScrollSend = Date.now();
  }

  function cancelGestures() {
    clearTimeout(longPressTimer);
    touchState = null;
    pinchState = null;
    pendingDx = 0;
    pendingDy = 0;
  }

  function onPointerStart(pts) {
    if (!appState.hasFrame && !appState.hasVideoFrames) return;
    clearTimeout(longPressTimer);

    if (pts.length >= 2 && appState.touchMode === 'direct') {
      // Start Pinch-to-Zoom!
      touchState = null;
      const d = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
      const midX = (pts[0].clientX + pts[1].clientX) / 2;
      const midY = (pts[0].clientY + pts[1].clientY) / 2;
      pinchState = {
        startDist: Math.max(10, d),
        startZoom: appState.zoom,
        lastMidX: midX,
        lastMidY: midY
      };
      return;
    }

    pinchState = null;
    const p0 = pts[0];
    touchState = {
      count: pts.length,
      startX: p0.clientX,
      startY: p0.clientY,
      lastX: p0.clientX,
      lastY: p0.clientY,
      moved: false,
      longPressed: false
    };

    if (pts.length === 1 && appState.touchMode === 'direct') {
      longPressTimer = setTimeout(() => {
        if (touchState && !touchState.moved) {
          touchState.longPressed = true;
          haptic(40);
          const { nx, ny } = clientToNorm(touchState.startX, touchState.startY);
          spawnTapDot(touchState.startX, touchState.startY);
          sendCmd({ type: 'click_at', nx, ny, right: true });
          showToast('🖱️ 右鍵點擊');
        }
      }, 480);
    }
  }

  function onPointerMove(pts) {
    if (pinchState && pts.length >= 2 && appState.touchMode === 'direct') {
      const rect = stage.getBoundingClientRect();
      const d = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
      const midX = (pts[0].clientX + pts[1].clientX) / 2;
      const midY = (pts[0].clientY + pts[1].clientY) / 2;
      const newZoom = Math.max(1, Math.min(4, pinchState.startZoom * (d / pinchState.startDist)));
      const stageX = midX - rect.left;
      const stageY = midY - rect.top;
      const ratio = newZoom / appState.zoom;
      appState.panX = stageX - (stageX - appState.panX) * ratio + (midX - pinchState.lastMidX);
      appState.panY = stageY - (stageY - appState.panY) * ratio + (midY - pinchState.lastMidY);
      appState.zoom = newZoom;
      pinchState.lastMidX = midX;
      pinchState.lastMidY = midY;
      applyZoomTransform();
      return;
    }

    if (!touchState) return;
    const p0 = pts[0];
    const dx = p0.clientX - touchState.lastX;
    const dy = p0.clientY - touchState.lastY;
    const totalDist = Math.hypot(p0.clientX - touchState.startX, p0.clientY - touchState.startY);
    if (totalDist > 8) {
      touchState.moved = true;
      clearTimeout(longPressTimer);
    }
    touchState.lastX = p0.clientX;
    touchState.lastY = p0.clientY;
    if (!touchState.moved) return;

    if (appState.touchMode === 'direct') {
      if (appState.zoom > 1.05) {
        // When zoomed in, 1-finger drag pans around the zoomed viewport smoothly
        appState.panX += dx;
        appState.panY += dy;
        applyZoomTransform();
      } else {
        // At 1x, 1-finger drag directly scrolls the PC webpage under the finger!
        pendingDx += -dx * 2.2;
        pendingDy += -dy * 2.4;
        if (Date.now() - lastScrollSend > 90) {
          const { nx, ny } = clientToNorm(touchState.startX, touchState.startY);
          flushScroll(nx, ny);
        }
      }
    } else {
      if (pts.length >= 2) {
        pendingDx += -dx * 2.2;
        pendingDy += -dy * 2.4;
        if (Date.now() - lastScrollSend > 90) flushScroll(appState.cursorNx, appState.cursorNy);
      } else {
        const box = getMediaBox();
        const sens = 1.35 / appState.zoom;
        appState.cursorNx = Math.max(0, Math.min(1, appState.cursorNx + (dx * sens) / Math.max(1, box.width)));
        appState.cursorNy = Math.max(0, Math.min(1, appState.cursorNy + (dy * sens) / Math.max(1, box.height)));
        positionCursorEl();
        if (Date.now() - lastHoverSend > 120) {
          sendCmd({ type: 'hover_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4) });
          lastHoverSend = Date.now();
        }
      }
    }
  }

  function onPointerEnd() {
    clearTimeout(longPressTimer);
    if (pinchState) { pinchState = null; return; }
    if (!touchState) return;
    const ts = touchState;
    touchState = null;

    if (ts.moved) {
      if (appState.touchMode === 'direct' && appState.zoom <= 1.05) {
        const { nx, ny } = clientToNorm(ts.startX, ts.startY);
        flushScroll(nx, ny);
      } else if (appState.touchMode === 'trackpad') {
        flushScroll(appState.cursorNx, appState.cursorNy);
      }
      return;
    }
    if (ts.longPressed) return;

    const now = Date.now();
    const isDbl = (now - lastTapTime < 300) && (Math.hypot(ts.startX - lastTapX, ts.startY - lastTapY) < 30);
    lastTapTime = isDbl ? 0 : now;
    lastTapX = ts.startX;
    lastTapY = ts.startY;

    haptic(18);
    if (appState.touchMode === 'direct') {
      const { nx, ny } = clientToNorm(ts.startX, ts.startY);
      appState.cursorNx = nx;
      appState.cursorNy = ny;
      spawnTapDot(ts.startX, ts.startY);
      sendCmd({ type: 'click_at', nx, ny, dbl: isDbl, right: false });
    } else {
      const cur = $('virtualCursor');
      cur.classList.add('clicking');
      setTimeout(() => cur.classList.remove('clicking'), 140);
      sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4), dbl: isDbl, right: false });
    }
  }

  stage.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    onPointerStart(e.touches);
  }, { passive: false });
  stage.addEventListener('touchmove', (e) => {
    if (!touchState && !pinchState) return;
    e.preventDefault();
    onPointerMove(e.touches);
  }, { passive: false });
  stage.addEventListener('touchend', (e) => {
    if (!touchState && !pinchState) return;
    e.preventDefault();
    if (e.touches.length === 0) onPointerEnd();
  }, { passive: false });
  stage.addEventListener('touchcancel', cancelGestures);

  let mouseDown = false;
  stage.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    mouseDown = true;
    onPointerStart([e]);
  });
  window.addEventListener('mousemove', (e) => { if (mouseDown) onPointerMove([e]); });
  window.addEventListener('mouseup', () => { if (mouseDown) { mouseDown = false; onPointerEnd(); } });

  // ==================== UI Wiring ====================
  function setTouchMode(mode) {
    appState.touchMode = mode;
    $('modeDirect').classList.toggle('active', mode === 'direct');
    $('modeTrackpad').classList.toggle('active', mode === 'trackpad');
    $('mouseBtnRow').classList.toggle('hidden', mode !== 'trackpad');
    $('gestureHint').textContent = mode === 'direct'
      ? '👆 輕點＝左鍵 ｜ 雙擊＝快點兩下 ｜ 長按＝右鍵 ｜ 單指滑＝捲頁 ｜ 雙指＝縮放'
      : '🖱️ 單指滑動＝移動游標 ｜ 輕點＝左鍵 ｜ 雙指滑動＝捲動頁面';
    updateScreenUI();
    haptic(12);
  }
  $('modeDirect').onclick = () => setTouchMode('direct');
  $('modeTrackpad').onclick = () => setTouchMode('trackpad');

  $('btnQuality').onclick = () => {
    appState.qualityMode = appState.qualityMode === 'smooth' ? 'sharp' : 'smooth';
    $('btnQuality').textContent = appState.qualityMode === 'sharp' ? '清晰' : '流暢';
    $('btnQuality').classList.toggle('active', appState.qualityMode === 'sharp');
    sendCmd({ type: 'set_quality', mode: appState.qualityMode });
    haptic(14);
  };

  $('btnMouseLeft').onclick = () => { haptic(18); sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4) }); };
  $('btnMouseDbl').onclick = () => { haptic(22); sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4), dbl: true }); };
  $('btnMouseRight').onclick = () => { haptic(25); sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4), right: true }); };

  $('btnSnap').onclick = () => { haptic(14); sendCmd({ type: 'frame_snap' }); };
  $('btnReqScreen').onclick = () => { haptic(18); sendCmd({ type: 'frame_stream_start' }); };

  function setFullscreen(on) {
    appState.fullscreen = on;
    $('appShell').classList.toggle('fullscreen-mode', on);
    if (!on) $('appShell').classList.remove('fs-kbd-open');
    $('fsControls').classList.toggle('hidden', !on);
    setTimeout(() => applyZoomTransform(), 60);
  }
  $('btnFullscreen').onclick = () => setFullscreen(true);
  $('btnExitFs').onclick = () => setFullscreen(false);
  $('btnFsKbd').onclick = () => {
    $('appShell').classList.toggle('fs-kbd-open');
    setTimeout(() => applyZoomTransform(), 60);
  };
  // Hook for Android hardware Back button
  window.__wbExitFullscreen = () => {
    if (!$('selectModal').classList.contains('hidden')) {
      $('selectModal').classList.add('hidden');
      return true;
    }
    if (appState.fullscreen) {
      setFullscreen(false);
      return true;
    }
    return false;
  };

  $('btnKeepAwake').onclick = () => {
    appState.keepAwake = !appState.keepAwake;
    $('btnKeepAwake').classList.toggle('active', appState.keepAwake);
    if (Bridge && typeof Bridge.setKeepScreenOn === 'function') Bridge.setKeepScreenOn(appState.keepAwake);
    showToast(appState.keepAwake ? '☀️ 螢幕常亮已開啟' : '螢幕常亮已關閉');
    haptic(14);
  };

  // Keyboard & Navigation
  $('btnQuickSend').onclick = () => {
    const txt = $('inpQuickText').value;
    if (!txt) return;
    haptic(16);
    sendCmd({ type: 'input_text', text: txt, submit: false });
    $('inpQuickText').value = '';
  };
  $('btnQuickSubmit').onclick = () => {
    const txt = $('inpQuickText').value;
    haptic(20);
    if (txt) {
      sendCmd({ type: 'input_text', text: txt, submit: true });
      $('inpQuickText').value = '';
    } else {
      sendCmd({ type: 'send_key', key: 'Enter' });
    }
  };
  document.querySelectorAll('[data-key]').forEach(btn => {
    btn.onclick = () => { haptic(14); sendCmd({ type: 'send_key', key: btn.dataset.key }); };
  });
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.onclick = () => { haptic(18); sendCmd({ type: 'navigate', action: btn.dataset.nav }); };
  });

  // Bottom tabs
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + target));
      haptic(10);
    });
  });

  // Connect tab wiring
  ['inpRoom', 'inpPass', 'inpCustomUrl'].forEach(id => $(id).addEventListener('input', saveConfig));
  $('selTransport').addEventListener('change', () => { toggleCustomUrlField(); saveConfig(); });
  $('btnTogglePass').onclick = () => {
    const inp = $('inpPass');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('btnTogglePass').textContent = show ? '隱藏' : '顯示';
  };
  $('btnRandomPair').onclick = () => {
    $('inpRoom').value = genToken(6, 'WB-');
    $('inpPass').value = genToken(10, '');
    saveConfig();
    haptic(18);
    showToast('已產生新的加密配對碼');
  };
  $('btnConnect').onclick = connectChannel;
  $('btnDisconnect').onclick = () => disconnectChannel(false);
  $('btnCopyBookmarklet').onclick = () => copyText($('txtBookmarklet').value, '離線書籤腳本');
  if ($('btnCopyShortBm')) $('btnCopyShortBm').onclick = () => copyText($('txtShortBookmarklet').value, '超短載入書籤');
  $('btnCopyConsole').onclick = () => copyText($('txtConsoleScript').value, 'F12 腳本');
  $('btnShareBookmarklet').onclick = async () => {
    const script = $('txtBookmarklet').value;
    if (Bridge && typeof Bridge.shareText === 'function') Bridge.shareText('WebBridge 書籤腳本', script);
    else if (navigator.share) { try { await navigator.share({ title: 'WebBridge 書籤腳本', text: script }); } catch (_) {} }
    else await copyText(script, '離線書籤腳本');
  };
  $('btnClearLog').onclick = () => { $('logList').innerHTML = ''; };

  // Init
  loadConfig();
  updateScreenUI();
  addLog('WebBridge v2.1 已就緒（PBKDF2 端對端加密）', 'ok');
})();
