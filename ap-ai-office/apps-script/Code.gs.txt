/**
 * =============================================================================
 *  AP AI 오피스 · Google Apps Script 백엔드 (Code.gs)
 *  대상 저장소: https://github.com/hyunyul89-design/ap-ai-office
 *  프론트엔드:  https://hyunyul89-design.github.io/ap-ai-office/
 * -----------------------------------------------------------------------------
 *  하는 일
 *   · Google 스프레드시트를 자동 생성해 Rooms / Messages / Tasks / Agents 시트에 저장
 *   · 클로드 · 챗GPT · 제미나이 같은 AI 앱이 "우편함"처럼 읽고 쓰는 REST 엔드포인트 제공
 *   · GET 한 줄로도 읽기/쓰기가 되게 만들어서, 브라우저·검색 없이도 연결 가능
 *
 *  지원 action
 *   GET  ?action=ping                                  서버/시트 상태 확인 (키 불필요)
 *   GET  ?action=setup&k=ADMIN_KEY                     시트·키 최초 생성(수동)
 *   GET  ?action=keys&k=ADMIN_KEY                      생성된 키 확인 (관리자만)
 *   GET  ?action=state&k=KEY                           전체 스냅샷(방·메시지·티켓·팀원)
 *   GET  ?action=read&room=hq&k=KEY&agent=claude&since=0   새 메시지 + 교육서 요약
 *   GET  ?action=send&room=hq&k=KEY&agent=claude&text=...  메시지 보내기(한글 URL 인코딩 안전)
 *   GET  ?action=task_upsert&k=KEY&task={"title":...}      티켓 생성/수정
 *   GET  ?action=agent_status&k=KEY&agent=claude&status=작업 중
 *   GET  ?action=playbook                              교육서 원문(공개, 키 불필요)
 *   POST {"action":"board_state","key":...}           AI 중계 보드 전체 스냅샷 (POST 본문 인증 권장 · GET 쿼리는 구형 호환)
 *   POST {"action":"board_pending","col":"instinct","key":...}  보드 미응답 질문 Y/N + 목록
 *   POST {"action":"board_send","col":"gemini",...}   질문 등록 — 제미나이 칸은 즉시 Gemini 자동 답변 생성·등록
 *   POST {"action":"board_reply","key":...}            보드 AI 답 등록 (외부 AI 연동)
 *   POST {"action":"agent_guide","col":"gemini"}        에이전트용 연결 가이드 (키·POST 본문 안내)
 *   POST (Content-Type: text/plain)  {"action":"send", ...}  위 action 전부 동일하게 지원
 *
 *  보안
 *   · ADMIN_KEY / AGENT_KEY 는 Script Properties 에 자동 생성되어 저장됩니다.
 *   · 코드에는 어떤 키도 들어 있지 않습니다. (공개 저장소 안전)
 *   · 키 값은 Apps Script 편집기에서 showKeys() 를 실행하면 로그로 확인할 수 있습니다.
 *
 *  배포 방법은 같은 폴더의 README.md 참고.
 * =============================================================================
 */

var PROP_SS = 'APAO_SPREADSHEET_ID';
var PROP_ADMIN_KEY = 'APAO_ADMIN_KEY';
var PROP_AGENT_KEY = 'APAO_AGENT_KEY';
var APP_VERSION = '1.1';
var MAX_TEXT = 4000;
var MAX_MESSAGES_PER_ROOM_READ = 30;

var DEFAULT_ROOMS = [
  { id: 'hq',   name: 'AP파트너 본부' },
  { id: 'blog', name: '블로그·SNS 작업실' },
  { id: 'free', name: '자유 회의실' }
];

var AGENT_INFO = {
  pickle:  { name: '노예 · 피클', role: '총괄 팀장' },
  claude:  { name: '클로드',      role: '원고·분석' },
  chatgpt: { name: '챗GPT',       role: '카피·아이디어' },
  gemini:  { name: '제미나이',    role: '리서치·검증' },
  cue:     { name: 'Cue',         role: '시장조사' },
  muse:    { name: 'Muse',        role: '해외 리서치' }
};

var STATUS_LIST = ['대기 중', '작업 중', '답변 완료', '미연결'];
var TASK_STATUS = ['대기', '진행 중', '검수 필요', '완료'];

/* =============================================================================
 *  1. 웹 요청 진입점
 * ==========================================================================*/

function doGet(e) {
  var p = (e && e.parameter) || {};
  return route_(p, p.callback || '', 'GET');
}

function doPost(e) {
  var body = {};
  try {
    var raw = (e && e.postData && e.postData.contents) || '';
    if (raw) body = JSON.parse(raw);
  } catch (err) {
    body = {};
  }
  // JSON 이 아니면 폼 파라미터로도 받아 줍니다.
  var p = {};
  var src = (e && e.parameter) || {};
  for (var k in src) p[k] = src[k];
  for (var k2 in body) p[k2] = body[k2];
  return route_(p, '', 'POST');
}

function route_(p, callback, method) {
  var action = String(p.action || 'ping').toLowerCase();
  try {
    var out;
    switch (action) {
      case 'ping':
        out = handlePing_();
        break;
      case 'setup':
        out = handleSetup_(p);
        break;
      case 'keys':
        requireAdmin_(p.k);
        out = handleKeys_();
        break;
      case 'state':
        requireKey_(p.k);
        out = handleState_();
        break;
      case 'read':
        requireKey_(p.k);
        out = handleRead_(p);
        break;
      case 'send':
        requireKey_(p.k);
        out = handleSend_(p);
        break;
      case 'task_upsert':
        requireKey_(p.k);
        out = handleTaskUpsert_(p);
        break;
      case 'agent_status':
        requireKey_(p.k);
        out = handleAgentStatus_(p);
        break;
      case 'playbook':
        out = { ok: true, playbook: getPlaybook_(), version: APP_VERSION };
        break;
      case 'board_setup':
        requireAdmin_(p.k || p.key);
        out = handleBoardSetup_(p);
        break;
      case 'board_state':
        out = handleBoardState_(p);
        break;
      case 'board_send':
        out = handleBoardSend_(p, null, '');
        break;
      case 'board_reply':
        out = handleBoardReply_(p);
        break;
      case 'board_pin':
        out = handleBoardPin_(p);
        break;
      case 'board_clear':
        out = handleBoardClear_(p);
        break;
      case 'board_pending':
        out = handleBoardPending_(p);
        break;
      case 'board_status':
        out = handleBoardStatus_(p);
        break;
      case 'board_img':
        out = handleBoardImg_(p);
        break;
      case 'agent_guide':
        out = handleAgentGuide_(p);
        break;
      default:
        throw new Error('알 수 없는 action 입니다: ' + action);
    }
    out.ok = (out.ok === undefined) ? true : out.ok;
    out.action = action;
    out.method = method;
    out.serverTime = Date.now();
    return json_(out, callback);
  } catch (err) {
    return json_({
      ok: false,
      action: action,
      method: method,
      error: String((err && err.message) || err),
      serverTime: Date.now()
    }, callback);
  }
}

/* =============================================================================
 *  2. 핸들러
 * ==========================================================================*/

function handlePing_() {
  var ctx = ensureSetup_();
  var rooms = readRooms_(ctx.ss);
  return {
    ok: true,
    app: 'AP AI 오피스',
    version: APP_VERSION,
    mode: 'live',
    rooms: rooms.length,
    messages: countRows_(ctx.ss, 'Messages'),
    tasks: countRows_(ctx.ss, 'Tasks'),
    timezone: Session.getScriptTimeZone(),
    note: '키는 편집기에서 showKeys() 실행 후 로그에서 확인하세요.'
  };
}

