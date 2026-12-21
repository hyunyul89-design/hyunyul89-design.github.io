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
 *   POST {"action":"board_reply","key":...}            보드 AI 답 등록 (외부 AI 연동)
 *   POST {"action":"agent_guide","col":"instinct"}     에이전트용 연결 가이드 (POST 본문 인증 안내)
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
var APP_VERSION = '1.3';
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
      case 'board_delete':
        out = handleBoardDelete_(p);
        break;
      case 'board_pending':
        out = handleBoardPending_(p);
        break;
      case 'board_status':
        out = handleBoardStatus_(p);
        break;
      case 'board_rev':
        out = handleBoardRev_(p);
        break;
      case 'board_task_create':
        out = handleBoardTaskCreate_(p);
        break;
      case 'board_task_claim':
        out = handleBoardTaskClaim_(p);
        break;
      case 'board_task_update':
        out = handleBoardTaskUpdate_(p);
        break;
      case 'board_task_reassign':
        out = handleBoardTaskReassign_(p);
        break;
      case 'board_task_delete':
        out = handleBoardTaskDelete_(p);
        break;
      case 'board_task_clear':
        out = handleBoardTaskClear_(p);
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
  var bk = { pickle: 'APAO_BOARD_KEY_PICKLE', muse: 'APAO_BOARD_KEY_MUSE', instinct: 'APAO_BOARD_KEY_INSTINCT' };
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
 *  7. AI 중계 보드 (피클 · Muse · Instinct 3칸) 백엔드
 * -----------------------------------------------------------------------------
 *  모든 action 은 GET 쿼리와 POST JSON 본문 둘 다 지원한다.
 *  보안 기본값: 주소에 키를 넣지 않는 POST JSON 본문 인증.
 *    POST <API>  Content-Type: text/plain;charset=utf-8  body={"action":"board_state","key":"KEY"}
 *  (?key= 쿼리는 기존 연동 호환용으로만 남아 있다.)
 *
 *  POST {action:'board_state', key}                 전체 대화 + 상태 스냅샷
 *  POST {action:'board_pending', key, col}          미응답 질문 Y/N + 목록 (+ 하트비트 기록)
 *  POST {action:'board_send', key, col, kind, text, image?, replyTo?, auto?}
 *  POST {action:'board_reply', key, col, text, replyTo?, image?, auto?}   AI 답 등록
 *  POST {action:'board_pin', key, id, pinned}       고정/해제 (마스터만)
 *  POST {action:'board_clear', key, col}            칸 대화 비우기 (마스터만)
 *  POST {action:'board_status', key, col, status}   에이전트 상태(감시 중/답변 작성 중/대기)
 *  POST {action:'board_img', key, id}               첨부 이미지(base64 JSON)
 *  POST {action:'agent_guide', col}                 에이전트용 연결 가이드 (POST 본문 인증 안내)
 *  POST {action:'board_setup', k:ADMIN_KEY, publicBase?, rotate?}   보드 초기 설정(관리자)
 *
 *  인증: POST 본문 key (권장) 또는 ?key=(구형 호환), 마스터 키 = 기존 AGENT_KEY / ADMIN_KEY
 *   · 마스터 키 = 모든 칸 읽기·쓰기, 고정, 비우기
 *   · 에이전트 키 = 칸별 전용(피클/Muse/Instinct) → 전체 읽기 + 자기 칸에 AI 답·상태만 쓰기
 * ==========================================================================*/

var BOARD_COL_IDS = ['pickle', 'muse', 'instinct'];
var BOARD_COL_NAMES = { pickle: '피클', muse: 'Muse', instinct: 'Instinct' };
var BOARD_STATUS_LIST = ['감시 중', '답변 작성 중', '대기'];
var BOARD_SHEET = 'Board';
var BOARD_HEADERS = ['id', 'col', 'kind', 'text', 'ts', 'auto', 'pinned', 'replyTo', 'mediaId', 'mediaMime', 'author', 'updatedAt', 'clientMsgId', 'mediaName', 'mediaSize', 'handoffFrom', 'handoffType', 'handoffRef'];
var BOARD_KEY_PROP = { pickle: 'APAO_BOARD_KEY_PICKLE', muse: 'APAO_BOARD_KEY_MUSE', instinct: 'APAO_BOARD_KEY_INSTINCT' };
var BOARD_REV_PROP = 'APAO_BOARD_REV';
var BOARD_PUBLIC_BASE_PROP = 'APAO_BOARD_PUBLIC_BASE';
var BOARD_IMG_SHEET = 'BoardImg';
var BOARD_IMG_HEADERS = ['mediaId', 'seq', 'mime', 'data', 'name'];
var BOARD_IMG_MAX_B64 = 3000000;
var BOARD_FILE_MIMES = [
  'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/json', 'application/xml',
  'application/zip', 'application/x-zip-compressed', 'application/x-hwp', 'application/haansofthwp',
  'application/vnd.hancom.hwp', 'application/vnd.hancom.hwpx', 'application/octet-stream',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp'
];
var BOARD_IMG_CHUNK = 40000;
var BOARD_MAX_TEXT = 30000;
var BOARD_STATE_CAP = 300;
var BOARD_VERSION = '6.13';

/* 자동 분담 작업(task) — Script Properties 에 JSON 으로 저장 (9KB 한도 고려해 상한 유지) */
var BOARD_TASKS_PROP = 'APAO_BOARD_TASKS';
var BOARD_TASK_CAP = 12;
var BOARD_TASK_PROP_MAX = 8200;
var BOARD_TASK_DONE_TTL = 24 * 3600 * 1000;
var BOARD_TASK_PART_DEFS = [
  { agent: 'muse',     label: '기획 · 리서치 · 분담 정리' },
  { agent: 'pickle',   label: '구현 · 배포 · 최종검수' },
  { agent: 'instinct', label: '리서치 · 교차검수' }
];
var BOARD_TASK_PART_STATUS = ['open', 'claimed', 'in_progress', 'done', 'blocked'];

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

