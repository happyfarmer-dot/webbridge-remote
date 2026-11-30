/**
 * WebBridge Remote - Mobile Controller App (Android APK + PWA)
 */
(function () {
  'use strict';

  const { WebBridgeChannel } = window.WebBridgeProtocol;
  const Bridge = window.AndroidBridge || null;

  const $ = (id) => document.getElementById(id);

  // ==================== State ====================
  const STORAGE_KEY = 'webbridge_remote_v2_cfg';
  const MACRO_KEY = 'webbridge_remote_v2_macros';

  const appState = {
    channel: null,
    connected: false,
    pcOnline: false,
    pcTitle: '',
    pcUrl: '',
    pageState: null,
    screenMode: 'wireframe', // 'wireframe' | 'video'
    clickMode: 'single',     // 'single' | 'dbl' | 'right'
    elKindFilter: 'all',
    keepAwake: false,
    rtcPc: null,
    hasVideo: false,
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
      if (Bridge && typeof Bridge.vibrate === 'function') Bridge.vibrate(ms || 18);
      else if (navigator.vibrate) navigator.vibrate(ms || 18);
    } catch (_) {}
  }

  function addLog(msg, cls) {
    const box = $('logList');
    const item = document.createElement('div');
    const now = new Date().toTimeString().slice(0, 8);
    item.className = 'log-item' + (cls ? ' ' + cls : '');
    item.textContent = `[${now}] ${msg}`;
    box.prepend(item);
    while (box.children.length > 40) box.lastChild.remove();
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

  function notifyUser(title, body) {
    haptic(120);
    if (Bridge && typeof Bridge.notify === 'function') {
      try { Bridge.notify(title, body); } catch (_) {}
    } else if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification(title, { body }); } catch (_) {}
    }
    showToast(`🔔 ${title}: ${body.slice(0, 40)}`);
  }

  // ==================== Config & PC Script Generation ====================
  function loadConfig() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (_) {}
    if (!saved || !saved.roomId || !saved.password) {
      saved = {
        roomId: genToken(6, 'WB-'),
        password: genToken(10, ''),
        transportId: 'emqx',
        customUrl: ''
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    }
    $('inpRoom').value = saved.roomId;
    $('inpPass').value = saved.password;
    $('selTransport').value = saved.transportId || 'emqx';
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
    const cfg = getConfig();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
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
    $('linkBookmarklet').setAttribute('href', bookmarklet);
    $('linkBookmarklet').textContent = `⭐ WebBridge (${cfg.roomId || '未設定'})`;
    const sizeEl = $('scriptSizeHint');
    if (sizeEl) sizeEl.textContent = `腳本長度：${bookmarklet.length.toLocaleString()} 字元（單行無註解版）`;
  }

  // ==================== Status Bar ====================
  function updateStatusUI(connState, detail) {
    const dot = $('statusDot');
    const txt = $('statusText');
    const sub = $('pcPageTitle');

    dot.className = 'dot';
    if (connState === 'disconnected') {
      txt.textContent = '未連線';
      sub.textContent = '尚未連接電腦網頁';
    } else if (connState === 'connecting' || connState === 'reconnecting') {
      dot.classList.add('connecting');
      txt.textContent = connState === 'reconnecting' ? '重連中' : '連線中';
      sub.textContent = detail || '正在建立加密通道...';
    } else if (connState === 'error') {
      dot.classList.add('error');
      txt.textContent = '連線錯誤';
      sub.textContent = detail || '請檢查網路或切換 443 通道';
    } else if (connState === 'connected') {
      if (appState.pcOnline) {
        dot.classList.add('pc-online');
        txt.textContent = '電腦在線';
        sub.textContent = appState.pcTitle || appState.pcUrl || '已連接公司電腦網頁';
      } else {
        dot.classList.add('connected');
        txt.textContent = '等待電腦';
        sub.textContent = '通道已加密就緒，請在電腦執行腳本';
      }
    }
  }

  // ==================== Channel Connection ====================
  function sendCmd(obj) {
    if (!appState.channel || !appState.connected) {
      showToast('請先在「連線」分頁點擊開始連線');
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
        addLog(`通道狀態：${state}${detail ? ' (' + detail + ')' : ''}`, state === 'connected' ? 'ok' : (state === 'error' ? 'err' : ''));
        if (state === 'connected') {
          sendCmd({ type: 'hello' });
        }
      },
      onMessage: (msg) => handlePcMessage(msg)
    });

    $('btnConnect').classList.add('hidden');
    $('btnDisconnect').classList.remove('hidden');
    appState.channel.connect();
    haptic(25);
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

  // ==================== Handle Messages from PC ====================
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
          addLog('電腦端已上線：' + (msg.title || msg.url), 'ok');
          showToast('電腦網頁已上線！');
          sendCmd({ type: 'hello' });
        }
        break;

      case 'page_state':
        appState.pageState = msg;
        appState.pcTitle = msg.title || '';
        appState.pcUrl = msg.url || '';
        updateStatusUI('connected');
        $('watcherBadge').classList.toggle('hidden', !msg.watcherActive);
        renderWireframe(msg);
        if (!$('elList').contains(document.activeElement) || appState.forceRenderEl) {
          appState.forceRenderEl = false;
          renderElements(msg);
        }
        break;

      case 'ack':
        addLog(msg.detail || (msg.ok ? '指令完成' : '指令失敗'), msg.ok ? 'ok' : 'err');
        if (!msg.ok && msg.detail) showToast(msg.detail);
        break;

      case 'page_content':
        renderPageContent(msg);
        addLog('已擷取網頁文字與表格', 'ok');
        showToast('網頁內容已更新');
        break;

      case 'clipboard_data':
        $('txtClip').value = msg.text || '';
        addLog('已讀取電腦文字 (' + (msg.text || '').length + ' 字)', 'ok');
        showToast(msg.text ? '已讀取電腦選取文字／剪貼簿' : '電腦端目前無選取文字');
        break;

      case 'macro_result':
        (msg.logs || []).forEach(l => addLog('[巨集] ' + l, 'ok'));
        showToast('巨集執行完成');
        break;

      case 'watcher_alert':
        addLog(`🔔 監控觸發 [${msg.keyword}]: ${msg.snippet || ''}`, 'alert');
        notifyUser(msg.title || '公司網頁變動', `${msg.keyword}: ${msg.snippet || ''}`);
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
          const img = $('remoteFrameImg');
          img.src = msg.dataUrl;
          appState.hasFrame = true;
          if (!appState.hasVideoFrames) {
            appState.screenMode = 'video';
            updateScreenModeUI();
          }
        }
        break;
    }
  }

  // ==================== WebRTC Receiver + Automatic Firewall-Bypass Fallback ====================
  let rtcWatchdog = null;

  function closeRtc() {
    if (rtcWatchdog) { clearTimeout(rtcWatchdog); rtcWatchdog = null; }
    if (appState.rtcPc) {
      try { appState.rtcPc.close(); } catch (_) {}
      appState.rtcPc = null;
    }
    appState.hasVideo = false;
    appState.hasVideoFrames = false;
    appState.hasFrame = false;
    const vid = $('remoteVideo');
    vid.srcObject = null;
    const img = $('remoteFrameImg');
    if (img) img.removeAttribute('src');
    updateScreenModeUI();
  }

  async function handleRtcOffer(sdp) {
    closeRtc();
    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    });
    appState.rtcPc = pc;
    pc.ontrack = (ev) => {
      const vid = $('remoteVideo');
      vid.srcObject = ev.streams[0];
      vid.onloadeddata = () => {
        if (vid.videoWidth > 0) {
          appState.hasVideoFrames = true;
          if (rtcWatchdog) { clearTimeout(rtcWatchdog); rtcWatchdog = null; }
          sendCmd({ type: 'frame_stream_stop' });
          updateScreenModeUI();
          addLog('已接收到 WebRTC 即時畫面！', 'ok');
        }
      };
      vid.play().catch(() => {});
      appState.hasVideo = true;
      appState.screenMode = 'video';
      updateScreenModeUI();

      // If corporate firewall blocks WebRTC UDP (no video frames within 3.5s), auto-fallback to E2EE Frame Stream!
      if (rtcWatchdog) clearTimeout(rtcWatchdog);
      rtcWatchdog = setTimeout(() => {
        if (!appState.hasVideoFrames && appState.connected) {
          addLog('公司防火牆阻擋 WebRTC UDP，自動切換為「E2EE 防火牆穿透畫面模式」', 'ok');
          showToast('🛡️ 已自動切換為防火牆穿透畫面模式');
          sendCmd({ type: 'frame_stream_start', intervalMs: 1200 });
        }
      }, 3500);
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) sendCmd({ type: 'rtc_ice', candidate: ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        if (!appState.hasVideoFrames && appState.connected) {
          addLog('WebRTC 連線被阻擋，切換至 E2EE 穿透畫面串流', 'ok');
          sendCmd({ type: 'frame_stream_start', intervalMs: 1200 });
        }
      }
    };
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendCmd({ type: 'rtc_answer', sdp: pc.localDescription });
  }

  // ==================== Screen & Wireframe Rendering ====================
  function updateScreenModeUI() {
    const isVideo = appState.screenMode === 'video';
    const showRtcVid = isVideo && appState.hasVideoFrames;
    const showFrameImg = isVideo && !showRtcVid && appState.hasFrame;
    const showEmpty = isVideo && !showRtcVid && !showFrameImg;
    $('modeWireframe').classList.toggle('active', !isVideo);
    $('modeVideo').classList.toggle('active', isVideo);
    $('wireframeStage').classList.toggle('hidden', isVideo);
    $('remoteVideo').classList.toggle('hidden', !showRtcVid);
    $('remoteFrameImg').classList.toggle('hidden', !showFrameImg);
    $('videoEmpty').classList.toggle('hidden', !showEmpty);
  }

  function spawnTapDot(container, px, py) {
    const d = document.createElement('div');
    d.className = 'tap-dot';
    d.style.left = px + 'px';
    d.style.top = py + 'px';
    container.appendChild(d);
    setTimeout(() => d.remove(), 420);
  }

  function renderWireframe(ps) {
    const stage = $('wireframeStage');
    stage.innerHTML = '';
    if (!ps || (!ps.elements.length && !ps.blocks.length)) {
      const empty = document.createElement('div');
      empty.className = 'stage-empty';
      empty.textContent = '目前可視區域沒有偵測到互動元素，請嘗試捲動或點重新掃描。';
      stage.appendChild(empty);
      return;
    }

    // Adjust stage aspect ratio to approximate PC viewport
    if (ps.vw && ps.vh) {
      const ratio = Math.max(0.8, Math.min(2.1, ps.vw / ps.vh));
      $('stageWrap').style.aspectRatio = ratio.toFixed(3);
    }

    (ps.blocks || []).forEach(b => {
      const div = document.createElement('div');
      div.className = 'wf-block';
      div.style.left = (b.nx * 100) + '%';
      div.style.top = (b.ny * 100) + '%';
      div.style.width = Math.max(4, b.nw * 100) + '%';
      div.style.height = Math.max(3, b.nh * 100) + '%';
      div.textContent = b.text;
      stage.appendChild(div);
    });

    (ps.elements || []).forEach(el => {
      if (!el.inView) return;
      const btn = document.createElement('div');
      btn.className = `wf-el kind-${el.kind}`;
      btn.style.left = (el.nx * 100) + '%';
      btn.style.top = (el.ny * 100) + '%';
      btn.style.width = Math.max(4, el.nw * 100) + '%';
      btn.style.height = Math.max(4, el.nh * 100) + '%';
      btn.textContent = el.label;
      btn.title = `${el.label} (${el.kind})`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic(20);
        const rect = stage.getBoundingClientRect();
        spawnTapDot(stage, ev.clientX - rect.left, ev.clientY - rect.top);
        sendCmd({
          type: 'click_el',
          wbId: el.id,
          selector: el.sel,
          dbl: appState.clickMode === 'dbl'
        });
        showToast('點擊：' + el.label.slice(0, 22));
      });
      stage.appendChild(btn);
    });
  }

  // Click anywhere on wireframe background -> normalized coordinate click
  $('wireframeStage').addEventListener('click', (ev) => {
    const rect = $('wireframeStage').getBoundingClientRect();
    const nx = (ev.clientX - rect.left) / rect.width;
    const ny = (ev.clientY - rect.top) / rect.height;
    haptic(18);
    spawnTapDot($('wireframeStage'), ev.clientX - rect.left, ev.clientY - rect.top);
    sendCmd({
      type: 'click_at',
      nx: +nx.toFixed(4),
      ny: +ny.toFixed(4),
      dbl: appState.clickMode === 'dbl',
      right: appState.clickMode === 'right'
    });
  });

  // Click on WebRTC video -> account for object-fit:contain letterboxing
  $('remoteVideo').addEventListener('click', (ev) => {
    const vid = $('remoteVideo');
    const rect = vid.getBoundingClientRect();
    let vx = 0, vy = 0, vw = rect.width, vh = rect.height;
    if (vid.videoWidth && vid.videoHeight) {
      const videoRatio = vid.videoWidth / vid.videoHeight;
      const boxRatio = rect.width / rect.height;
      if (videoRatio > boxRatio) {
        vh = rect.width / videoRatio;
        vy = (rect.height - vh) / 2;
      } else {
        vw = rect.height * videoRatio;
        vx = (rect.width - vw) / 2;
      }
    }
    const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left - vx) / vw));
    const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top - vy) / vh));
    haptic(20);
    spawnTapDot($('stageWrap'), ev.clientX - rect.left, ev.clientY - rect.top);
    sendCmd({
      type: 'click_at',
      nx: +nx.toFixed(4),
      ny: +ny.toFixed(4),
      dbl: appState.clickMode === 'dbl',
      right: appState.clickMode === 'right'
    });
  });

  // Click on E2EE Frame Image -> map coordinates & request immediate refresh
  $('remoteFrameImg').addEventListener('click', (ev) => {
    const img = $('remoteFrameImg');
    const rect = img.getBoundingClientRect();
    let vx = 0, vy = 0, vw = rect.width, vh = rect.height;
    if (img.naturalWidth && img.naturalHeight) {
      const imgRatio = img.naturalWidth / img.naturalHeight;
      const boxRatio = rect.width / rect.height;
      if (imgRatio > boxRatio) {
        vh = rect.width / imgRatio;
        vy = (rect.height - vh) / 2;
      } else {
        vw = rect.height * imgRatio;
        vx = (rect.width - vw) / 2;
      }
    }
    const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left - vx) / vw));
    const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top - vy) / vh));
    haptic(20);
    spawnTapDot($('stageWrap'), ev.clientX - rect.left, ev.clientY - rect.top);
    sendCmd({
      type: 'click_at',
      nx: +nx.toFixed(4),
      ny: +ny.toFixed(4),
      dbl: appState.clickMode === 'dbl',
      right: appState.clickMode === 'right'
    });
    setTimeout(() => sendCmd({ type: 'frame_snap' }), 350);
  });

  // ==================== Elements List Rendering ====================
  function renderElements(ps) {
    const container = $('elList');
    const q = ($('inpElFilter').value || '').trim().toLowerCase();
    const kind = appState.elKindFilter;
    const list = (ps && ps.elements ? ps.elements : []).filter(el => {
      if (kind !== 'all' && el.kind !== kind) return false;
      if (q && !el.label.toLowerCase().includes(q) && !(el.value || '').toLowerCase().includes(q)) return false;
      return true;
    });

    container.innerHTML = '';
    if (!list.length) {
      container.innerHTML = '<div class="hint">找不到符合條件的網頁元素。</div>';
      return;
    }

    const kindLabel = { button: '按鈕', input: '輸入框', select: '下拉', link: '連結', toggle: '勾選' };

    list.forEach(el => {
      const card = document.createElement('div');
      card.className = 'el-item';

      const head = document.createElement('div');
      head.className = 'el-head';
      const name = document.createElement('div');
      name.className = 'el-name';
      name.textContent = el.label;
      const tag = document.createElement('span');
      tag.className = `el-tag ${el.kind}`;
      tag.textContent = kindLabel[el.kind] || el.kind;
      head.append(name, tag);
      card.appendChild(head);

      if (el.kind === 'input') {
        const row = document.createElement('div');
        row.className = 'input-row';
        const inp = document.createElement('input');
        inp.type = el.inputType === 'password' ? 'password' : 'text';
        inp.placeholder = el.label;
        if (el.inputType !== 'password') inp.value = el.value || '';
        const bFill = document.createElement('button');
        bFill.className = 'btn btn-primary btn-xs';
        bFill.textContent = '填入';
        bFill.onclick = () => {
          haptic(18);
          sendCmd({ type: 'input_text', wbId: el.id, selector: el.sel, text: inp.value, submit: false });
        };
        const bSub = document.createElement('button');
        bSub.className = 'btn btn-success btn-xs';
        bSub.textContent = '送出↵';
        bSub.onclick = () => {
          haptic(22);
          sendCmd({ type: 'input_text', wbId: el.id, selector: el.sel, text: inp.value, submit: true });
        };
        row.append(inp, bFill, bSub);
        card.appendChild(row);
      } else if (el.kind === 'select' && Array.isArray(el.options)) {
        const row = document.createElement('div');
        row.className = 'input-row';
        const sel = document.createElement('select');
        el.options.forEach(o => {
          const opt = document.createElement('option');
          opt.value = o.v;
          opt.textContent = o.t;
          if (o.v === el.value) opt.selected = true;
          sel.appendChild(opt);
        });
        const bApply = document.createElement('button');
        bApply.className = 'btn btn-primary btn-xs';
        bApply.textContent = '套用';
        bApply.onclick = () => {
          haptic(18);
          sendCmd({ type: 'input_text', wbId: el.id, selector: el.sel, text: sel.value });
        };
        row.append(sel, bApply);
        card.appendChild(row);
      } else {
        const row = document.createElement('div');
        row.className = 'btn-row';
        const bClick = document.createElement('button');
        bClick.className = 'btn btn-primary btn-xs';
        bClick.textContent = el.kind === 'toggle' ? (el.checked ? '☑ 取消勾選' : '☐ 勾選') : '👆 點擊';
        bClick.onclick = () => {
          haptic(20);
          sendCmd({ type: 'click_el', wbId: el.id, selector: el.sel });
        };
        row.appendChild(bClick);
        card.appendChild(row);
      }

      container.appendChild(card);
    });
  }

  function renderPageContent(msg) {
    $('pageReaderBox').textContent = `【${msg.title || '網頁'}】\n${msg.url || ''}\n\n${msg.text || '(無文字內容)'}`;
    const tBox = $('pageTablesBox');
    tBox.innerHTML = '';
    (msg.tables || []).forEach((rows, idx) => {
      const cap = document.createElement('div');
      cap.className = 'hint';
      cap.style.marginTop = '8px';
      cap.textContent = `表格 #${idx + 1}`;
      const tbl = document.createElement('table');
      tbl.className = 'data-table';
      rows.forEach((r, ri) => {
        const tr = document.createElement('tr');
        r.forEach(cell => {
          const td = document.createElement(ri === 0 ? 'th' : 'td');
          td.textContent = cell;
          tr.appendChild(td);
        });
        tbl.appendChild(tr);
      });
      tBox.append(cap, tbl);
    });
  }

  // ==================== Macros ====================
  function loadMacros() {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(MACRO_KEY) || 'null'); } catch (_) {}
    if (!Array.isArray(list)) {
      list = [
        {
          id: 'm_demo_1',
          name: '範例：往下捲動並點擊「確認」',
          steps: [
            { op: 'scroll', value: '500' },
            { op: 'wait', ms: 400 },
            { op: 'clickText', value: '確認' }
          ]
        }
      ];
      localStorage.setItem(MACRO_KEY, JSON.stringify(list));
    }
    return list;
  }

  function renderMacros() {
    const list = loadMacros();
    const box = $('macroList');
    box.innerHTML = '';
    if (!list.length) {
      box.innerHTML = '<div class="hint">尚未建立巨集，點右上角「＋ 新增巨集」建立常用流程。</div>';
      return;
    }
    list.forEach(m => {
      const row = document.createElement('div');
      row.className = 'macro-card';
      const info = document.createElement('div');
      info.innerHTML = `<div style="font-weight:700;font-size:13px;">${escapeHtml(m.name)}</div><div class="hint">${m.steps.length} 個步驟</div>`;
      const acts = document.createElement('div');
      acts.style.cssText = 'display:flex;gap:6px;';
      const bRun = document.createElement('button');
      bRun.className = 'btn btn-success btn-xs';
      bRun.textContent = '▶ 執行';
      bRun.onclick = () => {
        haptic(25);
        sendCmd({ type: 'run_macro', steps: m.steps });
      };
      const bDel = document.createElement('button');
      bDel.className = 'btn btn-danger btn-xs';
      bDel.textContent = '刪';
      bDel.onclick = () => {
        const next = loadMacros().filter(x => x.id !== m.id);
        localStorage.setItem(MACRO_KEY, JSON.stringify(next));
        renderMacros();
      };
      acts.append(bRun, bDel);
      row.append(info, acts);
      box.appendChild(row);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function parseMacroLines(raw) {
    const steps = [];
    String(raw || '').split('\n').forEach(line => {
      const t = line.trim();
      if (!t || !t.includes(':')) return;
      const idx = t.indexOf(':');
      const op = t.slice(0, idx).trim();
      const val = t.slice(idx + 1).trim();
      if (op === 'wait') steps.push({ op: 'wait', ms: parseInt(val, 10) || 500 });
      else if (op === 'inputSelector') {
        const parts = val.split('|');
        steps.push({ op: 'inputSelector', selector: (parts[0] || '').trim(), value: parts.slice(1).join('|') });
      } else if (['clickText', 'clickSelector', 'key', 'scroll'].includes(op)) {
        steps.push({ op, value: val });
      }
    });
    return steps;
  }

  // ==================== Event Wiring ====================
  // Bottom navigation
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + target));
      haptic(10);
    });
  });

  // Config inputs
  ['inpRoom', 'inpPass', 'inpCustomUrl'].forEach(id => {
    $(id).addEventListener('input', saveConfig);
  });
  $('selTransport').addEventListener('change', () => {
    toggleCustomUrlField();
    saveConfig();
  });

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
    haptic(20);
    showToast('已產生新的加密配對碼與密碼');
  };

  $('btnConnect').onclick = connectChannel;
  $('btnDisconnect').onclick = () => disconnectChannel(false);

  $('btnCopyConsole').onclick = () => copyText($('txtConsoleScript').value, 'F12 腳本');
  $('btnCopyBookmarklet').onclick = () => copyText($('txtBookmarklet').value, '書籤腳本');
  if ($('btnCopyTestBm')) {
    $('btnCopyTestBm').onclick = () => copyText("javascript:alert('WebBridge 書籤測試成功！目前網址：'+location.href)", '測試書籤');
  }
  $('btnShareConsole').onclick = async () => {
    const script = $('txtConsoleScript').value;
    if (Bridge && typeof Bridge.shareText === 'function') {
      Bridge.shareText('WebBridge 公司電腦啟動腳本', script);
    } else if (navigator.share) {
      try { await navigator.share({ title: 'WebBridge 電腦腳本', text: script }); } catch (_) {}
    } else {
      await copyText(script, 'F12 腳本');
    }
  };

  // Screen tab controls
  $('modeWireframe').onclick = () => { appState.screenMode = 'wireframe'; updateScreenModeUI(); };
  $('modeVideo').onclick = () => {
    appState.screenMode = 'video';
    updateScreenModeUI();
    if (!appState.hasVideo && appState.connected) sendCmd({ type: 'rtc_request' });
  };
  $('btnReqVideo').onclick = () => sendCmd({ type: 'rtc_request' });
  if ($('btnReqFrame')) {
    $('btnReqFrame').onclick = () => {
      haptic(18);
      sendCmd({ type: 'frame_stream_start', intervalMs: 1200 });
      showToast('正在請求防火牆穿透畫面...');
    };
  }
  $('btnRescanTop').onclick = () => { haptic(15); sendCmd({ type: 'scan', all: false }); };

  document.querySelectorAll('.click-mode').forEach(btn => {
    btn.onclick = () => {
      appState.clickMode = btn.dataset.mode;
      document.querySelectorAll('.click-mode').forEach(b => b.classList.toggle('active', b === btn));
      haptic(12);
    };
  });

  $('btnKeepAwake').onclick = () => {
    appState.keepAwake = !appState.keepAwake;
    $('btnKeepAwake').textContent = '☀️ 螢幕常亮：' + (appState.keepAwake ? '開' : '關');
    if (Bridge && typeof Bridge.setKeepScreenOn === 'function') {
      Bridge.setKeepScreenOn(appState.keepAwake);
    }
    haptic(15);
  };

  $('btnQuickSend').onclick = () => {
    const txt = $('inpQuickText').value;
    if (!txt) return;
    haptic(18);
    sendCmd({ type: 'input_text', text: txt, submit: false });
    $('inpQuickText').value = '';
  };

  $('btnQuickSubmit').onclick = () => {
    const txt = $('inpQuickText').value;
    haptic(22);
    if (txt) {
      sendCmd({ type: 'input_text', text: txt, submit: true });
      $('inpQuickText').value = '';
    } else {
      sendCmd({ type: 'send_key', key: 'Enter' });
    }
  };

  document.querySelectorAll('[data-scroll]').forEach(btn => {
    btn.onclick = () => {
      haptic(14);
      const dir = btn.dataset.scroll;
      if (dir === 'up') sendCmd({ type: 'scroll', dy: -420 });
      else if (dir === 'down') sendCmd({ type: 'scroll', dy: 420 });
      else if (dir === 'top') sendCmd({ type: 'scroll', to: 'top' });
      else if (dir === 'bottom') sendCmd({ type: 'scroll', to: 'bottom' });
    };
  });

  document.querySelectorAll('[data-key]').forEach(btn => {
    btn.onclick = () => {
      haptic(14);
      sendCmd({ type: 'send_key', key: btn.dataset.key });
    };
  });

  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.onclick = () => {
      haptic(18);
      sendCmd({ type: 'navigate', action: btn.dataset.nav });
    };
  });

  // Elements tab controls
  $('btnScanView').onclick = () => { haptic(15); appState.forceRenderEl = true; sendCmd({ type: 'scan', all: false }); };
  $('btnScanAll').onclick = () => { haptic(15); appState.forceRenderEl = true; sendCmd({ type: 'scan', all: true }); };
  $('inpElFilter').addEventListener('input', () => renderElements(appState.pageState));
  document.querySelectorAll('#elFilterChips .chip').forEach(ch => {
    ch.onclick = () => {
      appState.elKindFilter = ch.dataset.kind;
      document.querySelectorAll('#elFilterChips .chip').forEach(c => c.classList.toggle('active', c === ch));
      renderElements(appState.pageState);
    };
  });
  $('btnExtractContent').onclick = () => { haptic(18); sendCmd({ type: 'extract_content' }); };

  // Tools tab controls
  $('btnClipSend').onclick = () => {
    const txt = $('txtClip').value;
    if (!txt) { showToast('請先輸入文字'); return; }
    haptic(20);
    sendCmd({ type: 'clipboard', action: 'write', text: txt });
  };
  $('btnClipRead').onclick = () => { haptic(18); sendCmd({ type: 'clipboard', action: 'read' }); };

  $('btnWatchStart').onclick = () => {
    haptic(22);
    if ('Notification' in window && Notification.permission === 'default') {
      try { Notification.requestPermission(); } catch (_) {}
    }
    sendCmd({
      type: 'watcher',
      action: 'start',
      selector: $('inpWatchSel').value.trim(),
      keyword: $('inpWatchKw').value.trim(),
      intervalSec: parseInt($('inpWatchSec').value, 10) || 10
    });
    $('watcherBadge').classList.remove('hidden');
  };
  $('btnWatchStop').onclick = () => {
    haptic(18);
    sendCmd({ type: 'watcher', action: 'stop' });
    $('watcherBadge').classList.add('hidden');
  };

  $('btnToggleNewMacro').onclick = () => {
    $('newMacroBox').classList.toggle('hidden');
  };
  $('btnSaveMacro').onclick = () => {
    const name = $('inpMacroName').value.trim();
    const steps = parseMacroLines($('inpMacroSteps').value);
    if (!name || !steps.length) {
      showToast('請輸入巨集名稱與至少一個有效步驟');
      return;
    }
    const list = loadMacros();
    list.push({ id: 'm_' + Date.now(), name, steps });
    localStorage.setItem(MACRO_KEY, JSON.stringify(list));
    $('inpMacroName').value = '';
    $('inpMacroSteps').value = '';
    $('newMacroBox').classList.add('hidden');
    renderMacros();
    showToast('巨集已儲存');
  };

  $('btnClearLog').onclick = () => { $('logList').innerHTML = ''; };

  // Init
  loadConfig();
  renderMacros();
  updateScreenModeUI();
  addLog('WebBridge 遠端控制器已就緒（端對端加密 E2EE）', 'ok');
})();