function handleSetup_(p) {
  var ctx = ensureSetup_();
  var adminKey = ctx.props.getProperty(PROP_ADMIN_KEY);
  var out = {
    ok: true,
    setup: true,
    initialized: true,
    spreadsheetId: ctx.ss.getId(),
    rooms: readRooms_(ctx.ss).length
  };
  if (String(p.k || '') === adminKey) {
    out.adminKey = adminKey;
    out.agentKey = ctx.props.getProperty(PROP_AGENT_KEY);
    out.warning = '이 응답에는 키가 들어 있습니다. 관리자만 보고, 공개 저장소나 단톡방에 올리지 마세요.';
  } else {
    out.note = '설치가 완료되어 있습니다. 키는 Apps Script 편집기에서 showKeys() 를 실행한 뒤 로그에서 확인하세요.';
  }
  return out;
}

function handleKeys_() {
  var props = PropertiesService.getScriptProperties();
  var boardKeys = {};
  var bk = { pickle: 'APAO_BOARD_KEY_PICKLE', muse: 'APAO_BOARD_KEY_MUSE', gemini: 'APAO_BOARD_KEY_GEMINI', instinct: 'APAO_BOARD_KEY_INSTINCT' };
  Object.keys(bk).forEach(function (c) { boardKeys[c] = props.getProperty(bk[c]) || ''; });
  return {
    ok: true,
    adminKey: props.getProperty(PROP_ADMIN_KEY),
    agentKey: props.getProperty(PROP_AGENT_KEY),
    boardKeys: boardKeys,
    boardPublicBase: props.getProperty('APAO_BOARD_PUBLIC_BASE') || '',
    spreadsheetId: props.getProperty(PROP_SS)
  };
}

function handleState_() {
  var ctx = ensureSetup_();
  var rooms = readRooms_(ctx.ss);
  var messages = readMessages_(ctx.ss);
  var tasks = readTasks_(ctx.ss);
  var agents = readAgents_(ctx.ss);

  var byRoom = {};
  rooms.forEach(function (r) { byRoom[r.id] = []; });
  messages.forEach(function (m) {
    if (!byRoom[m.room]) byRoom[m.room] = [];
    byRoom[m.room].push(m);
  });
  Object.keys(byRoom).forEach(function (rid) {
    byRoom[rid] = byRoom[rid].slice(-60); // 방마다 최근 60건
  });

  return {
    ok: true,
    rooms: rooms,
    messages: byRoom,
    tasks: tasks,
    agents: agents,
    serverTime: Date.now()
  };
}

/**
 * AI 앱이 "새 메시지 확인" 할 때 쓰는 엔드포인트.
 *   ?action=read&room=hq&k=KEY&agent=claude&since=1700000000000
 * since 를 주면 그 이후 메시지만, 없으면 최근 30건을 돌려줍니다.
 */
function handleRead_(p) {
  var ctx = ensureSetup_();
  var roomId = String(p.room || 'hq');
  var room = findRoom_(ctx.ss, roomId);
  if (!room) throw new Error('없는 방입니다: ' + roomId + ' (state 로 방 목록을 확인하세요)');

  var since = Number(p.since || 0) || 0;
  var agentId = String(p.agent || '');
  var all = readMessages_(ctx.ss).filter(function (m) { return m.room === roomId; });

  var picked;
  if (since > 0) {
    picked = all.filter(function (m) { return Number(m.ts) > since; });
  } else {
    picked = all.slice(-MAX_MESSAGES_PER_ROOM_READ);
  }

  var nextSince = picked.length ? Math.max.apply(null, picked.map(function (m) { return Number(m.ts); })) : since;

  var myTasks = readTasks_(ctx.ss).filter(function (t) {
    if (!agentId) return t.status !== '완료';
    return t.assignee === agentId && t.status !== '완료';
  });

  var mentioned = picked.filter(function (m) {
    if (!agentId) return false;
    var name = (AGENT_INFO[agentId] && AGENT_INFO[agentId].name) || agentId;
    return String(m.text || '').indexOf('@' + name) >= 0 || String(m.text || '').indexOf('@다들') >= 0;
  }).length;

  var url = ScriptApp.getService().getUrl();
  return {
    ok: true,
    room: room,
    rooms: readRooms_(ctx.ss),
    messages: picked,
    mentioned: mentioned,
    nextSince: nextSince,
    myTasks: myTasks,
    playbookSummary: getPlaybookSummary_(),
    playbookUrl: url + '?action=playbook',
    hint: '답장: GET ' + url + '?action=send&room=' + roomId + '&k=키&agent=' + (agentId || 'claude') +
          '&text=답변  /  POST 는 {"action":"send","room":"' + roomId + '","k":"키","text":"답변"}',
    serverTime: Date.now()
  };
}

/**
 * 메시지 저장. GET/POST 둘 다 지원하며 한글은 URL 인코딩된 그대로 안전하게 저장됩니다.
 */
function handleSend_(p) {
  var ctx = ensureSetup_();
  var roomId = String(p.room || 'hq');
  if (!findRoom_(ctx.ss, roomId)) throw new Error('없는 방입니다: ' + roomId);

  var text = String(p.text == null ? '' : p.text).trim();
  if (!text) throw new Error('text 가 비어 있습니다.');
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT);

  var agentId = String(p.agent || '').trim();
  var role = String(p.role || (agentId && agentId !== 'hyunyul' ? 'ai' : 'me'));
  var author = String(p.author || '').trim();
  if (!author) {
    author = (agentId && AGENT_INFO[agentId] && AGENT_INFO[agentId].name) ||
             (agentId === 'hyunyul' ? '김현율' : '') || '외부 AI';
  }

  var now = Date.now();
  var msg = {
    id: 'm-' + Utilities.getUuid().slice(0, 8),
    room: roomId,
    author: author,
    agentId: agentId,
    role: role,
    text: text,
    ts: now
  };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    appendRow_(ctx.ss, 'Messages', [
      msg.id, msg.room, msg.author, msg.agentId, msg.role, msg.text, msg.ts,
      Utilities.formatDate(new Date(now), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss')
    ]);
    if (agentId && AGENT_INFO[agentId]) touchAgent_(ctx.ss, agentId, '답변 완료', now);
  } finally {
    lock.releaseLock();
  }

  return { ok: true, message: msg, room: roomId };
}

function handleTaskUpsert_(p) {
  var ctx = ensureSetup_();
  var task = p.task;
  if (typeof task === 'string') {
    try { task = JSON.parse(task); } catch (e) { task = null; }
  }
  if (!task || !task.title) throw new Error('task.title 이 필요합니다.');

  var now = Date.now();
  var id = String(task.id || ('t-' + Utilities.getUuid().slice(0, 8)));
  var row = {
    id: id,
    title: String(task.title).slice(0, 300),
    assignee: String(task.assignee || 'pickle'),
    priority: String(task.priority || '보통'),
    status: String(task.status || '대기'),
    detail: String(task.detail || '').slice(0, 2000),
    createdAt: Number(task.createdAt || now),
    updatedAt: now
  };
  if (TASK_STATUS.indexOf(row.status) < 0) row.status = '대기';

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    upsertRow_(ctx.ss, 'Tasks', 'id', id, [
      row.id, row.title, row.assignee, row.priority, row.status, row.detail, row.createdAt, row.updatedAt
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true, task: row };
}

function handleAgentStatus_(p) {
  var ctx = ensureSetup_();
  var agentId = String(p.agent || '');
  if (!agentId) throw new Error('agent 가 필요합니다.');
  var status = String(p.status || '대기 중');
  if (STATUS_LIST.indexOf(status) < 0) status = '대기 중';

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    touchAgent_(ctx.ss, agentId, status, Date.now());
  } finally {
    lock.releaseLock();
  }
  return { ok: true, agent: agentId, status: status };
}

/* =============================================================================
 *  3. 스프레드시트 · 시트 관리
 * ==========================================================================*/