function ensureHeaderRow_(sh, headers) {
  if (sh.getMaxColumns() < headers.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  }
  var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  var needs = false;
  for (var i = 0; i < headers.length; i++) {
    if (String(cur[i] == null ? '' : cur[i]) !== headers[i]) { needs = true; break; }
  }
  if (needs) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#ffe3ef');
  }
}

function ensureBoardImgSheet_(ss) {
  var sh = ss.getSheetByName(BOARD_IMG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(BOARD_IMG_SHEET);
    sh.appendRow(BOARD_IMG_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, BOARD_IMG_HEADERS.length).setFontWeight('bold').setBackground('#ffe3ef');
  } else {
    ensureHeaderRow_(sh, BOARD_IMG_HEADERS);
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
  } else {
    ensureHeaderRow_(sh, BOARD_HEADERS);
  }
  return sh;
}

function boardKeyFrom_(p) {
  var v = (p && (p.key || p.k || p.board_key || p.boardKey || p['x-board-key'] || p.x_board_key || p.xboardkey || p.authorization || p.auth)) || '';
  v = String(v).trim();
  if (/^Bearer\s+/i.test(v)) v = v.replace(/^Bearer\s+/i, '').trim();
  return v;
}

/** 키를 확인하고 {role:'master'|'agent', col:'pickle'|'muse'|'instinct'|null, ss, props} 를 돌려줍니다. */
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
  var st = { status: '', lastCheck: 0, lastSeenAt: 0, updatedAt: 0, workLine: '' };
  if (raw) {
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        st.status = String(o.status || '');
        st.lastCheck = Number(o.lastCheck) || 0;
        st.lastSeenAt = Number(o.lastSeenAt || o.lastCheck) || 0;
        if (st.lastSeenAt > st.lastCheck) st.lastCheck = st.lastSeenAt;
        if (st.lastCheck > st.lastSeenAt) st.lastSeenAt = st.lastCheck;
        st.updatedAt = Number(o.updatedAt) || 0;
        st.workLine = (st.status === '대기') ? '' : String(o.workLine || '');
      }
    } catch (e) {}
  }
  return st;
}

/* ---------- 자동 분담 작업(task) 저장·계산 ---------- */
function readBoardTasks_(props) {
  var raw = '';
  try { raw = props.getProperty(BOARD_TASKS_PROP) || ''; } catch (e) { raw = ''; }
  if (!raw) return [];
  var arr;
  try { arr = JSON.parse(raw); } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  var out = [];
  arr.forEach(function (t) {
    if (!t || !t.id || !Array.isArray(t.parts)) return;
    out.push({
      id: String(t.id), text: String(t.text || ''), ts: Number(t.ts) || 0, updatedAt: Number(t.updatedAt) || 0,
      coordinator: t.coordinator === 'pickle' ? 'pickle' : 'muse', status: String(t.status || ''),
      createdBy: String(t.createdBy || ''), doneAt: Number(t.doneAt) || 0, reassignCount: Number(t.reassignCount) || 0,
      parts: t.parts.map(function (p, i) {
        p = p || {};
        return {
          id: String(p.id || (t.id + '-p' + (i + 1))),
          agent: (BOARD_COL_IDS.indexOf(p.agent) >= 0 ? p.agent : 'muse'),
          label: String(p.label || ''),
          status: (BOARD_TASK_PART_STATUS.indexOf(p.status) >= 0 ? p.status : 'open'),
          note: String(p.note || ''), claimedAt: Number(p.claimedAt) || 0, updatedAt: Number(p.updatedAt) || 0,
          doneAt: Number(p.doneAt) || 0, reassignedFrom: String(p.reassignedFrom || '')
        };
      })
    });
  });
  return pruneBoardTasks_(out);
}

function pruneBoardTasks_(tasks, now) {
  now = now || Date.now();
  var out = [];
  tasks.forEach(function (t) {
    var st = boardTaskDeriveStatus_(t);
    t.status = st;
    if (st === 'done') {
      if (!t.doneAt) t.doneAt = t.updatedAt || t.ts || now;
      if (now - t.doneAt > BOARD_TASK_DONE_TTL) return;
    } else {
      t.doneAt = 0;
    }
    out.push(t);
  });
  if (out.length > BOARD_TASK_CAP) out = out.slice(out.length - BOARD_TASK_CAP);
  return out;
}

function writeBoardTasks_(props, tasks) {
  var list = tasks.slice();
  var js = JSON.stringify(list);
  // Properties 값 9KB 한도 — 넘치면 오래된 완료 작업부터, 그다음 오래된 작업부터 덜어낸다.
  while (js.length > BOARD_TASK_PROP_MAX && list.length > 0) {
    var drop = -1;
    for (var i = 0; i < list.length; i++) {
      if (boardTaskDeriveStatus_(list[i]) === 'done') { drop = i; break; }
    }
    if (drop < 0) drop = 0;
    list.splice(drop, 1);
    js = JSON.stringify(list);
  }
  props.setProperty(BOARD_TASKS_PROP, js);
  return list;
}

function boardTaskCounts_(t) {
  var c = { total: 0, open: 0, claimed: 0, inProgress: 0, done: 0, blocked: 0 };
  (t.parts || []).forEach(function (p) {
    c.total++;
    if (p.status === 'open') c.open++;
    else if (p.status === 'claimed') c.claimed++;
    else if (p.status === 'in_progress') c.inProgress++;
    else if (p.status === 'done') c.done++;
    else if (p.status === 'blocked') c.blocked++;
  });
  return c;
}

