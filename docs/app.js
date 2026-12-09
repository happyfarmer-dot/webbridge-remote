/**
 * WebBridge Remote v2 - Mobile Screen Projection + Intuitive Mouse/Touchpad & Keyboard Controller
 */
(function () {
  'use strict';

  const { WebBridgeChannel } = window.WebBridgeProtocol;
  const Bridge = window.AndroidBridge || null;
  const $ = (id) => document.getElementById(id);

  const STORAGE_KEY = 'webbridge_remote_v2_cfg';

  const appState = {
    channel: null,
    connected: false,
    pcOnline: false,
    pcTitle: '',
    pcUrl: '',
    touchMode: 'direct', // 'direct' | 'trackpad'
    cursorNx: 0.5,
    cursorNy: 0.5,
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
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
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
    const cfgJson = JSON.stringify({
      roomId: cfg.roomId,
      password: cfg.password,
      transportId: cfg.transportId,
      customUrl: cfg.customUrl
    });

    const consoleScript = `try{${bundle};startWebBridgeAgent(${cfgJson});}catch(e){alert('WebBridge 啟動失敗: '+(e&&e.message||e));}`;
    const bookmarklet = 'javascript:(()=>{try{' + bundle
      .replace(/%/g, '%25')
      .replace(/#/g, '%23')
      .replace(/"/g, '%22')
      .replace(/\r?\n/g, '') + ';startWebBridgeAgent(' + cfgJson.replace(/%/g, '%25').replace(/#/g, '%23').replace(/"/g, '%22') + ');}catch(e){alert(%22WebBridge 啟動失敗: %22+(e&&e.message||e));}})();';

    $('txtConsoleScript').value = consoleScript;
    $('txtBookmarklet').value = bookmarklet;
    const sizeEl = $('scriptSizeHint');
    if (sizeEl) sizeEl.textContent = `輕量版腳本長度：${bookmarklet.length.toLocaleString()} 字元`;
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
        if (state === 'connected') {
          sendCmd({ type: 'hello' });
        }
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
    $('btnConnect').classList.remove('hidden');
    $('btnDisconnect').classList.add('hidden');
    updateStatusUI('disconnected');
    if (!silent) {
      addLog('已手動中斷連線');
      showToast('已中斷連線');
    }
  }

  // Auto-heal connection when returning to app or network switches (Wi-Fi <-> 4G/5G)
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
    appState.pcOnline = true;

    switch (msg.type) {
      case 'pc_ready':
      case 'pc_heartbeat':
        appState.pcTitle = msg.title || '';
        appState.pcUrl = msg.url || '';
        updateStatusUI('connected');
        if (msg.type === 'pc_ready') {
          addLog('電腦已上線：' + (msg.title || msg.url), 'ok');
          if (msg.sharing && !appState.hasFrame && !appState.hasVideoFrames) {
            sendCmd({ type: 'frame_stream_start', intervalMs: 900 });
          }
        }
        break;

      case 'ack':
        if (!msg.ok && msg.detail) showToast(msg.detail);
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
          $('remoteFrameImg').src = msg.dataUrl;
          appState.hasFrame = true;
          updateScreenUI();
        }
        break;
    }
  }

  // ==================== WebRTC + Frame UI ====================
  function closeRtc() {
    if (appState.rtcPc) { try { appState.rtcPc.close(); } catch (_) {} appState.rtcPc = null; }
    appState.hasVideoFrames = false;
    appState.hasFrame = false;
    $('remoteVideo').srcObject = null;
    $('remoteFrameImg').removeAttribute('src');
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

  // ==================== Coordinate Mapping (object-fit: contain aware) ====================
  function getMediaBox() {
    const stage = $('stageWrap');
    const rect = stage.getBoundingClientRect();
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
    return { left: rect.left + vx, top: rect.top + vy, width: vw, height: vh, stageRect: rect };
  }

  function clientToNorm(clientX, clientY) {
    const box = getMediaBox();
    const nx = Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
    const ny = Math.max(0, Math.min(1, (clientY - box.top) / Math.max(1, box.height)));
    return { nx: +nx.toFixed(4), ny: +ny.toFixed(4) };
  }

  function positionCursorEl() {
    const box = getMediaBox();
    const px = (box.left - box.stageRect.left) + appState.cursorNx * box.width;
    const py = (box.top - box.stageRect.top) + appState.cursorNy * box.height;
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

  // ==================== Intuitive Touch & Mouse Gesture Engine ====================
  const stage = $('stageWrap');
  let touchState = null;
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

  function onPointerStart(pts) {
    if (!appState.hasFrame && !appState.hasVideoFrames) return;
    clearTimeout(longPressTimer);
    const p0 = pts[0];
    const now = Date.now();
    touchState = {
      count: pts.length,
      startX: p0.clientX,
      startY: p0.clientY,
      lastX: p0.clientX,
      lastY: p0.clientY,
      moved: false,
      longPressed: false,
      startTime: now
    };

    // Long press = right click (in direct mode with 1 finger)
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
      // Natural mobile scrolling: finger drags up -> page scrolls down (dy negative -> scroll positive)
      pendingDx += -dx * 2.2;
      pendingDy += -dy * 2.4;
      if (Date.now() - lastScrollSend > 90) {
        const { nx, ny } = clientToNorm(touchState.startX, touchState.startY);
        flushScroll(nx, ny);
      }
    } else {
      // Trackpad mode: 2 fingers = scroll, 1 finger = move virtual mouse cursor
      if (pts.length >= 2) {
        pendingDx += -dx * 2.2;
        pendingDy += -dy * 2.4;
        if (Date.now() - lastScrollSend > 90) {
          flushScroll(appState.cursorNx, appState.cursorNy);
        }
      } else {
        const box = getMediaBox();
        const sens = 1.35;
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
    if (!touchState) return;
    const ts = touchState;
    touchState = null;

    if (ts.moved) {
      if (appState.touchMode === 'direct') {
        const { nx, ny } = clientToNorm(ts.startX, ts.startY);
        flushScroll(nx, ny);
      } else {
        flushScroll(appState.cursorNx, appState.cursorNy);
      }
      return;
    }

    if (ts.longPressed) return;

    // Single tap or double tap
    const now = Date.now();
    const isDbl = (now - lastTapTime < 300) && (Math.hypot(ts.startX - lastTapX, ts.startY - lastTapY) < 30);
    lastTapTime = now;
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

  // Touch events (Android WebView / Mobile)
  stage.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    onPointerStart(e.touches);
  }, { passive: false });

  stage.addEventListener('touchmove', (e) => {
    if (!touchState) return;
    e.preventDefault();
    onPointerMove(e.touches);
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (!touchState) return;
    e.preventDefault();
    if (e.touches.length === 0) onPointerEnd();
  }, { passive: false });

  // Mouse fallback (for desktop browser testing)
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
      ? '👆 輕點＝左鍵 ｜ 快點兩下＝雙擊 ｜ 長按＝右鍵 ｜ 單指滑動＝捲動頁面'
      : '🖱️ 單指滑動＝移動游標 ｜ 輕點＝左鍵 ｜ 雙指滑動＝捲動頁面';
    updateScreenUI();
    haptic(12);
  }

  $('modeDirect').onclick = () => setTouchMode('direct');
  $('modeTrackpad').onclick = () => setTouchMode('trackpad');

  $('btnMouseLeft').onclick = () => {
    haptic(18);
    sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4) });
  };
  $('btnMouseDbl').onclick = () => {
    haptic(22);
    sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4), dbl: true });
  };
  $('btnMouseRight').onclick = () => {
    haptic(25);
    sendCmd({ type: 'click_at', nx: +appState.cursorNx.toFixed(4), ny: +appState.cursorNy.toFixed(4), right: true });
  };

  $('btnSnap').onclick = () => { haptic(14); sendCmd({ type: 'frame_snap' }); };
  $('btnReqScreen').onclick = () => { haptic(18); sendCmd({ type: 'frame_stream_start', intervalMs: 900 }); };

  function setFullscreen(on) {
    appState.fullscreen = on;
    $('appShell').classList.toggle('fullscreen-mode', on);
    $('btnExitFs').classList.toggle('hidden', !on);
    setTimeout(() => { if (appState.touchMode === 'trackpad') positionCursorEl(); }, 60);
  }
  $('btnFullscreen').onclick = () => setFullscreen(true);
  $('btnExitFs').onclick = () => setFullscreen(false);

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
  $('btnCopyBookmarklet').onclick = () => copyText($('txtBookmarklet').value, '書籤腳本');
  $('btnCopyConsole').onclick = () => copyText($('txtConsoleScript').value, 'F12 腳本');
  $('btnShareBookmarklet').onclick = async () => {
    const script = $('txtBookmarklet').value;
    if (Bridge && typeof Bridge.shareText === 'function') Bridge.shareText('WebBridge 書籤腳本', script);
    else if (navigator.share) { try { await navigator.share({ title: 'WebBridge 書籤腳本', text: script }); } catch (_) {} }
    else await copyText(script, '書籤腳本');
  };
  $('btnClearLog').onclick = () => { $('logList').innerHTML = ''; };

  // Init
  loadConfig();
  updateScreenUI();
  addLog('WebBridge v2.0 已就緒（端對端加密）', 'ok');
})();