function ensureSetup_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty(PROP_SS);
  var ss = null;
  var created = false;

  if (ssId) {
    try { ss = SpreadsheetApp.openById(ssId); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('AP AI 오피스 데이터 (' +
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') + ')');
    props.setProperty(PROP_SS, ss.getId());
    created = true;
  }

  if (!props.getProperty(PROP_ADMIN_KEY)) props.setProperty(PROP_ADMIN_KEY, 'apao-admin-' + randomKey_());
  if (!props.getProperty(PROP_AGENT_KEY)) props.setProperty(PROP_AGENT_KEY, 'apao-agent-' + randomKey_());

  ensureSheet_(ss, 'Rooms', ['id', 'name', 'note', 'createdAt']);
  ensureSheet_(ss, 'Messages', ['id', 'room', 'author', 'agentId', 'role', 'text', 'ts', 'createdAtText']);
  ensureSheet_(ss, 'Tasks', ['id', 'title', 'assignee', 'priority', 'status', 'detail', 'createdAt', 'updatedAt']);
  ensureSheet_(ss, 'Agents', ['id', 'name', 'role', 'status', 'lastSeen', 'note']);

  if (created) {
    seedRooms_(ss);
    seedAgents_(ss);
  }

  return { ss: ss, props: props };
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#ffe3ef');
    return sh;
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

function seedRooms_(ss) {
  var sh = ss.getSheetByName('Rooms');
  var existing = readRooms_(ss);
  if (existing.length) return;
  var now = new Date();
  DEFAULT_ROOMS.forEach(function (r) {
    sh.appendRow([r.id, r.name, '', now]);
  });
}

function seedAgents_(ss) {
  var sh = ss.getSheetByName('Agents');
  var existing = readAgents_(ss);
  if (existing.length) return;
  Object.keys(AGENT_INFO).forEach(function (id) {
    sh.appendRow([id, AGENT_INFO[id].name, AGENT_INFO[id].role, '대기 중', '', '']);
  });
}

function readRooms_(ss) {
  return readTable_(ss, 'Rooms').map(function (r) {
    return { id: String(r.id), name: String(r.name || r.id), note: String(r.note || '') };
  });
}

function findRoom_(ss, id) {
  var rooms = readRooms_(ss);
  for (var i = 0; i < rooms.length; i++) if (rooms[i].id === id) return rooms[i];
  return null;
}

function readMessages_(ss) {
  return readTable_(ss, 'Messages').map(function (r) {
    return {
      id: String(r.id),
      room: String(r.room),
      author: String(r.author || ''),
      agentId: String(r.agentId || ''),
      role: String(r.role || 'ai'),
      text: String(r.text || ''),
      ts: Number(r.ts) || 0
    };
  }).filter(function (m) { return m.id && m.room; })
    .sort(function (a, b) { return a.ts - b.ts; });
}

function readTasks_(ss) {
  return readTable_(ss, 'Tasks').map(function (r) {
    return {
      id: String(r.id),
      title: String(r.title || ''),
      assignee: String(r.assignee || ''),
      priority: String(r.priority || '보통'),
      status: TASK_STATUS.indexOf(String(r.status)) >= 0 ? String(r.status) : '대기',
      detail: String(r.detail || ''),
      createdAt: Number(r.createdAt) || 0,
      updatedAt: Number(r.updatedAt) || 0
    };
  }).filter(function (t) { return t.id; });
}

function readAgents_(ss) {
  return readTable_(ss, 'Agents').map(function (r) {
    return {
      id: String(r.id),
      name: String(r.name || r.id),
      role: String(r.role || ''),
      status: String(r.status || '대기 중'),
      lastSeen: Number(r.lastSeen) || 0,
      note: String(r.note || '')
    };
  }).filter(function (a) { return a.id; });
}

function readTable_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) return [];
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (!row || row.join('') === '') continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) obj[String(headers[c])] = row[c];
    rows.push(obj);
  }
  return rows;
}

function appendRow_(ss, name, values) {
  var sh = ss.getSheetByName(name);
  sh.appendRow(values);
}

function upsertRow_(ss, name, keyCol, keyValue, values) {
  var sh = ss.getSheetByName(name);
  var valuesAll = sh.getDataRange().getValues();
  var headers = valuesAll[0];
  var keyIndex = headers.indexOf(keyCol);
  for (var i = 1; i < valuesAll.length; i++) {
    if (String(valuesAll[i][keyIndex]) === String(keyValue)) {
      sh.getRange(i + 1, 1, 1, values.length).setValues([values]);
      return i + 1;
    }
  }
  sh.appendRow(values);
  return valuesAll.length + 1;
}

function touchAgent_(ss, agentId, status, ts) {
  var sh = ss.getSheetByName('Agents');
  var valuesAll = sh.getDataRange().getValues();
  var headers = valuesAll[0];
  var idIdx = headers.indexOf('id');
  var stIdx = headers.indexOf('status');
  var seenIdx = headers.indexOf('lastSeen');
  for (var i = 1; i < valuesAll.length; i++) {
    if (String(valuesAll[i][idIdx]) === agentId) {
      sh.getRange(i + 1, stIdx + 1).setValue(status);
      sh.getRange(i + 1, seenIdx + 1).setValue(ts);
      return;
    }
  }
  var info = AGENT_INFO[agentId] || { name: agentId, role: '' };
  sh.appendRow([agentId, info.name, info.role, status, ts, '']);
}

function countRows_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) return 0;
  return Math.max(0, sh.getLastRow() - 1);
}

/* =============================================================================
 *  4. 키 · 보안
 * ==========================================================================*/

function requireKey_(k) {
  var props = PropertiesService.getScriptProperties();
  ensureSetup_();
  var agentKey = props.getProperty(PROP_AGENT_KEY);
  var adminKey = props.getProperty(PROP_ADMIN_KEY);
  var given = String(k || '');
  if (!given) throw new Error('키가 없습니다. 요청에 k=AGENT_KEY 를 넣어 주세요.');
  if (given === agentKey) return 'agent';
  if (given === adminKey) return 'admin';
  throw new Error('키가 올바르지 않습니다. (AGENT_KEY 확인 필요)');
}

function requireAdmin_(k) {
  var props = PropertiesService.getScriptProperties();
  ensureSetup_();
  var adminKey = props.getProperty(PROP_ADMIN_KEY);
  if (String(k || '') !== adminKey) throw new Error('관리자 키가 필요합니다.');
  return 'admin';
}

function randomKey_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 20);
}

/** 편집기에서 직접 실행: 생성된 키를 로그로 보여 줍니다. */
function showKeys() {
  var ctx = ensureSetup_();
  var props = ctx.props;
  var adminKey = props.getProperty(PROP_ADMIN_KEY);
  var agentKey = props.getProperty(PROP_AGENT_KEY);
  var url = ScriptApp.getService().getUrl();
  Logger.log('──────────────────────────────────────────────');
  Logger.log('AP AI 오피스 키');
  Logger.log('ADMIN_KEY : ' + adminKey);
  Logger.log('AGENT_KEY : ' + agentKey);
  Logger.log('스프레드시트: https://docs.google.com/spreadsheets/d/' + ctx.ss.getId());
  Logger.log('웹앱 주소  : ' + url);
  Logger.log('오피스 주소: https://hyunyul89-design.github.io/ap-ai-office/#k=' + agentKey + '&api=' + url);
  Logger.log('──────────────────────────────────────────────');
  return { adminKey: adminKey, agentKey: agentKey, url: url };
}

/** 편집기에서 직접 실행: 키를 새로 발급합니다. (기존 연결 문구는 무효가 됩니다) */
function rotateKeys() {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_ADMIN_KEY, 'apao-admin-' + randomKey_());
  props.setProperty(PROP_AGENT_KEY, 'apao-agent-' + randomKey_());
  return showKeys();
}

/* =============================================================================
 *  5. 응답 · 교육서
 * ==========================================================================*/