function boardTaskDeriveStatus_(t) {
  var c = boardTaskCounts_(t);
  if (!c.total) return 'done';
  if (c.done === c.total) return 'done';
  if (c.open > 0) return 'auto';
  if (c.claimed + c.inProgress === 0 && c.blocked > 0) return 'blocked';
  return 'in_progress';
}

function boardTaskStatusLabel_(st) {
  if (st === 'done') return '완료';
  if (st === 'blocked') return '막힘 · 재배정 필요';
  if (st === 'in_progress') return '작업 중';
  return '자동 분담 · 분담 대기 중';
}

function boardTaskOut_(t) {
  var c = boardTaskCounts_(t);
  var st = boardTaskDeriveStatus_(t);
  var pct = c.total ? Math.round(c.done / c.total * 100) : 0;
  return {
    id: t.id, text: t.text, ts: t.ts, updatedAt: t.updatedAt,
    coordinator: t.coordinator, coordinatorName: BOARD_COL_NAMES[t.coordinator] || '',
    createdBy: t.createdBy || '',
    status: st, statusLabel: boardTaskStatusLabel_(st),
    counts: c, progress: pct, reassignCount: t.reassignCount || 0, doneAt: t.doneAt || 0,
    parts: (t.parts || []).map(function (p) {
      return {
        id: p.id, agent: p.agent, agentName: BOARD_COL_NAMES[p.agent] || p.agent, label: p.label,
        status: p.status, note: p.note, claimedAt: p.claimedAt, updatedAt: p.updatedAt,
        doneAt: p.doneAt, reassignedFrom: p.reassignedFrom
      };
    })
  };
}

function touchBoardTask_(t, now) {
  now = now || Date.now();
  if (t.parts && t.parts.length && t.parts.every(function (p) { return p.status === 'done'; })) {
    t.doneAt = t.doneAt || now;
  } else {
    t.doneAt = 0;
  }
  t.updatedAt = now;
  t.status = boardTaskDeriveStatus_(t);
}

function findBoardTask_(tasks, id) {
  id = String(id || '').trim();
  if (!id) return null;
  for (var i = 0; i < tasks.length; i++) if (tasks[i].id === id) return tasks[i];
  return null;
}

function findBoardTaskPart_(task, partId) {
  if (!task || !partId) return null;
  for (var i = 0; i < task.parts.length; i++) if (task.parts[i].id === partId) return task.parts[i];
  return null;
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
      author: String(r[10] || ''),
      clientMsgId: String(r[12] || ''),
      mediaName: String(r[13] || ''),
      mediaSize: Number(r[14]) || 0,
      handoffFrom: String(r[15] || ''),
      handoffType: String(r[16] || ''),
      handoffRef: String(r[17] || '')
    });
  }
  out.sort(function (a, b) { return a.ts - b.ts; });
  return out;
}

