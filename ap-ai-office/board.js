/* =============================================================================
   AI 중계 보드 · board.js  (v6.13 · 3D 팀 스튜디오 · 자동 분담 · 피클 · Muse · Instinct)
   - 백엔드: Apps Script(ap-ai-office) + Cloudflare Worker 프록시
   - 비밀값(키·서버 주소)은 코드에 없습니다. 로그인 창 또는 URL 해시(#k=…&api=…)로만 들어옵니다.
   - 모든 API 요청은 POST JSON 본문 인증(URL에 키 미노출).
   ========================================================================== */
(function () {
  'use strict';

  var COLS = [
    { id: 'pickle',   name: '피클',     initial: '피', role: '총괄 팀장',     short: '총괄 · 구현 · 배포 · 최종검수' },
    { id: 'muse',     name: 'Muse',     initial: 'M', role: '기획·리서치',   short: '기획 · 리서치 · SNS · QA' },
    { id: 'instinct', name: 'Instinct', initial: 'I', role: '텔레그램 AI',   short: '보조 조사 · 교차검수' }
  ];
  var COL_BY_ID = {};
  COLS.forEach(function (c) { COL_BY_ID[c.id] = c; });
  var COL_NAME = { pickle: '피클', muse: 'Muse', instinct: 'Instinct' };

  // 팀 스튜디오 01~03 스테이지 (순서 고정: 01 Muse · 02 피클 · 03 Instinct)
  var STUDIO_ORDER = ['muse', 'pickle', 'instinct'];
  var AGENT_STUDIO = {
    muse:     { num: '01', role: '팀 주력 · 분담',       img: 'assets/clay-muse.webp?v=13' },
    pickle:   { num: '02', role: '총괄 · 구현 · 배포',   img: 'assets/clay-pickle.webp?v=13' },
    instinct: { num: '03', role: '리서치 · 검수',       img: 'assets/clay-instinct.webp?v=13' }
  };
  var PART_STATUS_LABEL = { open: '분담 대기', claimed: '선점됨', in_progress: '진행 중', done: '완료', blocked: '막힘' };

  var LS_KEY    = 'apab_key';
  var LS_API    = 'apab_api';
  var LS_VIEW   = 'apab_view';
  var LS_LAYOUT = 'apab_layout';
  var LS_NOTIFY = 'apab_notify';
  var LS_SEEN   = 'apab_seen';
  var LS_ACTIVE = 'apab_active';

  var POLL_MS = 3500;
  var POLL_HIDDEN_MS = 12000;
  var CLAMP_CHARS = 700;
  var CLAMP_LINES = 14;

  var FAV_NORMAL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='26' fill='%2316213e'/%3E%3Ccircle cx='32' cy='54' r='11' fill='%23ff6fa5'/%3E%3Ccircle cx='68' cy='54' r='11' fill='%238b5cf6'/%3E%3Ccircle cx='50' cy='30' r='9' fill='%23f97316'/%3E%3C/svg%3E";
  var FAV_ALERT  = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='26' fill='%2316213e'/%3E%3Ccircle cx='32' cy='54' r='11' fill='%23ff6fa5'/%3E%3Ccircle cx='68' cy='54' r='11' fill='%238b5cf6'/%3E%3Ccircle cx='50' cy='30' r='9' fill='%23f97316'/%3E%3Ccircle cx='84' cy='18' r='14' fill='%23ff8a00'/%3E%3C/svg%3E";
  var BASE_TITLE = document.title;

  var ICON = {
    reply: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l-1 6 3 3H7l3-3z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 12h10l1-12"/></svg>',
    forward: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0-6 6v4"/></svg>',
    file: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>'
  };

  /* ---------------------------------------------------------------- 상태 */
  function emptyCols() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = emptyCol(); });
    return o;
  }
  function emptyCol() {
    return { messages: [], clearedAt: 0, pending: false, pendingCount: 0, lastCheck: 0, lastSeenAt: 0, status: '', workLine: '', lastReplyAt: 0 };
  }
  function emptyDrafts() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = { kind: 'me', text: '', attach: null }; });
    return o;
  }
  function emptyOutbox() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = []; });
    return o;
  }
  function emptyFlags(v) {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = v; });
    return o;
  }

  var S = {
    api: '', key: '',
    view: 'cols',          // cols | grid2 | studio
    boardLayout: 'cols',   // cols | grid2 (마지막 보드 레이아웃)
    activeCol: 'pickle',
    search: '',
    notifyOn: false,
    loaded: false,
    columns: emptyCols(),
    drafts: emptyDrafts(),
    outbox: emptyOutbox(),
    reply: emptyFlags(null),
    expanded: {},
    mediaCache: {},
    mediaPromise: {},
    imgLoading: {},
    seen: {},
    unread: emptyFlags(false),
    newBadge: emptyFlags(false),
    lastAiTs: {},
    sigs: {},
    studioSig: null,
    forceScroll: emptyFlags(false),
    selected: emptyFlags(false),
    bulkAttach: null,
    tasks: [],
    coordinator: 'muse',
    rev: 0,
    stateHash: '',
    roleOpen: {}
  };
  var pollTimer = null;
  var attachTarget = null;
  var inFlight = false;
  var blinkTimer = null;
  var toastTimer = null;
  var agoTimer = null;
  var confirmFn = null;
  var lastTabsMode = null;
  var ctxOpenTs = 0;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function byId(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function regexEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function fmtTime(ts) {
    var d = new Date(Number(ts) || 0);
    var now = new Date();
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  }
  function agoShort(ts) {
    if (!ts) return '';
    var diff = Date.now() - Number(ts);
    if (diff < 0) diff = 0;
    if (diff < 60000) return Math.max(1, Math.floor(diff / 1000)) + '초전';
    var m = Math.floor(diff / 60000);
    if (m < 60) return m + '분전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간전';
    var d = new Date(Number(ts));
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function agoText(ts) {
    if (!ts) return '';
    var diff = Date.now() - Number(ts);
    if (diff < 0) diff = 0;
    if (diff < 60000) return '방금 전';
    var m = Math.floor(diff / 60000);
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    var d = new Date(Number(ts));
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function shortText(t, n) {
    var s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    if (s.length > n) s = s.slice(0, n) + '…';
    return s;
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }
  function avatarHtml(colId, size) {
    var c = COL_BY_ID[colId];
    if (!c) return '';
    return '<span class="av av-' + c.id + (size ? ' ' + size : '') + '" aria-hidden="true">' + esc(c.initial) + '</span>';
  }
  function otherCols(col) { return COLS.filter(function (c) { return c.id !== col; }); }

  function toast(msg) {
    var el = byId('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2300);
  }

  /* ---------------------------------------------------------------- 저장소 */
  function loadLocal() {
    try {
      S.key = localStorage.getItem(LS_KEY) || '';
      S.api = localStorage.getItem(LS_API) || '';
      var v = localStorage.getItem(LS_VIEW);
      var lay = localStorage.getItem(LS_LAYOUT);
      if (lay === 'grid2' || lay === 'cols') S.boardLayout = lay;
      if (v === 'grid2') { S.view = 'grid2'; S.boardLayout = 'grid2'; }
      else if (v === 'cols') { S.view = 'cols'; S.boardLayout = 'cols'; }
      else if (v === 'studio') { S.view = 'studio'; }
      else { S.view = S.boardLayout; }
      S.notifyOn = localStorage.getItem(LS_NOTIFY) === '1';
      var seen = JSON.parse(localStorage.getItem(LS_SEEN) || '{}');
      if (seen && typeof seen === 'object') S.seen = seen;
      var act = localStorage.getItem(LS_ACTIVE);
      if (act && COL_NAME[act]) S.activeCol = act;
    } catch (e) {}
  }
  function saveSeen() { try { localStorage.setItem(LS_SEEN, JSON.stringify(S.seen)); } catch (e) {} }
  function saveView() { try { localStorage.setItem(LS_VIEW, S.view); } catch (e) {} }
  function saveLayout() { try { localStorage.setItem(LS_LAYOUT, S.boardLayout); } catch (e) {} }

  /* ---------------------------------------------------------------- API (POST JSON 본문 인증) */
  function apiPost(payload) {
    var body = Object.assign({ key: S.key }, payload);
    return fetch(S.api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (data && data.ok === false) throw new Error(data.error || '요청이 거부되었습니다');
        return data;
      });
  }

  /* ---------------------------------------------------------------- 로그인 / 로그아웃 */
  function showLogin(msg) {
    var ov = byId('loginOverlay');
    ov.hidden = false;
    var err = byId('loginErr');
    if (msg) { err.textContent = msg; err.hidden = false; } else { err.hidden = true; err.textContent = ''; }
    byId('loginApi').value = S.api || localStorage.getItem(LS_API) || '';
    byId('loginKey').value = '';
    setTimeout(function () { try { byId('loginKey').focus(); } catch (e) {} }, 60);
  }
  function hideLogin() {
    byId('loginOverlay').hidden = true;
    var err = byId('loginErr'); err.hidden = true; err.textContent = '';
  }

  function handleLoggedIn(data) {
    hideLogin();
    if (data && typeof data.rev === 'number') S.rev = data.rev;
    S.stateHash = hashState(data);
    applyState(data);
    firstLoadBaseline();
    applyViewClasses();
    S.sigs = {}; S.studioSig = null;
    COLS.forEach(function (c) { S.forceScroll[c.id] = true; });
    renderAll(true);
    setConn('ok');
    startPolling();
    startAgoTimer();
  }

  function doLogin(key, api) {
    key = String(key || '').trim();
    api = String(api || '').trim().replace(/\/+$/, '');
    if (!key) return Promise.reject(new Error('비밀번호(토큰)를 입력하세요.'));
    if (!/^https?:\/\//i.test(api)) return Promise.reject(new Error('서버 주소(https://…)를 입력하세요.'));
    var prevKey = S.key, prevApi = S.api;
    S.key = key; S.api = api;
    return apiPost({ action: 'board_state' }).then(function (data) {
      try { localStorage.setItem(LS_KEY, key); localStorage.setItem(LS_API, api); } catch (e) {}
      handleLoggedIn(data);
      return data;
    }, function (err) {
      S.key = prevKey; S.api = prevApi;
      throw err;
    });
  }

  function logout() {
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    S.key = '';
    stopPolling();
    stopAgoTimer();
    stopBlink();
    closeCtx(); closeHandoffPop(); closeAttachPop(); closeConfirm(); closeLightbox();
    var tm = byId('taskModal'); if (tm) tm.hidden = true;
    S.loaded = false;
    S.columns = emptyCols();
    S.outbox = emptyOutbox();
    S.tasks = [];
    S.unread = emptyFlags(false);
    S.newBadge = emptyFlags(false);
    S.lastAiTs = {};
    S.sigs = {};
    S.studioSig = null;
    S.expanded = {};
    S.mediaCache = {}; S.mediaPromise = {}; S.imgLoading = {};
    S.rev = 0; S.stateHash = '';
    S.selected = emptyFlags(false);
    S.bulkAttach = null;
    COLS.forEach(function (c) {
      byId('msgs-' + c.id).innerHTML = '';
      var pb = byId('pinbar-' + c.id); pb.hidden = true; pb.innerHTML = '';
      S.drafts[c.id] = { kind: 'me', text: '', attach: null };
      S.reply[c.id] = null;
      var comp = composerEl(c.id);
      var ta = comp.querySelector('.msg-input');
      ta.value = ''; autoGrow(ta);
      updateComposerUI(c.id);
      updateReplyBar(c.id);
      renderStatus(c.id);
    });
    byId('searchInput').value = ''; S.search = ''; byId('searchClear').hidden = true;
    document.body.classList.remove('search-open');
    updateBulkUI(); updateBulkAttachUI(); updateDots();
    setConn('connecting');
    showLogin('');
  }

  /* ---------------------------------------------------------------- 상태 반영 */
  function applyState(data) {
    var srv = (data && data.columns) || {};
    COLS.forEach(function (c) {
      var sc = srv[c.id] || {};
      S.columns[c.id] = {
        messages: Array.isArray(sc.messages) ? sc.messages : [],
        clearedAt: Number(sc.clearedAt) || 0,
        pending: sc.pending === 'Y' || Number(sc.pendingCount) > 0,
        pendingCount: Number(sc.pendingCount) || 0,
        lastCheck: Number(sc.lastCheck) || 0,
        lastSeenAt: Number(sc.lastSeenAt) || Number(sc.lastCheck) || 0,
        status: String(sc.status || ''),
        workLine: (String(sc.status || '') === '대기') ? '' : String(sc.workLine || ''),
        lastReplyAt: Number(sc.lastReplyAt) || 0
      };
    });
    S.tasks = Array.isArray(data && data.tasks) ? data.tasks : [];
  }

  function hashState(data) {
    var srv = (data && data.columns) || {};
    var out = [];
    COLS.forEach(function (c) {
      var x = srv[c.id] || {};
      out.push([x.clearedAt || 0, x.pending || 'N', x.pendingCount || 0, x.lastCheck || 0, x.lastSeenAt || 0, x.status || '', x.workLine || '', x.lastReplyAt || 0].join(','));
      (x.messages || []).forEach(function (m) {
        out.push(m.id + ':' + m.ts + ':' + (m.pinned ? 1 : 0) + ':' + (m.text || '').length + ':' + (m.handoffType || '') + ':' + (m.clientMsgId || ''));
      });
    });
    (data && data.tasks || []).forEach(function (t) {
      out.push('T:' + t.id + ':' + t.status + ':' + t.updatedAt + ':' + (t.parts || []).map(function (p) { return p.agent + p.status + p.updatedAt; }).join('.'));
    });
    return out.join('|');
  }

  function maxAiTs(col) {
    var msgs = S.columns[col].messages;
    var mx = 0;
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i].kind === 'ai' && Number(msgs[i].ts) > mx) mx = Number(msgs[i].ts);
    }
    (S.outbox[col] || []).forEach(function (it) { if (it.kind === 'ai' && Number(it.ts) > mx) mx = Number(it.ts); });
    return mx;
  }

  function firstLoadBaseline() {
    COLS.forEach(function (c) {
      var mx = maxAiTs(c.id);
      S.lastAiTs[c.id] = mx;
      S.seen[c.id] = Math.max(Number(S.seen[c.id]) || 0, mx);
      S.unread[c.id] = false;
      S.newBadge[c.id] = false;
    });
    saveSeen();
    S.loaded = true;
  }

  function onNewAiArrival(col, ts) {
    var last = S.columns[col].messages.filter(function (m) { return m.kind === 'ai'; });
    var latest = last.length ? last[last.length - 1] : null;
    var visible = isColVisible(col);
    if (document.visibilityState === 'visible' && visible) {
      markSeen(col, ts);
      return;
    }
    S.unread[col] = true;
    if (document.visibilityState === 'hidden') {
      startBlink();
      if (S.notifyOn) notifyNewAi(col, latest);
    }
  }

  function notifyNewAi(col, m) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      var n = new Notification(COL_NAME[col] + ' 새 답', {
        body: m ? shortText(m.text || ('[' + (m.mediaName || '첨부') + ']'), 120) : '새 답이 도착했어요',
        tag: 'apab-' + col,
        icon: 'assets/icon-192.png'
      });
      n.onclick = function () { window.focus(); n.close(); };
    } catch (e) {}
  }

  function markSeen(col, ts) {
    var mx = (ts !== undefined && ts !== null) ? Number(ts) : maxAiTs(col);
    S.seen[col] = Math.max(Number(S.seen[col]) || 0, mx);
    S.unread[col] = false;
    saveSeen();
    renderStatus(col);
    updateReadMarks(col);
    updateDots();
    renderStudio(false);
  }

  function startAgoTimer() {
    stopAgoTimer();
    agoTimer = setInterval(function () {
      COLS.forEach(function (c) { renderStatus(c.id); });
      if (S.view === 'studio') renderStudio(false);
    }, 15000);
  }
  function stopAgoTimer() { if (agoTimer) { clearInterval(agoTimer); agoTimer = null; } }

  /* ---------------------------------------------------------------- 폴링 (경량: rev + hash) */
  function startPolling(ms) {
    stopPolling();
    var delay = ms || (document.visibilityState === 'hidden' ? POLL_HIDDEN_MS : POLL_MS);
    pollTimer = setInterval(function () { refresh(false); }, delay);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function refresh(showErr) {
    if (!S.key || !S.api) return Promise.resolve();
    if (inFlight) { S.refreshQueued = true; return Promise.resolve(); }
    inFlight = true;
    var done = function () {
      inFlight = false;
      if (S.refreshQueued) { S.refreshQueued = false; setTimeout(function () { refresh(false); }, 70); }
    };
    var payload = { action: 'board_state' };
    if (S.rev) payload.rev = S.rev;
    return apiPost(payload).then(function (data) {
      setConn('ok');
      if (data && data.unchanged) return;
      if (typeof data.rev === 'number') S.rev = data.rev;
      var h = hashState(data);
      if (h === S.stateHash) return;
      S.stateHash = h;
      applyState(data);
      reconcileOutbox();
      detectNewArrivals();
      renderAll(false);
    }, function (err) {
      setConn('err');
      if (showErr) toast('새로고침 실패: ' + (err && err.message ? err.message : '오류'));
    }).then(done, done);
  }

  function detectNewArrivals() {
    if (!S.loaded) { firstLoadBaseline(); return; }
    COLS.forEach(function (c) {
      var mx = maxAiTs(c.id);
      var prev = Number(S.lastAiTs[c.id] || 0);
      if (mx > prev) onNewAiArrival(c.id, mx);
      S.lastAiTs[c.id] = mx;
    });
  }

  function reconcileOutbox() {
    COLS.forEach(function (c) {
      var msgs = S.columns[c.id].messages || [];
      S.outbox[c.id] = (S.outbox[c.id] || []).filter(function (it) {
        for (var i = 0; i < msgs.length; i++) {
          if (msgs[i].clientMsgId && msgs[i].clientMsgId === it.clientMsgId) return false;
        }
        return true;
      });
    });
  }

  function setConn(state) {
    var b = byId('connBadge');
    b.className = 'conn-badge ' + state;
    byId('connText').textContent = state === 'ok' ? '실시간 연결됨' : (state === 'connecting' ? '연결 중…' : '연결 끊김 · 재시도 중');
  }

  /* ---------------------------------------------------------------- 보기 / 뷰 */
  function isTabsMode() { return window.innerWidth <= 768; }
  function isColVisible(col) {
    if (S.view === 'studio') return false;
    if (isTabsMode()) return S.activeCol === col;
    return true;
  }

  function applyViewClasses() {
    document.body.dataset.view = S.view;
    var inStudio = S.view === 'studio';
    var tabBoard = byId('tabBoard'), tabStudio = byId('tabStudio');
    tabBoard.classList.toggle('on', !inStudio);
    tabBoard.setAttribute('aria-selected', !inStudio ? 'true' : 'false');
    tabStudio.classList.toggle('on', inStudio);
    tabStudio.setAttribute('aria-selected', inStudio ? 'true' : 'false');
    byId('layoutToggle').style.visibility = inStudio ? 'hidden' : '';
    byId('viewCols').classList.toggle('on', S.view === 'cols');
    byId('viewGrid').classList.toggle('on', S.view === 'grid2');
    $all('.col').forEach(function (el) { el.classList.toggle('active', el.dataset.col === S.activeCol); });
    $all('.bn-item').forEach(function (b) {
      var on = b.dataset.nav === 'studio' ? inStudio : (!inStudio && S.activeCol === b.dataset.nav);
      b.classList.toggle('active', on);
    });
  }

  function setView(v) {
    if (v === 'studio') {
      S.view = 'studio';
    } else {
      S.boardLayout = (v === 'grid2') ? 'grid2' : 'cols';
      saveLayout();
      S.view = S.boardLayout;
      COLS.forEach(function (c) { S.forceScroll[c.id] = true; S.newBadge[c.id] = false; });
    }
    saveView();
    applyViewClasses();
    closeCtx(); closeHandoffPop();
    if (S.view === 'studio') {
      renderStudio(true);
    } else {
      markVisibleSeen();
      S.sigs = {};
      renderAll(true);
    }
  }

  function setActiveCol(col) {
    if (!COL_NAME[col]) return;
    S.activeCol = col;
    try { localStorage.setItem(LS_ACTIVE, col); } catch (e) {}
    applyViewClasses();
    S.forceScroll[col] = true; S.newBadge[col] = false;
    markSeen(col);
    S.sigs[col] = null;
    renderMessages(col);
    updateDots();
  }

  function goBoardCol(col) {
    if (!COL_NAME[col]) return;
    S.activeCol = col;
    try { localStorage.setItem(LS_ACTIVE, col); } catch (e) {}
    if (S.view === 'studio') { S.view = S.boardLayout || 'cols'; saveView(); }
    applyViewClasses();
    COLS.forEach(function (c) { S.forceScroll[c.id] = true; S.newBadge[c.id] = false; });
    markSeen(col);
    S.sigs = {};
    renderAll(true);
  }

  /* ---------------------------------------------------------------- 렌더링: 메시지 */
  function colSig(col) {
    var c = S.columns[col];
    var exp = [];
    for (var i = 0; i < c.messages.length; i++) if (S.expanded[c.messages[i].id]) exp.push(c.messages[i].id);
    var out = (S.outbox[col] || []).map(function (it) {
      return [it.clientMsgId, it.state, (it.text || '').length, it.attach ? it.attach.name : ''];
    });
    return JSON.stringify([
      c.messages.map(function (m) {
        return [m.id, m.ts, m.pinned ? 1 : 0, m.kind, m.auto ? 1 : 0, m.hasImage ? 1 : 0, m.hasAttachment ? 1 : 0,
          m.mediaId || '', (m.text || '').length, m.replyTo || '', m.handoffType || '', m.clientMsgId || ''];
      }),
      out, S.search, exp.join(','), S.reply[col] ? S.reply[col].id : ''
    ]);
  }

  function renderAll(force) {
    COLS.forEach(function (c) {
      var sig = colSig(c.id);
      if (force || S.sigs[c.id] !== sig) {
        S.sigs[c.id] = sig;
        renderMessages(c.id);
      }
      renderPinbar(c.id);
      renderStatus(c.id);
      updateReadMarks(c.id);
      updateNewJump(c.id);
    });
    updateDots();
    renderStudio(force);
    var tmod = byId('taskModal');
    if (tmod && !tmod.hidden) renderTaskModal();
  }

  /* 텍스트 렌더: 코드블록·인라인코드·URL 링크·검색어 강조 (모두 안전 이스케이프, 자동 줄바꿈 CSS) */
  function fmtPlain(s, q) {
    var html = esc(s);
    if (q) {
      var eq = esc(q);
      if (eq) {
        var re = new RegExp(regexEsc(eq), 'gi');
        html = html.replace(re, function (m) { return '\u0001' + m + '\u0002'; });
      }
    }
    html = html.replace(/(https?:\/\/[^\s<>"'\u0001\u0002]+)/g, function (u) {
      return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>';
    });
    html = html.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
    return html;
  }
  function fmtSegment(seg, q) {
    var out = [];
    var re = /`([^`\n]+)`/g, last = 0, m;
    while ((m = re.exec(seg))) {
      if (m.index > last) out.push(fmtPlain(seg.slice(last, m.index), q));
      out.push('<code>' + esc(m[1]) + '</code>');
      last = re.lastIndex;
    }
    if (last < seg.length) out.push(fmtPlain(seg.slice(last), q));
    return out.join('');
  }
  function renderRich(text, q) {
    var s = String(text == null ? '' : text);
    var parts = [];
    var re = /```[a-zA-Z0-9_+\-]*[ \t]*\n?([\s\S]*?)```/g;
    var last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) parts.push(fmtSegment(s.slice(last, m.index), q));
      parts.push('<pre class="code-block"><code>' + esc(m[1].replace(/\n$/, '')) + '</code></pre>');
      last = re.lastIndex;
    }
    if (last < s.length) parts.push(fmtSegment(s.slice(last), q));
    return parts.join('');
  }

  function displayList(col) {
    var arr = (S.columns[col].messages || []).slice();
    (S.outbox[col] || []).forEach(function (it) {
      arr.push({
        id: 'tmp-' + it.clientMsgId, col: col, kind: it.kind, text: it.text, ts: it.ts,
        auto: false, pinned: false, replyTo: it.replyTo || '', mediaId: '', mediaMime: '',
        hasImage: !!(it.attach && it.attach.kind === 'image'), hasAttachment: !!it.attach,
        mediaName: it.attach ? it.attach.name : '', mediaSize: it.attach ? it.attach.size : 0,
        author: it.kind === 'ai' ? COL_NAME[col] : '', clientMsgId: it.clientMsgId,
        handoffFrom: it.handoffFrom || '', handoffType: it.handoffType || '', handoffRef: it.handoffRef || '',
        localState: it.state, localAttach: it.attach
      });
    });
    arr.sort(function (a, b) { return (Number(a.ts) || 0) - (Number(b.ts) || 0); });
    return arr;
  }

  function findMsgAnywhere(id, preferCol) {
    if (!id) return null;
    var order = [];
    if (preferCol) order.push(preferCol);
    COLS.forEach(function (c) { if (order.indexOf(c.id) < 0) order.push(c.id); });
    for (var i = 0; i < order.length; i++) {
      var col = order[i];
      var ms = (S.columns[col] && S.columns[col].messages) || [];
      for (var j = 0; j < ms.length; j++) if (ms[j].id === id) return { col: col, m: ms[j] };
    }
    return null;
  }
  function quoteInfo(m, col) {
    if (!m.replyTo) return null;
    var hit = findMsgAnywhere(m.replyTo, m.handoffFrom || col);
    if (!hit) return null;
    var t = hit.m;
    var who = t.kind === 'ai' ? (COL_NAME[hit.col] || 'AI') : '내 말';
    var txt = shortText(t.text || ('[' + (t.mediaName || '첨부') + ']'), 70);
    return { who: who, text: txt };
  }

  function msgHtml(m, col, q) {
    var text = String(m.text == null ? '' : m.text);
    var lines = text.split('\n').length;
    var isLong = text.length > CLAMP_CHARS || lines > CLAMP_LINES;
    var expanded = !!S.expanded[m.id];
    var isMe = m.kind === 'me';
    var isHandoff = !!(m.handoffFrom || m.handoffType);
    var isOwnAi = !isMe && !isHandoff;   // 이 칸 AI 본인의 답만 왼쪽
    var isRight = !isOwnAi;              // 사용자 메시지·다른 칸 전달 말풍선은 모두 오른쪽
    var c = COL_BY_ID[col];
    var local = m.localState || '';
    var cls = 'msg ' + (isRight ? 'right' : 'left') + ' ' + (isMe ? 'me' : 'ai') + (isHandoff ? ' handoff' : '') + (m.auto ? ' is-auto' : '') + (local ? ' is-' + local : '');
    var html = '';
    html += '<article class="' + cls + '" data-id="' + esc(m.id) + '" data-col="' + esc(col) + '" data-kind="' + esc(m.kind) + '">';
    html += '<div class="msg-row">';
    if (!isRight) html += avatarHtml(col);
    html += '<div class="msg-main">';
    html += '<div class="msg-head">';
    html += '<span class="msg-who">' + (isMe ? '김현율' : esc(m.author || c.name)) + '</span>';
    if (isMe) html += '<span class="badge-subj">지시 주체</span>';
    if (m.auto) html += '<span class="badge-auto">자동</span>';
    html += '<time class="msg-time">' + esc(fmtTime(m.ts)) + '</time>';
    if (isMe && !local) html += '<span class="read-mark" data-ts="' + Number(m.ts || 0) + '"></span>';
    if (local === 'sending') html += '<span class="local-state sending">전송 중…</span>';
    if (local === 'failed') html += '<span class="local-state failed">전송 실패</span>';
    html += '</div>';

    html += '<div class="bubble">';
    if (isHandoff) {
      var hl = m.handoffType === 'review' ? '검수 요청' : (m.handoffType === 'continue' ? '이어서 작업' : (m.handoffType || '전달'));
      var fromName = COL_NAME[m.handoffFrom] || '';
      html += '<div class="handoff-eyebrow"><span class="ho-subj">지시 주체 · 김현율</span>' +
        (fromName ? '<span class="ho-arrow">' + esc(fromName) + ' → ' + esc(c.name) + '</span>' : '') +
        '<span class="ho-kind">' + esc(hl) + '</span></div>';
    }
    var qt = quoteInfo(m, col);
    if (qt) {
      html += '<div class="bubble-quote"><b>' + esc(qt.who) + '</b><span class="q-text">' + esc(qt.text) + '</span></div>';
    }
    if (text) {
      html += '<div class="msg-text' + (isLong && !expanded ? ' clamped' : '') + '">' + renderRich(text, q) + '</div>';
    }
    var isImg = m.hasImage && m.mediaId;
    if (isImg) {
      var mid = esc(m.mediaId);
      if (S.mediaCache[m.mediaId]) {
        html += '<div class="msg-img"><img class="thumb" src="' + S.mediaCache[m.mediaId].url + '" data-media="' + mid + '" alt="첨부 이미지"></div>';
      } else {
        html += '<div class="msg-img"><div class="img-loading" data-media="' + mid + '">이미지 불러오는 중…</div></div>';
      }
    } else if (m.localState && m.localAttach && m.localAttach.kind === 'image') {
      html += '<div class="msg-img"><img class="thumb" src="' + m.localAttach.dataUrl + '" data-local="' + esc(m.id) + '" alt="첨부 이미지"></div>';
    } else if ((m.hasAttachment && m.mediaId && !isImg) || (m.localAttach && m.localAttach.kind === 'file')) {
      var fid = m.mediaId || '';
      var fname = m.mediaName || (m.localAttach ? m.localAttach.name : '') || '파일';
      var fsize = Number(m.mediaSize) || (m.localAttach ? m.localAttach.size : 0) || 0;
      html += '<button type="button" class="msg-file" data-file="' + esc(fid) + '">' +
        '<span class="file-ico">' + ICON.file + '</span>' +
        '<span class="file-info"><b>' + esc(fname) + '</b><small>' + esc(fmtBytes(fsize)) +
        (m.mediaMime ? ' · ' + esc(String(m.mediaMime).split('/').pop()) : '') + '</small></span>' +
        (fid ? '<span class="file-dl">받기</span>' : '') + '</button>';
    }
    html += '</div>';

    if (isLong) {
      html += '<button class="fold-btn" type="button" data-fold="' + esc(m.id) + '">' +
        (expanded ? '접기 ▴' : '전체 보기 ▾ (' + text.length.toLocaleString() + '자)') + '</button>';
    }
    if (local === 'failed') {
      html += '<div class="retry-row"><button class="retry" type="button" data-retry="' + esc(m.clientMsgId) + '">재시도</button>' +
        '<button class="cancel" type="button" data-cancel="' + esc(m.clientMsgId) + '">취소</button></div>';
    }
    if (!local) {
      html += '<div class="msg-quick">';
      html += '<button type="button" data-act="reply">답장</button>';
      html += '<button type="button" data-act="copy">복사</button>';
      if (isOwnAi) html += '<button type="button" data-act="handoff">전달</button>';
      html += '<button type="button" data-act="pin"' + (m.pinned ? ' class="on"' : '') + '>' + (m.pinned ? '고정 해제' : '고정') + '</button>';
      html += '</div>';
    }
    html += '</div></div></article>';
    return html;
  }

  function renderMessages(col) {
    var el = byId('msgs-' + col);
    var all = displayList(col);
    var q = S.search.trim();
    var ql = q.toLowerCase();
    var list = all;
    if (q) {
      list = all.filter(function (m) {
        return String(m.text || '').toLowerCase().indexOf(ql) >= 0 ||
          String(m.author || '').toLowerCase().indexOf(ql) >= 0 ||
          String(m.mediaName || '').toLowerCase().indexOf(ql) >= 0;
      });
    }
    var nearBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 120;
    var prevTop = el.scrollTop;
    var prevCount = Number(el.getAttribute('data-count') || 0);

    var out = [];
    if (q) out.push('<div class="search-note">‘' + esc(q) + '’ 검색 결과 ' + list.length + '건</div>');
    if (!list.length) {
      out.push('<div class="empty">' + (q ? '검색 결과가 없습니다.' : '아직 대화가 없습니다.<br>아래에 메시지를 보내 보세요.') + '</div>');
    } else {
      list.forEach(function (m) { out.push(msgHtml(m, col, q)); });
    }
    el.innerHTML = out.join('');
    el.setAttribute('data-count', String(all.length));

    $all('[data-media]', el).forEach(function (node) {
      var id = node.getAttribute('data-media');
      if (!id) return;
      if (S.mediaCache[id]) {
        if (node.tagName === 'IMG') { node.src = S.mediaCache[id].url; node.classList.remove('loading'); }
        else {
          var img = document.createElement('img');
          img.src = S.mediaCache[id].url; img.alt = '첨부 이미지'; img.className = 'thumb';
          img.setAttribute('data-media', id);
          node.parentNode.replaceChild(img, node);
        }
      } else if (node.tagName === 'IMG') {
        loadImage(id);
      } else {
        loadImage(id);
      }
    });

    if (S.forceScroll[col] || nearBottom) {
      el.scrollTop = el.scrollHeight;
      S.forceScroll[col] = false;
      S.newBadge[col] = false;
    } else {
      el.scrollTop = prevTop;
      if (all.length > prevCount && prevCount > 0) S.newBadge[col] = true;
    }
    updateNewJump(col);
    updateReadMarks(col);
  }

  function updateNewJump(col) {
    var b = byId('newjump-' + col);
    if (b) b.hidden = !S.newBadge[col];
  }

  function ensureMedia(mediaId) {
    if (S.mediaCache[mediaId]) return Promise.resolve(S.mediaCache[mediaId]);
    if (S.mediaPromise[mediaId]) return S.mediaPromise[mediaId];
    S.mediaPromise[mediaId] = apiPost({ action: 'board_img', id: mediaId }).then(function (data) {
      if (!data || !data.data) throw new Error('첨부 응답 오류');
      var info = {
        url: 'data:' + (data.mime || 'application/octet-stream') + ';base64,' + data.data,
        mime: data.mime || '', name: data.name || '', size: Number(data.size) || 0
      };
      S.mediaCache[mediaId] = info;
      return info;
    }, function (err) { delete S.mediaPromise[mediaId]; throw err; });
    return S.mediaPromise[mediaId];
  }

  function loadImage(mediaId) {
    if (S.imgLoading[mediaId]) return;
    S.imgLoading[mediaId] = true;
    ensureMedia(mediaId).then(function (info) {
      $all('[data-media="' + mediaId + '"]').forEach(function (node) {
        if (node.tagName === 'IMG') { node.src = info.url; }
        else {
          var img = document.createElement('img');
          img.src = info.url; img.alt = '첨부 이미지'; img.className = 'thumb';
          img.setAttribute('data-media', mediaId);
          node.parentNode.replaceChild(img, node);
        }
      });
    }, function () {
      $all('.img-loading[data-media="' + mediaId + '"]').forEach(function (node) { node.textContent = '이미지를 불러오지 못했어요'; });
    }).then(function () { S.imgLoading[mediaId] = false; }, function () { S.imgLoading[mediaId] = false; });
  }

  function updateReadMarks(col) {
    var c = S.columns[col];
    var lastSeen = Number(c.lastSeenAt || c.lastCheck || 0);
    var lastAi = 0;
    (c.messages || []).forEach(function (m) { if (m.kind === 'ai' && Number(m.ts) > lastAi) lastAi = Number(m.ts); });
    $all('#msgs-' + col + ' .read-mark[data-ts]').forEach(function (el) {
      var ts = Number(el.getAttribute('data-ts')) || 0;
      var ok = (lastSeen >= ts) || (lastAi >= ts);
      el.className = 'read-mark ' + (ok ? 'seen' : 'unseen');
      el.textContent = ok ? '확인' : '미확인';
      el.title = ok ? 'AI가 확인했어요' : '아직 AI가 확인하지 않았어요';
    });
  }

  /* ---------------------------------------------------------------- 렌더링: 헤더 상태 배지 */
  function statusBadge(col) {
    var c = S.columns[col];
    var lastSeen = Number(c.lastSeenAt || c.lastCheck || 0);
    var lastAi = 0, lastMe = 0;
    (c.messages || []).forEach(function (m) {
      if (m.kind === 'ai') { if (Number(m.ts) > lastAi) lastAi = Number(m.ts); }
      else { if (Number(m.ts) > lastMe) lastMe = Number(m.ts); }
    });
    (S.outbox[col] || []).forEach(function (it) { if (it.kind === 'me' && Number(it.ts) > lastMe) lastMe = Number(it.ts); });
    var answered = lastAi > 0 && lastAi >= lastMe;
    var seenAfter = lastMe > 0 && lastSeen >= lastMe;
    if (lastMe === 0) {
      if (lastSeen) return { cls: 'seen', label: '확인', ago: agoShort(lastSeen) };
      return { cls: 'unseen', label: '미확인', ago: '확인 기록 없음' };
    }
    if (answered || seenAfter) {
      var t = Math.max(lastSeen, answered ? lastAi : 0);
      return { cls: 'seen', label: '확인', ago: agoShort(t) };
    }
    return { cls: 'unseen', label: '미확인', ago: lastSeen ? (agoShort(lastSeen) + ' 확인') : '확인 기록 없음' };
  }

  function renderStatus(col) {
    var c = S.columns[col];
    var b = statusBadge(col);
    var el = byId('status-' + col);
    if (!el) return;
    el.className = 'col-badge ' + b.cls;
    el.innerHTML = '<i class="dot"></i><b>' + b.label + '</b><span class="ago">' + esc(b.ago) + '</span>';
    var parts = [];
    parts.push('상태: ' + (c.status || '기록 없음'));
    if (c.pendingCount > 0) parts.push('새 질문 ' + c.pendingCount + '건 대기');
    parts.push('마지막 확인: ' + (c.lastSeenAt ? agoText(c.lastSeenAt) : '기록 없음'));
    el.title = parts.join(' · ');
  }

  function renderPinbar(col) {
    var el = byId('pinbar-' + col);
    var pinned = (S.columns[col].messages || []).filter(function (m) { return m.pinned; });
    if (!pinned.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    var html = '';
    pinned.forEach(function (m) {
      html += '<span class="pin-chip" data-pinjump="' + esc(m.id) + '" data-col="' + esc(col) + '">' +
        '<span class="pin-label">고정</span>' +
        '<span class="pin-txt">' + esc(shortText(m.text || ('[' + (m.mediaName || '첨부') + ']'), 42)) + '</span>' +
        '<button class="pin-x" type="button" data-unpin="' + esc(m.id) + '" data-col="' + esc(col) + '" aria-label="고정 해제">✕</button></span>';
    });
    el.innerHTML = html;
  }

  function updateDots() {
    $all('.tab-dot[data-dot]').forEach(function (dot) {
      dot.hidden = !S.unread[dot.dataset.dot];
    });
  }

  function updateNotifyBtn() {
    var b = byId('btnNotify');
    b.classList.toggle('on', S.notifyOn);
    b.setAttribute('aria-pressed', S.notifyOn ? 'true' : 'false');
    b.title = S.notifyOn ? '새 답 알림 켜짐 (끄려면 누르기)' : '새 답 알림 켜기';
  }

  /* ---------------------------------------------------------------- 렌더링: 팀 스튜디오 (3D 스테이지 · 자동 분담) */
  function studioSig() {
    var s = COLS.map(function (c) {
      var x = S.columns[c.id];
      var lastAi = 0, lastLen = 0, ho = '';
      (x.messages || []).forEach(function (m) {
        if (m.kind === 'ai' && Number(m.ts) >= lastAi) { lastAi = Number(m.ts); lastLen = (m.text || '').length; }
        if (m.handoffFrom) ho += m.id + ':' + m.handoffFrom + ':' + (m.handoffType || '') + ';';
      });
      return [x.lastSeenAt, x.lastCheck, x.status, x.workLine || '', x.pendingCount, (x.messages || []).length, lastAi, lastLen, S.unread[c.id] ? 1 : 0, S.selected[c.id] ? 1 : 0, ho].join(',');
    });
    var t = (S.tasks || []).map(function (x) {
      return [x.id, x.status, x.updatedAt, x.reassignCount || 0, (x.parts || []).map(function (p) { return p.agent + ':' + p.status + ':' + p.updatedAt; }).join('.')].join(',');
    }).join('|');
    return s.join('||') + '##' + t;
  }

  function activeTasks() {
    return (S.tasks || []).filter(function (t) { return t.status !== 'done'; });
  }
  function focusTasks() {
    var a = activeTasks();
    if (a.length) return a;
    var all = S.tasks || [];
    return all.length ? [all[all.length - 1]] : [];
  }
  function agentParts(col) {
    var out = [];
    focusTasks().forEach(function (t) {
      (t.parts || []).forEach(function (p) { if (p.agent === col) out.push({ task: t, part: p }); });
    });
    return out;
  }
  function agentProgress(col) {
    var ps = agentParts(col);
    if (!ps.length) return { done: 0, total: 0, pct: 0 };
    var done = ps.filter(function (x) { return x.part.status === 'done'; }).length;
    return { done: done, total: ps.length, pct: Math.round(done / ps.length * 100) };
  }
  function agentIsWorking(col) {
    var x = S.columns[col];
    if (/작성|작업|진행|분석/.test(String(x.status || ''))) return true;
    var ps = agentParts(col);
    return ps.some(function (x) { return x.part.status === 'claimed' || x.part.status === 'in_progress'; });
  }
  function agentPartState(col) {
    var ps = agentParts(col).map(function (x) { return x.part; });
    if (!ps.length) return 'idle';
    if (ps.some(function (p) { return p.status === 'blocked'; })) return 'blocked';
    if (ps.some(function (p) { return p.status === 'claimed' || p.status === 'in_progress'; })) return 'working';
    if (ps.every(function (p) { return p.status === 'done'; })) return 'done';
    return 'idle';
  }
  function overallProgress() {
    var ts = focusTasks(), total = 0, done = 0;
    ts.forEach(function (t) {
      total += (t.counts && typeof t.counts.total === 'number') ? t.counts.total : (t.parts || []).length;
      done += (t.counts && typeof t.counts.done === 'number') ? t.counts.done : (t.parts || []).filter(function (p) { return p.status === 'done'; }).length;
    });
    return { done: done, total: total, pct: total ? Math.round(done / total * 100) : 0 };
  }
  function checkTimeText(ts) {
    if (!ts) return '확인 기록 없음';
    var diff = Date.now() - Number(ts);
    if (diff < 0) diff = 0;
    if (diff < 60000) return '방금 확인';
    return agoText(ts);
  }
  function stripHandoffHead(text) {
    var s = String(text || '');
    s = s.replace(/^\[[^\]]+\][^\n]*\n?/, '');
    s = s.replace(/^지시 주체\s*[:·][^\n]*\n?/m, '');
    return s.replace(/\s+/g, ' ').trim();
  }
  function recentDelivery(col) {
    var best = null, bestTs = 0;
    COLS.forEach(function (c) {
      (S.columns[c.id].messages || []).forEach(function (m) {
        if (m.handoffFrom === col && Number(m.ts) >= bestTs) { best = m; bestTs = Number(m.ts); }
      });
    });
    if (best) {
      var target = best.col || '';
      return { arrow: '→ ' + (COL_NAME[target] || '') + ' 전달', text: shortText(stripHandoffHead(best.text), 20) };
    }
    var latestMe = null, lt = 0;
    (S.columns[col].messages || []).forEach(function (m) {
      if (m.kind === 'me' && !m.handoffFrom && Number(m.ts) >= lt) { latestMe = m; lt = Number(m.ts); }
    });
    if (latestMe) return { arrow: '지시', text: shortText(latestMe.text, 20) };
    return null;
  }
  function currentWorkLine(col) {
    var ts = activeTasks();
    for (var i = ts.length - 1; i >= 0; i--) {
      var parts = (ts[i].parts || []).filter(function (p) { return p.agent === col; });
      var cur = parts.filter(function (p) { return p.status === 'blocked' || p.status === 'in_progress' || p.status === 'claimed'; })[0];
      if (cur) return (cur.label || '') + (cur.note ? ' · ' + cur.note : '');
      var open = parts.filter(function (p) { return p.status === 'open'; })[0];
      if (open) return '분담 대기 · ' + (open.label || '');
    }
    var x = S.columns[col];
    var st = String(x.status || '');
    if (st && st !== '대기' && st !== '감시 중' && x.workLine) return x.workLine;
    return '아직 분담된 작업이 없어요';
  }
  function taskStatusLabel(st) {
    if (st === 'done') return '완료';
    if (st === 'blocked') return '막힘 · 재배정 필요';
    if (st === 'in_progress') return '작업 중';
    return '자동 분담 · 분담 대기 중';
  }

  function renderStudioZones() {
    var el = byId('studioZones');
    if (!el) return;
    var html = '';
    STUDIO_ORDER.forEach(function (id) {
      var c = COL_BY_ID[id];
      var working = agentIsWorking(id);
      html += '<button class="zone-chip' + (working ? ' working' : '') + '" type="button" data-zone="' + id + '" role="tab" aria-selected="false">' +
        '<span class="zone-num">' + AGENT_STUDIO[id].num + '</span>' +
        '<span class="zone-dot"></span>' +
        '<span class="zone-name">' + esc(c.name) + '</span>' +
        '<span class="zone-state">' + (working ? '작업 중' : '대기') + '</span>' +
        '</button>';
    });
    el.innerHTML = html;
  }

  function renderStudioCards() {
    var html = '';
    STUDIO_ORDER.forEach(function (id) {
      var c = COL_BY_ID[id];
      var st = AGENT_STUDIO[id];
      var x = S.columns[id];
      var working = agentIsWorking(id);
      var prog = agentProgress(id);
      var deliv = recentDelivery(id);
      var lastSeen = Number(x.lastSeenAt || x.lastCheck || 0);
      var workLine = currentWorkLine(id);
      html += '<article class="scard' + (working ? ' working' : '') + (S.selected[id] ? ' selected' : '') + '" data-col="' + id + '">';
      html += '<div class="scard-tint">';
      html += '<div class="scard-top">';
      html += '<span class="scard-num">' + st.num + '</span>';
      html += '<label class="scard-check"><input type="checkbox" class="studio-check" data-col="' + id + '"' + (S.selected[id] ? ' checked' : '') + ' aria-label="' + esc(c.name) + ' 선택"></label>';
      html += '<span class="scard-state' + (working ? ' working' : '') + '"><i class="state-dot"></i>' + (working ? '작업 중' : '대기') + '</span>';
      html += '</div>';
      html += '<div class="scard-figure"><img src="' + st.img + '" alt="' + esc(c.name) + ' 3D 클레이 캐릭터" width="400" height="400" loading="lazy" draggable="false"></div>';
      html += '<div class="scard-ident"><h3>' + esc(c.name) + (S.unread[id] ? ' <span class="scard-unread">새 답</span>' : '') + '</h3><span class="scard-role">' + esc(st.role) + '</span></div>';
      html += '</div>';
      html += '<div class="scard-meta">';
      html += '<span class="scard-chip time">' + esc(checkTimeText(lastSeen)) + '</span>';
      if (deliv) html += '<span class="scard-chip deliv">' + esc(deliv.arrow + ' · ' + deliv.text) + '</span>';
      html += '</div>';
      html += '<div class="scard-work' + (working ? '' : ' idle') + '"><span class="work-k">' + (working ? '작업' : '대기') + '</span><span class="work-t">' + esc(workLine) + '</span></div>';
      html += '<div class="scard-prog"><div class="bar"><i style="width:' + prog.pct + '%"></i></div><b>' + prog.pct + '%</b></div>';
      html += '<div class="scard-foot"><button class="ghost-btn" type="button" data-open-col="' + id + '">보드 열기</button>' +
        '<button class="ghost-btn acc" type="button" data-send-col="' + id + '">지시하기</button></div>';
      html += '</article>';
    });
    byId('studioCards').innerHTML = html;
  }

  function renderStudioProgressLine() {
    var el = byId('studioProgressLine');
    if (!el) return;
    var op = overallProgress();
    var ts = focusTasks();
    var latest = ts.length ? ts[ts.length - 1] : null;
    var note = latest ? ('최근 지시 · ' + latest.text) : '아직 지시가 없어요 — 한 줄 지시를 내려 보세요';
    el.innerHTML = '<span class="pl-k">무대 진행</span>' +
      '<span class="pl-stat">완료 <b>' + op.done + '</b> / ' + op.total + ' · <b>' + op.pct + '%</b></span>' +
      '<div class="pl-bar"><i style="width:' + op.pct + '%"></i></div>' +
      '<span class="pl-note">' + esc(note) + '</span>';
  }

  function renderStudioDispatch() {
    var at = activeTasks();
    var latest = at.length ? at[at.length - 1] : (S.tasks && S.tasks.length ? S.tasks[S.tasks.length - 1] : null);
    var stEl = byId('dispatchState');
    var st = latest ? latest.status : 'auto';
    if (stEl) {
      stEl.className = 'dispatch-state' + (st === 'in_progress' ? ' live' : (st === 'done' ? ' done' : (st === 'blocked' ? ' blocked' : '')));
      stEl.textContent = latest ? (latest.statusLabel || taskStatusLabel(st)) : '자동 분담 · 분담 대기 중';
    }
    var op = overallProgress();
    var ptx = byId('dispatchProgressText');
    if (ptx) ptx.textContent = '완료 ' + op.done + ' / ' + op.total;
    var ppct = byId('dispatchProgressPct');
    if (ppct) ppct.textContent = op.pct + '%';
    var pbar = byId('dispatchProgressBar');
    if (pbar) pbar.style.width = op.pct + '%';
    var chips = byId('dispatchAgentChips');
    if (chips) {
      var html = '';
      STUDIO_ORDER.forEach(function (id) {
        var ps = agentPartState(id);
        var label = ps === 'working' ? '작업 중' : ps === 'done' ? '완료' : ps === 'blocked' ? '막힘' : '대기';
        html += '<span class="agent-chip" data-col="' + id + '" data-state="' + ps + '"><i class="ac-dot"></i>' + AGENT_STUDIO[id].num + ' ' + esc(COL_NAME[id]) + ' · ' + label + '</span>';
      });
      chips.innerHTML = html;
    }
  }

  function partButtons(t, p) {
    if (t.status === 'done' && p.status === 'done') return '';
    var base = ' data-task="' + esc(t.id) + '" data-part="' + esc(p.id) + '"';
    var html = '';
    if (p.status === 'open') {
      html += '<button type="button" class="go" data-tact="claim" data-agent="' + esc(p.agent) + '"' + base + '>선점</button>';
    } else if (p.status === 'claimed') {
      html += '<button type="button" class="go" data-tact="in_progress"' + base + '>진행</button>';
      html += '<button type="button" class="ok" data-tact="done"' + base + '>완료</button>';
      html += '<button type="button" class="warn" data-tact="blocked"' + base + '>막힘</button>';
    } else if (p.status === 'in_progress') {
      html += '<button type="button" class="ok" data-tact="done"' + base + '>완료</button>';
      html += '<button type="button" class="warn" data-tact="blocked"' + base + '>막힘</button>';
    } else if (p.status === 'blocked') {
      STUDIO_ORDER.forEach(function (a) {
        if (a === p.agent) return;
        html += '<button type="button" class="re" data-tact="reassign" data-to="' + a + '"' + base + '>재배정 → ' + AGENT_STUDIO[a].num + ' ' + esc(COL_NAME[a]) + '</button>';
      });
    } else if (p.status === 'done') {
      html += '<button type="button" data-tact="open"' + base + '>되돌리기</button>';
    }
    return html;
  }

  function renderStudioTasks() {
    var el = byId('studioTasks');
    if (!el) return;
    var list = (S.tasks || []).slice().sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
    if (!list.length) {
      el.innerHTML = '<div class="task-card"><div class="tm-empty">아직 분담된 작업이 없어요. 위에서 한 줄 지시를 내리면 코디네이터가 파트를 나누고 각 AI가 선점(claim)합니다.</div></div>';
      return;
    }
    var html = '';
    list.slice(0, 6).forEach(function (t) {
      var st = t.status || 'auto';
      html += '<div class="task-card" data-task="' + esc(t.id) + '">';
      html += '<div class="task-head"><span class="task-pill ' + esc(st) + '">' + esc(t.statusLabel || taskStatusLabel(st)) + '</span>' +
        '<span class="task-text">' + esc(t.text) + '</span>' +
        '<span class="task-time">코디네이터 ' + esc(COL_NAME[t.coordinator] || '') + ' · ' + esc(agoShort(t.ts)) + '</span></div>';
      html += '<div class="task-parts">';
      (t.parts || []).forEach(function (p) {
        html += '<div class="tpart" data-part="' + esc(p.id) + '" data-agent="' + esc(p.agent) + '" data-status="' + esc(p.status) + '">';
        html += '<span class="tpart-who">' + (AGENT_STUDIO[p.agent] ? AGENT_STUDIO[p.agent].num : '') + ' ' + esc(p.agentName || COL_NAME[p.agent] || p.agent) + '</span>';
        html += '<span class="tpart-name">' + esc(p.label || '') + '</span>';
        html += '<span class="tpart-st">' + esc(PART_STATUS_LABEL[p.status] || p.status) + '</span>';
        html += '<div class="tpart-btns">' + partButtons(t, p) + '</div>';
        if (p.note) html += '<div class="tpart-note">' + esc(p.note) + '</div>';
        html += '</div>';
      });
      html += '</div></div>';
    });
    el.innerHTML = html;
  }

  function renderStudio(force) {
    if (S.view !== 'studio') { S.studioSig = null; return; }
    var sig = studioSig();
    if (!force && S.studioSig === sig) { updateBulkUI(); return; }
    S.studioSig = sig;
    renderStudioZones();
    renderStudioCards();
    renderStudioProgressLine();
    renderStudioDispatch();
    renderStudioTasks();
    updateBulkUI();
  }

  function renderTaskModal() {
    var el = byId('taskModalList');
    if (!el) return;
    var list = (S.tasks || []).slice().sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
    if (!list.length) { el.innerHTML = '<div class="tm-empty">작업이 없어요.</div>'; return; }
    el.innerHTML = list.map(function (t) {
      return '<div class="tm-item" data-task="' + esc(t.id) + '"><span class="tm-st">' + esc(t.statusLabel || taskStatusLabel(t.status)) + '</span>' +
        '<span class="tm-text">' + esc(t.text) + '</span>' +
        '<button class="tm-del" type="button" data-tmdel="' + esc(t.id) + '">삭제</button></div>';
    }).join('');
  }
  function openTaskModal() {
    renderTaskModal();
    byId('taskModal').hidden = false;
  }
  function closeTaskModal() { byId('taskModal').hidden = true; }

  function sendDispatch() {
    var input = byId('dispatchInput');
    var text = input.value.trim();
    if (!text) { toast('한 줄 지시를 입력하세요'); try { input.focus(); } catch (e) {} return; }
    var coordEl = document.querySelector('input[name="coord"]:checked');
    var coordinator = coordEl ? coordEl.value : 'muse';
    if (coordinator !== 'muse' && coordinator !== 'pickle') coordinator = 'muse';
    var btn = byId('btnDispatch');
    if (btn) btn.disabled = true;
    apiPost({ action: 'board_task_create', text: text, coordinator: coordinator }).then(function () {
      input.value = '';
      if (btn) btn.disabled = false;
      toast('자동 분담을 시작했어요 — ' + COL_NAME[coordinator] + ' 코디네이터 · 각 AI가 파트를 선점합니다');
      S.studioSig = null;
      return refresh(false);
    }, function (err) {
      if (btn) btn.disabled = false;
      toast('지시 실패: ' + (err && err.message ? err.message : '오류'));
    });
  }

  function taskAction(act, taskId, partId, extra) {
    extra = extra || {};
    var payload = { action: 'board_task_' + act, taskId: taskId, partId: partId };
    Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
    return apiPost(payload).then(function () {
      S.studioSig = null;
      return refresh(false);
    }, function (err) {
      toast('작업 처리 실패: ' + (err && err.message ? err.message : '오류'));
    });
  }

  /* ---------------------------------------------------------------- 선택 / 하단 멀티 전송 바 */
  function selectedCols() {
    return COLS.filter(function (c) { return S.selected[c.id]; }).map(function (c) { return c.id; });
  }
  function updateBulkUI() {
    var cols = selectedCols();
    var n = cols.length;
    $all('.chk-col').forEach(function (cb) { cb.checked = !!S.selected[cb.dataset.col]; });
    var all = byId('chk-all');
    all.checked = n === COLS.length;
    all.indeterminate = n > 0 && n < COLS.length;
    $all('.studio-check').forEach(function (cb) {
      cb.checked = !!S.selected[cb.dataset.col];
      var card = cb.closest('.scard');
      if (card) card.classList.toggle('selected', !!S.selected[cb.dataset.col]);
    });
    var btn = byId('btnBulk');
    btn.textContent = '고른 칸에 보내기 (' + n + ')';
    btn.disabled = n === 0;
    byId('studioSelCount').textContent = n + '곳 선택됨';
  }
  function setSelected(col, on) {
    if (!COL_NAME[col]) return;
    S.selected[col] = !!on;
    S.studioSig = null;
    updateBulkUI();
    if (S.view === 'studio') renderStudio(false);
  }

  function updateBulkAttachUI() {
    var el = byId('bulkAttachName');
    if (S.bulkAttach) {
      el.hidden = false;
      el.textContent = '첨부 · ' + S.bulkAttach.name + ' (' + fmtBytes(S.bulkAttach.size) + ')';
      el.title = '눌러서 첨부 취소';
    } else {
      el.hidden = true; el.textContent = ''; el.title = '';
    }
  }

  function sendBulk() {
    var input = byId('bulkInput');
    var text = input.value.trim();
    var cols = selectedCols();
    if (!cols.length) { toast('보낼 칸을 먼저 고르세요'); return; }
    if (!text && !S.bulkAttach) { toast('보낼 내용을 입력하세요'); try { input.focus(); } catch (e) {} return; }
    var names = cols.map(function (c) { return COL_NAME[c]; }).join(' · ');
    var attach = S.bulkAttach;
    cols.forEach(function (col) {
      queueSend(col, { kind: 'me', text: text, attach: attach });
    });
    input.value = '';
    S.bulkAttach = null;
    updateBulkAttachUI();
    toast(names + '에 보냈어요');
    try { input.focus(); } catch (e) {}
  }

  /* ---------------------------------------------------------------- 보내기 (낙관적 UI + clientMsgId + 재시도) */
  function newClientId(col) {
    return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) + '-' + col.charAt(0);
  }

  function queueSend(col, opts) {
    opts = opts || {};
    var cid = opts.clientMsgId || newClientId(col);
    var item = {
      clientMsgId: cid, col: col, kind: opts.kind === 'ai' ? 'ai' : 'me', text: String(opts.text || ''),
      ts: Date.now(), replyTo: opts.replyTo || '', attach: opts.attach || null, state: 'sending',
      handoffFrom: opts.handoffFrom || '', handoffType: opts.handoffType || '', handoffRef: opts.handoffRef || ''
    };
    S.outbox[col].push(item);
    S.forceScroll[col] = true;
    S.newBadge[col] = false;
    S.unread[col] = false;
    markSeen(col);
    S.sigs[col] = null;
    renderMessages(col);
    updateNewJump(col);
    renderStatus(col);
    updateDots();
    renderStudio(false);
    sendOutboxItem(item);
    return item;
  }

  function sendOutboxItem(item) {
    var col = item.col;
    item.state = 'sending';
    var payload = {
      action: 'board_send', col: col, kind: item.kind, text: item.text, clientMsgId: item.clientMsgId
    };
    if (item.replyTo) payload.replyTo = item.replyTo;
    if (item.handoffFrom) payload.handoffFrom = item.handoffFrom;
    if (item.handoffType) payload.handoffType = item.handoffType;
    if (item.handoffRef) payload.handoffRef = item.handoffRef;
    if (item.attach) {
      if (item.attach.kind === 'image') payload.image = item.attach.dataUrl;
      else { payload.attachment = item.attach.dataUrl; payload.fileName = item.attach.name; }
    }
    apiPost(payload).then(function () {
      removeOutbox(col, item.clientMsgId);
      S.forceScroll[col] = true;
      S.sigs[col] = null;
      renderMessages(col);
      renderStatus(col);
      return refresh(false);
    }, function (err) {
      item.state = 'failed';
      item.error = (err && err.message) ? err.message : '전송 실패';
      S.sigs[col] = null;
      renderMessages(col);
      renderStudio(false);
      toast('전송 실패: ' + item.error);
    });
  }

  function removeOutbox(col, cid) {
    S.outbox[col] = (S.outbox[col] || []).filter(function (it) { return it.clientMsgId !== cid; });
  }
  function findOutbox(col, cid) {
    var arr = S.outbox[col] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].clientMsgId === cid) return arr[i];
    return null;
  }
  function retryOutbox(col, cid) {
    var it = findOutbox(col, cid);
    if (!it) return;
    it.state = 'sending';
    S.forceScroll[col] = true;
    S.sigs[col] = null;
    renderMessages(col);
    sendOutboxItem(it);
  }

  /* ---------------------------------------------------------------- 입력창 */
  function colEl(col) { return $('.col[data-col="' + col + '"]'); }
  function composerEl(col) { return colEl(col).querySelector('.composer'); }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    var h = Math.min(ta.scrollHeight, 120);
    ta.style.height = Math.max(h, 40) + 'px';
  }

  function updateComposerUI(col) {
    var d = S.drafts[col];
    var comp = composerEl(col);
    $all('.mode-tab', comp).forEach(function (b) { b.classList.toggle('on', b.dataset.kind === d.kind); });
    var pv = comp.querySelector('.attach-preview');
    var img = pv.querySelector('img');
    var fico = pv.querySelector('.file-ico');
    var nameEl = pv.querySelector('.attach-name');
    if (d.attach) {
      pv.hidden = false;
      if (d.attach.kind === 'image') {
        img.hidden = false;
        img.src = d.attach.dataUrl;
        fico.hidden = true;
        nameEl.textContent = (d.attach.name ? d.attach.name + ' · ' : '') + d.attach.width + '×' + d.attach.height + ' · ' + fmtBytes(d.attach.size) + ' · ' + (d.attach.mime === 'image/webp' ? 'WebP' : 'JPEG');
      } else {
        img.hidden = true; img.removeAttribute('src');
        fico.hidden = false;
        nameEl.textContent = d.attach.name + ' · ' + fmtBytes(d.attach.size);
      }
    } else {
      pv.hidden = true;
      img.hidden = false; img.removeAttribute('src');
      fico.hidden = true;
      nameEl.textContent = '';
    }
  }

  function updateReplyBar(col) {
    var bar = composerEl(col).querySelector('.reply-bar');
    var r = S.reply[col];
    if (!r) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.querySelector('.reply-text').textContent = r.who + ' · ' + r.text;
  }

  function startReply(col, id) {
    var m = findMsg(col, id);
    if (!m) return;
    var who = m.kind === 'ai' ? COL_NAME[col] : '내 말';
    var label = m.text ? shortText(m.text, 60) : ('[' + (m.mediaName || '첨부') + ']');
    S.reply[col] = { id: id, who: who, text: label };
    updateReplyBar(col);
    if (isTabsMode() && S.view !== 'studio' && S.activeCol !== col) setActiveCol(col);
    var ta = composerEl(col).querySelector('.msg-input');
    try { ta.focus(); } catch (e) {}
    toast(who + ' 메시지에 답장을 준비했어요');
  }

  function sendFromComposer(col) {
    var comp = composerEl(col);
    var ta = comp.querySelector('.msg-input');
    var d = S.drafts[col];
    d.text = ta.value;
    var text = d.text.trim();
    if (!text && !d.attach) { toast('메시지를 입력하세요'); try { ta.focus(); } catch (e) {} return; }
    var reply = S.reply[col];
    var opts = { kind: d.kind, text: text, attach: d.attach, replyTo: reply ? reply.id : '' };
    d.text = ''; d.attach = null;
    ta.value = ''; autoGrow(ta);
    S.reply[col] = null;
    updateComposerUI(col);
    updateReplyBar(col);
    queueSend(col, opts);
  }

  /* ---------------------------------------------------------------- 빠른 지시 칩 */
  var CHIP_TEXT = {
    status: '지금까지 진행 현황을 3줄 이내로 요약해 주세요.',
    review: '다른 AI가 낸 답변을 교차 검수해 주세요. 틀린 점·빠진 점만 짚어 주세요.',
    handoff: '이 작업을 이어서 진행할 수 있게 다음 AI에게 넘길 핵심 요약을 정리해 주세요.'
  };
  function applyChip(col, key) {
    var tpl = CHIP_TEXT[key];
    if (!tpl) return;
    var ta = composerEl(col).querySelector('.msg-input');
    var cur = ta.value.trim();
    S.drafts[col].kind = 'me';
    S.drafts[col].text = cur ? (cur + '\n' + tpl) : tpl;
    ta.value = S.drafts[col].text;
    updateComposerUI(col);
    autoGrow(ta);
    try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
    toast('입력창에 채웠어요 — 확인하고 보내세요');
  }

  /* ---------------------------------------------------------------- 이미지·파일 첨부 */
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) { reject(new Error('이미지 파일만 압축할 수 있어요')); return; }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          URL.revokeObjectURL(url);
          var w = img.naturalWidth, h = img.naturalHeight;
          var MAX = 1600;
          if (Math.max(w, h) > MAX) {
            var s = MAX / Math.max(w, h);
            w = Math.max(1, Math.round(w * s));
            h = Math.max(1, Math.round(h * s));
          }
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var type = 'image/webp';
          var q = 0.85;
          var dataUrl = '';
          try { dataUrl = canvas.toDataURL(type, q); } catch (e) { dataUrl = ''; }
          if (!dataUrl || dataUrl.indexOf('data:image/webp') !== 0) {
            type = 'image/jpeg';
            dataUrl = canvas.toDataURL(type, q);
          }
          var tries = 0;
          while (dataUrl.length > 1200000 && tries < 6) {
            tries++;
            q = Math.max(0.38, q - 0.11);
            dataUrl = canvas.toDataURL(type, q);
          }
          if (dataUrl.length > 2200000) { reject(new Error('이미지가 너무 커서 첨부할 수 없어요')); return; }
          var size = Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);
          resolve({ dataUrl: dataUrl, type: type, width: w, height: h, size: size });
        } catch (e) { reject(new Error('이미지 변환 실패')); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없어요')); };
      img.src = url;
    });
  }

  function guessMime(name) {
    var ext = String(name || '').toLowerCase().split('.').pop();
    var map = {
      pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', json: 'application/json',
      zip: 'application/zip', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      hwp: 'application/x-hwp', hwpx: 'application/vnd.hancom.hwpx',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp'
    };
    return map[ext] || 'application/octet-stream';
  }

  var ALLOWED_FILE_MIMES = [
    'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/zip', 'application/x-zip-compressed', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/x-hwp', 'application/haansofthwp', 'application/vnd.hancom.hwpx', 'application/octet-stream',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp'
  ];

  function handlePickedFile(file, cb) {
    if (!file) return;
    var name = file.name || '';
    var type = file.type || guessMime(name);
    if (/^image\//i.test(type) && type !== 'image/svg+xml') {
      compressImage(file).then(function (r) {
        cb({ kind: 'image', dataUrl: r.dataUrl, mime: r.type, name: name || ('image.' + (r.type === 'image/webp' ? 'webp' : 'jpg')), size: r.size, width: r.width, height: r.height });
        toast('이미지를 압축해 첨부했어요 (' + fmtBytes(r.size) + ')');
      }, function (err) {
        toast('이미지 첨부 실패: ' + (err && err.message ? err.message : '오류'));
      });
      return;
    }
    if (type === 'image/svg+xml') { toast('SVG는 첨부할 수 없어요'); return; }
    if (file.size > 2 * 1024 * 1024) { toast('파일은 2MB 이하만 첨부할 수 있어요 (' + fmtBytes(file.size) + ')'); return; }
    if (ALLOWED_FILE_MIMES.indexOf(type) < 0) { toast('지원하지 않는 파일 형식이에요'); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var res = String(fr.result || '');
      var comma = res.indexOf(',');
      if (comma < 0) { toast('파일을 읽지 못했어요'); return; }
      var b64 = res.slice(comma + 1);
      cb({ kind: 'file', dataUrl: 'data:' + type + ';base64,' + b64, mime: type, name: name || 'file', size: file.size });
      toast('파일을 첨부했어요 (' + name + ' · ' + fmtBytes(file.size) + ')');
    };
    fr.onerror = function () { toast('파일을 읽지 못했어요'); };
    fr.readAsDataURL(file);
  }

  function downloadAttachment(mediaId) {
    if (!mediaId) return;
    toast('파일을 불러오는 중…');
    ensureMedia(mediaId).then(function (info) {
      var a = document.createElement('a');
      a.href = info.url;
      a.download = info.name || ('attachment-' + mediaId);
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      toast('파일을 받았어요');
    }, function () { toast('파일을 불러오지 못했어요'); });
  }

  /* ---------------------------------------------------------------- 복사·고정·삭제·핸드오프 */
  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }
  function copyMessage(m) {
    var text = m.text || (m.mediaName ? ('[' + m.mediaName + ']') : '');
    if (!text) { toast('복사할 내용이 없어요'); return; }
    copyText(text).then(function (ok) { toast(ok ? '복사했어요' : '복사에 실패했어요'); });
  }
  function findMsg(col, id) {
    if (String(id || '').indexOf('tmp-') === 0) return null;
    var msgs = S.columns[col].messages || [];
    for (var i = 0; i < msgs.length; i++) if (msgs[i].id === id) return msgs[i];
    return null;
  }
  function togglePin(col, id) {
    var m = findMsg(col, id);
    if (!m) return;
    var want = !m.pinned;
    apiPost({ action: 'board_pin', id: id, pinned: want }).then(function () {
      return refresh(false);
    }).then(function () {
      toast(want ? '상단에 고정했어요' : '고정을 풀었어요');
    }, function (err) {
      toast('고정 실패: ' + (err && err.message ? err.message : '오류'));
    });
  }
  function jumpToMsg(col, id) {
    var msgs = byId('msgs-' + col);
    var node = msgs.querySelector('[data-id="' + id + '"]');
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.add('msg-flash');
    setTimeout(function () { node.classList.remove('msg-flash'); }, 1300);
  }
  function askDelete(col, id) {
    openConfirm('메시지 삭제', '이 메시지를 삭제할까요? 삭제하면 되돌릴 수 없어요.', '삭제', function () {
      apiPost({ action: 'board_delete', id: id }).then(function () {
        S.sigs[col] = null;
        S.studioSig = null;
        return refresh(false);
      }).then(function () {
        toast('메시지를 삭제했어요');
      }, function (err) {
        toast('삭제 실패: ' + (err && err.message ? err.message : '오류'));
      });
    });
  }

  var HANDOFF_LABEL = { review: '검수 요청', 'continue': '이어서 작업' };
  function sendHandoffMulti(srcCol, msgId, targetCols, type) {
    if (!COL_NAME[srcCol] || !Array.isArray(targetCols) || !targetCols.length) return;
    var m = findMsg(srcCol, msgId);
    if (!m) return;
    var label = HANDOFF_LABEL[type] || '검수 요청';
    var srcName = COL_NAME[srcCol];
    var body = String(m.text || '').trim();
    var sent = [];
    targetCols.forEach(function (targetCol) {
      if (!COL_NAME[targetCol] || targetCol === srcCol) return;
      var tgtName = COL_NAME[targetCol];
      var lines = [];
      lines.push('[' + label + '] ' + srcName + ' → ' + tgtName + ' · ' + srcName + ' 답변을 ' + (type === 'review' ? '검수해 주세요.' : '이어서 진행해 주세요.'));
      lines.push('지시 주체: 김현율');
      if (body) { lines.push(''); lines.push(body); }
      if (m.mediaId) {
        lines.push('');
        lines.push('첨부: ' + (m.mediaName || '파일') + ' (mediaId ' + m.mediaId + ')');
      }
      var text = lines.join('\n');
      if (text.length > 30000) text = text.slice(0, 30000);
      queueSend(targetCol, {
        kind: 'me', text: text, replyTo: msgId,
        handoffFrom: srcCol, handoffType: type, handoffRef: msgId
      });
      sent.push(tgtName);
    });
    if (sent.length) toast(sent.join(' · ') + '에 ' + label + '을 보냈어요');
  }

  /* ---------------------------------------------------------------- 핸드오프 팝오버 (여러 칸 체크박스 다중 전달) */
  function positionPop(pop, anchor, gap) {
    var r = (anchor && anchor.getBoundingClientRect) ? anchor.getBoundingClientRect() : { left: 8, right: 8, top: 8, bottom: 8 };
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - pw - 8));
    var top = r.bottom + gap;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - gap);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }
  function updateHoGo() {
    var pop = byId('handoffPop');
    if (!pop || pop.hidden) return;
    var n = $all('input[data-ho-col]:checked', pop).length;
    var btn = pop.querySelector('[data-ho-go]');
    if (btn) { btn.textContent = '전달 (' + n + ')'; btn.disabled = n === 0; }
  }
  function openHandoffPop(col, id, anchor) {
    closeCtx(); closeAttachPop();
    var pop = byId('handoffPop');
    var targets = otherCols(col);
    var html = '<div class="ho-head">' + esc(COL_NAME[col]) + ' 답변을 다른 칸에 전달</div><div class="ho-targets">';
    targets.forEach(function (t) {
      html += '<label class="ho-chk"><input type="checkbox" data-ho-col="' + t.id + '" checked>' + avatarHtml(t.id, 'xs') + '<span>' + esc(t.name) + '</span></label>';
    });
    html += '</div><div class="ho-types">';
    html += '<label class="ho-type"><input type="radio" name="hoType" value="review" checked><span>검수 요청</span></label>';
    html += '<label class="ho-type"><input type="radio" name="hoType" value="continue"><span>이어서 작업</span></label>';
    html += '</div><div class="ho-actions"><button class="ghost-btn" type="button" data-ho-cancel>취소</button><button class="primary" type="button" data-ho-go>전달 (' + targets.length + ')</button></div>';
    pop.innerHTML = html;
    pop.dataset.srcCol = col; pop.dataset.srcId = id;
    pop.hidden = false;
    ctxOpenTs = Date.now();
    positionPop(pop, anchor, 6);
    updateHoGo();
  }
  function closeHandoffPop() { var p = byId('handoffPop'); if (p) { p.hidden = true; p.innerHTML = ''; } }

  /* ---------------------------------------------------------------- 첨부 선택 팝오버 (갤러리 / 파일 분리) */
  function openAttachPop(anchor, target) {
    closeCtx(); closeHandoffPop();
    var pop = byId('attachPop');
    if (!pop) return;
    attachTarget = target;
    pop.hidden = false;
    ctxOpenTs = Date.now();
    var r = anchor.getBoundingClientRect();
    pop.style.left = '8px'; pop.style.top = '8px';
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - pw - 8));
    var top = r.top - ph - 8;
    if (top < 8) top = r.bottom + 8;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, window.innerHeight - ph - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }
  function closeAttachPop() {
    var p = byId('attachPop');
    if (p) p.hidden = true;
    attachTarget = null;
  }
  function chooseAttach(kind) {
    var tgt = attachTarget;
    closeAttachPop();
    if (!tgt) return;
    var input = tgt.type === 'bulk' ? byId('bulkFile') : (composerEl(tgt.col) ? composerEl(tgt.col).querySelector('.file-input') : null);
    if (!input) return;
    if (kind === 'gallery') input.setAttribute('accept', 'image/*,video/*');
    else input.setAttribute('accept', '*/*');
    input.value = '';
    try { input.click(); } catch (e) {}
  }

  /* ---------------------------------------------------------------- 컨텍스트 메뉴 (우클릭·롱프레스 전용) */
  function ctxBtn(act, label, icon, cls) {
    return '<button class="ctx-item' + (cls ? ' ' + cls : '') + '" type="button" data-ctx="' + act + '">' +
      '<span class="ctx-ico">' + icon + '</span><span>' + label + '</span></button>';
  }
  function openCtx(col, id, x, y) {
    var m = findMsg(col, id);
    if (!m) return;
    closeCtx(); closeHandoffPop(); closeAttachPop();
    var menu = byId('ctxMenu');
    var isAi = m.kind === 'ai' && !m.handoffFrom;
    var html = '';
    html += ctxBtn('reply', '답장', ICON.reply);
    html += ctxBtn('copy', '복사', ICON.copy);
    html += ctxBtn('pin', m.pinned ? '고정 해제' : '고정 (핀)', ICON.pin, m.pinned ? 'on' : '');
    if (isAi) {
      html += '<div class="ctx-sep"></div>';
      html += ctxBtn('handoff-all', '다른 칸 전달…', ICON.forward);
    }
    html += '<div class="ctx-sep"></div>';
    html += ctxBtn('delete', '삭제', ICON.trash, 'danger');
    menu.innerHTML = html;
    menu.dataset.col = col; menu.dataset.id = id;
    menu.hidden = false;
    ctxOpenTs = Date.now();
    var mw = menu.offsetWidth, mh = menu.offsetHeight;
    var left = Math.min(Math.max(8, x), Math.max(8, window.innerWidth - mw - 8));
    var top = Math.min(Math.max(8, y), Math.max(8, window.innerHeight - mh - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }
  function closeCtx() { var m = byId('ctxMenu'); if (m) { m.hidden = true; m.innerHTML = ''; } }

  /* ---------------------------------------------------------------- 확인 모달 */
  function openConfirm(title, text, okLabel, fn) {
    byId('confirmTitle').textContent = title;
    byId('confirmText').textContent = text;
    byId('confirmOk').textContent = okLabel || '확인';
    confirmFn = fn;
    byId('confirmModal').hidden = false;
  }
  function closeConfirm() { confirmFn = null; byId('confirmModal').hidden = true; }
  function runConfirm() {
    var fn = confirmFn;
    closeConfirm();
    if (fn) fn();
  }
  function askClear(col) {
    openConfirm(COL_NAME[col] + ' 대화 비우기', COL_NAME[col] + ' 칸의 대화를 모두 비웁니다. 계속할까요?', '비우기', function () {
      apiPost({ action: 'board_clear', col: col }).then(function () {
        S.sigs[col] = null; S.forceScroll[col] = true; S.studioSig = null;
        return refresh(false);
      }).then(function () {
        toast(COL_NAME[col] + ' 대화를 비웠어요');
      }, function (err) {
        toast('비우기 실패: ' + (err && err.message ? err.message : '오류'));
      });
    });
  }

  /* ---------------------------------------------------------------- 라이트박스 */
  function openLightbox(src, mediaId) {
    if (!src) return;
    byId('lightboxImg').src = src;
    var cap = '';
    if (mediaId) {
      var id = mediaId;
      var found = null;
      COLS.forEach(function (c) {
        (S.columns[c.id].messages || []).forEach(function (m) { if (!found && m.mediaId === id) found = m; });
      });
      if (found) cap = [found.mediaName || '', found.mediaSize ? fmtBytes(found.mediaSize) : ''].filter(Boolean).join(' · ');
      else if (S.mediaCache[mediaId]) cap = [S.mediaCache[mediaId].name || '', S.mediaCache[mediaId].size ? fmtBytes(S.mediaCache[mediaId].size) : ''].filter(Boolean).join(' · ');
    }
    byId('lightboxCap').textContent = cap;
    byId('lightbox').hidden = false;
  }
  function closeLightbox() {
    byId('lightbox').hidden = true;
    byId('lightboxImg').removeAttribute('src');
    byId('lightboxCap').textContent = '';
  }

  /* ---------------------------------------------------------------- 제목·파비콘 깜빡임 */
  function setFav(alert) {
    var el = byId('favicon');
    if (el) el.href = alert ? FAV_ALERT : FAV_NORMAL;
  }
  function startBlink() {
    if (blinkTimer) return;
    var on = false;
    blinkTimer = setInterval(function () {
      on = !on;
      document.title = on ? '새 답장 도착!' : BASE_TITLE;
      setFav(on);
    }, 900);
  }
  function stopBlink() {
    if (blinkTimer) { clearInterval(blinkTimer); blinkTimer = null; }
    document.title = BASE_TITLE;
    setFav(false);
  }

  /* ---------------------------------------------------------------- 이벤트 연결 */
  function bindDrop(zone, onFile) {
    var hasFiles = function (e) {
      if (!e.dataTransfer) return false;
      var types = e.dataTransfer.types || [];
      for (var i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
      return false;
    };
    zone.addEventListener('dragenter', function (e) { if (hasFiles(e)) { e.preventDefault(); zone.classList.add('dragging'); } });
    zone.addEventListener('dragover', function (e) { if (hasFiles(e)) { e.preventDefault(); zone.classList.add('dragging'); } });
    zone.addEventListener('dragleave', function (e) {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('dragging');
    });
    zone.addEventListener('drop', function (e) {
      e.preventDefault();
      zone.classList.remove('dragging');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) onFile(files[0]);
    });
  }

  function bindEvents() {
    // 로그인
    byId('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = byId('loginBtn');
      btn.disabled = true; btn.textContent = '확인 중…';
      doLogin(byId('loginKey').value, byId('loginApi').value).then(function () {
        btn.disabled = false; btn.textContent = '입장';
      }, function (err) {
        btn.disabled = false; btn.textContent = '입장';
        var msg = (err && err.message) ? err.message : '로그인에 실패했어요';
        if (/키가 올바르지|인증/.test(msg)) msg = '비밀번호(토큰)가 올바르지 않아요.';
        var el = byId('loginErr'); el.textContent = msg; el.hidden = false;
      });
    });

    byId('btnLogout').addEventListener('click', logout);
    byId('connBadge').addEventListener('click', function () { refresh(true); });

    // 뷰 전환: [중계 보드] [팀 스튜디오] + 레이아웃 [3열 보기] [2줄 보기]
    byId('tabBoard').addEventListener('click', function () { if (S.view === 'studio') setView(S.boardLayout || 'cols'); });
    byId('tabStudio').addEventListener('click', function () { if (S.view !== 'studio') setView('studio'); });
    byId('viewCols').addEventListener('click', function () { setView('cols'); });
    byId('viewGrid').addEventListener('click', function () { setView('grid2'); });

    // 하단 탭바
    $all('.bn-item').forEach(function (b) {
      b.addEventListener('click', function () {
        var nav = b.dataset.nav;
        if (nav === 'studio') setView('studio');
        else goBoardCol(nav);
      });
    });

    // 검색
    var si = byId('searchInput');
    si.addEventListener('input', function () {
      S.search = si.value;
      byId('searchClear').hidden = !si.value;
      S.sigs = {};
      renderAll(true);
    });
    byId('searchClear').addEventListener('click', function () {
      si.value = ''; S.search = ''; byId('searchClear').hidden = true; S.sigs = {}; renderAll(true);
      try { si.focus(); } catch (e) {}
    });
    byId('btnSearchMobile').addEventListener('click', function () {
      document.body.classList.toggle('search-open');
      if (document.body.classList.contains('search-open')) { try { si.focus(); } catch (e) {} }
    });

    // 알림
    byId('btnNotify').addEventListener('click', function () {
      if (S.notifyOn) {
        S.notifyOn = false; try { localStorage.setItem(LS_NOTIFY, '0'); } catch (e) {}
        updateNotifyBtn(); toast('알림을 껐어요');
        return;
      }
      if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요'); return; }
      var enable = function () {
        S.notifyOn = true; try { localStorage.setItem(LS_NOTIFY, '1'); } catch (e) {}
        updateNotifyBtn(); toast('새 답이 오면 알려드릴게요');
      };
      if (Notification.permission === 'granted') { enable(); return; }
      if (Notification.permission === 'denied') { toast('브라우저 알림 권한이 꺼져 있어요 (주소창 자물쇠 → 알림 허용)'); return; }
      try {
        Notification.requestPermission().then(function (perm) {
          if (perm === 'granted') enable(); else toast('알림 권한이 허용되지 않았어요');
        }, function () { toast('알림 권한 요청에 실패했어요'); });
      } catch (e) { toast('알림 권한 요청에 실패했어요'); }
    });

    // 역할 접이식 배너
    $all('.rolebar').forEach(function (rb) {
      var btn = rb.querySelector('.rolebar-toggle');
      var body = rb.querySelector('.rolebar-body');
      btn.addEventListener('click', function () {
        var open = !rb.classList.contains('open');
        rb.classList.toggle('open', open);
        body.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    });

    // 스튜디오 카드 이벤트
    byId('studioCards').addEventListener('change', function (e) {
      var cb = e.target.closest('.studio-check');
      if (cb) setSelected(cb.dataset.col, cb.checked);
    });
    byId('studioCards').addEventListener('click', function (e) {
      var openBtn = e.target.closest('[data-open-col]');
      if (openBtn) { goBoardCol(openBtn.getAttribute('data-open-col')); return; }
      var sendBtn = e.target.closest('[data-send-col]');
      if (sendBtn) {
        var col = sendBtn.getAttribute('data-send-col');
        goBoardCol(col);
        var ta = composerEl(col).querySelector('.msg-input');
        try { ta.focus(); } catch (er) {}
      }
    });

    // 스튜디오 01~03 스테이지 칩 → 해당 대화 칸 이동
    byId('studioZones').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-zone]');
      if (!chip) return;
      goBoardCol(chip.getAttribute('data-zone'));
    });

    // 한 줄 지시 · 자동 분담
    byId('btnDispatch').addEventListener('click', sendDispatch);
    byId('dispatchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendDispatch(); }
    });
    $all('input[name="coord"]').forEach(function (rb) {
      rb.addEventListener('change', function () { if (rb.checked) S.coordinator = rb.value; });
    });

    // 분담 작업 파트 버튼 (선점 · 진행 · 완료 · 막힘 · 재배정)
    byId('studioTasks').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tact]');
      if (!btn) return;
      var act = btn.getAttribute('data-tact');
      var taskId = btn.getAttribute('data-task');
      var partId = btn.getAttribute('data-part');
      if (act === 'claim') {
        taskAction('claim', taskId, partId, { agent: btn.getAttribute('data-agent') || '' });
      } else if (act === 'reassign') {
        taskAction('reassign', taskId, partId, { to: btn.getAttribute('data-to') || '' });
      } else {
        taskAction('update', taskId, partId, { status: act });
      }
    });

    // 작업 정리 모달
    byId('btnTaskManage').addEventListener('click', openTaskModal);
    byId('taskModalClose').addEventListener('click', closeTaskModal);
    byId('taskModal').addEventListener('click', function (e) { if (e.target === byId('taskModal')) closeTaskModal(); });
    byId('taskModalList').addEventListener('click', function (e) {
      var del = e.target.closest('[data-tmdel]');
      if (!del) return;
      var id = del.getAttribute('data-tmdel');
      apiPost({ action: 'board_task_delete', id: id }).then(function () {
        S.studioSig = null; return refresh(false);
      }, function (err) { toast('삭제 실패: ' + (err && err.message ? err.message : '오류')); });
    });
    byId('taskClearDone').addEventListener('click', function () {
      apiPost({ action: 'board_task_clear', scope: 'done' }).then(function (data) {
        S.studioSig = null;
        toast(data && data.removed ? (data.removed + '건 정리했어요') : '비울 완료 작업이 없어요');
        return refresh(false);
      }, function (err) { toast('비우기 실패: ' + (err && err.message ? err.message : '오류')); });
    });
    byId('taskClearAll').addEventListener('click', function () {
      openConfirm('작업 전체 비우기', '진행 중인 작업과 작업 문구를 모두 비웁니다. 계속할까요?', '전체 비우기', function () {
        apiPost({ action: 'board_task_clear', scope: 'all' }).then(function (data) {
          S.studioSig = null;
          toast(data && data.removed ? ('작업 ' + data.removed + '건을 비웠어요') : '비울 작업이 없어요');
          return refresh(false);
        }, function (err) { toast('비우기 실패: ' + (err && err.message ? err.message : '오류')); });
      });
    });

    // 칸별 이벤트
    COLS.forEach(function (c) {
      var col = c.id;
      var ce = colEl(col);
      var comp = composerEl(col);
      var ta = comp.querySelector('.msg-input');
      var msgsEl = byId('msgs-' + col);

      ce.addEventListener('pointerdown', function () { markSeen(col); });
      ce.querySelector('.col-clear').addEventListener('click', function () { askClear(col); });

      $all('.mode-tab', comp).forEach(function (b) {
        b.addEventListener('click', function () {
          S.drafts[col].kind = b.dataset.kind;
          updateComposerUI(col);
        });
      });

      $all('.chip', comp).forEach(function (chip) {
        chip.addEventListener('click', function () { applyChip(col, chip.dataset.chip); });
      });

      var replyCancel = comp.querySelector('.reply-cancel');
      replyCancel.addEventListener('click', function () {
        S.reply[col] = null; updateReplyBar(col); S.sigs[col] = null;
        try { ta.focus(); } catch (e) {}
      });

      ta.addEventListener('input', function () { S.drafts[col].text = ta.value; autoGrow(ta); });
      ta.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          sendFromComposer(col);
        }
      });
      comp.querySelector('.send-btn').addEventListener('click', function () { sendFromComposer(col); });

      var fileInput = comp.querySelector('.file-input');
      comp.querySelector('.attach-btn').addEventListener('click', function (e) { openAttachPop(e.currentTarget, { type: 'composer', col: col }); });
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (f) handlePickedFile(f, function (att) { S.drafts[col].attach = att; updateComposerUI(col); });
      });
      comp.querySelector('.attach-remove').addEventListener('click', function () {
        S.drafts[col].attach = null;
        updateComposerUI(col);
      });

      bindDrop(ce, function (f) {
        handlePickedFile(f, function (att) { S.drafts[col].attach = att; updateComposerUI(col); });
      });

      // 메시지 클릭 (빠른 액션·접기·재시도·첨부)
      msgsEl.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var fold = t.closest('[data-fold]');
        if (fold) {
          var fid = fold.getAttribute('data-fold');
          if (S.expanded[fid]) delete S.expanded[fid]; else S.expanded[fid] = true;
          S.sigs[col] = null;
          renderMessages(col);
          return;
        }
        var retry = t.closest('[data-retry]');
        if (retry) { retryOutbox(col, retry.getAttribute('data-retry')); return; }
        var cancel = t.closest('[data-cancel]');
        if (cancel) {
          removeOutbox(col, cancel.getAttribute('data-cancel'));
          S.sigs[col] = null; renderMessages(col); renderStudio(false);
          return;
        }
        var act = t.closest('[data-act]');
        if (act) {
          var art = act.closest('.msg');
          var mid = art.getAttribute('data-id');
          var kind = act.getAttribute('data-act');
          var m = findMsg(col, mid);
          if (!m) return;
          if (kind === 'reply') startReply(col, mid);
          else if (kind === 'copy') copyMessage(m);
          else if (kind === 'pin') togglePin(col, mid);
          else if (kind === 'handoff') openHandoffPop(col, mid, act);
          return;
        }
        var fileBtn = t.closest('[data-file]');
        if (fileBtn) {
          var fid2 = fileBtn.getAttribute('data-file');
          if (fid2) downloadAttachment(fid2); else { toast('전송이 끝난 뒤 받을 수 있어요'); }
          return;
        }
        var img = t.closest('.msg-img img');
        if (img) { openLightbox(img.src, img.getAttribute('data-media') || ''); return; }
      });

      // 우클릭 컨텍스트 메뉴 (PC)
      msgsEl.addEventListener('contextmenu', function (e) {
        var art = e.target.closest && e.target.closest('.msg');
        if (!art || art.classList.contains('is-sending') || art.classList.contains('is-failed')) return;
        e.preventDefault();
        openCtx(col, art.getAttribute('data-id'), e.clientX, e.clientY);
      });

      // 스크롤: 바닥에 닿으면 '새 메시지' 배지 숨김
      msgsEl.addEventListener('scroll', function () {
        var nearBottom = (msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight) < 40;
        if (nearBottom && S.newBadge[col]) { S.newBadge[col] = false; updateNewJump(col); }
      }, { passive: true });

      // 터치: 롱프레스(메뉴) + 왼쪽 스와이프(답장)
      var touch = null;
      var lpTimer = null;
      var lpFired = false;
      var swipe = null;

      msgsEl.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 1) return;
        var t0 = e.touches[0];
        var art = e.target.closest && e.target.closest('.msg');
        if (!art) return;
        var onControl = !!(e.target.closest && e.target.closest('button, a, input, textarea, img, .msg-quick'));
        touch = { art: art, x: t0.clientX, y: t0.clientY, moved: false };
        lpFired = false;
        swipe = null;
        if (!onControl && !art.classList.contains('is-sending') && !art.classList.contains('is-failed')) {
          clearTimeout(lpTimer);
          lpTimer = setTimeout(function () {
            if (!touch || touch.moved) return;
            lpFired = true;
            openCtx(col, art.getAttribute('data-id'), touch.x, touch.y);
          }, 520);
        }
        if (!onControl) swipe = { art: art, x0: t0.clientX, y0: t0.clientY, dx: 0, active: false, ready: false };
      }, { passive: true });

      msgsEl.addEventListener('touchmove', function (e) {
        if (e.touches.length !== 1 || !touch) return;
        var t0 = e.touches[0];
        var dx = t0.clientX - touch.x;
        var dy = t0.clientY - touch.y;
        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) { touch.moved = true; clearTimeout(lpTimer); }
        if (swipe && !swipe.active) {
          if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) { swipe = null; return; }
          if (dx < -12 && Math.abs(dx) > Math.abs(dy)) {
            swipe.active = true;
            swipe.art.classList.add('swiping');
          }
        }
        if (swipe && swipe.active) {
          swipe.dx = Math.min(0, dx);
          var tx = Math.max(-88, swipe.dx * 0.9);
          swipe.art.style.transform = 'translateX(' + tx + 'px)';
          var ready = swipe.dx < -56;
          if (ready !== swipe.ready) {
            swipe.ready = ready;
            swipe.art.classList.toggle('swipe-ready', ready);
          }
        }
      }, { passive: true });

      msgsEl.addEventListener('touchend', function () {
        clearTimeout(lpTimer);
        if (swipe) {
          var s = swipe;
          s.art.style.transform = '';
          s.art.classList.remove('swiping', 'swipe-ready');
          if (s.active && s.dx < -56) {
            var mid = s.art.getAttribute('data-id');
            var mm = findMsg(col, mid);
            if (mm) startReply(col, mid);
          }
        }
        swipe = null;
        touch = null;
      }, { passive: true });
      msgsEl.addEventListener('touchcancel', function () {
        clearTimeout(lpTimer);
        if (swipe) { swipe.art.style.transform = ''; swipe.art.classList.remove('swiping', 'swipe-ready'); }
        swipe = null; touch = null;
      }, { passive: true });
    });

    // 고정바
    $all('.pinbar').forEach(function (pb) {
      pb.addEventListener('click', function (e) {
        var un = e.target.closest('[data-unpin]');
        if (un) {
          e.stopPropagation();
          var id = un.getAttribute('data-unpin');
          apiPost({ action: 'board_pin', id: id, pinned: false }).then(function () { return refresh(false); }, function (err) { toast('고정 해제 실패: ' + (err && err.message ? err.message : '오류')); });
          return;
        }
        var chip = e.target.closest('[data-pinjump]');
        if (chip) jumpToMsg(chip.getAttribute('data-col'), chip.getAttribute('data-pinjump'));
      });
    });

    // 새 메시지 배지 클릭 → 맨 아래로
    $all('.new-jump').forEach(function (b) {
      b.addEventListener('click', function () {
        var col = b.dataset.col;
        var el = byId('msgs-' + col);
        el.scrollTop = el.scrollHeight;
        S.newBadge[col] = false;
        updateNewJump(col);
      });
    });

    // 하단 멀티 전송 바
    byId('chk-all').addEventListener('change', function () {
      var on = byId('chk-all').checked;
      COLS.forEach(function (c) { S.selected[c.id] = on; });
      S.studioSig = null;
      updateBulkUI();
      if (S.view === 'studio') renderStudio(false);
    });
    $all('.chk-col').forEach(function (cb) {
      cb.addEventListener('change', function () {
        S.selected[cb.dataset.col] = cb.checked;
        S.studioSig = null;
        updateBulkUI();
        if (S.view === 'studio') renderStudio(false);
      });
    });
    byId('btnBulk').addEventListener('click', sendBulk);
    byId('bulkInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendBulk(); }
    });
    byId('bulkAttachBtn').addEventListener('click', function (e) { openAttachPop(e.currentTarget, { type: 'bulk' }); });
    byId('bulkFile').addEventListener('change', function () {
      var f = byId('bulkFile').files && byId('bulkFile').files[0];
      byId('bulkFile').value = '';
      if (f) handlePickedFile(f, function (att) { S.bulkAttach = att; updateBulkAttachUI(); });
    });
    byId('bulkAttachName').addEventListener('click', function () { S.bulkAttach = null; updateBulkAttachUI(); });
    bindDrop(byId('bulkBar'), function (f) { handlePickedFile(f, function (att) { S.bulkAttach = att; updateBulkAttachUI(); }); });

    // 붙여넣기(Ctrl+V) — 입력 중인 칸 또는 스튜디오/일괄 바에 첨부
    document.addEventListener('paste', function (e) {
      var cd = e.clipboardData;
      if (!cd) return;
      var files = [];
      if (cd.items) {
        for (var i = 0; i < cd.items.length; i++) {
          var it = cd.items[i];
          if (it && it.kind === 'file') {
            var f = it.getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (!files.length && cd.files && cd.files.length) files = Array.prototype.slice.call(cd.files);
      if (!files.length) return;
      e.preventDefault();
      var f0 = files[0];
      var ae = document.activeElement;
      var comp = ae && ae.closest ? ae.closest('.composer') : null;
      if (comp) {
        var col = comp.dataset.col;
        handlePickedFile(f0, function (att) { S.drafts[col].attach = att; updateComposerUI(col); });
      } else {
        handlePickedFile(f0, function (att) { S.bulkAttach = att; updateBulkAttachUI(); });
      }
    });

    // 컨텍스트 메뉴 / 다중 핸드오프 팝오버 / 첨부 선택 팝오버 클릭
    byId('ctxMenu').addEventListener('click', function (e) {
      var item = e.target.closest('[data-ctx]');
      if (!item) return;
      var menu = byId('ctxMenu');
      var col = menu.dataset.col, id = menu.dataset.id;
      var act = item.getAttribute('data-ctx');
      if (act === 'handoff-all') {
        var artEl = byId('msgs-' + col).querySelector('.msg[data-id="' + id + '"]');
        closeCtx();
        openHandoffPop(col, id, artEl || item);
        return;
      }
      closeCtx();
      var m = findMsg(col, id);
      if (!m) return;
      if (act === 'reply') startReply(col, id);
      else if (act === 'copy') copyMessage(m);
      else if (act === 'pin') togglePin(col, id);
      else if (act === 'delete') askDelete(col, id);
    });
    byId('handoffPop').addEventListener('change', function (e) {
      if (e.target && e.target.matches && e.target.matches('input[data-ho-col]')) updateHoGo();
    });
    byId('handoffPop').addEventListener('click', function (e) {
      if (e.target.closest('[data-ho-cancel]')) { closeHandoffPop(); return; }
      var go = e.target.closest('[data-ho-go]');
      if (!go) return;
      var pop = byId('handoffPop');
      var srcCol = pop.dataset.srcCol, srcId = pop.dataset.srcId;
      var targets = $all('input[data-ho-col]:checked', pop).map(function (cb) { return cb.getAttribute('data-ho-col'); });
      var typeEl = pop.querySelector('input[name="hoType"]:checked');
      var type = typeEl ? typeEl.value : 'review';
      if (!targets.length) { toast('전달할 칸을 고르세요'); return; }
      closeHandoffPop();
      sendHandoffMulti(srcCol, srcId, targets, type);
    });
    byId('attachPop').addEventListener('click', function (e) {
      var opt = e.target.closest('[data-att]');
      if (!opt) return;
      chooseAttach(opt.getAttribute('data-att'));
    });

    // 바깥 클릭·스크롤·Escape 시 메뉴 닫기
    document.addEventListener('pointerdown', function (e) {
      if (e.target.closest && e.target.closest('#ctxMenu, #handoffPop, #attachPop')) return;
      closeCtx(); closeHandoffPop(); closeAttachPop();
    }, true);
    document.addEventListener('scroll', function () {
      if (Date.now() - ctxOpenTs < 700) return; // 메뉴를 연 직후의 자동 스크롤(부드러운 스크롤)로 닫히지 않게
      closeCtx(); closeHandoffPop(); closeAttachPop();
    }, true);

    // 확인 모달
    byId('confirmCancel').addEventListener('click', closeConfirm);
    byId('confirmOk').addEventListener('click', runConfirm);
    byId('confirmModal').addEventListener('click', function (e) { if (e.target === byId('confirmModal')) closeConfirm(); });

    // 라이트박스
    byId('lightboxClose').addEventListener('click', closeLightbox);
    byId('lightbox').addEventListener('click', function (e) { if (e.target === byId('lightbox') || e.target === byId('lightboxImg')) closeLightbox(); });

    // 키보드
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeCtx(); closeHandoffPop(); closeAttachPop(); closeLightbox();
        if (!byId('confirmModal').hidden) closeConfirm();
        if (!byId('taskModal').hidden) closeTaskModal();
        document.body.classList.remove('search-open');
      }
    });

    // 페이지 밖으로 파일이 떨어질 때 브라우저가 파일을 여는 것 방지
    document.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault(); });
    document.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) e.preventDefault(); });

    // 탭 전환/포커스 (숨김 중에는 폴링 간격을 늘림)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        stopBlink();
        markVisibleSeen();
        if (S.key && S.api) startPolling(POLL_MS);
        refresh(false);
      } else if (S.key && S.api) {
        startPolling(POLL_HIDDEN_MS);
      }
    });
    window.addEventListener('focus', function () { stopBlink(); });
    window.addEventListener('pointerdown', function () { stopBlink(); });

    // 리사이즈: 탭 모드가 바뀔 때만 레이아웃 갱신 (모바일 키보드에 흔들리지 않게)
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        var tabs = isTabsMode();
        if (lastTabsMode !== null && lastTabsMode !== tabs) {
          applyViewClasses();
          markVisibleSeen();
          COLS.forEach(function (c) { S.forceScroll[c.id] = true; });
          S.sigs = {};
          renderAll(true);
        }
        lastTabsMode = tabs;
      }, 150);
    });
  }

  function markVisibleSeen() {
    COLS.forEach(function (c) {
      if (isColVisible(c.id)) {
        S.unread[c.id] = false;
        S.seen[c.id] = Math.max(Number(S.seen[c.id]) || 0, maxAiTs(c.id));
      }
    });
    saveSeen();
    if (document.visibilityState === 'visible') stopBlink();
    COLS.forEach(function (c) { renderStatus(c.id); updateReadMarks(c.id); });
    updateDots();
    renderStudio(false);
  }

  /* ---------------------------------------------------------------- 시작 */
  function parseHash() {
    try {
      var raw = (location.hash || '').replace(/^#/, '');
      if (!raw) return;
      var p = new URLSearchParams(raw);
      var k = p.get('k') || p.get('key');
      var api = p.get('api');
      if (k) { localStorage.setItem(LS_KEY, k); S.key = k; }
      if (api) { localStorage.setItem(LS_API, api); S.api = api; }
      if (k || api) history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {}
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var hadController = !!navigator.serviceWorker.controller;
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      try { location.reload(); } catch (e) {}
    });
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
          try { reg.update(); } catch (e) {}
        }).catch(function () {});
      } catch (e) {}
    });
  }

  function boot() {
    parseHash();
    loadLocal();
    lastTabsMode = isTabsMode();
    updateNotifyBtn();
    bindEvents();
    updateBulkUI();
    updateBulkAttachUI();
    applyViewClasses();
    COLS.forEach(function (c) { updateComposerUI(c.id); updateReplyBar(c.id); renderStatus(c.id); });
    registerSW();

    if (S.key && S.api) {
      setConn('connecting');
      apiPost({ action: 'board_state' }).then(function (data) {
        handleLoggedIn(data);
      }, function () {
        showLogin('저장된 로그인이 만료됐어요. 다시 입력해 주세요.');
      });
    } else {
      showLogin('');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