function json_(obj, callback) {
  var body = JSON.stringify(obj);
  if (callback) {
    // JSONP (디버깅용 · GET 에서만)
    return ContentService
      .createTextOutput(String(callback).replace(/[^\w.$]/g, '') + '(' + body + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

function getPlaybookSummary_() {
  return [
    'AP파트너 교육 매뉴얼 요약',
    '1) 금지어 0건: 부동산·투자·권리금·보증금·바닥권·임대·월세·매매',
    '   → 시설·영업권 / 점포 예치금 / 점포 사용료 / 초기 인수 비용 / 점포 양도 컨설팅',
    '2) 숫자는 물건표 원본만. 없는 숫자·근처 역·매출 사유 지어내기 금지',
    '3) 블로그 2곳은 한 줄도 겹치지 않게(제목·도입 4줄·마무리), 제목과 첫 훅은 시설·영업권 금액 중심 + (점포 예치금 별도)',
    '4) 스레드: 친근한 반말 구어체, 금액은 1원까지 정확',
    '5) 답은 1~2턴 안에 결론만, 처리할 게 없으면 "대기"'
  ].join('\n');
}

/**
 * 교육서 원문. 저장소 docs/ai-delegation-playbook.md 와 같은 내용입니다.
 * (원문을 고치면 여기도 같이 고쳐 주세요.)
 */
function getPlaybook_() {
  return PLAYBOOK_TEXT_;
}

/* 교육서 원문 (저장소 docs/ai-delegation-playbook.md 와 같은 내용) */
var PLAYBOOK_TEXT_ = "# AP파트너 전담 AI 협업·교육 매뉴얼 (v1.0)\n\n이 문서는 피클(총괄 팀장)이 외부 AI(클로드·챗GPT·제미나이·Cue 등)에게 AP파트너 원고 작성·리서치·아이디어 작업을 분배할 때 **반드시 함께 전달하는 표준 규칙서**입니다.\n\n---\n\n## 1. 절대 금지어 (1건도 쓰면 안 됨)\n블로그·인스타·스레드·고객 화면(사이트) 본문 및 제목에 아래 단어를 절대 사용하지 않습니다.\n- `부동산`, `투자`, `권리금`, `보증금`, `바닥권`, `임대`, `월세`, `매매`\n\n### 대체 순화 표현 (반드시 이 표현만 사용)\n- 권리금 → **`시설·영업권`**\n- 보증금 → **`점포 예치금`**\n- 월세 → **`점포 사용료`**\n- 투자금 / 창업 비용 → **`초기 인수 비용`**\n- 부동산 / 중개 → **`점포 양도 컨설팅`**, **`현장 실사`**\n\n---\n\n## 2. 채널별 금액·표기 원칙\n- **홍보 사이트 (`apchangup.com`)**: `총 초기 인수 비용` (`시설·영업권 + 점포 예치금` 합산) 기준 표기, 고객 화면은 **`점포`** 용어 통일, 실제 **지점명·상세 주소 비공개** (`시/구 + 상권 성격`만 노출).\n- **네이버 블로그 2곳 (`에이피파트너` · `창업의 법칙`)**:\n  - 제목과 첫 훅은 **`시설·영업권` 금액만 앞세우고** `(점포 예치금 별도)`를 작게 표기.\n  - **2곳 글 완전 분리**: 제목·소제목·도입 첫 4줄·본문 전개·마무리 멘트까지 **한 줄도 겹치지 않게** 작성. (한쪽은 수익·운영 관점, 다른 쪽은 상권·계약·리스크 점검 관점 등 각도 분리)\n  - 본문 하단에 `https://apchangup.com/?id=AP-xxx` 사이트 유입 링크 **1곳** 포함.\n  - 명함 연락처(`010-2885-5553`, 카톡 `hyunyul89`) 안내 포함.\n- **인스타그램 릴스 (`@ap_artners`)**: 핵심 수치 훅 + 실사 포인트 + 해시태그 + 사이트 링크.\n- **스레드 (`@ap_artners`)**: **친근한 반말 구어체** + **숫자는 1원도 틀리지 않게 정확히** 표기.\n\n---\n\n## 3. 숫자·팩트 엄수 원칙\n- 원가·매출·경비·예상 수익·평수·좌석·배달 비중·로열티는 **원본 물건표에 적힌 숫자만** 사용.\n- 물건표에 없는 숫자·근처 역·매출 사유를 지어내지 않음.\n- 로열티·프랜차이즈 합계금 등이 총경비에 미포함된 경우 반드시 별도 명시.\n\n---\n\n## 4. 작업 분배 & 토큰 절약 규칙\n- 외부 AI에게 맡길 일: ① 블로그 2편 차별화 초안 작성, ② 스레드 반말 카피 초안, ③ 상권/브랜드 트렌드 리서치, ④ 신규 마케팅 아이디어·반박 검토.\n- 피클(총괄)이 직접 처리할 일: ① 물건표 원본 판독·수치 검증, ② 금지어 0건 최종 검수, ③ 브라우저 실행(블로그 예약·인스타·스레드·사이트 배포·서치콘솔).";

/* =============================================================================
 *  6. 설치 도우미
 * ==========================================================================*/

/**
 * 편집기에서 한 번 실행하면 스프레드시트·시트·키를 모두 만들고 로그에 안내를 남깁니다.
 */
function install() {
  var ctx = ensureSetup_();
  var url = ScriptApp.getService().getUrl();
  Logger.log('설치 완료');
  Logger.log('스프레드시트: https://docs.google.com/spreadsheets/d/' + ctx.ss.getId());
  Logger.log('웹앱 주소: ' + url);
  Logger.log('※ 위 주소가 비어 있으면 [배포] → [새 배포] → 웹 앱 → 액세스: 모든 사용자 로 배포하세요.');
  showKeys();
  return ctx.ss.getId();
}

/* =============================================================================
 *  7. AI 중계 보드 (피클 · Muse · 제미나이 · Instinct 4칸) 백엔드
 * -----------------------------------------------------------------------------
 *  모든 action 은 GET 쿼리와 POST JSON 본문 둘 다 지원한다.
 *  보안 권장: 주소에 키를 넣지 않는 POST JSON 본문 인증을 사용한다.
 *    POST <API>  Content-Type: text/plain;charset=utf-8  body={"action":"board_state","key":"KEY"}
 *  (?key= 쿼리는 기존 연동 호환용으로만 남아 있다.)
 *
 *  POST {action:'board_state', key}                 전체 대화 + 상태 스냅샷
 *  POST {action:'board_pending', key, col}          미응답 질문 Y/N + 목록 (+ 하트비트 기록)
 *  POST {action:'board_send', key, col, kind, text, image?, replyTo?}
 *       ↳ col='gemini' 이고 kind='me' 이면 같은 요청에서 Gemini 자동 답변을 생성해
 *         gemini 칸에 board_reply(auto:true)로 바로 등록한다. (상태는 '감시 중' 유지)
 *  POST {action:'board_reply', key, col, text, replyTo?, image?, auto?}   AI 답 등록
 *  POST {action:'board_pin', key, id, pinned}       고정/해제 (마스터만)
 *  POST {action:'board_clear', key, col}            칸 대화 비우기 (마스터만)
 *  POST {action:'board_status', key, col, status}   에이전트 상태(감시 중/답변 작성 중/대기)
 *  POST {action:'board_img', key, id}               첨부 이미지(base64 JSON)
 *  POST {action:'agent_guide', col}                 에이전트용 연결 가이드
 *  POST {action:'board_setup', k:ADMIN_KEY, publicBase?, geminiKey?, rotate?}   보드 초기 설정(관리자)
 *
 *  인증: POST 본문 key (권장) 또는 ?key=(구형 호환), 마스터 키 = 기존 AGENT_KEY / ADMIN_KEY
 *   · 마스터 키 = 모든 칸 읽기·쓰기, 고정, 비우기
 *   · 에이전트 키 = 칸별 전용(피클/Muse/제미나이/Instinct) → 전체 읽기 + 자기 칸에 AI 답·상태만 쓰기
 * ==========================================================================*/

var BOARD_COL_IDS = ['pickle', 'muse', 'gemini', 'instinct'];
var BOARD_COL_NAMES = { pickle: '피클', muse: 'Muse', gemini: '제미나이', instinct: 'Instinct' };
var BOARD_STATUS_LIST = ['감시 중', '답변 작성 중', '대기'];
var BOARD_SHEET = 'Board';
var BOARD_HEADERS = ['id', 'col', 'kind', 'text', 'ts', 'auto', 'pinned', 'replyTo', 'mediaId', 'mediaMime', 'author', 'updatedAt'];
var BOARD_KEY_PROP = { pickle: 'APAO_BOARD_KEY_PICKLE', muse: 'APAO_BOARD_KEY_MUSE', gemini: 'APAO_BOARD_KEY_GEMINI', instinct: 'APAO_BOARD_KEY_INSTINCT' };
var BOARD_REV_PROP = 'APAO_BOARD_REV';
var BOARD_PUBLIC_BASE_PROP = 'APAO_BOARD_PUBLIC_BASE';
var BOARD_IMG_SHEET = 'BoardImg';
var BOARD_IMG_HEADERS = ['mediaId', 'seq', 'mime', 'data'];
var BOARD_IMG_CHUNK = 40000;
var BOARD_MAX_TEXT = 30000;
var BOARD_STATE_CAP = 300;

/* ── 제미나이 자동 답변 (Gemini API) ─────────────────────────────────────── */
var PROP_GEMINI_API_KEY = 'APAO_GEMINI_API_KEY';
var BOARD_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
var BOARD_GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models/';
var BOARD_GEMINI_SYSTEM = [
  '너는 "제미나이" 칸이다. 현율님(프랜차이즈 매장 양도양수·창업 컨설팅, 브랜드 에이피파트너)의 AP AI 오피스 AI 중계 보드에서 리서치·사실 확인·숫자 원본 대조를 담당한다.',
  '답변 규칙:',
  '- 한국어로 간결하게, 핵심을 먼저 1~2문단으로 답한다. 목록·표는 짧게.',
  '- 질문과 대화 맥락에 주어진 내용 및 확실한 사실만 사용한다. 모르는 것은 모른다고 말하고, 숫자·출처·매장명을 지어내지 않는다.',
  '- 돈 쓰기, 예약·계약 확정, 계정 변경, 외부 발송, 삭제처럼 되돌리기 힘든 일은 대신 실행하지 말고, 필요하면 현율님께 확인하라고 답한다.',
  '- 이미지(캡쳐)가 첨부되면 이미지 속 글자·숫자·상황을 읽어 질문과 연결해 설명한다.',
  '- 인사말·자기소개·사족은 생략하고 바로 답한다.'
].join('\n');

function boardGeminiKey_(props) {
  return String(props.getProperty(PROP_GEMINI_API_KEY) || props.getProperty('GEMINI_API_KEY') || '').trim();
}

function boardClearProp_(col) { return 'APAO_BOARD_CLEAR_' + String(col).toUpperCase(); }
function boardStatusProp_(col) { return 'APAO_BOARD_STATUS_' + String(col).toUpperCase(); }

function ensureBoardSetup_() {
  var ctx = ensureSetup_();
  var props = ctx.props;
  BOARD_COL_IDS.forEach(function (c) {
    if (!props.getProperty(BOARD_KEY_PROP[c])) {
      props.setProperty(BOARD_KEY_PROP[c], 'apab-' + c + '-' + randomKey_());
    }
  });
  ensureBoardSheet_(ctx.ss);
  ensureBoardImgSheet_(ctx.ss);
  return { ss: ctx.ss, props: props };
}

function ensureBoardImgSheet_(ss) {
  var sh = ss.getSheetByName(BOARD_IMG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(BOARD_IMG_SHEET);
    sh.appendRow(BOARD_IMG_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, BOARD_IMG_HEADERS.length).setFontWeight('bold').setBackground('#ffe3ef');
  }
  return sh;
}

function ensureBoardSheet_(ss) {
  var sh = ss.getSheetByName(BOARD_SHEET);
  if (!sh) {
    sh = ss.insertSheet(BOARD_SHEET);
    sh.appendRow(BOARD_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, BOARD_HEADERS.length).setFontWeight('bold').setBackground('#ffe3ef');
  }
  return sh;
}

function boardKeyFrom_(p) {
  var v = (p && (p.key || p.k || p.board_key || p.boardKey || p['x-board-key'] || p.x_board_key || p.xboardkey || p.authorization || p.auth)) || '';
  v = String(v).trim();
  if (/^Bearer\s+/i.test(v)) v = v.replace(/^Bearer\s+/i, '').trim();
  return v;
}

/** 키를 확인하고 {role:'master'|'agent', col:'pickle'|'muse'|'gemini'|'instinct'|null, ss, props} 를 돌려줍니다. */
function boardActor_(p) {
  var ctx = ensureBoardSetup_();
  var props = ctx.props;
  var given = boardKeyFrom_(p);
  if (!given) throw new Error('인증 키가 없습니다. ?key=KEY (또는 본문 key) 를 넣어 주세요.');
  if (given === props.getProperty(PROP_ADMIN_KEY) || given === props.getProperty(PROP_AGENT_KEY)) {
    return { role: 'master', col: null, ss: ctx.ss, props: props };
  }
  for (var i = 0; i < BOARD_COL_IDS.length; i++) {
    var c = BOARD_COL_IDS[i];
    var k = props.getProperty(BOARD_KEY_PROP[c]);
    if (k && given === k) return { role: 'agent', col: c, ss: ctx.ss, props: props };
  }
  throw new Error('키가 올바르지 않습니다.');
}

function bumpBoardRev_(props) {
  var rev = (Number(props.getProperty(BOARD_REV_PROP)) || 0) + 1;
  props.setProperty(BOARD_REV_PROP, String(rev));
  return rev;
}

function boardParseStatus_(props, col) {
  var raw = props.getProperty(boardStatusProp_(col));
  var st = { status: '', lastCheck: 0, updatedAt: 0 };
  if (raw) {
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        st.status = String(o.status || '');
        st.lastCheck = Number(o.lastCheck) || 0;
        st.updatedAt = Number(o.updatedAt) || 0;
      }
    } catch (e) {}
  }
  return st;
}

function readBoardRows_(ss) {
  var sh = ensureBoardSheet_(ss);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var start = Math.max(2, last - 1500 + 1);
  var vals = sh.getRange(start, 1, last - start + 1, BOARD_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var r = vals[i];
    if (!r || String(r[0] || '') === '') continue;
    out.push({
      id: String(r[0]),
      col: String(r[1] || ''),
      kind: String(r[2] || 'me'),
      text: String(r[3] || ''),
      ts: Number(r[4]) || 0,
      auto: (r[5] === true || String(r[5]) === '1' || String(r[5]) === 'true'),
      pinned: (r[6] === true || String(r[6]) === '1' || String(r[6]) === 'true'),
      replyTo: String(r[7] || ''),
      mediaId: String(r[8] || ''),
      mediaMime: String(r[9] || ''),
      author: String(r[10] || '')
    });
  }
  out.sort(function (a, b) { return a.ts - b.ts; });
  return out;
}

function boardMsgOut_(m) {
  return {
    id: m.id, col: m.col, kind: m.kind, text: m.text, ts: m.ts,
    auto: m.auto, pinned: m.pinned, replyTo: m.replyTo,
    mediaId: m.mediaId, mediaMime: m.mediaMime, hasImage: !!m.mediaId,
    author: m.author
  };
}

function boardPendingItems_(rows, col, clearedAt) {
  var lastAiTs = 0;
  var msgs = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.col !== col || r.ts <= clearedAt) continue;
    msgs.push(r);
    if (r.kind === 'ai' && r.ts > lastAiTs) lastAiTs = r.ts;
  }
  var items = [];
  for (var j = 0; j < msgs.length; j++) {
    if (msgs[j].kind === 'me' && msgs[j].ts > lastAiTs) items.push(msgs[j]);
  }
  return items;
}