function boardMsgOut_(m) {
  var isImg = !!m.mediaId && String(m.mediaMime || '').toLowerCase().indexOf('image/') === 0;
  return {
    id: m.id, col: m.col, kind: m.kind, text: m.text, ts: m.ts,
    auto: m.auto, pinned: m.pinned, replyTo: m.replyTo,
    mediaId: m.mediaId, mediaMime: m.mediaMime, hasImage: isImg,
    author: m.author,
    hasAttachment: !!m.mediaId,
    mediaName: m.mediaName || '', mediaSize: Number(m.mediaSize) || 0,
    clientMsgId: m.clientMsgId || '',
    handoffFrom: m.handoffFrom || '', handoffType: m.handoffType || '', handoffRef: m.handoffRef || ''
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
  // 특정 칸 키만 재발급: rotate=instinct (관리자 전용)
  var rotated = [];
  String(p.rotate || '').split(',').forEach(function (raw) {
    var c = String(raw || '').trim().toLowerCase();
    if (BOARD_COL_IDS.indexOf(c) >= 0 && rotated.indexOf(c) < 0) {
      props.setProperty(BOARD_KEY_PROP[c], 'apab-' + c + '-' + randomKey_());
      rotated.push(c);
    }
  });
  var keys = {};
  BOARD_COL_IDS.forEach(function (c) { keys[c] = props.getProperty(BOARD_KEY_PROP[c]); });
  bumpBoardRev_(props);
  return {
    ok: true,
    spreadsheetId: ctx.ss.getId(),
    boardKeys: keys,
    rotated: rotated,
    masterKey: '기존 AGENT_KEY / ADMIN_KEY 가 마스터 키입니다.',
    publicBase: props.getProperty(BOARD_PUBLIC_BASE_PROP) || '',
    columns: BOARD_COL_IDS.map(function (c) { return { id: c, name: BOARD_COL_NAMES[c] }; })
  };
}

function handleBoardState_(p) {
  var actor = boardActor_(p);
  var ss = actor.ss, props = actor.props;
  var rev = String(props.getProperty(BOARD_REV_PROP) || '0');
  var nocache = String(p.nocache || '') === '1';

  // 경량 폴링: 클라이언트가 마지막으로 본 rev 를 보내면 변경이 없을 때 아주 작은 응답만 돌려준다.
  if (!nocache && p.rev !== undefined && p.rev !== null && String(p.rev) !== '' && String(p.rev) === rev) {
    return {
      ok: true, unchanged: true, rev: Number(rev) || 0,
      board: { name: 'AI 중계 보드', version: BOARD_VERSION },
      viewer: { role: actor.role, col: actor.col }
    };
  }

  var cache = CacheService.getScriptCache();
  var ck = 'apao_board_state_v4_' + rev;
  var hit = null;
  if (!nocache) {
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
    var lastAiTs = 0, lastMeTs = 0, lastAnyTs = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].col === cid && rows[i].ts > clearedAt) {
        var mo = boardMsgOut_(rows[i]);
        msgs.push(mo);
        if (mo.ts > lastAnyTs) lastAnyTs = mo.ts;
        if (mo.kind === 'ai') { if (mo.ts > lastAiTs) lastAiTs = mo.ts; }
        else { if (mo.ts > lastMeTs) lastMeTs = mo.ts; }
      }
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
      lastSeenAt: st.lastSeenAt || st.lastCheck,
      status: st.status || '',
      workLine: st.workLine || '',
      lastReplyAt: lastAiTs,
      lastMeAt: lastMeTs,
      lastMessageAt: lastAnyTs
    };
  });

  var tasksOut = readBoardTasks_(props).map(boardTaskOut_);

  var out = {
    ok: true,
    rev: Number(rev) || 0,
    board: { name: 'AI 중계 보드', version: BOARD_VERSION },
    columns: cols,
    tasks: tasksOut,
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
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / instinct 중 하나여야 합니다.');
  if (actor.role === 'agent' && col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸만 확인할 수 있습니다.');

  var now = Date.now();
  var st = boardParseStatus_(props, col);
  st.lastCheck = now;
  st.lastSeenAt = now;
  st.updatedAt = now;
  if (p.status && BOARD_STATUS_LIST.indexOf(String(p.status)) >= 0) st.status = String(p.status);
  else if (!st.status) st.status = '감시 중';
  if (st.status === '대기') st.workLine = '';
  props.setProperty(boardStatusProp_(col), JSON.stringify(st));
  bumpBoardRev_(props);

  var clearedAt = Number(props.getProperty(boardClearProp_(col)) || 0) || 0;
  var rows = readBoardRows_(ss);
  var items = boardPendingItems_(rows, col, clearedAt);
  var itemsOut = items.slice(-30).map(function (m) {
    var isImg = !!m.mediaId && String(m.mediaMime || '').toLowerCase().indexOf('image/') === 0;
    return {
      id: m.id, text: m.text, ts: m.ts, author: m.author, auto: m.auto,
      replyTo: m.replyTo, mediaId: m.mediaId, hasImage: isImg,
      hasAttachment: !!m.mediaId, mediaName: m.mediaName || '', mediaSize: Number(m.mediaSize) || 0,
      handoffFrom: m.handoffFrom || '', handoffType: m.handoffType || '', handoffRef: m.handoffRef || ''
    };
  });
  // 내 칸이 맡은(또는 내가 코디네이터인) 진행 중 작업 파트 — 에이전트가 바로 선점(claim)할 수 있게 함께 내려준다.
  var myTasks = readBoardTasks_(props).filter(function (t) { return boardTaskDeriveStatus_(t) !== 'done'; }).map(function (t) {
    var o = boardTaskOut_(t);
    return {
      id: o.id, text: o.text, coordinator: o.coordinator, status: o.status, statusLabel: o.statusLabel, progress: o.progress,
      myParts: o.parts.filter(function (pt) { return pt.agent === col && pt.status !== 'done'; })
    };
  }).filter(function (t) { return t.myParts.length > 0 || t.coordinator === col; });
  return {
    ok: true,
    col: col,
    pending: items.length ? 'Y' : 'N',
    count: items.length,
    items: itemsOut,
    tasks: myTasks,
    status: st.status,
    lastCheck: st.lastCheck,
    lastSeenAt: st.lastSeenAt,
    clearedAt: clearedAt
  };
}

function handleBoardSend_(p, forcedKind, colDefault) {
  var actor = boardActor_(p);
  var ss = actor.ss, props = actor.props;
  var col = String(forcedKind ? (p.col || colDefault || actor.col || 'pickle') : (p.col || colDefault || actor.col || '')).toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / instinct 중 하나여야 합니다.');
  var kind = String(forcedKind || p.kind || (actor.role === 'agent' ? 'ai' : 'me')).toLowerCase();
  if (kind !== 'me' && kind !== 'ai') kind = 'me';
  if (actor.role === 'agent') {
    if (col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸에만 쓸 수 있습니다.');
    if (kind !== 'ai') throw new Error('에이전트 키는 AI 답(ai)만 등록할 수 있습니다.');
  }

  var text = String(p.text == null ? '' : p.text).trim();
  var image = p.image ? String(p.image) : '';
  var fileData = p.attachment ? String(p.attachment) : (p.file ? String(p.file) : '');
  var dataUrl = image || fileData;
  var fileName = String(p.fileName || p.name || '').trim().slice(0, 120);
  if (!text && !dataUrl) throw new Error('text 가 비어 있습니다.');
  if (text.length > BOARD_MAX_TEXT) text = text.slice(0, BOARD_MAX_TEXT);

  var clientMsgId = String(p.clientMsgId || p.client_msg_id || '').trim().slice(0, 80);
  var handoffFrom = String(p.handoffFrom || '').trim().toLowerCase();
  if (BOARD_COL_IDS.indexOf(handoffFrom) < 0) handoffFrom = '';
  var handoffType = String(p.handoffType || '').trim().toLowerCase().slice(0, 24);
  var handoffRef = String(p.handoffRef || '').trim().slice(0, 60);

  var now = Date.now();
  var author = String(p.author || '').trim() || (kind === 'ai' ? BOARD_COL_NAMES[col] : '김현율');
  var autoParam = String(p.auto);
  var auto = (p.auto === false || autoParam === '0' || autoParam === 'false') ? false
           : (p.auto === true || autoParam === '1' || autoParam === 'true' || actor.role === 'agent');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    // clientMsgId 중복 방지 — 같은 칸에서 같은 clientMsgId 가 이미 저장됐으면 새로 만들지 않고 그 메시지를 돌려준다.
    if (clientMsgId) {
      var existingRows = readBoardRows_(ss);
      for (var i = 0; i < existingRows.length; i++) {
        if (existingRows[i].col === col && existingRows[i].clientMsgId === clientMsgId) {
          return { ok: true, col: col, deduped: true, message: boardMsgOut_(existingRows[i]) };
        }
      }
    }

    var media = { id: '', mime: '', name: '', size: 0 };
    if (dataUrl) {
      if (image && !fileData) media = saveBoardImage_(ss, image);
      else media = saveBoardAttachment_(ss, dataUrl, fileName);
    }

    var msg = {
      id: 'b-' + Utilities.getUuid().slice(0, 8),
      col: col, kind: kind, text: text, ts: now, auto: auto, pinned: false,
      replyTo: String(p.replyTo || '').trim(), mediaId: media.id, mediaMime: media.mime,
      author: author, clientMsgId: clientMsgId,
      mediaName: media.name || '', mediaSize: media.size || 0,
      handoffFrom: handoffFrom, handoffType: handoffType, handoffRef: handoffRef
    };

    ensureBoardSheet_(ss).appendRow([
      msg.id, msg.col, msg.kind, msg.text, msg.ts, msg.auto ? 1 : 0, 0,
      msg.replyTo, msg.mediaId, msg.mediaMime, msg.author, now,
      msg.clientMsgId, msg.mediaName, msg.mediaSize, msg.handoffFrom, msg.handoffType, msg.handoffRef
    ]);
    bumpBoardRev_(props);
    return { ok: true, col: col, message: boardMsgOut_(msg) };
  } finally {
    lock.releaseLock();
  }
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
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / instinct 중 하나여야 합니다.');
  var prev = Number(actor.props.getProperty(boardClearProp_(col)) || 0) || 0;
  var clearedAt = Math.max(Date.now(), prev + 1);
  actor.props.setProperty(boardClearProp_(col), String(clearedAt));
  bumpBoardRev_(actor.props);
  return { ok: true, col: col, clearedAt: clearedAt };
}

function handleBoardDelete_(p) {
  var actor = boardActor_(p);
  if (actor.role !== 'master') throw new Error('메시지 삭제는 마스터 키로만 할 수 있습니다.');
  var id = String(p.id || '').trim();
  if (!id) throw new Error('id 가 필요합니다.');
  var ss = actor.ss, props = actor.props;
  var sh = ensureBoardSheet_(ss);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var last = sh.getLastRow();
    if (last < 2) throw new Error('메시지를 찾지 못했습니다: ' + id);
    var vals = sh.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues();
    var rowNo = -1, mediaId = '';
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0]) === id) {
        rowNo = i + 2;
        mediaId = String(vals[i][8] || '');
        break;
      }
    }
    if (rowNo < 0) throw new Error('메시지를 찾지 못했습니다: ' + id);
    sh.deleteRow(rowNo);
    if (mediaId) {
      try {
        var img = ss.getSheetByName(BOARD_IMG_SHEET);
        if (img) {
          var ilast = img.getLastRow();
          if (ilast >= 2) {
            var mids = img.getRange(2, 1, ilast - 1, 1).getValues();
            for (var r = mids.length - 1; r >= 0; r--) {
              if (String(mids[r][0]) === mediaId) img.deleteRow(r + 2);
            }
          }
        }
      } catch (e) {}
    }
    bumpBoardRev_(props);
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: id, deleted: true };
}

