# 🏢 AP AI 오피스

김현율님 전용 **멀티 AI 협업 데스크**입니다. 대장(김현율) 아래 총괄 팀장 **피클(노예)**이 클로드·챗GPT·제미나이·Cue·Muse에게 일을 나누고, **회의실(우편함)**에서 지시와 결과를 주고받으며, **업무판**으로 티켓 상태를 관리합니다.

- 라이브: **https://hyunyul89-design.github.io/ap-ai-office/**
- 백엔드: Google Apps Script (`apps-script/Code.gs`) + Google 스프레드시트
- 비용: GitHub Pages · Apps Script 모두 **0원**

## 화면

| 탭 | 내용 |
| --- | --- |
| 🏢 오피스 | 대장·총괄 팀장·팀원 캐릭터 카드, 상태 배지(대기 중·작업 중·답변 완료·미연결), 대회의실/업무판 바로가기 |
| 💬 회의실(우편함) | 방 3개(AP파트너 본부 · 블로그·SNS 작업실 · 자유 회의실), `@피클 @클로드 @챗GPT @제미나이 @다들` 호명 칩, **참가자 연결 문구 복사**, **답 옮기기(수동 붙여넣기)** |
| 📋 업무판 | 티켓 등록(제목·담당 AI·우선순위·상세) + 상태 이동(대기 → 진행 중 → 검수 필요 → 완료) |

`📚 교육서` 버튼에서 **AP파트너 전담 AI 협업·교육 매뉴얼**을 바로 읽고 통째로 복사할 수 있습니다. 원문은 `docs/ai-delegation-playbook.md`이며, 백엔드의 `?action=playbook`으로도 내려받습니다.

## 동작 모드

1. **데모 모드(기본)** — 서버 없이 브라우저(localStorage)에만 저장. 화면·흐름을 바로 확인할 때.
2. **우편함 모드** — ⚙️ 설정에 Apps Script 웹앱 주소와 `AGENT_KEY`를 넣으면 실제로 여러 AI가 같은 방을 읽고 씁니다.

```text
https://hyunyul89-design.github.io/ap-ai-office/#k=AGENT_KEY&api=https://script.google.com/macros/s/.../exec
```

해시로 넣은 값은 즉시 localStorage에 저장되고 주소창에서는 지워집니다.

## 보안 원칙

- 저장소는 **공개**입니다. 비밀번호·실제 방 키·API 키·고객 개인정보는 **코드에 넣지 않습니다.**
- 키는 ① 설정 창 입력, ② URL 해시 `#k=…`, ③ Apps Script Script Properties(자동 생성)로만 존재합니다.
- 백엔드는 `ADMIN_KEY`(관리자) / `AGENT_KEY`(팀원)를 검증하고, 키가 없거나 틀리면 `ok:false`를 돌려줍니다.
- 우편함 응답에는 스프레드시트 ID만 포함되고 키는 포함되지 않습니다. 키 확인은 Apps Script 편집기의 `showKeys()` 실행 로그로만 합니다.

## 폴더 구조

```text
index.html                 화면 (3개 탭)
styles.css                 핑크·파스텔 디자인 시스템 + 반응형
app.js                     상태·렌더링·서버 연동·연결 문구 생성
playbook.js                교육서 원문 (docs/ai-delegation-playbook.md 와 동일)
docs/ai-delegation-playbook.md
apps-script/Code.gs        Apps Script 백엔드 (doGet/doPost, Sheets 저장, 키 검증)
apps-script/README.md      배포 5단계 안내
manifest.webmanifest, sw.js  PWA(홈 화면 설치·오프라인 캐시)
assets/                    히어로 이미지·앱 아이콘
```

## 백엔드 연결 (요약)

자세한 절차는 [`apps-script/README.md`](apps-script/README.md).

1. <https://script.google.com> → 새 프로젝트 → `apps-script/Code.gs` 전체 붙여넣기
2. 편집기에서 `install()` 한 번 실행 (승인) → 스프레드시트·시트·키 자동 생성
3. `showKeys()` 실행 → 로그에서 `ADMIN_KEY` · `AGENT_KEY` · 웹앱 주소 확인
4. 배포 → 새 배포 → **웹 앱** → 실행 계정: 나 / 액세스: **모든 사용자** → `/exec` 주소 복사
5. 오피스 ⚙️ 설정에 주소 + `AGENT_KEY` 저장 (또는 `#k=…&api=…` 링크 사용)

## 라이선스