function handleBoardSetup_(p) {
  var ctx = ensureBoardSetup_();
  var props = ctx.props;
  var base = String(p.publicBase || p.base || '').trim();
  if (base) props.setProperty(BOARD_PUBLIC_BASE_PROP, base.replace(/\/+$/, ''));
  if (String(p.reset || '') === '1') {
    BOARD_COL_IDS.forEach(function (c) { props.setProperty(BOARD_KEY_PROP[c], 'apab-' + c + '-' + randomKey_()); });
  }
  // 특정 칸 키만 재발급: rotate=instinct 또는 rotate=instinct,gemini
  var rotated = [];
  String(p.rotate || '').split(',').forEach(function (raw) {
    var c = String(raw || '').trim().toLowerCase();
    if (BOARD_COL_IDS.indexOf(c) >= 0 && rotated.indexOf(c) < 0) {
      props.setProperty(BOARD_KEY_PROP[c], 'apab-' + c + '-' + randomKey_());
      rotated.push(c);
    }
  });
  // Gemini API 키 설정(관리자만, 값은 응답에 되돌려주지 않음)
  var gk = String(p.geminiKey || '').trim();
  if (gk) props.setProperty(PROP_GEMINI_API_KEY, gk);
  var keys = {};
  BOARD_COL_IDS.forEach(function (c) { keys[c] = props.getProperty(BOARD_KEY_PROP[c]); });
  bumpBoardRev_(props);
  return {
    ok: true,
    spreadsheetId: ctx.ss.getId(),
    boardKeys: keys,
    rotated: rotated,
    geminiConfigured: !!boardGeminiKey_(props),
    masterKey: '기존 AGENT_KEY / ADMIN_KEY 가 마스터 키입니다.',
    publicBase: props.getProperty(BOARD_PUBLIC_BASE_PROP) || '',
    columns: BOARD_COL_IDS.map(function (c) { return { id: c, name: BOARD_COL_NAMES[c] }; })
  };
}