function handleBoardStatus_(p) {
  var actor = boardActor_(p);
  var col = String(p.col || actor.col || '').toLowerCase();
  if (BOARD_COL_IDS.indexOf(col) < 0) throw new Error('col 은 pickle / muse / instinct 중 하나여야 합니다.');
  if (actor.role === 'agent' && col !== actor.col) throw new Error('이 키는 ' + actor.col + ' 칸 상태만 바꿀 수 있습니다.');
  var status = String(p.status || '감시 중').trim();
  if (BOARD_STATUS_LIST.indexOf(status) < 0) status = '감시 중';
  var st = boardParseStatus_(actor.props, col);
  var now = Date.now();
  st.status = status;
  st.updatedAt = now;
  // '대기' 로 돌아오면 이전 작업 문구를 자동 초기화한다.
  if (status === '대기') st.workLine = '';
  else if (p.work !== undefined) st.workLine = String(p.work || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (String(p.touch || '') !== '0') { st.lastCheck = now; st.lastSeenAt = now; }
  actor.props.setProperty(boardStatusProp_(col), JSON.stringify(st));
  bumpBoardRev_(actor.props);
  return { ok: true, col: col, status: st.status, workLine: st.workLine, lastCheck: st.lastCheck, lastSeenAt: st.lastSeenAt || st.lastCheck };
}

/* ---------- 경량 rev 확인 (변화 없음 최소 응답) ---------- */
function handleBoardRev_(p) {
  var props = PropertiesService.getScriptProperties();
  var given = boardKeyFrom_(p);
  if (!given) throw new Error('인증 키가 없습니다. ?key=KEY (또는 본문 key) 를 넣어 주세요.');
  var role = null, col = null;
  if (given === props.getProperty(PROP_ADMIN_KEY) || given === props.getProperty(PROP_AGENT_KEY)) role = 'master';
  else {
    for (var i = 0; i < BOARD_COL_IDS.length; i++) {
      var c = BOARD_COL_IDS[i];
      var k = props.getProperty(BOARD_KEY_PROP[c]);
      if (k && given === k) { role = 'agent'; col = c; break; }
    }
  }
  if (!role) throw new Error('키가 올바르지 않습니다.');
  var rev = Number(props.getProperty(BOARD_REV_PROP) || '0') || 0;
  return { ok: true, rev: rev, board: { name: 'AI 중계 보드', version: BOARD_VERSION }, viewer: { role: role, col: col } };
}

/* ---------- 팀 스튜디오 한 줄 지시 · 자동 분담 (create/claim/update/reassign/delete/clear) ---------- */
function handleBoardTaskCreate_(p) {
  var actor = boardActor_(p);
  var text = String(p.text == null ? '' : p.text).replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('지시 내용(text)이 비어 있습니다.');
  if (text.length > 160) text = text.slice(0, 160);
  var coordinator = String(p.coordinator || 'muse').toLowerCase();
  if (coordinator !== 'muse' && coordinator !== 'pickle') coordinator = 'muse';
  if (actor.role === 'agent' && actor.col !== coordinator) throw new Error('지시는 마스터 또는 코디네이터(' + BOARD_COL_NAMES[coordinator] + ')만 만들 수 있습니다.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var now = Date.now();
    var tasks = readBoardTasks_(props);
    var tid = 't-' + Utilities.getUuid().slice(0, 8);
    var parts = BOARD_TASK_PART_DEFS.map(function (d, i) {
      var isCoord = d.agent === coordinator;
      return {
        id: tid + '-p' + (i + 1), agent: d.agent, label: d.label,
        status: isCoord ? 'claimed' : 'open',
        note: isCoord ? '코디네이터 · 분담 설계' : '',
        claimedAt: isCoord ? now : 0, updatedAt: now, doneAt: 0, reassignedFrom: ''
      };
    });
    var task = {
      id: tid, text: text, ts: now, updatedAt: now, coordinator: coordinator,
      createdBy: actor.role === 'master' ? '김현율' : BOARD_COL_NAMES[coordinator],
      status: 'auto', doneAt: 0, reassignCount: 0, parts: parts
    };
    tasks.push(task);
    tasks = writeBoardTasks_(props, pruneBoardTasks_(tasks, now));
    bumpBoardRev_(props);
    return { ok: true, task: boardTaskOut_(task), tasks: (tasks || []).map(boardTaskOut_) };
  } finally {
    lock.releaseLock();
  }
}

function handleBoardTaskClaim_(p) {
  var actor = boardActor_(p);
  var taskId = String(p.taskId || '').trim();
  var partId = String(p.partId || '').trim();
  var agent = String(p.agent || '').toLowerCase();
  if (actor.role === 'agent') {
    if (agent && agent !== actor.col) throw new Error('이 키는 자기 칸 파트만 선점할 수 있습니다.');
    agent = actor.col;
  }
  if (agent && BOARD_COL_IDS.indexOf(agent) < 0) agent = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var tasks = readBoardTasks_(props);
    var t = findBoardTask_(tasks, taskId);
    if (!t) throw new Error('작업을 찾지 못했습니다: ' + taskId);
    var part = partId ? findBoardTaskPart_(t, partId) : null;
    if (partId && !part) throw new Error('파트를 찾지 못했습니다: ' + partId);
    if (!part) {
      for (var i = 0; i < t.parts.length; i++) {
        var pp = t.parts[i];
        if ((!agent || pp.agent === agent) && (pp.status === 'open' || pp.status === 'blocked')) { part = pp; break; }
      }
    }
    if (!part) throw new Error('선점할 수 있는 파트가 없습니다.');
    if (actor.role === 'agent' && part.agent !== actor.col) throw new Error('이 파트는 ' + BOARD_COL_NAMES[part.agent] + ' 담당입니다.');
    if (agent && part.agent !== agent) throw new Error('이 파트는 ' + BOARD_COL_NAMES[part.agent] + ' 담당입니다.');
    if (part.status !== 'open' && part.status !== 'blocked') throw new Error('이미 선점된 파트입니다 (' + BOARD_COL_NAMES[part.agent] + ').');
    var now = Date.now();
    part.status = 'claimed';
    part.claimedAt = now;
    part.updatedAt = now;
    part.note = '선점 · ' + (actor.role === 'master' ? '현율님' : BOARD_COL_NAMES[actor.col]);
    touchBoardTask_(t, now);
    writeBoardTasks_(props, pruneBoardTasks_(tasks, now));
    bumpBoardRev_(props);
    return { ok: true, task: boardTaskOut_(t) };
  } finally {
    lock.releaseLock();
  }
}

