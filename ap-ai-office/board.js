/* =============================================================================
   AI 중계 보드 · board.js  (피클 · Muse · 제미나이 · Instinct 4칸)
   - 백엔드: Apps Script(ap-ai-office) + Cloudflare Worker 프록시
   - 비밀값(키·서버 주소)은 코드에 없습니다. 로그인 창 또는 URL 해시(#k=…&api=…)로만 들어옵니다.
   - 제미나이 칸: 질문을 보내면 백엔드가 Gemini로 자동 답변해 같은 응답으로 돌려줍니다.
   ========================================================================== */
(function () {
  'use strict';

  var COLS = [
    { id: 'pickle',   name: '피클',     emoji: '🐰' },
    { id: 'muse',     name: 'Muse',     emoji: '🐳' },
    { id: 'gemini',   name: '제미나이', emoji: '✨' },
    { id: 'instinct', name: 'Instinct', emoji: '⚡' }
  ];
  var COL_NAME = { pickle: '피클', muse: 'Muse', gemini: '제미나이', instinct: 'Instinct' };

  var LS_KEY   = 'apab_key';
  var LS_API   = 'apab_api';
  var LS_VIEW  = 'apab_view';
  var LS_NOTIFY = 'apab_notify';
  var LS_SEEN  = 'apab_seen';
  var LS_ACTIVE = 'apab_active';

  var POLL_MS = 3500;
  var CLAMP_CHARS = 700;
  var CLAMP_LINES = 14;

  var FAV_NORMAL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E%F0%9F%A4%96%3C/text%3E%3C/svg%3E";
  var FAV_ALERT  = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='44' fill='%23ff8a00'/%3E%3Ctext x='50' y='68' font-size='54' text-anchor='middle'%3E%F0%9F%94%94%3C/text%3E%3C/svg%3E";
  var BASE_TITLE = document.title;

  /* ---------------------------------------------------------------- 상태 */
  function emptyCols() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = emptyCol(); });
    return o;
  }
  function emptyDrafts() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = { kind: 'me', text: '', image: null, imageName: '' }; });
    return o;
  }
  function emptyUnread() {
    var o = {};
    COLS.forEach(function (c) { o[c.id] = false; });
    return o;
  }

  var S = {
    api: '',
    key: '',
    view: 'cols',
    activeCol: 'pickle',
    search: '',
    notifyOn: false,
    loaded: false,
    columns: emptyCols(),
    drafts: emptyDrafts(),
    expanded: {},
    imgCache: {},
    seen: {},
    unread: emptyUnread(),
    lastAiTs: {},
    sigs: {},
    busy: {},
    typing: {},
    autoPending: {},
    forceScroll: {}
  };
  var pollTimer = null;
  var inFlight = false;
  var blinkTimer = null;
  var toastTimer = null;
  var agoTimer = null;

  function emptyCol() { return { messages: [], clearedAt: 0, pending: false, pendingCount: 0, lastCheck: 0, status: '' }; }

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
    var d = new Date(ts);
    var now = new Date();
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  }
  function agoText(ts) {
    if (!ts) return '';
    var diff = Date.now() - ts;
    if (diff < 0) diff = 0;
    if (diff < 60000) return '방금 전';
    var m = Math.floor(diff / 60000);
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function shortText(t, n) {
    var s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    if (s.length > n) s = s.slice(0, n) + '…';
    return s;
  }
  function fmtBytes(n) {
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }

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
      S.view = (v === 'grid2') ? 'grid2' : 'cols';
      S.notifyOn = localStorage.getItem(LS_NOTIFY) === '1';
      var seen = JSON.parse(localStorage.getItem(LS_SEEN) || '{}');
      if (seen && typeof seen === 'object') S.seen = seen;
      var act = localStorage.getItem(LS_ACTIVE);
      if (act && COL_NAME[act]) S.activeCol = act;
    } catch (e) {}
  }
  function saveSeen() { try { localStorage.setItem(LS_SEEN, JSON.stringify(S.seen)); } catch (e) {} }

  /* ---------------------------------------------------------------- API */
  function apiUrl(params) {
    var u = new URL(S.api);
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
    });
    return u.toString();
  }
  function apiGet(params) {
    var p = Object.assign({ key: S.key, _: Date.now() }, params || {});
    return fetch(apiUrl(p), { method: 'GET', cache: 'no-store', redirect: 'follow' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (data && data.ok === false) throw new Error(data.error || '요청이 거부되었습니다');
        return data;
      });
  }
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
    applyState(data);
    firstLoadBaseline();
    applyViewClasses();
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
    S.loaded = false;
    S.columns = emptyCols();
    S.unread = emptyUnread();
    S.lastAiTs = {};
    S.sigs = {};
    S.expanded = {};
    S.typing = {};
    S.autoPending = {};
    COLS.forEach(function (c) {
      byId('msgs-' + c.id).innerHTML = '';
      var pb = byId('pinbar-' + c.id); pb.hidden = true; pb.innerHTML = '';
      S.drafts[c.id] = { kind: 'me', text: '', image: null, imageName: '' };
      var ta = composerEl(c.id).querySelector('.msg-input');
      ta.value = ''; autoGrow(ta);
      updateComposerUI(c.id);
    });
    byId('searchInput').value = ''; S.search = ''; byId('searchClear').hidden = true;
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
        status: String(sc.status || '')
      };
    });
  }

  function maxAiTs(col) {
    var msgs = S.columns[col].messages;
    var mx = 0;
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i].kind === 'ai' && Number(msgs[i].ts) > mx) mx = Number(msgs[i].ts);
    }
    return mx;
  }

  function firstLoadBaseline() {
    COLS.forEach(function (c) {
      var mx = maxAiTs(c.id);
      S.lastAiTs[c.id] = mx;
      S.seen[c.id] = Math.max(Number(S.seen[c.id]) || 0, mx);
      S.unread[c.id] = false;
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
      S.forceScroll[col] = false;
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
      var n = new Notification('🤖 ' + COL_NAME[col] + ' 새 답', {
        body: m ? shortText(m.text || '[이미지]', 120) : '새 답이 도착했어요',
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
    updateDots();
  }

  function startAgoTimer() {
    stopAgoTimer();
    agoTimer = setInterval(function () {
      COLS.forEach(function (c) { renderStatus(c.id); });
    }, 30000);
  }
  function stopAgoTimer() { if (agoTimer) { clearInterval(agoTimer); agoTimer = null; } }

  /* ---------------------------------------------------------------- 폴링 */
  function startPolling() {
    stopPolling();
    // 3.5초마다 폴링 — 다른 탭을 보고 있어도 새 답장을 감지해 제목·파비콘 깜빡임/알림을 띄운다.
    pollTimer = setInterval(function () { refresh(false); }, POLL_MS);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function anyAutoPending() {
    for (var k in S.autoPending) if (S.autoPending[k]) return true;
    return false;
  }

  function refresh(showErr) {
    if (!S.key || !S.api) return Promise.resolve();
    if (anyAutoPending()) { S.refreshQueued = true; return Promise.resolve(); }
    inFlight = true;
    var done = function () {
      inFlight = false;
      if (S.refreshQueued && !anyAutoPending()) { S.refreshQueued = false; setTimeout(function () { refresh(false); }, 60); }
    };
    return apiPost({ action: 'board_state' }).then(function (data) {
      applyState(data);
      detectNewArrivals();
      setConn('ok');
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

  function setConn(state) {
    var b = byId('connBadge');
    b.className = 'conn-badge ' + state;
    byId('connText').textContent = state === 'ok' ? '실시간 연결됨' : (state === 'connecting' ? '연결 중…' : '연결 끊김 · 재시도 중');
  }

  /* ---------------------------------------------------------------- 렌더링 */
  function isTabsMode() { return window.innerWidth <= 768; }
  function isColVisible(col) { return isTabsMode() ? S.activeCol === col : true; }

  function applyViewClasses() {
    document.body.dataset.view = S.view;
    $all('.vt').forEach(function (b) {
      b.classList.toggle('on', b.dataset.view === S.view);
    });
    $all('.col').forEach(function (el) {
      el.classList.toggle('active', el.dataset.col === S.activeCol);
    });
    $all('.mob-tab').forEach(function (b) {
      var on = b.dataset.col === S.activeCol;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function setActiveCol(col) {
    if (!COL_NAME[col]) return;
    S.activeCol = col;
    try { localStorage.setItem(LS_ACTIVE, col); } catch (e) {}
    applyViewClasses();
    if (isColVisible(col)) markSeen(col);
    updateDots();
  }

  function colSig(col) {
    var c = S.columns[col];
    var exp = [];
    for (var i = 0; i < c.messages.length; i++) {
      if (S.expanded[c.messages[i].id]) exp.push(c.messages[i].id);
    }
    return JSON.stringify([
      c.messages.map(function (m) { return [m.id, m.ts, m.pinned ? 1 : 0, m.kind, m.auto ? 1 : 0, m.hasImage ? 1 : 0, m.mediaId || '', (m.text || '').length]; }),
      S.search, exp.join(','), S.typing[col] ? 1 : 0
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
    });
    updateDots();
  }

  function decorate(text, q) {
    var html = esc(text);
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

  function otherCols(col) {
    return COLS.filter(function (c) { return c.id !== col; });
  }

  function renderMessages(col) {
    var el = byId('msgs-' + col);
    var c = S.columns[col];
    var q = S.search.trim();
    var ql = q.toLowerCase();
    var all = c.messages || [];
    var list = all;
    if (q) {
      list = all.filter(function (m) {
        return (String(m.text || '').toLowerCase().indexOf(ql) >= 0) || (String(m.author || '').toLowerCase().indexOf(ql) >= 0);
      });
    }

    var nearBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 120;
    var prevTop = el.scrollTop;

    var out = [];
    if (q) {
      out.push('<div class="search-note">‘' + esc(q) + '’ 검색 결과 ' + list.length + '건</div>');
    }
    if (!list.length) {
      out.push('<div class="empty">' + (q ? '검색 결과가 없습니다.' : '아직 대화가 없습니다.<br>아래에 메시지를 보내 보세요.') + '</div>');
    } else {
      list.forEach(function (m) {
        out.push(msgHtml(m, col, q));
      });
    }
    if (S.typing[col] && !q) {
      out.push('<div class="typing-row" id="typing-' + esc(col) + '"><span class="typing-bubble"><i></i><i></i><i></i></span><span>제미나이가 답변 작성 중…</span></div>');
    }
    el.innerHTML = out.join('');

    // 이미지 불러오기
    $all('img[data-media], .img-loading[data-media]', el).forEach(function (node) {
      var id = node.getAttribute('data-media');
      if (!id) return;
      if (S.imgCache[id]) {
        if (node.tagName === 'IMG') { node.src = S.imgCache[id]; node.classList.remove('loading'); }
        else {
          var img = document.createElement('img');
          img.src = S.imgCache[id]; img.alt = '첨부 이미지'; img.className = 'thumb';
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
    } else {
      el.scrollTop = prevTop;
    }
  }

  function msgHtml(m, col, q) {
    var text = String(m.text == null ? '' : m.text);
    var lines = text.split('\n').length;
    var isLong = text.length > CLAMP_CHARS || lines > CLAMP_LINES;
    var expanded = !!S.expanded[m.id];
    var who = m.kind === 'me' ? '내 말' : (esc(m.author || COL_NAME[col]) + ' 답');
    var cls = 'msg ' + (m.kind === 'me' ? 'me' : 'ai') + (m.auto ? ' is-auto' : '');
    var html = '';
    html += '<article class="' + cls + '" data-id="' + esc(m.id) + '" data-col="' + esc(col) + '" data-kind="' + esc(m.kind) + '">';
    html += '<div class="msg-head"><span class="msg-who">' + who + '</span>';
    if (m.auto) html += '<span class="badge-auto">자동</span>';
    html += '<time class="msg-time">' + esc(fmtTime(m.ts)) + '</time></div>';
    html += '<div class="bubble">';
    if (text) {
      html += '<div class="msg-text' + (isLong && !expanded ? ' clamped' : '') + '">' + decorate(text, q) + '</div>';
    }
    if (m.hasImage && m.mediaId) {
      var mid = esc(m.mediaId);
      if (S.imgCache[m.mediaId]) {
        html += '<div class="msg-img"><img class="thumb" src="' + S.imgCache[m.mediaId] + '" data-media="' + mid + '" alt="첨부 이미지"></div>';
      } else {
        html += '<div class="msg-img"><div class="img-loading" data-media="' + mid + '">🖼 이미지 불러오는 중…</div></div>';
      }
    }
    html += '</div>';
    if (isLong) {
      html += '<button class="fold-btn" type="button" data-fold="' + esc(m.id) + '">' + (expanded ? '접기 ▴' : '전체 보기 ▾ (' + text.length.toLocaleString() + '자)') + '</button>';
    }
    html += '<div class="msg-actions">';
    html += '<button type="button" data-act="copy">복사</button>';
    html += '<button type="button" data-act="forward">전달</button>';
    html += '<button type="button" data-act="pin" class="' + (m.pinned ? 'on' : '') + '">' + (m.pinned ? '고정 해제' : '고정') + '</button>';
    html += '</div>';
    html += '<div class="fwd-menu" hidden>';
    otherCols(col).forEach(function (t) {
      html += '<div class="fwd-row"><span class="fwd-to">→ ' + esc(t.name) + '</span>' +
        '<button type="button" data-fwd="' + t.id + '" data-fwdmode="input">입력창에</button>' +
        '<button type="button" data-fwd="' + t.id + '" data-fwdmode="send">바로 보내기</button></div>';
    });
    html += '</div>';
    html += '</article>';
    return html;
  }

  function loadImage(mediaId) {
    if (S.imgLoading && S.imgLoading[mediaId]) return;
    S.imgLoading = S.imgLoading || {};
    S.imgLoading[mediaId] = true;
    apiPost({ action: 'board_img', id: mediaId }).then(function (data) {
      if (!data || !data.data) throw new Error('이미지 응답 오류');
      var url = 'data:' + (data.mime || 'image/jpeg') + ';base64,' + data.data;
      S.imgCache[mediaId] = url;
      $all('[data-media="' + mediaId + '"]').forEach(function (node) {
        if (node.tagName === 'IMG') { node.src = url; }
        else {
          var img = document.createElement('img');
          img.src = url; img.alt = '첨부 이미지'; img.className = 'thumb'; img.setAttribute('data-media', mediaId);
          node.parentNode.replaceChild(img, node);
        }
      });
    }, function () {
      $all('.img-loading[data-media="' + mediaId + '"]').forEach(function (node) { node.textContent = '🖼 이미지를 불러오지 못했어요'; });
    }).then(function () { S.imgLoading[mediaId] = false; }, function () { S.imgLoading[mediaId] = false; });
  }

  function renderPinbar(col) {
    var el = byId('pinbar-' + col);
    var pinned = (S.columns[col].messages || []).filter(function (m) { return m.pinned; });
    if (!pinned.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    var html = '<span class="pin-label">📌</span>';
    pinned.forEach(function (m) {
      html += '<span class="pin-chip" data-pinjump="' + esc(m.id) + '" data-col="' + esc(col) + '">' +
        '<span class="pin-txt">' + esc(shortText(m.text || '[이미지]', 42)) + '</span>' +
        '<button class="pin-x" type="button" data-unpin="' + esc(m.id) + '" data-col="' + esc(col) + '" aria-label="고정 해제">✕</button></span>';
    });
    el.innerHTML = html;
  }

  function renderStatus(col) {
    var el = byId('status-' + col);
    var c = S.columns[col];
    var cst = String(c.status || '').trim();
    var text = '', cls = '';
    if (c.pending) {
      text = '새 질문 대기'; cls = 'pending';
    } else if (S.unread[col]) {
      text = '새 답'; cls = 'new';
    } else if (cst === '답변 작성 중') {
      text = '답변 작성 중 · 마지막 확인 ' + agoText(c.lastCheck); cls = 'busy';
    } else if (c.lastCheck) {
      text = (cst && cst !== '대기' ? cst + ' · ' : '') + '마지막 확인 ' + agoText(c.lastCheck);
    } else {
      text = '마지막 확인 기록 없음';
    }
    el.textContent = text;
    el.className = 'col-status' + (cls ? ' ' + cls : '');
  }

  function updateDots() {
    $all('.mob-tab').forEach(function (b) {
      var col = b.dataset.col;
      var dot = b.querySelector('.tab-dot');
      if (dot) dot.hidden = !S.unread[col];
    });
  }

  function updateNotifyBtn() {
    var b = byId('btnNotify');
    b.textContent = S.notifyOn ? '🔔 알림 켜짐' : '🔔 알림 켜기';
    b.classList.toggle('on', S.notifyOn);
    b.setAttribute('aria-pressed', S.notifyOn ? 'true' : 'false');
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
      document.title = on ? '🔔 새 답장 도착!' : BASE_TITLE;
      setFav(on);
    }, 900);
  }
  function stopBlink() {
    if (blinkTimer) { clearInterval(blinkTimer); blinkTimer = null; }
    document.title = BASE_TITLE;
    setFav(false);
  }

  /* ---------------------------------------------------------------- 입력창 */
  function colEl(col) { return $('.col[data-col="' + col + '"]'); }
  function composerEl(col) { return colEl(col).querySelector('.composer'); }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    var h = Math.min(ta.scrollHeight, 130);
    ta.style.height = Math.max(h, 40) + 'px';
  }

  function updateComposerUI(col) {
    var d = S.drafts[col];
    var comp = composerEl(col);
    $all('.mode-tab', comp).forEach(function (b) { b.classList.toggle('on', b.dataset.kind === d.kind); });
    var pv = comp.querySelector('.attach-preview');
    if (d.image) {
      pv.hidden = false;
      pv.querySelector('img').src = d.image;
      pv.querySelector('.attach-name').textContent = d.imageName || '첨부 이미지';
    } else {
      pv.hidden = true;
      pv.querySelector('img').removeAttribute('src');
      pv.querySelector('.attach-name').textContent = '';
    }
  }

  function setBusy(col, busy) {
    S.busy[col] = busy;
    var btn = composerEl(col).querySelector('.send-btn');
    btn.disabled = !!busy;
    btn.textContent = busy ? '전송 중…' : '보내기';
  }

  function upsertMessage_(col, m) {
    if (!m || !m.id) return;
    var list = S.columns[col].messages;
    var found = -1;
    for (var i = 0; i < list.length; i++) { if (list[i].id === m.id) { found = i; break; } }
    if (found >= 0) list[found] = m;
    else list.push(m);
    list.sort(function (a, b) { return (Number(a.ts) || 0) - (Number(b.ts) || 0); });
    if (m.kind === 'ai' && isColVisible(col) && document.visibilityState === 'visible') markSeen(col, m.ts);
  }

  function removeTempMessage_(col, id) {
    var list = S.columns[col].messages;
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i].id === id) list.splice(i, 1);
    }
  }

  // 보드에 메시지 전송. 제미나이 칸의 '내 말'은 질문을 낙관적으로 먼저 보여 주고
  // 같은 요청의 응답(자동 생성된 제미나이 답변 포함)을 받아 바로 화면에 반영한다.
  function postBoardSend(col, kind, text, image) {
    var isGeminiAuto = (col === 'gemini' && kind === 'me');
    var payload = { action: 'board_send', col: col, kind: kind, text: text };
    if (image) payload.image = image;
    var tempId = '';
    if (isGeminiAuto) {
      tempId = 'tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      var temp = {
        id: tempId, col: col, kind: 'me', text: text, ts: Date.now(), auto: false,
        pinned: false, replyTo: '', mediaId: '', mediaMime: '', hasImage: false, author: '김현율'
      };
      if (image) {
        var mediaKey = 'tmpimg-' + tempId;
        S.imgCache[mediaKey] = image;
        temp.mediaId = mediaKey; temp.hasImage = true;
      }
      S.columns[col].messages.push(temp);
      S.autoPending[col] = true;
      S.typing[col] = true;
      S.forceScroll[col] = true;
      renderAll(true);
    }
    var clearPending = function () {
      if (isGeminiAuto) {
        S.autoPending[col] = false;
        S.typing[col] = false;
        if (tempId) removeTempMessage_(col, tempId);
      }
    };
    return apiPost(payload).then(function (data) {
      clearPending();
      if (data && data.message) upsertMessage_(col, data.message);
      if (data && data.autoReply && data.autoReply.message) upsertMessage_(col, data.autoReply.message);
      if (isGeminiAuto) { S.forceScroll[col] = true; renderAll(true); }
      return data;
    }, function (err) {
      clearPending();
      if (isGeminiAuto) renderAll(true);
      throw err;
    });
  }

  function sendMessage(col) {
    var d = S.drafts[col];
    var ta = composerEl(col).querySelector('.msg-input');
    d.text = ta.value;
    var text = d.text.trim();
    if (!text && !d.image) { toast('메시지를 입력하세요'); try { ta.focus(); } catch (e) {} return; }
    if (S.busy[col]) return;
    var kind = d.kind;
    var image = d.image;
    var isGeminiAuto = (col === 'gemini' && kind === 'me');
    setBusy(col, true);
    if (isGeminiAuto) {
      // 입력창은 바로 비워 반응을 빠르게 느끼게 한다.
      d.text = ''; d.image = null; d.imageName = '';
      ta.value = ''; autoGrow(ta);
      updateComposerUI(col);
    }
    postBoardSend(col, kind, text, image).then(function (data) {
      if (!isGeminiAuto) {
        d.text = ''; d.image = null; d.imageName = '';
        ta.value = ''; autoGrow(ta);
        updateComposerUI(col);
      }
      S.forceScroll[col] = true;
      markSeen(col);
      if (isGeminiAuto) {
        var auto = data && data.autoReply;
        if (auto && auto.ok) toast('제미나이 자동 답변 도착' + (auto.ms ? ' (' + (auto.ms / 1000).toFixed(1) + '초)' : ''));
        else if (auto) toast('제미나이 자동 응답 실패: ' + (auto.error || '오류'));
        refresh(false);
      } else {
        return refresh(false).then(function () {
          toast((kind === 'ai' ? 'AI 답' : '메시지') + '을 보냈어요');
        });
      }
    }, function (err) {
      if (isGeminiAuto && !S.drafts[col].text) {
        S.drafts[col].text = text;
        var el = composerEl(col).querySelector('.msg-input');
        if (!el.value) { el.value = text; autoGrow(el); }
      }
      toast('전송 실패: ' + (err && err.message ? err.message : '오류'));
    }).then(function () { setBusy(col, false); }, function () { setBusy(col, false); });
  }

  function sendBulk() {
    var input = byId('bulkInput');
    var text = input.value.trim();
    if (!text) { toast('질문을 입력하세요'); try { input.focus(); } catch (e) {} return; }
    var cols = $all('.chk-col').filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.col; });
    if (!cols.length) { toast('보낼 칸을 먼저 고르세요'); return; }
    var btn = byId('btnBulk');
    if (btn.disabled) return;
    btn.disabled = true;
    var names = cols.map(function (c) { return COL_NAME[c]; }).join(' · ');
    var fails = 0, autoFails = 0;
    var jobs = cols.map(function (col) {
      return postBoardSend(col, 'me', text, null).then(function (data) {
        S.forceScroll[col] = true;
        if (data && data.autoReply && data.autoReply.ok === false) autoFails++;
        return true;
      }, function () { fails++; return false; });
    });
    Promise.all(jobs).then(function () {
      input.value = '';
      return refresh(false);
    }).then(function () {
      if (fails > 0) toast('일부 전송 실패 (' + fails + '/' + cols.length + ')');
      else if (autoFails > 0) toast(names + '에 보냈어요 · 제미나이 자동 응답 실패 ' + autoFails + '건');
      else toast(names + '에 보냈어요');
    }).then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
  }

  /* ---------------------------------------------------------------- 이미지 첨부 */
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) { reject(new Error('이미지 파일만 첨부할 수 있어요')); return; }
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
          while (dataUrl.length > 1500000 && tries < 5) {
            tries++;
            q = Math.max(0.4, q - 0.12);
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

  function handleFile(col, file) {
    if (!file) return;
    if (!/^image\//.test(file.type || '')) { toast('이미지만 첨부할 수 있어요'); return; }
    compressImage(file).then(function (r) {
      var d = S.drafts[col];
      d.image = r.dataUrl;
      d.imageName = (file.name && file.name !== 'image.png' ? file.name + ' · ' : '') +
        r.width + '×' + r.height + ' · ' + fmtBytes(r.size) + ' · ' + (r.type === 'image/webp' ? 'WebP' : 'JPEG');
      updateComposerUI(col);
      toast('이미지를 압축해 첨부했어요 (' + fmtBytes(r.size) + ')');
    }, function (err) {
      toast('이미지 첨부 실패: ' + (err && err.message ? err.message : '오류'));
    });
  }

  /* ---------------------------------------------------------------- 복사·전달·고정 */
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

  function findMsg(col, id) {
    var msgs = S.columns[col].messages || [];
    for (var i = 0; i < msgs.length; i++) if (msgs[i].id === id) return msgs[i];
    return null;
  }

  function forwardToMessage(col, id, target, mode) {
    var m = findMsg(col, id);
    if (!m) return;
    var text = String(m.text || '');
    if (!text) { toast('보낼 텍스트가 없어요'); return; }
    if (mode === 'input') {
      var d = S.drafts[target];
      var ta = composerEl(target).querySelector('.msg-input');
      d.kind = 'me'; d.text = (ta.value.trim() ? ta.value.replace(/\s+$/, '') + '\n' : '') + text;
      ta.value = d.text; autoGrow(ta);
      updateComposerUI(target);
      if (isTabsMode()) setActiveCol(target);
      try { ta.focus(); } catch (e) {}
      toast(COL_NAME[target] + ' 입력창에 전달했어요');
    } else {
      postBoardSend(target, 'me', text, null).then(function (data) {
        S.forceScroll[target] = true;
        return refresh(false).then(function () { return data; });
      }).then(function (data) {
        if (data && data.autoReply && data.autoReply.ok === false) toast('전달했지만 제미나이 자동 응답 실패: ' + (data.autoReply.error || '오류'));
        else toast(COL_NAME[target] + '에 바로 보냈어요');
      }, function (err) {
        toast('전달 실패: ' + (err && err.message ? err.message : '오류'));
      });
    }
  }

  function togglePin(col, id) {
    var m = findMsg(col, id);
    if (!m) return;
    apiPost({ action: 'board_pin', id: id, pinned: !m.pinned }).then(function () {
      return refresh(false);
    }).then(function () {
      toast(!m.pinned ? '상단에 고정했어요' : '고정을 풀었어요');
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

  /* ---------------------------------------------------------------- 확인 모달 */
  var pendingClearCol = null;
  function openConfirm(col) {
    pendingClearCol = col;
    byId('confirmTitle').textContent = COL_NAME[col] + ' 대화 비우기';
    byId('confirmText').textContent = COL_NAME[col] + ' 칸의 대화를 모두 비웁니다. 계속할까요?';
    byId('confirmModal').hidden = false;
  }
  function closeConfirm() { pendingClearCol = null; byId('confirmModal').hidden = true; }
  function doClear() {
    var col = pendingClearCol;
    closeConfirm();
    if (!col) return;
    apiPost({ action: 'board_clear', col: col }).then(function () {
      S.sigs[col] = null;
      S.forceScroll[col] = true;
      return refresh(false);
    }).then(function () {
      toast(COL_NAME[col] + ' 대화를 비웠어요');
    }, function (err) {
      toast('비우기 실패: ' + (err && err.message ? err.message : '오류'));
    });
  }

  /* ---------------------------------------------------------------- 이벤트 연결 */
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

    // 연결 배지 = 수동 새로고침
    byId('connBadge').addEventListener('click', function () { refresh(true); });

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

    // 보기 전환 (PC: 4열 보기 / 2×2 보기 · 모바일은 자동 탭 보기)
    byId('viewCols').addEventListener('click', function () { S.view = 'cols'; try { localStorage.setItem(LS_VIEW, 'cols'); } catch (e) {} applyViewClasses(); markVisibleSeen(); renderAll(true); });
    byId('viewGrid').addEventListener('click', function () { S.view = 'grid2'; try { localStorage.setItem(LS_VIEW, 'grid2'); } catch (e) {} applyViewClasses(); markVisibleSeen(); renderAll(true); });

    // 모바일 탭
    $all('.mob-tab').forEach(function (b) {
      b.addEventListener('click', function () { setActiveCol(b.dataset.col); });
    });

    // 칸별 이벤트
    COLS.forEach(function (c) {
      var col = c.id;
      var ce = colEl(col);
      var comp = composerEl(col);
      var ta = comp.querySelector('.msg-input');

      // 클릭하면 읽음 처리
      ce.addEventListener('pointerdown', function () { markSeen(col); });

      // 대화 비우기
      ce.querySelector('.btn-clear').addEventListener('click', function () { openConfirm(col); });

      // 모드 탭
      $all('.mode-tab', comp).forEach(function (b) {
        b.addEventListener('click', function () {
          S.drafts[col].kind = b.dataset.kind;
          updateComposerUI(col);
        });
      });

      // 입력
      ta.addEventListener('input', function () { S.drafts[col].text = ta.value; autoGrow(ta); });
      ta.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          sendMessage(col);
        }
      });
      comp.querySelector('.send-btn').addEventListener('click', function () { sendMessage(col); });

      // 첨부 버튼
      var fileInput = comp.querySelector('.file-input');
      comp.querySelector('.attach-btn').addEventListener('click', function () { fileInput.click(); });
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files[0]) handleFile(col, fileInput.files[0]);
        fileInput.value = '';
      });
      comp.querySelector('.attach-remove').addEventListener('click', function () {
        S.drafts[col].image = null; S.drafts[col].imageName = '';
        updateComposerUI(col);
      });

      // 붙여넣기(Ctrl+V) 이미지
      ce.addEventListener('paste', function (e) {
        var items = (e.clipboardData && e.clipboardData.items) || [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (it && it.type && it.type.indexOf('image/') === 0) {
            var f = it.getAsFile();
            if (f) { e.preventDefault(); handleFile(col, f); return; }
          }
        }
      });

      // 드래그 앤 드롭
      var hasFiles = function (e) {
        if (!e.dataTransfer) return false;
        var types = e.dataTransfer.types || [];
        for (var i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
        return false;
      };
      ce.addEventListener('dragenter', function (e) { if (hasFiles(e)) { e.preventDefault(); ce.classList.add('dragging'); comp.classList.add('dragging'); } });
      ce.addEventListener('dragover', function (e) { if (hasFiles(e)) { e.preventDefault(); ce.classList.add('dragging'); comp.classList.add('dragging'); } });
      ce.addEventListener('dragleave', function (e) {
        if (!ce.contains(e.relatedTarget)) { ce.classList.remove('dragging'); comp.classList.remove('dragging'); }
      });
      ce.addEventListener('drop', function (e) {
        e.preventDefault();
        ce.classList.remove('dragging'); comp.classList.remove('dragging');
        var files = e.dataTransfer && e.dataTransfer.files;
        if (files && files[0]) handleFile(col, files[0]);
      });

      // 메시지 액션 (이벤트 위임)
      byId('msgs-' + col).addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var fold = t.closest('[data-fold]');
        if (fold) {
          var fid = fold.getAttribute('data-fold');
          if (S.expanded[fid]) delete S.expanded[fid]; else S.expanded[fid] = true;
          renderMessages(col);
          return;
        }
        var act = t.closest('[data-act]');
        if (act) {
          var art = act.closest('.msg');
          var mid = art.getAttribute('data-id');
          var kind = act.getAttribute('data-act');
          if (kind === 'copy') {
            var m0 = findMsg(col, mid);
            copyText(m0 ? (m0.text || '') : '').then(function (ok) { toast(ok ? '복사했어요' : '복사에 실패했어요'); });
          } else if (kind === 'forward') {
            var menu = art.querySelector('.fwd-menu');
            var open = menu && !menu.hidden;
            $all('.fwd-menu').forEach(function (x) { x.hidden = true; });
            if (menu) menu.hidden = !!open;
          } else if (kind === 'pin') {
            togglePin(col, mid);
          }
          return;
        }
        var fwd = t.closest('[data-fwd]');
        if (fwd) {
          var art2 = fwd.closest('.msg');
          forwardToMessage(col, art2.getAttribute('data-id'), fwd.getAttribute('data-fwd'), fwd.getAttribute('data-fwdmode'));
          var menu2 = art2.querySelector('.fwd-menu'); if (menu2) menu2.hidden = true;
          return;
        }
        var img = t.closest('.msg-img img');
        if (img) { openLightbox(img.src); return; }
      });
    });

    // 고정바
    $all('.pinbar').forEach(function (pb) {
      pb.addEventListener('click', function (e) {
        var un = e.target.closest('[data-unpin]');
        if (un) {
          e.stopPropagation();
          var col = un.getAttribute('data-col');
          var id = un.getAttribute('data-unpin');
          apiPost({ action: 'board_pin', id: id, pinned: false }).then(function () { return refresh(false); }, function (err) { toast('고정 해제 실패: ' + err.message); });
          return;
        }
        var chip = e.target.closest('[data-pinjump]');
        if (chip) jumpToMsg(chip.getAttribute('data-col'), chip.getAttribute('data-pinjump'));
      });
    });

    // 하단 일괄 전송
    byId('chk-all').addEventListener('change', function () {
      var on = byId('chk-all').checked;
      $all('.chk-col').forEach(function (c) { c.checked = on; });
    });
    $all('.chk-col').forEach(function (c) {
      c.addEventListener('change', function () {
        var all = $all('.chk-col');
        var on = all.filter(function (x) { return x.checked; }).length;
        var allBox = byId('chk-all');
        allBox.checked = on === all.length;
        allBox.indeterminate = on > 0 && on < all.length;
      });
    });
    byId('btnBulk').addEventListener('click', sendBulk);
    byId('bulkInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendBulk(); }
    });

    // 확인 모달
    byId('confirmCancel').addEventListener('click', closeConfirm);
    byId('confirmOk').addEventListener('click', doClear);
    byId('confirmModal').addEventListener('click', function (e) { if (e.target === byId('confirmModal')) closeConfirm(); });

    // 라이트박스
    byId('lightboxClose').addEventListener('click', closeLightbox);
    byId('lightbox').addEventListener('click', function (e) { if (e.target === byId('lightbox') || e.target === byId('lightboxImg')) closeLightbox(); });

    // 키보드
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeLightbox(); if (!byId('confirmModal').hidden) closeConfirm(); }
    });

    // 페이지 밖으로 파일이 떨어질 때 브라우저가 파일을 여는 것 방지
    document.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault(); });
    document.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) e.preventDefault(); });

    // 탭 전환/포커스
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        stopBlink();
        markVisibleSeen();
        refresh(false);
      }
    });
    window.addEventListener('focus', function () { stopBlink(); });
    window.addEventListener('pointerdown', function () { stopBlink(); });

    // 리사이즈 시 보기 상태 갱신
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        applyViewClasses();
        markVisibleSeen();
        renderAll(true);
      }, 120);
    });

    // 서비스 워커 (기존 sw.js 재사용: 캐시 갱신)
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        try { navigator.serviceWorker.register('./sw.js').catch(function () {}); } catch (e) {}
      });
    }
  }

  function markVisibleSeen() {
    COLS.forEach(function (c) {
      if (isColVisible(c.id)) { S.unread[c.id] = false; S.seen[c.id] = Math.max(Number(S.seen[c.id]) || 0, maxAiTs(c.id)); }
    });
    saveSeen();
    if (document.visibilityState === 'visible') stopBlink();
    COLS.forEach(function (c) { renderStatus(c.id); });
    updateDots();
  }

  function openLightbox(src) {
    if (!src) return;
    byId('lightboxImg').src = src;
    byId('lightbox').hidden = false;
  }
  function closeLightbox() {
    byId('lightbox').hidden = true;
    byId('lightboxImg').removeAttribute('src');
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

  function boot() {
    parseHash();
    loadLocal();
    updateNotifyBtn();
    bindEvents();
    applyViewClasses();
    COLS.forEach(function (c) { updateComposerUI(c.id); renderStatus(c.id); });

    if (S.key && S.api) {
      // 저장된 키로 자동 로그인 시도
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