function handleBoardState_(p) {
  var actor = boardActor_(p);
  var ss = actor.ss, props = actor.props;
  var rev = String(props.getProperty(BOARD_REV_PROP) || '0');
  var cache = CacheService.getScriptCache();
  var ck = 'apao_board_state_v2_' + rev;
  var hit = null;
  if (String(p.nocache || '') !== '1') {
    try { hit = cache.get(ck); } catch (e) {}
  }
  if (hit) {
    try {
      var cached = JSON.parse(hit);
      cached.viewer = { role: actor.role, col: actor.col };
      cached.cached = true;
      return cached;
    } catch (e) {}
  }

  var rows = readBoardRows_(ss);
  var cols = {};
  BOARD_COL_IDS.forEach(function (cid) {
    var clearedAt = Number(props.getProperty(boardClearProp_(cid)) || 0) || 0;
    var msgs = [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].col === cid && rows[i].ts > clearedAt) msgs.push(boardMsgOut_(rows[i]));
    }
    if (msgs.length > BOARD_STATE_CAP) msgs = msgs.slice(-BOARD_STATE_CAP);
    var pendingItems = boardPendingItems_(rows, cid, clearedAt);
    var st = boardParseStatus_(props, cid);
    cols[cid] = {
      id: cid,
      name: BOARD_COL_NAMES[cid],
      clearedAt: clearedAt,
      messages: msgs,
      pending: pendingItems.length ? 'Y' : 'N',
      pendingCount: pendingItems.length,
      lastCheck: st.lastCheck,
      status: st.status || ''
    };
  });

  var out = {
    ok: true,
    board: { name: 'AI 중계 보드', version: '1.0' },
    columns: cols,
    viewer: { role: actor.role, col: actor.col }
  };
  try {
    var js = JSON.stringify(out);
    if (js.length < 95000) cache.put(ck, js, 120);
  } catch (e) {}
  return out;
}

function handleBoardPending_(p) {
  var actor = boardActor_(p);
  var ss = actor.ss, props = actor.props;
  var col = String(p.col || actor.col || 'pickle').toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / gemini / instinct 중 하나여야 합니다.');
  if (actor.role === 'agent' && col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸만 확인할 수 있습니다.');

  var now = Date.now();
  var st = boardParseStatus_(props, col);
  st.lastCheck = now;
  st.updatedAt = now;
  if (p.status && BOARD_STATUS_LIST.indexOf(String(p.status)) >= 0) st.status = String(p.status);
  else if (!st.status) st.status = '감시 중';
  props.setProperty(boardStatusProp_(col), JSON.stringify(st));
  bumpBoardRev_(props);

  var clearedAt = Number(props.getProperty(boardClearProp_(col)) || 0) || 0;
  var rows = readBoardRows_(ss);
  var items = boardPendingItems_(rows, col, clearedAt);
  var itemsOut = items.slice(-30).map(function (m) {
    return {
      id: m.id, text: m.text, ts: m.ts, author: m.author, auto: m.auto,
      replyTo: m.replyTo, mediaId: m.mediaId, hasImage: !!m.mediaId
    };
  });
  return {
    ok: true,
    col: col,
    pending: items.length ? 'Y' : 'N',
    count: items.length,
    items: itemsOut,
    status: st.status,
    lastCheck: st.lastCheck,
    clearedAt: clearedAt
  };
}

function appendBoardMessage_(ss, props, msg, updatedAt) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureBoardSheet_(ss).appendRow([
      msg.id, msg.col, msg.kind, msg.text, msg.ts, msg.auto ? 1 : 0, msg.pinned ? 1 : 0,
      msg.replyTo, msg.mediaId, msg.mediaMime, msg.author, updatedAt || msg.ts
    ]);
    bumpBoardRev_(props);
  } finally {
    lock.releaseLock();
  }
}

function handleBoardSend_(p, forcedKind, colDefault) {
  var actor = boardActor_(p);
  var ss = actor.ss, props = actor.props;
  var col = String(forcedKind ? (p.col || colDefault || actor.col || 'pickle') : (p.col || colDefault || actor.col || '')).toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / gemini / instinct 중 하나여야 합니다.');
  var kind = String(forcedKind || p.kind || (actor.role === 'agent' ? 'ai' : 'me')).toLowerCase();
  if (kind !== 'me' && kind !== 'ai') kind = 'me';
  if (actor.role === 'agent') {
    if (col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸에만 쓸 수 있습니다.');
    if (kind !== 'ai') throw new Error('에이전트 키는 AI 답(ai)만 등록할 수 있습니다.');
  }

  var text = String(p.text == null ? '' : p.text).trim();
  var image = p.image ? String(p.image) : '';
  if (!text && !image) throw new Error('text 가 비어 있습니다.');
  if (text.length > BOARD_MAX_TEXT) text = text.slice(0, BOARD_MAX_TEXT);

  var media = { id: '', mime: '' };
  if (image) media = saveBoardImage_(ss, image);

  var now = Date.now();
  var author = String(p.author || '').trim() || (kind === 'ai' ? BOARD_COL_NAMES[col] : '김현율');
  var autoParam = String(p.auto);
  var auto = (p.auto === false || autoParam === '0' || autoParam === 'false') ? false
           : (p.auto === true || autoParam === '1' || autoParam === 'true' || actor.role === 'agent');

  var msg = {
    id: 'b-' + Utilities.getUuid().slice(0, 8),
    col: col, kind: kind, text: text, ts: now, auto: auto, pinned: false,
    replyTo: String(p.replyTo || '').trim(), mediaId: media.id, mediaMime: media.mime,
    author: author
  };

  appendBoardMessage_(ss, props, msg, now);

  var out = { ok: true, col: col, message: boardMsgOut_(msg) };
  // 제미나이 칸에 '내 말'(질문)이 올라오면 같은 요청 안에서 즉시 Gemini 답변을 생성해 등록한다.
  var autoReplyParam = String(p.autoReply == null ? '' : p.autoReply).toLowerCase();
  var wantAutoReply = (col === 'gemini' && kind === 'me' && !forcedKind && autoReplyParam !== '0' && autoReplyParam !== 'false');
  if (wantAutoReply) {
    out.autoReply = boardGeminiAutoReply_(ss, props, col, msg, image);
  }
  return out;
}

/* ── 제미나이 자동 답변 도우미 ────────────────────────────────────────────── */
function boardGeminiParseImage_(dataUrl) {
  if (!dataUrl) return null;
  var m = /^data:([a-zA-Z0-9.+\/-]+);base64,([\s\S]+)$/.exec(String(dataUrl));
  if (!m) return null;
  var mime = m[1].toLowerCase();
  if (mime.indexOf('image/') !== 0) return null;
  var b64 = m[2].replace(/\s+/g, '');
  if (!b64 || b64.length > 2600000) return null;
  return { mime: mime, data: b64 };
}

function boardGeminiPrompt_(ss, props, col, questionMsg) {
  var rows = readBoardRows_(ss);
  var clearedAt = Number(props.getProperty(boardClearProp_(col)) || 0) || 0;
  var hist = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.col !== col || r.id === questionMsg.id) continue;
    if (r.ts <= clearedAt || r.ts > questionMsg.ts) continue;
    hist.push(r);
  }
  hist = hist.slice(-6);
  var lines = [];
  if (hist.length) {
    lines.push('[최근 대화 맥락]');
    hist.forEach(function (m) {
      var t = String(m.text || '').replace(/\s+/g, ' ').trim();
      if (!t && m.mediaId) t = '(이미지 첨부)';
      if (t.length > 700) t = t.slice(0, 700) + '…';
      lines.push((m.kind === 'me' ? '현율님' : (m.author || BOARD_COL_NAMES[col])) + ': ' + t);
    });
    lines.push('');
  }
  lines.push('[질문]');
  lines.push(String(questionMsg.text || '').trim() || '(이미지만 첨부됨)');
  return lines.join('\n');
}