function handleBoardTaskUpdate_(p) {
  var actor = boardActor_(p);
  var taskId = String(p.taskId || '').trim();
  var partId = String(p.partId || '').trim();
  var status = String(p.status || '').toLowerCase();
  if (BOARD_TASK_PART_STATUS.indexOf(status) < 0) throw new Error('status 는 open / claimed / in_progress / done / blocked 중 하나여야 합니다.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var tasks = readBoardTasks_(props);
    var t = findBoardTask_(tasks, taskId);
    if (!t) throw new Error('작업을 찾지 못했습니다: ' + taskId);
    var part = partId ? findBoardTaskPart_(t, partId) : null;
    if (!partId && actor.role === 'agent') {
      for (var i = 0; i < t.parts.length; i++) if (t.parts[i].agent === actor.col) { part = t.parts[i]; break; }
    }
    if (!part) throw new Error('파트를 찾지 못했습니다: ' + (partId || '(지정 없음)'));
    if (actor.role === 'agent' && part.agent !== actor.col && t.coordinator !== actor.col) {
      throw new Error('이 파트는 ' + BOARD_COL_NAMES[part.agent] + ' 담당입니다.');
    }
    var now = Date.now();
    part.status = status;
    part.updatedAt = now;
    if (status === 'done') part.doneAt = now; else part.doneAt = 0;
    if (status === 'in_progress' || status === 'claimed') part.claimedAt = part.claimedAt || now;
    if (p.note !== undefined) part.note = String(p.note || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    touchBoardTask_(t, now);
    writeBoardTasks_(props, pruneBoardTasks_(tasks, now));
    bumpBoardRev_(props);
    return { ok: true, task: boardTaskOut_(t) };
  } finally {
    lock.releaseLock();
  }
}

function handleBoardTaskReassign_(p) {
  var actor = boardActor_(p);
  var taskId = String(p.taskId || '').trim();
  var partId = String(p.partId || '').trim();
  var to = String(p.to || '').toLowerCase();
  if (BOARD_COL_IDS.indexOf(to) < 0) throw new Error('to 는 pickle / muse / instinct 중 하나여야 합니다.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var tasks = readBoardTasks_(props);
    var t = findBoardTask_(tasks, taskId);
    if (!t) throw new Error('작업을 찾지 못했습니다: ' + taskId);
    if (actor.role === 'agent' && actor.col !== t.coordinator) {
      throw new Error('재배정은 마스터 또는 코디네이터(' + BOARD_COL_NAMES[t.coordinator] + ')만 할 수 있습니다.');
    }
    var part = findBoardTaskPart_(t, partId);
    if (!part) throw new Error('파트를 찾지 못했습니다: ' + (partId || '(없음)'));
    if (part.agent === to) throw new Error('이미 ' + BOARD_COL_NAMES[to] + ' 담당입니다.');
    var from = part.agent;
    var now = Date.now();
    part.reassignedFrom = from;
    part.agent = to;
    part.status = 'open';
    part.claimedAt = 0;
    part.doneAt = 0;
    part.updatedAt = now;
    part.note = String(p.note || ('재배정 · ' + BOARD_COL_NAMES[from] + ' → ' + BOARD_COL_NAMES[to])).replace(/\s+/g, ' ').trim().slice(0, 120);
    t.reassignCount = (t.reassignCount || 0) + 1;
    touchBoardTask_(t, now);
    writeBoardTasks_(props, pruneBoardTasks_(tasks, now));
    bumpBoardRev_(props);
    return { ok: true, task: boardTaskOut_(t) };
  } finally {
    lock.releaseLock();
  }
}

function handleBoardTaskDelete_(p) {
  var actor = boardActor_(p);
  if (actor.role !== 'master') throw new Error('작업 삭제는 마스터 키로만 할 수 있습니다.');
  var id = String(p.id || p.taskId || '').trim();
  if (!id) throw new Error('id 가 필요합니다.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var tasks = readBoardTasks_(props);
    var before = tasks.length;
    tasks = tasks.filter(function (t) { return t.id !== id; });
    if (tasks.length === before) throw new Error('작업을 찾지 못했습니다: ' + id);
    writeBoardTasks_(props, tasks);
    bumpBoardRev_(props);
    return { ok: true, id: id, deleted: true, tasks: tasks.map(boardTaskOut_) };
  } finally {
    lock.releaseLock();
  }
}

function handleBoardTaskClear_(p) {
  var actor = boardActor_(p);
  if (actor.role !== 'master') throw new Error('작업 목록 비우기는 마스터 키로만 할 수 있습니다.');
  var scope = String(p.scope || 'done').toLowerCase();
  if (scope !== 'all' && scope !== 'done') scope = 'done';
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var props = actor.props;
    var tasks = readBoardTasks_(props);
    var before = tasks.length;
    if (scope === 'all') tasks = [];
    else tasks = tasks.filter(function (t) { return boardTaskDeriveStatus_(t) !== 'done'; });
    writeBoardTasks_(props, tasks);
    // 작업 문구(에이전트 상태 workLine)도 함께 초기화
    if (String(p.work || '1') !== '0') {
      BOARD_COL_IDS.forEach(function (c) {
        var st = boardParseStatus_(props, c);
        if (st.workLine) { st.workLine = ''; props.setProperty(boardStatusProp_(c), JSON.stringify(st)); }
      });
    }
    bumpBoardRev_(props);
    return { ok: true, scope: scope, removed: before - tasks.length, remaining: tasks.length, tasks: tasks.map(boardTaskOut_) };
  } finally {
    lock.releaseLock();
  }
}