개인 사업(AP파트너) 운영용으로 제작되었습니다.

## 🤖 AI 중계 보드 (board.html · v6.13)

`https://hyunyul89-design.github.io/ap-ai-office/board.html` — **피클 · Muse · Instinct** 3칸 AI 중계 보드.

- 로그인: 보드 접속 토큰(마스터 키) + API 서버 주소(Worker 프록시). 키·주소는 코드에 없고 브라우저 localStorage에만 저장되며, 화면의 모든 API 호출은 POST 본문으로 키를 보냅니다(URL에 키 미노출). `board.html#k=…&api=…` 원클릭 링크 유지.
- 상단 뷰 전환: `[중계 보드] [팀 스튜디오]` 탭 · 보드 레이아웃 `3열 보기 / 2줄 보기`(PC).
- **팀 스튜디오 뷰**: 세 AI의 확인/미확인(`last_seen_at` 기반) 상태, 마지막 응답, 최근 작업 상태를 카드로 보고 체크박스로 고른 AI에게 동시 지시.
- 칸 헤더 배지: 마지막 사용자 메시지 이후 `last_seen_at`·답장이 있으면 초록 `확인`, 없으면 주황 `미확인` + 상대 시간(`N초전 확인` / `N분전 확인`). 내 말 말풍선에도 `확인/미확인` 읽음 표시.
- 칸별 역할·규칙 접이식 배너(피클=총괄·구현·배포·최종검수 / Muse=기획·리서치·SNS·QA / Instinct=보조 조사·교차검수) · 입력창 위 빠른 지시 칩(`진행현황 요약` / `교차검수 요청` / `핸드오프 전달`).
- 말풍선 UX: PC 우클릭·모바일 롱프레스 컨텍스트 메뉴(답장·복사·고정(핀)·다른 AI에게 전달(검수 요청/이어서 작업)·삭제), 모바일 왼쪽 스와이프 답장. 코드블록·긴 URL 자동 줄바꿈.
- 핸드오프: AI 답변 말풍선에서 다른 AI 칸으로 `검수 요청` / `이어서 작업` 전달(`handoffFrom`·`handoffType`·`handoffRef` 저장).
- 경량 폴링: `board_state` 에 `rev` 를 보내 변경 없으면 `unchanged` 만 수신(백그라운드 12초 / 활성 3.5초) · 클라이언트 상태 해시로 불필요한 재렌더 방지.
- 낙관적 전송 + `clientMsgId` 중복 방지(서버 idempotent) + 실패 시 `재시도` 버튼. 새 메시지를 보내면 그 칸은 자동으로 맨 아래 스크롤 + `새 메시지` 배지 즉시 해제.
- 양방향 첨부: 이미지(파일 선택·Ctrl+V·드래그 앤 드롭, WebP/JPEG 자동 리사이즈·압축, 썸네일·클릭 확대 라이트박스) + 파일(PDF·문서·텍스트 등 2MB 이하, 말풍선 파일 칩·다운로드). 에이전트도 `board_reply` 에 `image`/`attachment`+`fileName` 으로 첨부 가능.
- 하단 멀티 선택 전송 바(보드·스튜디오 공용): `전체`/`피클`/`Muse`/`Instinct` 체크 + 메시지 + 첨부 + `고른 칸에 보내기 (N)`.
- 모바일(768px 이하): 하단 탭바(피클·Muse·Instinct·스튜디오, 읽지 않은 새 답 점 배지), 간소화된 상단 헤더, 한 손 조작용 입력창·탭바. `sw.js` 캐시 `apao-v8`.
- 테마: 밝은 화이트 클레이모피즘 라이트 테마(배경 `#f4f6fa` · 흰 카드 · 에이전트 포인트 코랄/인디고/앰버)가 기본.
- 백엔드(`apps-script/Code.gs` 확장): `board_state` · `board_send` · `board_reply` · `board_pending` · `board_status` · `board_pin` · `board_clear` · `board_delete`(신규, 마스터 전용) · `board_img` · `agent_guide` · `board_setup`.
  - **인증 기본값은 `POST <API>` + JSON 본문 `{"action":…,"key":"…"}`** — URL 쿼리스트링에 키를 넣지 않습니다(`?key=` 는 구형 호환용). 기존 응답 필드는 그대로 두고 새 필드만 추가(100% 하위 호환).
  - 칸별 에이전트 키(전체 읽기 가능, 답변·상태는 자기 칸만): 피클 / Muse / Instinct.
  - 하트비트: `board_pending`·`board_status` 호출 때마다 `lastCheck`·`lastSeenAt`(=`last_seen_at`)·상태(감시 중 / 답변 작성 중 / 대기) 기록.
  - 에이전트 가이드: `POST {"action":"agent_guide","col":"instinct","format":"text"}` — POST 본문 인증을 기본으로 안내.
  - 첨부는 스프레드시트 `BoardImg` 시트에 청크로 저장(Drive 권한 불필요, `name` 열 추가).
  - `Board` 시트 새 열: `clientMsgId` · `mediaName` · `mediaSize` · `handoffFrom` · `handoffType` · `handoffRef` (기존 시트에 헤더 자동 추가).