function boardGeminiGenerate_(ss, props, col, questionMsg, imageDataUrl) {
  var key = boardGeminiKey_(props);
  if (!key) return { ok: false, error: 'Gemini API 키가 백엔드에 설정되지 않았습니다.' };
  var promptText = boardGeminiPrompt_(ss, props, col, questionMsg);
  var parts = [];
  var img = boardGeminiParseImage_(imageDataUrl);
  if (img) parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
  parts.push({ text: promptText });
  var lastErr = '';
  for (var i = 0; i < BOARD_GEMINI_MODELS.length; i++) {
    var model = BOARD_GEMINI_MODELS[i];
    var payload = {
      system_instruction: { parts: [{ text: BOARD_GEMINI_SYSTEM }] },
      contents: [{ role: 'user', parts: parts }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 1400 }
    };
    try {
      var res = UrlFetchApp.fetch(BOARD_GEMINI_API + model + ':generateContent', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': key },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });
      var code = res.getResponseCode();
      var body = res.getContentText();
      if (code === 200) {
        var j = JSON.parse(body);
        var cand = (j && j.candidates && j.candidates[0]) || null;
        var out = '';
        if (cand && cand.content && cand.content.parts) {
          cand.content.parts.forEach(function (pt) {
            if (pt && typeof pt.text === 'string' && !pt.thought) out += pt.text;
          });
        }
        out = String(out || '').trim();
        if (out) return { ok: true, text: out, model: model };
        lastErr = model + ': 빈 응답' + (cand && cand.finishReason ? ' (' + cand.finishReason + ')' : '');
      } else {
        var em = '';
        try { var ej = JSON.parse(body); em = (ej && ej.error && (ej.error.message || ej.error.status)) || ''; } catch (e2) { em = String(body || '').slice(0, 160); }
        lastErr = model + ': HTTP ' + code + (em ? ' ' + String(em).slice(0, 160) : '');
        if (code === 400 || code === 401 || code === 403) break;
      }
    } catch (err) {
      lastErr = model + ': ' + String((err && err.message) || err);
    }
  }
  return { ok: false, error: lastErr || '알 수 없는 오류' };
}

function boardGeminiAutoReply_(ss, props, col, questionMsg, imageDataUrl) {
  var started = Date.now();
  var gen = boardGeminiGenerate_(ss, props, col, questionMsg, imageDataUrl);
  var errMsg = gen.error || '';
  var replyText = gen.ok
    ? gen.text
    : ('⚠\ufe0f 제미나이 자동 응답 실패: ' + String(errMsg).slice(0, 240) + '\n잠시 후 다시 질문해 주세요.');
  var now = Date.now();
  var reply = {
    id: 'b-' + Utilities.getUuid().slice(0, 8),
    col: col, kind: 'ai', text: replyText, ts: now, auto: true, pinned: false,
    replyTo: questionMsg.id, mediaId: '', mediaMime: '', author: BOARD_COL_NAMES[col]
  };
  appendBoardMessage_(ss, props, reply, now);
  // 자동 답변 뒤에는 상태를 '감시 중' 으로 유지·복구한다.
  var st = boardParseStatus_(props, col);
  st.status = '감시 중';
  st.lastCheck = now;
  st.updatedAt = now;
  props.setProperty(boardStatusProp_(col), JSON.stringify(st));
  bumpBoardRev_(props);
  var out = { ok: !!gen.ok, message: boardMsgOut_(reply), ms: Date.now() - started };
  if (gen.ok) out.model = gen.model;
  else out.error = String(errMsg).slice(0, 300);
  return out;
}

function handleBoardReply_(p) {
  return handleBoardSend_(p, 'ai', 'pickle');
}

function handleBoardPin_(p) {
  var actor = boardActor_(p);
  if (actor.role !== 'master') throw new Error('고정은 마스터 키로만 할 수 있습니다.');
  var id = String(p.id || '').trim();
  if (!id) throw new Error('id 가 필요합니다.');
  var pinParam = String(p.pinned);
  var pinned = !(p.pinned === false || pinParam === '0' || pinParam === 'false');
  var sh = ensureBoardSheet_(actor.ss);
  var last = sh.getLastRow();
  if (last < 2) throw new Error('메시지를 찾지 못했습니다: ' + id);
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) {
      var rowNo = i + 2;
      sh.getRange(rowNo, 7).setValue(pinned ? 1 : 0);
      sh.getRange(rowNo, 12).setValue(Date.now());
      bumpBoardRev_(actor.props);
      return { ok: true, id: id, pinned: pinned };
    }
  }
  throw new Error('메시지를 찾지 못했습니다: ' + id);
}

function handleBoardClear_(p) {
  var actor = boardActor_(p);
  if (actor.role !== 'master') throw new Error('대화 비우기는 마스터 키로만 할 수 있습니다.');
  var col = String(p.col || '').toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / gemini / instinct 중 하나여야 합니다.');
  var prev = Number(actor.props.getProperty(boardClearProp_(col)) || 0) || 0;
  var clearedAt = Math.max(Date.now(), prev + 1);
  actor.props.setProperty(boardClearProp_(col), String(clearedAt));
  bumpBoardRev_(actor.props);
  return { ok: true, col: col, clearedAt: clearedAt };
}