function saveBoardImage_(ss, dataUrl) {
  return saveBoardAttachment_(ss, dataUrl, '', true);
}

/** 이미지·파일 첨부를 BoardImg 시트에 청크로 저장합니다. (Drive 권한 불필요) */
function saveBoardAttachment_(ss, dataUrl, name, imageOnly) {
  var m = /^data:([a-zA-Z0-9.+\/-]+);base64,([\s\S]+)$/.exec(String(dataUrl));
  if (!m) throw new Error('첨부 data URL 형식이 올바르지 않습니다.');
  var mime = m[1].toLowerCase();
  var isImg = mime.indexOf('image/') === 0 && mime !== 'image/svg+xml';
  if (imageOnly) {
    if (!isImg) throw new Error('이미지만 첨부할 수 있습니다.');
  } else if (!isImg && BOARD_FILE_MIMES.indexOf(mime) < 0) {
    throw new Error('지원하지 않는 첨부 형식입니다: ' + mime);
  }
  var b64 = m[2].replace(/\s+/g, '');
  if (b64.length > BOARD_IMG_MAX_B64) throw new Error('첨부가 너무 큽니다. (최대 약 2.2MB)');
  var cleanName = String(name || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 120);
  if (!cleanName) cleanName = isImg ? 'image' : 'file';
  var sheet = ensureBoardImgSheet_(ss);
  var mediaId = (isImg ? 'img-' : 'file-') + Utilities.getUuid().slice(0, 12);
  var chunks = [];
  for (var i = 0; i < b64.length; i += BOARD_IMG_CHUNK) {
    chunks.push(b64.slice(i, i + BOARD_IMG_CHUNK));
  }
  var rows = chunks.map(function (c, idx) { return [mediaId, idx, mime, c, cleanName]; });
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, BOARD_IMG_HEADERS.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
  return { id: mediaId, mime: mime, name: cleanName, size: Math.round(b64.length * 0.75) };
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
  var fname = '';
  for (var j = 0; j < block.length; j++) {
    var row = block[j];
    if (String(row[0]) !== id) continue;
    parts.push({ seq: Number(row[1]) || 0, mime: String(row[2] || ''), data: String(row[3] || '') });
    if (!mime && row[2]) mime = String(row[2]);
    if (!fname && row[4]) fname = String(row[4]);
  }
  parts.sort(function (a, b) { return a.seq - b.seq; });
  var out = '';
  for (var k = 0; k < parts.length; k++) out += parts[k].data;
  if (!out) throw new Error('첨부 데이터가 비어 있습니다.');
  return { ok: true, id: id, mime: mime || 'image/jpeg', name: fname || '', size: Math.round(out.length * 0.75), data: out };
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
    version: '1.3',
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
      { name: 'board_state', method: 'POST', body: { action: 'board_state', key: '<YOUR_AGENT_KEY>' }, desc: '세 칸 전체 대화·상태·pending 스냅샷.' },
      { name: 'board_reply', method: 'POST', body: { action: 'board_reply', col: col, key: '<YOUR_AGENT_KEY>', text: '답변 내용', replyTo: '질문 메시지 id', auto: true }, desc: '내 칸에 AI 답 등록. auto 기본 true → 보드에 "자동" 배지. text 는 최대 30,000자. 선택: image(이미지 dataURL) 또는 attachment(dataURL)+fileName 으로 파일 첨부, clientMsgId 로 중복 방지.' },
      { name: 'board_status', method: 'POST', body: { action: 'board_status', col: col, key: '<YOUR_AGENT_KEY>', status: '답변 작성 중', work: '한 줄 작업 문구' }, desc: '상태 변경: "감시 중" | "답변 작성 중" | "대기". status="대기" 로 돌아오면 이전 작업 문구가 자동 초기화된다. work 로 지금 하는 일 한 줄을 남길 수 있다.' },
      { name: 'board_rev', method: 'POST', body: { action: 'board_rev', key: '<YOUR_AGENT_KEY>' }, desc: '경량 rev 확인 — 변화 감지용. 전체 board_state 대신 이 값이 바뀔 때만 board_state 를 읽는다.' },
      { name: 'board_task_claim', method: 'POST', body: { action: 'board_task_claim', key: '<YOUR_AGENT_KEY>', taskId: '<작업 id>', partId: '<파트 id>' }, desc: '자동 분담 작업의 내 파트를 선점 잠금(claim)한다. partId 생략 시 내 칸의 첫 대기 파트. 이미 선점된 파트는 거부된다.' },
      { name: 'board_task_update', method: 'POST', body: { action: 'board_task_update', key: '<YOUR_AGENT_KEY>', taskId: '<작업 id>', partId: '<파트 id>', status: 'in_progress', note: '진행 메모' }, desc: '내 파트 진행 상태 올리기: open | claimed | in_progress | done | blocked. blocked 로 표시하면 코디네이터·마스터가 다른 AI로 재배정(reassign)한다.' },
      { name: 'board_task_reassign', method: 'POST', body: { action: 'board_task_reassign', key: '<COORDINATOR_OR_MASTER_KEY>', taskId: '<작업 id>', partId: '<파트 id>', to: 'instinct' }, desc: '막힌 파트를 다른 AI로 즉시 재배정(마스터·코디네이터만). 파트는 다시 open 이 되어 새 담당 AI 가 선점한다.' },
      { name: 'board_img', method: 'POST', body: { action: 'board_img', key: '<YOUR_AGENT_KEY>', id: '<mediaId>' }, desc: '첨부 이미지·파일 조회(JSON {mime, name, data:base64}).' }
    ],
    workflow: [
      '15분마다 POST board_pending (본문 JSON: action=board_pending, col=' + col + ', key=<키>) 을 호출한다. 주소에는 키를 넣지 않는다.',
      'pending 이 "N" 이고 tasks 도 비어 있으면 할 일이 없다. 다음 확인까지 기다린다.',
      'pending 이 "Y" 이면 items 의 질문을 읽고 답을 준비한다. 필요하면 먼저 board_status(status="답변 작성 중", work="한 줄 작업 문구") 를 보낸다.',
      'tasks 가 있으면 myParts 를 board_task_claim 으로 선점하고, board_task_update 로 in_progress → done (막히면 blocked, note 에 이유) 로 상태를 올린다.',
      'POST board_reply 로 답을 등록한다. replyTo 에 질문 id 를 넣으면 연결된다.',
      '마무리로 board_status(status="감시 중") 를 보내 다음 확인을 기다린다. (status="대기" 를 보내면 작업 문구가 자동 초기화된다.)'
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