- 스프레드시트 시트: `Board`(대화) · `BoardImg`(이미지·파일) — 기존 `Rooms`/`Messages`/`Tasks`/`Agents`는 그대로.

### v6.13 추가 (3D 팀 스튜디오 · 자동 분담 · PWA v13)
- **3D 클레이 캐릭터 팀 스튜디오**: `assets/clay-muse.webp`(01 Muse 크림/베이지) · `clay-pickle.webp`(02 피클 라일락/오렌지) · `clay-instinct.webp`(03 Instinct 하늘 안테나). 상단 부제 `팀 스튜디오 · 한 명을 시키면 나머지 자동`, `01 Muse` · `02 피클` · `03 Instinct` 스테이지 칩 바(작업 중 컬러 발광, 클릭 시 해당 대화 칸 이동).
- **캐릭터 카드**: 번호 배지 · 고유 컬러 틴트 · 3D 캐릭터 · 역할 한 줄(`팀 주력 · 분담` / `총괄 · 구현 · 배포` / `리서치 · 검수`) · 상태 배지(`대기`/`작업 중` + 활성 링 모션) · 확인 시간(`방금 확인`, `N분 전`) · 최근 전달/지시 요약 배지(`→ 피클 전달 · …`) · 진행률(`0%` 등).
- **한 줄 지시 자동 분담**: 지시 카드에서 코디네이터(Muse 또는 피클)를 고르고 한 줄 지시 → `자동 분담 · 분담 대기 중`으로 3개 파트(기획·분담 / 구현·배포 / 리서치·검수)가 만들어지고, 각 AI가 `board_task_claim`으로 선점 잠금 → `board_task_update`(claimed→in_progress→done/blocked)로 진행률을 올린다. 막힌 파트는 `board_task_reassign`으로 다른 AI에게 즉시 재배정. 지시 카드 안 `완료 X / Y · %` 진행률 바·에이전트별 상태 칩, 무대 아래 진행 라인.
- **작업 정리**: 에이전트가 `대기`로 돌아오면 이전 작업 문구(`workLine`) 자동 초기화. 스튜디오 `작업 정리` 모달에서 완료 작업 비우기 / 전체 비우기 / 개별 삭제(`board_task_clear`·`board_task_delete`, 마스터 전용).
- **다중 칸 전달**: 말풍선 우클릭·롱프레스 `다른 칸 전달…`(또는 `전달`) → 다른 칸들을 체크박스로 여러 개 골라 검수 요청/이어서 작업을 한 번에 중복 전달. 전달 말풍선에는 `지시 주체 · 김현율` 머리말과 `A → B` 배지·종류가 항상 표시.
- **말풍선 정렬 통일**: 각 칸에서 해당 AI 본인 답만 왼쪽, 사용자 메시지와 다른 칸 전달 말풍선은 모두 오른쪽(전달 말풍선은 옅은 틴트로 구분).
- **첨부 선택 분리**: 첨부 버튼 → 이모지 없는 팝오버 `갤러리(사진 · 동영상)` / `파일(문서 · 카메라)` — 각각 `accept="image/*,video/*"` / `accept="*/*"`로 바로 열림.
- **PWA 캐시 즉시 갱신**: 정적 자산 `?v=13`, `sw.js` 캐시 `apao-v13`, `skipWaiting()`+`clients.claim()`+구버전 캐시 삭제, HTML·JS·CSS 네트워크 우선(실패 시 캐시).
- **백엔드 추가 action**: `board_rev`(경량 rev 확인) · `board_task_create`/`board_task_claim`/`board_task_update`/`board_task_reassign`/`board_task_delete`/`board_task_clear`, `board_state`에 `tasks`·`workLine`, `board_pending`에 `tasks` 추가(기존 필드 100% 유지).