function handleBoardStatus_(p) {
  var actor = boardActor_(p);
  var col = String(p.col || actor.col || '').toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / gemini / instinct 중 하나여야 합니다.');
  if (actor.role === 'agent' && col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸 상태만 바꿀 수 있습니다.');
  var status = String(p.status || '감시 중').trim();
  if (BOARD_STATUS_LIST.indexOf(status) < 0) status = '감시 중';
  var st = boardParseStatus_(actor.props, col);
  var now = Date.now();
  st.status = status;
  st.updatedAt = now;
  if (String(p.touch || '') !== '0') st.lastCheck = now;
  actor.props.setProperty(boardStatusProp_(col), JSON.stringify(st));
  bumpBoardRev_(actor.props);
  return { ok: true, col: col, status: st.status, lastCheck: st.lastCheck };
}

function saveBoardImage_(ss, dataUrl) {
  var m = /^data:([a-zA-Z0-9.+\/-]+);base64,([\s\S]+)$/.exec(String(dataUrl));
  if (!m) throw new Error('이미지 data URL 형식이 올바르지 않습니다.');
  var mime = m[1].toLowerCase();
  if (mime.indexOf('image/') !== 0) throw new Error('이미지만 첨부할 수 있습니다.');
  var b64 = m[2].replace(/\s+/g, '');
  if (b64.length > 3000000) throw new Error('이미지가 너무 큽니다. (최대 약 2.2MB)');
  var sheet = ensureBoardImgSheet_(ss);
  var mediaId = 'img-' + Utilities.getUuid().slice(0, 12);
  var chunks = [];
  for (var i = 0; i < b64.length; i += BOARD_IMG_CHUNK) {
    chunks.push(b64.slice(i, i + BOARD_IMG_CHUNK));
  }
  var rows = chunks.map(function (c, idx) { return [mediaId, idx, mime, c]; });
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, BOARD_IMG_HEADERS.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
  return { id: mediaId, mime: mime };
}

function handleBoardImg_(p) {
  var actor = boardActor_(p);
  var id = String(p.id || '').trim();
  if (!id) throw new Error('id 가 필요합니다.');
  var sheet = ensureBoardImgSheet_(actor.ss);
  var last = sheet.getLastRow();
  if (last < 2) throw new Error('이미지를 찾지 못했습니다: ' + id);
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  var rows = [];
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) rows.push(i + 2);
  }
  if (!rows.length) throw new Error('이미지를 찾지 못했습니다: ' + id);
  var parts = [];
  var mime = '';
  var firstRow = rows[0], lastRow = rows[rows.length - 1];
  var block = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, BOARD_IMG_HEADERS.length).getValues();
  for (var j = 0; j < block.length; j++) {
    var row = block[j];
    if (String(row[0]) !== id) continue;
    parts.push({ seq: Number(row[1]) || 0, mime: String(row[2] || ''), data: String(row[3] || '') });
    if (!mime && row[2]) mime = String(row[2]);
  }
  parts.sort(function (a, b) { return a.seq - b.seq; });
  var out = '';
  for (var k = 0; k < parts.length; k++) out += parts[k].data;
  if (!out) throw new Error('이미지 데이터가 비어 있습니다.');
  return { ok: true, id: id, mime: mime || 'image/jpeg', data: out };
}

function handleAgentGuide_(p) {
  var props = PropertiesService.getScriptProperties();
  ensureBoardSetup_();
  var col = String(p.col || '').toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) col = 'pickle';
  var base = String(p.base || props.getProperty(BOARD_PUBLIC_BASE_PROP) || ScriptApp.getService().getUrl()).replace(/\/+$/, '');
  var boardUrl = 'https://hyunyul89-design.github.io/ap-ai-office/board.html';
  var name = BOARD_COL_NAMES[col];
  var guide = {
    title: 'AI 중계 보드 · 에이전트 연결 가이드',
    version: '1.1',
    column: { id: col, name: name },
    boardUrl: boardUrl,
    apiBase: base,
    auth: {
      method: 'POST',
      contentType: 'text/plain;charset=utf-8 (본문은 JSON)',
      recommended: 'URL(쿼리스트링)에는 키를 넣지 않는다. 요청 주소는 항상 ' + base + ' 이고, JSON 본문에 "key":"<YOUR_AGENT_KEY>" 를 넣어 인증한다. 키가 주소·프록시·서버 접속 기록에 남지 않는다.',
      body: 'POST 본문 JSON 에 "key":"<YOUR_AGENT_KEY>" 포함',
      bodyExample: { action: 'board_pending', col: col, key: '<YOUR_AGENT_KEY>' },
      queryDeprecated: '?key= / ?k= 쿼리 방식은 기존 연동 호환용으로만 남아 있다. 접속 기록에 키가 남을 수 있으므로 새 연동에서는 쓰지 않는다.',
      note: '에이전트 키는 전체 읽기 가능. 답변(board_reply)·상태(board_status)·확인(board_pending)은 자기 칸(' + col + ')만 허용. 마스터 키(AGENT_KEY/ADMIN_KEY)는 모든 칸과 고정·비우기까지 가능. 모든 action 은 POST JSON 본문으로 호출할 수 있다.'
    },
    endpoints: [
      { name: 'board_pending', method: 'POST', body: { action: 'board_pending', col: col, key: '<YOUR_AGENT_KEY>' }, desc: '내 칸의 미응답 질문 확인. 호출할 때마다 "마지막 확인 시각"과 상태("감시 중")가 자동 기록된다. pending: "Y"|"N", count, items[{id,text,ts,author}] 반환.' },
      { name: 'board_state', method: 'POST', body: { action: 'board_state', key: '<YOUR_AGENT_KEY>' }, desc: '네 칸 전체 대화·상태·pending 스냅샷.' },
      { name: 'board_reply', method: 'POST', body: { action: 'board_reply', col: col, key: '<YOUR_AGENT_KEY>', text: '답변 내용', replyTo: '질문 메시지 id', auto: true }, desc: '내 칸에 AI 답 등록. auto 기본 true → 보드에 "자동" 배지. text 는 최대 30,000자.' },
      { name: 'board_status', method: 'POST', body: { action: 'board_status', col: col, key: '<YOUR_AGENT_KEY>', status: '답변 작성 중' }, desc: '상태 변경: "감시 중" | "답변 작성 중" | "대기". 보드 헤더에 표시된다.' },
      { name: 'board_img', method: 'POST', body: { action: 'board_img', key: '<YOUR_AGENT_KEY>', id: '<mediaId>' }, desc: '첨부 이미지 조회(JSON {mime, data:base64}).' }
    ],
    workflow: [
      '15분마다 POST board_pending (본문 JSON: action=board_pending, col=' + col + ', key=<키>) 을 호출한다. 주소에는 키를 넣지 않는다.',
      'pending 이 "N" 이면 할 일이 없다. 다음 15분 확인까지 기다린다.',
      'pending 이 "Y" 이면 items 의 질문을 읽고 답을 준비한다. 필요하면 먼저 board_status(status="답변 작성 중") 를 보낸다.',
      'POST board_reply 로 답을 등록한다. replyTo 에 질문 id 를 넣으면 연결된다.',
      '마무리로 board_status(status="감시 중") 를 보내 다음 확인을 기다린다.'
    ],
    rules: [
      '한국어로 간결하게(핵심 먼저, 1~2문단). 표/목록은 짧게.',
      '숫자·사실은 질문에 주어진 내용만 사용하고 모르면 모른다고 써라.',
      '돈 쓰기·예약·계약·계정 변경·남에게 보내는 일은 하지 말고 사용자에게 물어보라고 답해라.',
      '질문이 여러 개면 items 의 각 질문에 하나씩 답한다.'
    ]
  };
  if (String(p.format || '').toLowerCase() === 'text') {
    var lines = [];
    lines.push('■ ' + guide.title + ' (v' + guide.version + ') — ' + name + ' 칸');
    lines.push('보드: ' + boardUrl);
    lines.push('API 주소(고정): ' + base);
    lines.push('');
    lines.push('[인증 — 기본: POST 본문, URL에 키를 넣지 않음]');
    lines.push(' · ' + guide.auth.recommended);
    lines.push(' · Content-Type: ' + guide.auth.contentType);
    lines.push(' · 본문 예: ' + JSON.stringify(guide.auth.bodyExample));
    lines.push(' · ' + guide.auth.queryDeprecated);
    lines.push(' · ' + guide.auth.note);
    lines.push('');
    lines.push('[엔드포인트 — 모두 같은 주소로 POST, 키는 JSON 본문에]');
    guide.endpoints.forEach(function (e) {
      lines.push(' · POST ' + base + '  body=' + JSON.stringify(e.body) + '  — ' + e.desc);
    });
    lines.push('');
    lines.push('[진행 순서]');
    guide.workflow.forEach(function (w, i) { lines.push(' ' + (i + 1) + '. ' + w); });
    lines.push('');
    lines.push('[규칙]');
    guide.rules.forEach(function (r) { lines.push(' - ' + r); });
    return { ok: true, col: col, format: 'text', text: lines.join('\n'), guide: guide };
  }
  return { ok: true, guide: guide };
}
